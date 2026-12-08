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
  isSpokenLanguage,
  languageOptions,
  isReasoningModel,
  OllamaVision,
  listVideoDevices,
  setLogSink,
  WebcamSource,
  type AssistMode,
  type Description,
  type Frame,
  type LanguageOption,
  type OllamaConfig,
  type SpokenLanguage,
  type FrameSource,
  type LogRecord,
} from '@web3web4/privatic-core';
import {
  DEFAULT_LIST_LIMIT,
  defaultHistoryPath,
  forwardAnalyses,
  openHistory,
  type AnalysisForwarder,
  type HistoryEntry,
  type HistoryQuery,
  type HistoryStore,
} from '@web3web4/privatic-history';
import { protectToken } from './connection';
import { getHealth } from './health';
import { readSettings, resolveDevice, type WebSettings, type WebSourceKind } from './settings';
import { SOURCE_PENDING } from '../shared/protocol';
import type {
  CaptionDto,
  DeviceDto,
  HealthDto,
  HistoryDetailDto,
  HistoryEntryDto,
  HistoryPageDto,
  ModeDto,
  RuntimeDto,
  ServerEvent,
  SilentDto,
  SourcesDto,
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

/** Display copy width in pixels; the record keeps the original frame untouched. */
const DISPLAY_WIDTH = 960;
const DISPLAY_QUALITY = 70;

/**
 * A `FrameSink` that keeps an embeddable thumbnail of every analysed frame.
 *
 * WebP because every browser renders it and sharp is already a dependency of
 * the engine. sharp is imported lazily: if the optional native build is
 * missing, the pipeline still runs and the HUD simply has no thumbnail.
 */
function makeThumbnailSink(onFrame: (frame: FrameJpeg) => void) {
  return async (frame: Frame): Promise<void> => {
    const webp = await encodeWebp(frame.jpeg, DISPLAY_WIDTH, DISPLAY_QUALITY);
    if (webp) onFrame({ seq: frame.seq, capturedAt: frame.capturedAt, jpeg: webp });
  };
}

/**
 * The stored row minus the verbatim prompts, as the browser sees it.
 *
 * `hasImage` answers "can `/api/history/<id>` serve a picture", which is true
 * for either copy — the small WebP or, when encoding failed, the original JPEG.
 */
function toEntryDto(entry: HistoryEntry): HistoryEntryDto {
  return {
    id: entry.id,
    capturedAt: entry.capturedAt,
    spokenAt: entry.spokenAt,
    source: entry.source,
    mode: entry.mode,
    question: entry.question,
    model: entry.model,
    language: entry.language,
    outcome: entry.outcome,
    text: entry.text,
    error: entry.error,
    latencyMs: entry.latencyMs,
    hasImage: entry.hasImage || entry.hasDisplay,
  };
}

/**
 * What the server is doing right now, as opposed to `settings`, which is the
 * startup snapshot. Every runtime command changes one of these values, so a
 * rebuild (or the failover after a camera that will not open) keeps the current
 * configuration instead of reverting to the env.
 */
interface LiveConfig {
  sourceKind: WebSourceKind;
  device: string;
  intervalSec: number;
  hazardCheckEvery: number;
  ollamaUrl: string;
  model: string;
  /**
   * `Authorization` header for `ollamaUrl`, or `''`. It lives here and in
   * `visionCfg` only: it is never part of `stats()`, `runtime()`, `state()` or
   * `sources()`, so no event, DTO or page can carry it out of the process.
   */
  authorization: string;
  dedup: boolean;
  recording: boolean;
}

/** Vision settings the host owns. The timeout and sampling match the CLI defaults. */
const VISION_TIMEOUT_MS = 25_000;
const THINKING_RESERVE_TOKENS = 512;

/**
 * How long to wait for a started source to deliver its first frame. A camera
 * that is authorized but disconnected never errors — ffmpeg just stays quiet —
 * so the wait has to end on its own.
 */
const FIRST_FRAME_TIMEOUT_MS = 20_000;

/**
 * One engine shared by every browser tab: the camera and the local vision model
 * are both single-tenant resources, so a per-tab engine would fight itself.
 */
export class WebSession {
  readonly settings: WebSettings = readSettings();
  private readonly live: LiveConfig;
  private visionCfg: OllamaConfig;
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
  /** Startup language (``PRIVATIC_LANGUAGE``), reported as ``settings.language``. */
  private readonly initialLanguage: SpokenLanguage;
  private language: SpokenLanguage;
  /** Language picker: model support only; browser voices are unknown here. */
  private languageChoices: LanguageOption[];
  private health: HealthDto | null = null;
  /** Stored analyses; null when recording is off or the store would not open. */
  private history: HistoryStore | null = null;
  private forwardAll: AnalysisForwarder | null = null;
  /** Rows in the record, refreshed after each write; null when not recording. */
  private storedCount: number | null = null;
  /** One refresh at a time, so a burst of analyses does not stack counts. */
  private storeRefresh: Promise<void> = Promise.resolve();
  /** The open in flight or already done, so the record file is opened once. */
  private recordOpening: Promise<HistoryStore | null> | null = null;
  /** Set by `close()`; the file stays closed so shutdown cannot reopen it. */
  private recordClosed = false;
  private readonly clients = new Set<(event: ServerEvent) => void>();
  private logsForwarded = false;
  /** True once a health check has been started, so a tab storm runs one. */
  private healthStarted = false;

  constructor() {
    this.mode = this.settings.mode;
    this.question = this.settings.question;
    this.speak = this.settings.speakDefault;
    this.initialLanguage = this.settings.language || 'en';
    this.language = this.initialLanguage;
    this.languageChoices = languageOptions(this.settings.model);
    this.live = {
      sourceKind: this.settings.sourceKind,
      device: this.settings.device,
      intervalSec: this.settings.intervalSec,
      hazardCheckEvery: this.settings.hazardCheckEvery,
      ollamaUrl: this.settings.ollamaUrl,
      model: this.settings.model,
      authorization: this.settings.authorization,
      dedup: true,
      recording: this.settings.record,
    };
    this.visionCfg = {
      baseUrl: this.live.ollamaUrl,
      authorization: this.live.authorization || undefined,
      model: this.live.model,
      timeoutMs: VISION_TIMEOUT_MS,
      temperature: 0.2,
      numPredict: 64,
      // A `-thinking` model is given room to think and is then cut off before
      // the answer begins.
      thinkingReserve: isReasoningModel(this.live.model) ? THINKING_RESERVE_TOKENS : undefined,
      thinkingBudget: 0,
      keepAlive: '5m',
    };
  }

  /** The camera path, honouring an explicit choice and falling back per source. */
  private get device(): string {
    return resolveDevice({
      ...this.settings,
      sourceKind: this.live.sourceKind,
      device: this.live.device,
    });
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
    this.forwardLogs();

    this.source = await this.openSourceOrDemo(this.live.sourceKind, this.device);
    const source = this.source;

    await this.openRecord();

    const engine = new Engine(source, new OllamaVision(this.visionCfg), {
      mode: this.mode,
      analyzeIntervalSec: this.live.intervalSec,
      question: this.question,
      language: this.language,
      hazardCheckEvery: this.live.hazardCheckEvery,
      tashkeel: this.settings.tashkeel,
      tashkeelModel: this.settings.tashkeelModel,
      frameSink: makeThumbnailSink((frame) => {
        this.latest = frame;
        this.broadcast({ type: 'frame', seq: frame.seq });
      }),
    });
    engine.setDedupEnabled(this.live.dedup);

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

    // Every analysis is recorded. The store must never block or fail the
    // assistive loop, so the shared forwarder writes in the background and
    // reports the first failure only.
    if (this.history) {
      this.forwardAll = forwardAnalyses(this.history, (message) => this.pushLog('warn', message));
    }
    engine.on('analysis', (record) => {
      this.forwardAll?.(record);
      this.refreshStored();
    });

    this.engine = engine;

    engine.start();
    this.running = true;
    log.info(`engine started on ${source.id}`);
    await this.refreshStored();
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Build, start and prove a source for one kind.
   *
   * Starting here rather than in `build()` means the caller only ever hands the
   * engine a source that is already producing frames, and that a camera which
   * is offline, missing ffmpeg, or denied by macOS fails before the previous
   * source has been stopped. A source that starts but never delivers is stopped
   * again, so a stalled ffmpeg does not stay holding the camera.
   */
  private async openSource(kind: WebSourceKind, device: string): Promise<FrameSource> {
    const intervalSec = Math.max(1, this.live.intervalSec);
    const source: FrameSource =
      kind === 'file'
        ? new FileFrameSource({ dir: device, intervalSec })
        : kind === 'webcam'
          ? new WebcamSource({
              ffmpegPath: (await findFfmpeg()).ffmpeg,
              device,
              width: 1024,
              fps: 2,
            })
          : new DemoSource({ intervalSec, width: 640 });
    await source.start();
    const first = await source.waitForFirstFrame(FIRST_FRAME_TIMEOUT_MS);
    if (!first) {
      await source.stop().catch(() => undefined);
      const why = source.lastErrorMessage ? ` Last error: ${source.lastErrorMessage}` : '';
      throw new Error(
        `No frames arrived from ${source.id}. Check the camera index and the OS camera permission.${why}`,
      );
    }
    return source;
  }

  /**
   * Same, but a real source that will not open becomes synthetic frames plus a
   * warning instead of a dead session. The web app is also the demo, and a
   * visitor whose camera is busy or unauthorised still needs a picture.
   */
  private async openSourceOrDemo(kind: WebSourceKind, device: string): Promise<FrameSource> {
    if (kind === 'demo') return this.openSource('demo', device);
    try {
      return await this.openSource(kind, device);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn(`${kind} source failed: ${message}`);
      this.pushLog('warn', `${kind} source failed: ${message} Showing demo frames instead.`);
      return this.openSource('demo', device);
    }
  }

  private async openHistoryStore(): Promise<HistoryStore | null> {
    const s = this.settings;
    const path = s.historyDb || defaultHistoryPath();
    const opened = await openHistory({
      path,
      maxRows: s.historyLimit,
      encodeDisplay: (jpeg) => encodeWebp(jpeg, DISPLAY_WIDTH, DISPLAY_QUALITY),
    });
    if ('failure' in opened) {
      log.warn(`recording is on but the store stayed closed: ${opened.failure.reason}`);
      this.pushLog('warn', `Recording disabled: ${opened.failure.reason}`);
      return null;
    }
    this.history = opened.store;
    log.info(`recording analyses to ${opened.store.path}`);
    await this.refreshStored();
    return opened.store;
  }

  /**
   * Open the stored-analysis database. Recording is opt-in, and a store that
   * will not open is a warning rather than a failed start — seeing the camera
   * matters more than inspecting it afterwards. Null once `close()` has run:
   * the process is on its way out, and a read must not open the file again.
   *
   * Only a real attempt is remembered. Caching the early return would pin the
   * door shut, because switching recording on later has to reach the file.
   */
  private openRecord(): Promise<HistoryStore | null> {
    if (this.recordClosed || !this.live.recording) return Promise.resolve(null);
    this.recordOpening ??= this.openHistoryStore();
    return this.recordOpening;
  }

  /**
   * The row count travels with every `stats` event, so tabs reload the history
   * panel instead of polling. Counting waits for the queued writes to land,
   * otherwise it reports a number from before the frame that triggered it.
   */
  private refreshStored(): Promise<void> {
    const counted = this.storeRefresh.then(async () => {
      const store = this.history;
      if (!store) return;
      await this.forwardAll?.flush();
      this.storedCount = await store.count();
      this.broadcast({ type: 'stats', stats: this.stats() });
    });
    // The chain itself must never reject, or the next count is skipped.
    this.storeRefresh = counted.catch((err: Error) => {
      log.warn(`stored count failed: ${err.message}`);
    });
    return this.storeRefresh;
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

  /** Release the camera, the timer and the record file. Safe to call repeatedly. */
  async close(): Promise<void> {
    this.running = false;
    this.engine?.stop();
    if (this.source) await this.source.stop();
    // Shutdown is final for this process, so the record stays closed: a late
    // API call must not open the file again through the cached open.
    this.recordClosed = true;
    this.recordOpening = null;
    const store = this.history;
    this.history = null;
    const forwarder = this.forwardAll;
    this.forwardAll = null;
    if (store) {
      // A count queued before the close runs against a file about to shut.
      await (forwarder ? forwarder.flush() : this.storeRefresh);
      await this.storeRefresh;
      store.close();
    }
    this.storedCount = null;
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
      stored: this.storedCount,
      runtime: this.runtime(),
    };
  }

  /**
   * The live configuration, recomputed for every event. `state().settings` is
   * the startup snapshot, so this is what a control must be bound to.
   */
  runtime(): RuntimeDto {
    return {
      sourceKind: this.live.sourceKind,
      device: this.device,
      intervalSec: this.live.intervalSec,
      model: this.live.model,
      ollamaUrl: this.live.ollamaUrl,
      hazardCheckEvery: this.live.hazardCheckEvery,
      dedup: this.live.dedup,
      recording: this.live.recording,
    };
  }

  /**
   * What the settings page can offer: capture devices from ffmpeg and models
   * from the Ollama server, plus the live values to preselect.
   *
   * Both probes are best-effort and reported separately — a machine without
   * ffmpeg still has a model list, and a stopped Ollama still has cameras. The
   * page needs to say *why* a list is empty, otherwise "no devices" looks like
   * a bug in the page.
   */
  async sources(): Promise<SourcesDto> {
    const runtime = this.runtime();
    const [devices, models] = await Promise.all([this.listDevices(), this.listModels()]);
    return {
      sourceKind: runtime.sourceKind,
      device: runtime.device,
      intervalSec: runtime.intervalSec,
      hazardCheckEvery: runtime.hazardCheckEvery,
      dedup: runtime.dedup,
      recording: runtime.recording,
      devices: devices.devices,
      devicesError: devices.error,
      models: models.models,
      modelsError: models.error,
      recordPath: this.historyPath(),
    };
  }

  private async listDevices(): Promise<{ devices: DeviceDto[]; error: string | null }> {
    try {
      const bin = await findFfmpeg();
      const devices = await listVideoDevices(bin);
      return { devices: devices.map((d) => ({ index: d.index, name: d.name })), error: null };
    } catch (err) {
      return { devices: [], error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async listModels(): Promise<{ models: string[]; error: string | null }> {
    try {
      return { models: await new OllamaVision(this.visionCfg).listModels(), error: null };
    } catch (err) {
      return { models: [], error: err instanceof Error ? err.message : String(err) };
    }
  }

  latestFrame(): FrameJpeg | null {
    return this.latest;
  }

  // ---- stored analyses ---------------------------------------------------

  /**
   * A page of the record, newest first. Null when nothing is being recorded;
   * the caller turns that into a clear message rather than an empty list.
   *
   * `next` is a cursor for the following page. It is only offered when this page
   * came back full, so a short page is always the last one.
   */
  async historyList(query: HistoryQuery): Promise<HistoryPageDto | null> {
    const store = await this.openRecord();
    if (!store) return null;
    const limit = Math.max(1, Math.min(500, query.limit ?? DEFAULT_LIST_LIMIT));
    const [rows, total] = await Promise.all([store.list(query), store.total(query)]);
    const full = rows.length >= limit && rows.length > 0;
    return {
      entries: rows.map(toEntryDto),
      total,
      path: store.path,
      next: full ? (rows[rows.length - 1]?.id ?? null) : null,
    };
  }

  /** One stored analysis with the exact prompt the model saw. */
  async historyDetail(id: number): Promise<HistoryDetailDto | null> {
    const row = await (await this.openRecord())?.get(id);
    if (!row) return null;
    return { ...toEntryDto(row), system: row.system, prompt: row.prompt };
  }

  /** Picture of a stored analysis, small copy preferred. */
  async historyImage(id: number): Promise<{ body: Buffer; mime: string } | null> {
    const store = await this.openRecord();
    return store ? store.image(id) : null;
  }

  /** Where the record lives, for the API's "recording is off" message. */
  historyPath(): string {
    return this.settings.historyDb || defaultHistoryPath();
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
        language: this.initialLanguage,
        tashkeel: this.settings.tashkeel,
        tashkeelModel: this.settings.tashkeelModel,
      },
      languages: this.languageChoices,
      mode: this.mode,
      question: this.question,
      language: this.language,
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

  /**
   * Change the language the model answers in. Sticky, like `setMode`: it
   * applies from the next analysis on.
   */
  async setLanguage(language: SpokenLanguage): Promise<void> {
    // Checked before `ensure()`: saying "the language you already have" must not
    // start the pipeline just to find out there is nothing to do.
    if (language === this.language) return;
    // The HTTP boundary validates the same thing; this is the last line before
    // the engine is told to answer in a language. A language the model may not
    // handle is still accepted — the HUD already says so, and refusing here
    // would silently ignore what the user picked.
    if (!isSpokenLanguage(language)) {
      throw new Error(`unsupported language: ${language}`);
    }
    const engine = await this.ensure();
    this.language = language;
    await engine.setLanguage(language);
    this.broadcast({ type: 'language', language });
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
    // The live model and endpoint, not the startup ones: after the page changes
    // the model, Re-check has to report on the model in use.
    const settings = {
      ...this.settings,
      ollamaUrl: this.live.ollamaUrl,
      authorization: this.live.authorization,
      model: this.live.model,
    };
    const health = await getHealth(settings, force);
    this.health = health;
    this.broadcast({ type: 'health', health });
    return health;
  }

  // ---- runtime controls --------------------------------------------------

  /**
   * Switch the frame source while running.
   *
   * The new source is opened and proven before the old one is stopped, so a
   * camera that will not open leaves the current feed in place and the user
   * only sees a warning. `device` is a camera index, a folder, or empty for the
   * demo, in which case the configured default is used.
   */
  async setSource(kind: WebSourceKind, device = ''): Promise<void> {
    const previousKind = this.live.sourceKind;
    const previousDevice = this.live.device;
    const old = this.source;
    this.live.sourceKind = kind;
    this.live.device = device.trim();
    const engine = this.engine;
    if (!engine) {
      this.broadcast({ type: 'stats', stats: this.stats() });
      return; // not built yet: `build()` picks up the new values
    }
    let next: FrameSource;
    try {
      next = await this.openSource(kind, this.device);
    } catch (err) {
      this.live.sourceKind = previousKind;
      this.live.device = previousDevice;
      throw err;
    }
    this.source = next;
    engine.setSource(next);
    if (old) await old.stop().catch(() => undefined);
    log.info(`source -> ${next.id}`);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Change how often a new frame is analysed. Takes effect from the next tick
   * of the running timer.
   */
  async setIntervalSec(sec: number): Promise<void> {
    this.live.intervalSec = sec;
    const engine = await this.ensure();
    engine.setAnalyzeIntervalSec(sec);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** Frames between hazard checks; 0 turns the extra pass off. */
  async setHazardCheckEvery(every: number): Promise<void> {
    this.live.hazardCheckEvery = every;
    const engine = await this.ensure();
    engine.setHazardCheckEvery(every);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** Repeat suppression, the CLI's `--no-dedup` as a switch. */
  async setDedup(on: boolean): Promise<void> {
    this.live.dedup = on;
    const engine = await this.ensure();
    engine.setDedupEnabled(on);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Point the engine at another model or another Ollama endpoint.
   *
   * Both go through one `OllamaConfig`: `update()` replaces the whole object on
   * purpose, so an endpoint that carried a token cannot survive a change.
   * A reasoning model needs thinking room that a plain model must not get, so
   * the reserve is recomputed rather than copied.
   */
  private async applyVision(): Promise<void> {
    this.visionCfg = {
      ...this.visionCfg,
      baseUrl: this.live.ollamaUrl,
      authorization: this.live.authorization || undefined,
      model: this.live.model,
      thinkingReserve: isReasoningModel(this.live.model) ? THINKING_RESERVE_TOKENS : undefined,
    };
    this.languageChoices = languageOptions(this.live.model);
    const engine = await this.ensure();
    engine.updateVision(this.visionCfg);
    // The old model's support flags are now wrong, so the health panel must
    // re-report on the new one instead of serving the cache.
    await this.refreshHealth(true);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  async setModel(model: string): Promise<void> {
    this.live.model = model.trim();
    await this.applyVision();
  }

  /**
   * Point the run at another Ollama server, with the credential it needs.
   *
   * `authorization` is the whole value of the `Authorization` header, exactly
   * as the user typed it (`Bearer abc123`), and `''` means "send no header".
   * The header is deliberately not remembered in any response: the browser
   * holds it (session storage) and resends it with each change, so a page
   * reload is the only way to lose it — and that is the point.
   */
  async setOllamaUrl(url: string, authorization?: string): Promise<void> {
    const nextUrl = url.trim().replace(/\/$/, '');
    const nextToken = (authorization ?? '').trim();
    const addressChanged = nextUrl !== this.live.ollamaUrl;
    if (authorization === undefined && !addressChanged) return;
    if (nextToken) protectToken(nextToken);
    this.live.ollamaUrl = nextUrl;
    // A credential belongs to the address it was entered for. A submit that
    // names one uses it (`''` forgets it); one that stays silent keeps it only
    // while the address is unchanged, so a new address never inherits the
    // previous host's secret. A model-only change keeps it.
    if (authorization !== undefined) this.live.authorization = nextToken;
    else if (addressChanged) this.live.authorization = '';
    await this.applyVision();
  }

  /**
   * Turn the SQLite record on or off while running.
   *
   * Turning it off closes the file, which also releases it for the CLI. Turning
   * it on re-opens (or creates) it and attaches the writer to the running
   * engine, so the very next analysis is recorded.
   */
  async setRecord(on: boolean): Promise<void> {
    if (on === this.live.recording) return;
    this.live.recording = on;
    if (!on) {
      await this.closeRecord();
      this.broadcast({ type: 'stats', stats: this.stats() });
      return;
    }
    const store = await this.openRecord();
    if (store && !this.forwardAll) {
      this.forwardAll = forwardAnalyses(store, (message) => this.pushLog('warn', message));
      const engine = this.engine;
      if (engine) engine.on('analysis', (record) => this.forwardAll?.(record));
    }
    await this.refreshStored();
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** Flush and close the record file without ending the session. */
  private async closeRecord(): Promise<void> {
    this.recordOpening = null;
    const store = this.history;
    this.history = null;
    const forwarder = this.forwardAll;
    this.forwardAll = null;
    this.storedCount = null;
    if (!store) return;
    await (forwarder ? forwarder.flush() : this.storeRefresh).catch(() => undefined);
    await this.storeRefresh.catch(() => undefined);
    store.close();
    log.info('recording stopped');
  }

  /**
   * Delete every stored analysis. The file itself stays, so recording continues
   * where it left off; only the rows go.
   */
  async clearRecord(): Promise<void> {
    const store = await this.openRecord();
    if (!store) throw new Error('recording is off, so there is nothing to clear');
    await store.clear();
    await this.refreshStored();
    this.broadcast({ type: 'stats', stats: this.stats() });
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
    // Same for the record: a tab sees `stored` without waiting for the engine.
    void this.openRecord();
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
