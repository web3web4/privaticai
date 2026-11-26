/**
 * The web app's session: one camera -> one engine -> many browsers.
 *
 * This is the web equivalent of `packages/cli/src/main.ts`: the composition
 * root. It builds a `FrameSource` + `OllamaVision` from the environment, runs
 * the shared `Engine`, fans engine events out to every connected browser, keeps
 * the most recent frame so a late joiner still shows a picture, and installs a
 * log sink that forwards warnings to the browser.
 *
 * Speech deliberately happens in the browser (`speechSynthesis`), not here: the
 * server's `/usr/bin/say` would talk at whoever sits at the machine, and a
 * browser tab is what the user actually has open.
 */
import {
  createLogger,
  DemoSource,
  encodeWebp,
  Engine,
  FileFrameSource,
  findFfmpeg,
  MODES,
  MODE_ORDER,
  OllamaVision,
  setLogSink,
  WebcamSource,
  type AssistMode,
  type Binaries,
  type Description,
  type Frame,
  type FrameSource,
  type LogRecord,
} from '@web3web4/privatic-core';
import { getHealth } from './health';
import { readSettings, resolveDevice, type WebSettings } from './settings';
import { SOURCE_PENDING } from '../shared/protocol';
import type {
  CaptionDto,
  HealthDto,
  ModeDto,
  ServerEvent,
  SilentDto,
  StatsDto,
  StateDto,
} from '../shared/protocol';

const log = createLogger('web:session');

/** The last embeddable JPEG, kept in memory for `<img src="/api/frame.jpg">`. */
export interface FrameJpeg {
  seq: number;
  capturedAt: number;
  jpeg: Buffer;
}

export function toCaption(d: Description): CaptionDto {
  return {
    text: d.text,
    mode: d.mode,
    frameSeq: d.frameSeq,
    capturedAt: d.capturedAt,
    spokenAt: d.spokenAt,
    latencyMs: d.latencyMs,
    model: d.model,
    priority: d.priority,
  };
}

/**
 * A `FrameSink` that keeps an embeddable thumbnail of every analysed frame.
 *
 * WebP because every browser renders it and sharp is already a dependency of
 * the engine. sharp is imported lazily: if the optional native build is
 * missing, the pipeline still runs and the HUD simply has no thumbnail.
 */
function makeThumbnailSink(onFrame: (frame: FrameJpeg) => void) {
  return async (frame: Frame): Promise<void> => {
    const webp = await encodeWebp(frame.jpeg, 960, 70);
    if (webp) onFrame({ seq: frame.seq, capturedAt: frame.capturedAt, jpeg: webp });
  };
}

/**
 * One engine shared by every browser tab: the camera and the local vision model
 * are both single-tenant resources, so a per-tab engine would fight itself.
 */
export class WebSession {
  readonly settings: WebSettings = readSettings();

  private engine: Engine | null = null;
  private source: FrameSource | null = null;
  private building: Promise<void> | null = null;
  private running = false;
  private latest: FrameJpeg | null = null;
  private caption: CaptionDto | null = null;
  private lastLatencyMs: number | null = null;
  private mode: AssistMode;
  private question: string;
  private speak: boolean;
  private health: HealthDto | null = null;
  private readonly clients = new Set<(event: ServerEvent) => void>();
  private logsForwarded = false;
  /** True once a health check has been started, so a tab storm runs one. */
  private healthStarted = false;

  constructor() {
    this.mode = this.settings.mode;
    this.question = this.settings.question;
    this.speak = this.settings.speakDefault;
  }

  // ---- lifecycle ---------------------------------------------------------

  /** Idempotent: the first API call builds the engine, later calls join it. */
  async ensure(): Promise<Engine> {
    if (this.engine) return this.engine;
    if (!this.building) {
      this.building = this.build().catch((err) => {
        this.building = null; // a later request may retry
        throw err;
      });
    }
    await this.building;
    if (!this.engine) throw new Error('engine was not created');
    return this.engine;
  }

  private async build(): Promise<void> {
    const s = this.settings;
    this.forwardLogs();

    const device = resolveDevice(s);

    // ffmpeg is only mandatory for the live camera; the other sources fail
    // loudly on their own, and demo/file must work on a machine without it.
    const needFfmpeg = s.sourceKind === 'webcam';
    const bin: Binaries | null = needFfmpeg
      ? await findFfmpeg().catch(() => null)
      : null;
    if (needFfmpeg && !bin) {
      throw new Error('ffmpeg was not found — install it or set FFMPEG_PATH');
    }

    const source = await this.buildSource(bin, device);
    this.source = source;

    const vision = new OllamaVision({
      baseUrl: s.ollamaUrl,
      model: s.model,
      timeoutMs: 25_000,
      temperature: 0.2,
      numPredict: 64,
      thinkingBudget: 0,
      keepAlive: '5m',
    });

    const engine = new Engine(source, vision, {
      mode: this.mode,
      analyzeIntervalSec: s.intervalSec,
      question: s.question,
      hazardCheckEvery: s.hazardCheckEvery,
      frameSink: makeThumbnailSink((frame) => {
        this.latest = frame;
        this.broadcast({ type: 'frame', seq: frame.seq });
      }),
    });

    engine.on('description', (d) => {
      this.lastLatencyMs = d.latencyMs;
      this.caption = toCaption(d);
      this.broadcast({ type: 'caption', caption: this.caption });
      this.broadcast({ type: 'stats', stats: this.stats() });
    });
    engine.on('silent', (info) => {
      const silent: SilentDto = {
        mode: info.mode,
        frameSeq: info.frameSeq,
        reason: info.reason,
        latencyMs: info.latencyMs,
      };
      this.broadcast({ type: 'silent', silent });
      this.broadcast({ type: 'stats', stats: this.stats() });
    });
    engine.on('error', (err, frameSeq) => {
      this.broadcast({ type: 'log', level: 'error', text: `frame ${frameSeq}: ${err.message}` });
      this.broadcast({ type: 'stats', stats: this.stats() });
    });
    engine.on('vision-unsupported', (model) => {
      this.broadcast({
        type: 'log',
        level: 'error',
        text: `Model "${model}" cannot read images. Run: ollama pull qwen3-vl:2b-instruct`,
      });
    });

    this.engine = engine;

    await source.start();
    const first = await source.waitForFirstFrame(20_000);
    if (!first) {
      const why = source.lastErrorMessage ? ` Last error: ${source.lastErrorMessage}` : '';
      throw new Error(
        `No frames arrived from ${source.id}. Check the camera index/URL and OS camera permission.${why}`,
      );
    }
    engine.start();
    this.running = true;
    log.info(`engine started on ${source.id}`);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  private async buildSource(bin: Binaries | null, device: string): Promise<FrameSource> {
    const s = this.settings;
    const ffmpegPath = bin?.ffmpeg ?? 'ffmpeg';
    const intervalSec = Math.max(1, s.intervalSec);
    switch (s.sourceKind) {
      case 'file':
        return new FileFrameSource({ dir: device, intervalSec });
      case 'webcam':
        return new WebcamSource({ ffmpegPath, device, width: 1024, fps: 2 });
      case 'demo':
      default:
        return new DemoSource({ intervalSec, width: 640 });
    }
  }

  /**
   * Engine warnings and errors become browser events as well as server console
   * lines. Installed once per process; the previous sink is kept for restore.
   */
  private forwardLogs(): void {
    if (this.logsForwarded) return;
    this.logsForwarded = true;
    setLogSink((record: LogRecord) => {
      const text = record.args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
      const line = `[${record.ns}] ${text}`;
      if (record.level === 'error') console.error(line);
      else if (record.level === 'warn') console.warn(line);
      else console.log(line);
      if (record.level === 'warn' || record.level === 'error') {
        this.pushLog(record.level, text);
      }
    });
  }

  /** Release the camera and the timer. Safe to call repeatedly. */
  async close(): Promise<void> {
    this.running = false;
    this.engine?.stop();
    if (this.source) await this.source.stop();
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  // ---- state -------------------------------------------------------------

  stats(): StatsDto {
    const s = this.engine?.stats;
    return {
      running: this.running && Boolean(this.engine),
      source: this.source?.id ?? `${this.settings.sourceKind} ${SOURCE_PENDING}`,
      sourceError: this.source?.lastErrorMessage ?? null,
      analyses: s?.analyses ?? 0,
      descriptions: s?.descriptions ?? 0,
      noResult: s?.noResult ?? 0,
      empty: s?.empty ?? 0,
      lastLatencyMs: this.lastLatencyMs,
    };
  }

  latestFrame(): FrameJpeg | null {
    return this.latest;
  }

  // No per-field getters: `state()` is the single snapshot consumers take.

  modeList(): ModeDto[] {
    return MODE_ORDER.map((key) => {
      const spec = MODES[key];
      return { key, label: spec.label, hint: spec.hint, keyHint: spec.key };
    });
  }

  state(): StateDto {
    return {
      settings: {
        // Configuration, not live state: which kind of source was asked for.
        // The live source id (e.g. `demo:synthetic`) is on `stats.source`.
        source: this.settings.sourceKind,
        model: this.settings.model,
        ollamaUrl: this.settings.ollamaUrl,
        intervalSec: this.settings.intervalSec,
        question: this.settings.question,
      },
      mode: this.mode,
      question: this.question,
      speak: this.speak,
      stats: this.stats(),
      caption: this.caption,
      frameSeq: this.latest?.seq ?? null,
      modes: this.modeList(),
    };
  }

  // ---- commands ----------------------------------------------------------

  async setMode(mode: AssistMode, question?: string): Promise<void> {
    const engine = await this.ensure();
    if (question !== undefined && question.trim()) {
      this.question = question.trim();
      engine.setQuestion(this.question);
    }
    this.mode = mode;
    engine.setMode(mode);
    this.broadcast({ type: 'mode', mode, question: this.question });
  }

  async setQuestion(question: string): Promise<void> {
    const engine = await this.ensure();
    this.question = question.trim();
    engine.setQuestion(this.question);
    this.broadcast({ type: 'mode', mode: this.mode, question: this.question });
  }

  /**
   * One immediate analysis, bypassing the interval and the deduper.
   *
   * A `mode` here is one-shot — exactly like `--once --mode hazard`: it must
   * leave the standing mode untouched, so the next tick goes back to whatever
   * the user had selected. Changing the mode is the `mode` command's job.
   */
  async describeNow(mode?: AssistMode): Promise<void> {
    const engine = await this.ensure();
    await engine.describeNow(mode);
  }

  /**
   * Start or stop the analysis loop. Stopping frees the camera for other apps
   * while the page stays open and responsive.
   */
  async setRunning(run: boolean): Promise<void> {
    if (run) {
      const engine = await this.ensure();
      if (!this.running) {
        engine.start();
        this.running = true;
      }
    } else {
      this.engine?.stop();
      this.running = false;
    }
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  async refreshHealth(force = false): Promise<HealthDto> {
    this.healthStarted = true;
    const health = await getHealth(this.settings, force);
    this.health = health;
    this.broadcast({ type: 'health', health });
    return health;
  }

  /**
   * Kick off the first environment check in the background.
   *
   * Without this the Details panel says "Not checked yet" until you press
   * Re-check, which hides the one thing a first-time user needs to read when
   * nothing is happening. It must not delay the page: the check spawns ffmpeg.
   */
  private ensureHealth(): void {
    if (this.healthStarted) return;
    this.healthStarted = true;
    void this.refreshHealth().catch((err) => {
      this.healthStarted = false; // let a later tab retry
      console.error('[web] background health check failed:', err);
    });
  }

  // ---- transport ---------------------------------------------------------

  /** Subscribe to events; the returned function must be called on disconnect. */
  subscribe(send: (event: ServerEvent) => void): () => void {
    this.clients.add(send);
    // Give a new tab the full picture immediately, then let events take over.
    send({ type: 'state', state: this.state() });
    if (this.health) send({ type: 'health', health: this.health });
    else this.ensureHealth(); // arrives as a `health` event a moment later
    return () => {
      this.clients.delete(send);
    };
  }

  pushLog(level: 'error' | 'warn' | 'info' | 'debug', text: string): void {
    this.broadcast({ type: 'log', level, text });
  }

  private broadcast(event: ServerEvent): void {
    for (const send of [...this.clients]) {
      try {
        send(event);
      } catch {
        this.clients.delete(send); // a dead stream must not break the engine loop
      }
    }
  }
}

/**
 * Cached on `globalThis` because Next.js dev mode re-evaluates modules on every
 * edit: without this, each hot reload would orphan a running ffmpeg, and the
 * next request would find the camera busy and the process would leak children.
 */
declare global {
  var __privaticSession: WebSession | undefined;
}

export function getSession(): WebSession {
  globalThis.__privaticSession ??= new WebSession();
  return globalThis.__privaticSession;
}
