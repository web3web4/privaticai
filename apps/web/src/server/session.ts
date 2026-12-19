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
  isAssistMode,
  MODES,
  MODE_ORDER,
  isSpokenLanguage,
  languageOptions,
  isReasoningModel,
  Conversation,
  decodeToWav16kMono,
  OllamaTranscriber,
  OllamaVision,
  isTashkeelEngine,
  listVideoDevices,
  localTashkeelStatus,
  setLogSink,
  WebcamSource,
  type AssistMode,
  type ConversationSettings,
  type Description,
  type Frame,
  type LanguageOption,
  type OllamaConfig,
  type SpokenLanguage,
  type FrameSource,
  type LogRecord,
  type TashkeelEngine,
} from '@web3web4/privatic-core';
import type {
  ConversationTurn,
  ModelInfo,
} from '@web3web4/privatic-core/types';
import {
  DEFAULT_LIST_LIMIT,
  defaultHistoryPath,
  forwardAnalyses,
  openHistory,
  type AnalysisForwarder,
  type HistoryEntry,
  type HistoryQuery,
  type HistoryStore,
  type TurnQuery,
} from '@web3web4/privatic-history';
import {
  defaultSettingsPath,
  openSettings,
  settingsEnabled,
  settingsPath,
  storedBool,
  type SettingsKey,
  type SettingsStore,
  type StoredSettings,
} from '@web3web4/privatic-settings';
import { protectToken } from './connection';
import { RefusedError } from './errors';
import { getHealth } from './health';
import {
  WEB_SOURCE_KINDS,
  readSettings,
  resolveDevice,
  type WebSettings,
  type WebSourceKind,
} from './settings';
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
    if (webp)
      onFrame({ seq: frame.seq, capturedAt: frame.capturedAt, jpeg: webp });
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
  /** Whether Arabic answers are vowelled before speech. */
  tashkeel: boolean;
  /** Text model the Arabic tashkeel pass asks. */
  tashkeelModel: string;
  /** Which engine is tried first when Arabic is vowelled. */
  tashkeelEngine: TashkeelEngine;
  /** Rows the record keeps. */
  historyLimit: number;
  /**
   * `Authorization` header for `ollamaUrl`, or `''`. It lives here and in
   * `visionCfg` only: it is never part of `stats()`, `runtime()`, `state()` or
   * `sources()`, so no event, DTO or page can carry it out of the process.
   */
  authorization: string;
  dedup: boolean;
  recording: boolean;
  /** The conversation page's switch: off means no microphone. */
  talkOn: boolean;
  /** Language of the person who opened the page. */
  talkMy: SpokenLanguage;
  /** Language of the other person. */
  talkTheir: SpokenLanguage;
  /** Model that turns the microphone into words. */
  talkSpeechModel: string;
  /** Model that writes the sentence in the other language. */
  talkTextModel: string;
  /** Whether the other person's sentence is read aloud. */
  talkSpeakTheirs: boolean;
}

/** Vision settings the host owns. The timeout and sampling match the CLI defaults. */
const VISION_TIMEOUT_MS = 25_000;
const THINKING_RESERVE_TOKENS = 512;

/**
 * How long one model call of a spoken conversation is given. A turn is a short
 * sentence through two or three models, and a person waiting for an answer is
 * waiting to hear a sentence, not a frame.
 */
const TALK_TIMEOUT_MS = 20_000;

/**
 * What one press of Talk produced. The sentences themselves reach every page as
 * a `turn` event; this only says whether one happened, and what to say when it
 * did not, so a page never reports an exchange that never took place.
 */
export type TalkResult =
  | { state: 'turn'; turn: ConversationTurn }
  | { state: 'silent' }
  | { state: 'refused'; reason: string }
  | { state: 'busy' }
  | { state: 'failed'; reason: string };

/** The vision request settings the host owns; recomputed whenever the model changes. */
function visionConfig(live: LiveConfig): OllamaConfig {
  return {
    baseUrl: live.ollamaUrl,
    authorization: live.authorization || undefined,
    model: live.model,
    timeoutMs: VISION_TIMEOUT_MS,
    temperature: 0.2,
    numPredict: 64,
    // A `-thinking` model is given room to think and is then cut off before
    // the answer begins.
    thinkingReserve: isReasoningModel(live.model)
      ? THINKING_RESERVE_TOKENS
      : undefined,
    thinkingBudget: 0,
    keepAlive: '5m',
  };
}

/** The live configuration a first start uses: the environment, and nothing else. */
function envLive(s: WebSettings): LiveConfig {
  return {
    sourceKind: s.sourceKind,
    device: s.device,
    intervalSec: s.intervalSec,
    hazardCheckEvery: s.hazardCheckEvery,
    ollamaUrl: s.ollamaUrl,
    model: s.model,
    tashkeel: s.tashkeel,
    tashkeelModel: s.tashkeelModel,
    tashkeelEngine: s.tashkeelEngine,
    historyLimit: s.historyLimit,
    authorization: s.authorization,
    dedup: true,
    recording: s.record,
    // Never from the environment: a microphone opens when a person presses the
    // switch on the page, and only the remembered choice brings it back on.
    talkOn: false,
    talkMy: s.talkMy,
    talkTheir: s.talkTheir,
    talkSpeechModel: s.talkSpeechModel,
    talkTextModel: s.talkTextModel,
    talkSpeakTheirs: s.talkSpeakTheirs,
  };
}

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
  /** Remembered settings; null when the store is off or would not open. */
  private settingsStore: SettingsStore | null = null;
  private settingsOpening: Promise<SettingsStore | null> | null = null;
  private settingsLoaded = false;
  /** Set by `close()`; the file stays closed so a late command cannot reopen it. */
  private settingsClosed = false;
  /** The last write, so shutdown waits for it instead of closing mid-write. */
  private settingsWrite: Promise<void> = Promise.resolve();

  /** Built the first time a turn is asked for, then reused until a setting changes. */
  private conversation: Conversation | null = null;
  /** What the conversation was built with, so a change rebuilds it. */
  private conversationKey = '';
  /** A turn in flight. A second press is refused rather than queued. */
  private turnBusy = false;
  /** The newest exchange, for a page that opens in the middle of a conversation. */
  private lastTurn: ConversationTurn | null = null;
  /** Turns and quiet presses this process has answered, for the press to compare against. */
  private talkEvents = { turns: 0, silent: 0 };
  /** Why the newest turn did not reach the page, in one line. */
  private lastTalkError = '';
  /** The ffmpeg binary, found once, for a recording the browser did not encode right. */
  private ffmpeg: string | null | undefined;

  constructor() {
    this.initialLanguage = this.settings.language || 'en';
    this.live = envLive(this.settings);
    this.visionCfg = visionConfig(this.live);
    this.mode = this.settings.mode;
    this.question = this.settings.question;
    this.speak = this.settings.speakDefault;
    this.language = this.initialLanguage;
    this.languageChoices = languageOptions(this.live.model);
  }

  /**
   * Restore the environment values, dropping every remembered choice.
   *
   * The constructor derives the same values from the same source, so a reset
   * leaves this run behaving exactly like a first start — the point of the
   * button is that the current run changes too, not only the next one.
   */
  private applyEnvDefaults(): void {
    const s = this.settings;
    Object.assign(this.live, envLive(s));
    this.mode = s.mode;
    this.question = s.question;
    this.speak = s.speakDefault;
    this.language = this.initialLanguage;
    this.languageChoices = languageOptions(s.model);
    this.visionCfg = visionConfig(this.live);
  }

  /** The camera path, honouring an explicit choice and falling back per source. */
  private get device(): string {
    return resolveDevice({
      ...this.settings,
      sourceKind: this.live.sourceKind,
      device: this.live.device,
    });
  }

  /** Rows the record keeps. */
  private get historyLimit(): number {
    return this.live.historyLimit;
  }

  // ---- stored settings ---------------------------------------------------

  /**
   * Open the settings file, once per process.
   *
   * Returns null when the store is switched off (`PRIVATIC_SETTINGS=0`), when
   * the file was pointed elsewhere and disabled (`PRIVATIC_SETTINGS_DB=off`),
   * or when it would not open — a broken settings file costs one warning line
   * and the environment values, never the session. Opening is lazy so that
   * `new WebSession()` cannot touch the home directory.
   */
  private openSettingsStore(): Promise<SettingsStore | null> {
    this.settingsOpening ??= (async () => {
      if (this.settingsClosed) return null;
      if (!settingsEnabled(process.env)) return null;
      const path = settingsPath(process.env);
      if (!path) return null;
      const opened = await openSettings({ path });
      if ('failure' in opened) {
        this.pushLog('warn', `Settings disabled: ${opened.failure.reason}`);
        return null;
      }
      if (this.settingsClosed) {
        await opened.store.close();
        return null;
      }
      this.settingsStore = opened.store;
      return opened.store;
    })();
    return this.settingsOpening;
  }

  /**
   * Let what the file holds replace the environment-derived defaults.
   *
   * A stored value wins because it is something a person chose, while the
   * environment is what the machine had before anyone chose anything. Only
   * values this build can still honour are applied: a mode, source or language
   * that no longer exists is dropped with a line in the log, and the rest of
   * the settings still apply, so a row written by another version cannot stop
   * a start.
   *
   * The file is only read here, never written, which keeps `--once` style smoke
   * runs from creating it.
   *
   * `ready()` is the public door: anything that answers from the live values
   * awaits it first, so a snapshot taken before the engine exists still carries
   * what the file holds, and a command cannot overwrite a stored value it has
   * not read yet.
   */
  async ready(): Promise<void> {
    await this.ensureSettings();
  }

  private async ensureSettings(): Promise<void> {
    if (this.settingsLoaded) return;
    this.settingsLoaded = true;
    const store = await this.openSettingsStore();
    if (!store) return;
    let loaded: { values: StoredSettings; invalid: string[] };
    try {
      loaded = await store.load();
    } catch (err) {
      this.pushLog(
        'warn',
        `settings: could not read ${store.path}: ${this.reason(err)}`,
      );
      return;
    }
    for (const key of loaded.invalid) {
      this.pushLog(
        'warn',
        `settings: the stored ${key} is not a valid value, so it was ignored`,
      );
    }
    this.applyStored(loaded.values);
  }

  /**
   * Copy stored values onto the live configuration.
   *
   * Only values this build can still honour are applied: the store checks the
   * type and the range, but only the host knows which sources and modes exist
   * on this machine, so an unknown one is dropped and the rest still apply. A
   * row written by another version must never stop a start.
   */
  private applyStored(values: StoredSettings): void {
    const live = this.live;
    if (values.sourceKind) {
      const kind = values.sourceKind;
      if (WEB_SOURCE_KINDS.includes(kind as WebSourceKind)) {
        live.sourceKind = kind as WebSourceKind;
      } else {
        this.pushLog(
          'warn',
          `settings: this build has no ${kind} source, so it was ignored`,
        );
      }
    }
    if (values.device !== undefined) live.device = values.device;
    // The host floor is one second; the store allows fractions for the CLI.
    if (values.intervalSec !== undefined) {
      live.intervalSec = Math.max(1, Number(values.intervalSec));
    }
    if (values.hazardCheckEvery !== undefined) {
      live.hazardCheckEvery = Number(values.hazardCheckEvery);
    }
    const dedup = storedBool(values.dedup);
    if (dedup !== undefined) live.dedup = dedup;
    if (values.visionModel) live.model = values.visionModel;
    if (values.ollamaUrl) live.ollamaUrl = values.ollamaUrl;
    const tashkeel = storedBool(values.tashkeel);
    if (tashkeel !== undefined) live.tashkeel = tashkeel;
    if (values.tashkeelModel) live.tashkeelModel = values.tashkeelModel;
    if (isTashkeelEngine(values.tashkeelEngine))
      live.tashkeelEngine = values.tashkeelEngine;
    const recording = storedBool(values.recording);
    if (recording !== undefined) live.recording = recording;
    if (values.historyLimit !== undefined)
      live.historyLimit = Number(values.historyLimit);
    if (values.mode) {
      if (isAssistMode(values.mode)) this.mode = values.mode;
      else
        this.pushLog(
          'warn',
          `settings: there is no ${values.mode} mode, so it was ignored`,
        );
    }
    if (values.question !== undefined) this.question = values.question;
    if (values.language) {
      if (isSpokenLanguage(values.language)) this.language = values.language;
      else
        this.pushLog(
          'warn',
          `settings: this build cannot speak ${values.language}, so it was ignored`,
        );
    }
    const speak = storedBool(values.speak);
    if (speak !== undefined) this.speak = speak;
    // A server that closed the conversation leaves nothing to remember.
    if (this.settings.talk) {
      const talkOn = storedBool(values.talkEnabled);
      if (talkOn !== undefined) live.talkOn = talkOn;
    }
    if (values.talkMyLanguage) {
      if (isSpokenLanguage(values.talkMyLanguage))
        live.talkMy = values.talkMyLanguage;
      else
        this.pushLog(
          'warn',
          `settings: this build cannot speak ${values.talkMyLanguage}, so it was ignored`,
        );
    }
    if (values.talkTheirLanguage) {
      if (isSpokenLanguage(values.talkTheirLanguage))
        live.talkTheir = values.talkTheirLanguage;
      else
        this.pushLog(
          'warn',
          `settings: this build cannot speak ${values.talkTheirLanguage}, so it was ignored`,
        );
    }
    if (values.talkSpeechModel) live.talkSpeechModel = values.talkSpeechModel;
    if (values.talkTextModel) live.talkTextModel = values.talkTextModel;
    const speakTheirs = storedBool(values.talkSpeakTheirs);
    if (speakTheirs !== undefined) live.talkSpeakTheirs = speakTheirs;
    // The stored model may differ from the startup one, and the picker's
    // support flags are derived from it.
    this.languageChoices = languageOptions(live.model);
  }

  /**
   * Remember one setting so the next start behaves the same way.
   *
   * A change that cannot be written still takes effect for this run: the
   * record of the failure is a log line, never a failed command, because the
   * setting already did what the user asked.
   */
  private async persist(key: SettingsKey, value: string): Promise<void> {
    const write = (async () => {
      // A write must not jump ahead of the first read, or the values loaded at
      // `build()` would land on top of what was just chosen.
      await this.ensureSettings();
      const store = await this.openSettingsStore();
      if (!store) return;
      try {
        await store.set(key, value);
      } catch (err) {
        this.pushLog('warn', `settings: ${this.reason(err)}`);
      }
    })();
    this.settingsWrite = write;
    await write;
  }

  private persistBool(key: SettingsKey, value: boolean): Promise<void> {
    return this.persist(key, value ? '1' : '0');
  }

  /**
   * Forget every remembered setting and hand this run back to the environment.
   *
   * The live values are re-derived from the startup snapshot, so the button
   * does what it says: after it, this run and the next one behave as if nothing
   * had ever been chosen on the page.
   */
  async resetSettings(): Promise<void> {
    const store = await this.openSettingsStore();
    if (!store)
      throw new RefusedError(
        'the settings file is not in use, so there is nothing to reset',
      );
    await this.settingsWrite.catch(() => undefined);
    await store.clear();
    this.applyEnvDefaults();
    this.broadcast({ type: 'stats', stats: this.stats() });
    this.broadcast({ type: 'mode', mode: this.mode, question: this.question });
    this.broadcast({ type: 'language', language: this.language });
  }

  private reason(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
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
    await this.ensureSettings();
    this.visionCfg = visionConfig(this.live);

    this.source = await this.openSourceOrDemo(
      this.live.sourceKind,
      this.device,
    );
    const source = this.source;

    await this.openRecord();

    const engine = new Engine(source, new OllamaVision(this.visionCfg), {
      mode: this.mode,
      analyzeIntervalSec: this.live.intervalSec,
      question: this.question,
      language: this.language,
      hazardCheckEvery: this.live.hazardCheckEvery,
      tashkeel: this.live.tashkeel,
      tashkeelModel: this.live.tashkeelModel,
      tashkeelEngine: this.live.tashkeelEngine,
      frameSink: makeThumbnailSink((frame) => {
        this.latest = frame;
        this.broadcast({ type: 'frame', seq: frame.seq });
      }),
    });
    engine.setDedupEnabled(this.live.dedup);

    // Every analysis is recorded. The store must never block or fail the
    // assistive loop, so the shared forwarder writes in the background and
    // reports the first failure only.
    if (this.history) this.attachRecorder();
    this.relay(engine);

    this.engine = engine;

    engine.start();
    this.running = true;
    log.info(`engine started on ${source.id}`);
    await this.refreshStored();
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * The whole contract between the engine and an open page: one handler per
   * engine event, and the counters travel with every outcome that can change
   * them. An engine event that is not relayed here is invisible to every
   * browser, and counters that are never re-sent read as an engine that
   * stopped — a deduped analysis speaks nothing, so its `analysis` event is
   * the only thing that moves the status line.
   */
  relay(engine: Engine): void {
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
    engine.on('discarded', (info) => {
      this.broadcast({ type: 'discarded', discarded: info });
    });
    engine.on('error', (err, frameSeq) => {
      this.broadcast({
        type: 'log',
        level: 'error',
        text: `frame ${frameSeq}: ${err.message}`,
      });
      this.broadcast({ type: 'stats', stats: this.stats() });
    });
    engine.on('vision-unsupported', (model) => {
      this.broadcast({
        type: 'log',
        level: 'error',
        text: `Model "${model}" cannot read images. Run: ollama pull qwen3-vl:2b-instruct`,
      });
    });

    engine.on('analysis', (record) => {
      this.forwardAll?.(record);
      if (this.history) {
        this.refreshStored();
      } else {
        this.broadcast({ type: 'stats', stats: this.stats() });
      }
    });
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
  private async openSource(
    kind: WebSourceKind,
    device: string,
  ): Promise<FrameSource> {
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
      const why = source.lastErrorMessage
        ? ` Last error: ${source.lastErrorMessage}`
        : '';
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
  private async openSourceOrDemo(
    kind: WebSourceKind,
    device: string,
  ): Promise<FrameSource> {
    if (kind === 'demo') return this.openSource('demo', device);
    try {
      return await this.openSource(kind, device);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn(`${kind} source failed: ${message}`);
      this.pushLog(
        'warn',
        `${kind} source failed: ${message} Showing demo frames instead.`,
      );
      return this.openSource('demo', device);
    }
  }

  private async openHistoryStore(): Promise<HistoryStore | null> {
    const path = this.settings.historyDb || defaultHistoryPath();
    const opened = await openHistory({
      path,
      maxRows: this.historyLimit,
      encodeDisplay: (jpeg) => encodeWebp(jpeg, DISPLAY_WIDTH, DISPLAY_QUALITY),
    });
    if ('failure' in opened) {
      log.warn(
        `recording is on but the store stayed closed: ${opened.failure.reason}`,
      );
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
      const text = record.args
        .map((a) => (a instanceof Error ? a.message : String(a)))
        .join(' ');
      const line = `[${record.ns}] ${text}`;
      if (record.level === 'error') console.error(line);
      else if (record.level === 'warn') console.warn(line);
      else console.log(line);
      if (record.level === 'warn' || record.level === 'error') {
        this.pushLog(record.level, text);
      }
    });
  }

  /** Release the camera, the timer, and both database files. Safe to call repeatedly. */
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
    const settingsStore = this.settingsStore;
    this.settingsStore = null;
    this.settingsOpening = null;
    this.settingsClosed = true;
    if (settingsStore) {
      // A write still in flight would otherwise land on a closed database.
      await this.settingsWrite.catch(() => undefined);
      settingsStore.close();
    }
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  // ---- state -------------------------------------------------------------

  stats(): StatsDto {
    const s = this.engine?.stats;
    return {
      running: this.running && Boolean(this.engine),
      source:
        this.source?.id ?? `${this.settings.sourceKind} ${SOURCE_PENDING}`,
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
      tashkeelModel: this.live.tashkeelModel,
      tashkeelEngine: this.live.tashkeelEngine,
      tashkeelLocal: localTashkeelStatus(),
      ollamaUrl: this.live.ollamaUrl,
      hazardCheckEvery: this.live.hazardCheckEvery,
      dedup: this.live.dedup,
      recording: this.live.recording,
      tashkeel: this.live.tashkeel,
      historyLimit: this.live.historyLimit,
      speak: this.speak,
      talk: {
        allowed: this.settings.talk,
        on: this.live.talkOn,
        my: this.live.talkMy,
        their: this.live.talkTheir,
        speechModel: this.live.talkSpeechModel,
        textModel: this.live.talkTextModel,
        speakTheirs: this.live.talkSpeakTheirs,
      },
      settingsFile: this.settingsRemembered ? this.settingsPath() : null,
    };
  }

  /** Where remembered settings live, or null when they are switched off. */
  private get settingsRemembered(): boolean {
    return settingsEnabled(process.env) && settingsPath(process.env) !== null;
  }

  private settingsPath(): string {
    return settingsPath(process.env) ?? defaultSettingsPath();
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
    await this.ready();
    const runtime = this.runtime();
    const [devices, models] = await Promise.all([
      this.listDevices(),
      this.listModels(),
    ]);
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

  private async listDevices(): Promise<{
    devices: DeviceDto[];
    error: string | null;
  }> {
    try {
      const bin = await findFfmpeg();
      const devices = await listVideoDevices(bin);
      return {
        devices: devices.map((d) => ({ index: d.index, name: d.name })),
        error: null,
      };
    } catch (err) {
      return {
        devices: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async listModels(): Promise<{
    models: ModelInfo[];
    error: string | null;
  }> {
    try {
      return {
        models: await new OllamaVision(this.visionCfg).listModels(),
        error: null,
      };
    } catch (err) {
      return {
        models: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  latestFrame(): FrameJpeg | null {
    return this.latest;
  }

  // ---- a spoken conversation ---------------------------------------------

  /**
   * One thing one person said, answered in the other language.
   *
   * Everything a turn does to the rest of the system happens here: the `turn`
   * event to every tab, the row in the record, and the flag that keeps two
   * recordings from being read at the same time. What comes back says only
   * whether a turn happened, because the sentences travel as an event and a page
   * must never hear the same exchange twice.
   */
  async talkTurn(input: {
    audio?: Buffer;
    text?: string;
  }): Promise<TalkResult> {
    if (this.turnBusy) return { state: 'busy' };
    const conversation = this.conversationFor();
    if (!conversation) {
      return {
        state: 'refused',
        reason: this.talkRefusal() ?? 'the conversation is off',
      };
    }

    // The browser records Opus or AAC; the speech model is measured on 16 kHz
    // mono PCM, and a recording that is already that shape needs no helper.
    let audio: Buffer | undefined;
    if (input.audio) {
      const ffmpeg = await this.ffmpegPath();
      if (!ffmpeg) {
        return {
          state: 'refused',
          reason: 'this machine has no ffmpeg to read a recording with',
        };
      }
      try {
        audio = (await decodeToWav16kMono(input.audio, ffmpeg)).wav;
      } catch (err) {
        return {
          state: 'refused',
          reason: `that recording could not be read (${this.reason(err)})`,
        };
      }
    }

    this.turnBusy = true;
    const before = { ...this.talkEvents };
    this.lastTalkError = '';
    try {
      await conversation.say({ audio, text: input.text });
    } finally {
      this.turnBusy = false;
    }

    if (this.talkEvents.turns > before.turns && this.lastTurn) {
      return { state: 'turn', turn: this.lastTurn };
    }
    if (this.talkEvents.silent > before.silent) return { state: 'silent' };
    return {
      state: 'failed',
      reason: this.lastTalkError || 'the models did not answer',
    };
  }

  /** The newest exchange, or null before the first. A late page starts from this. */
  get lastTalkTurn(): ConversationTurn | null {
    return this.lastTurn;
  }

  /**
   * The conversation as the pages show it: the two languages, the two models,
   * and whether a microphone may be opened at all. It is the `talk` block of
   * `stats.runtime`, which is where every page reads live values from.
   */
  /**
   * Newest stored turns, newest first, with how many the file holds. Null when
   * nothing is being kept: that is not an empty conversation, and a page that
   * showed an empty list would say nobody said anything.
   */
  async listTurns(
    query: TurnQuery,
  ): Promise<{ turns: ConversationTurn[]; total: number } | null> {
    const store = await this.openRecord();
    if (!store) return null;
    const { rows, total } = store.listTurns(query);
    return { turns: rows, total };
  }

  /**
   * Switch the conversation on or off.
   *
   * Off is where every page starts, because nothing here may open a microphone
   * on its own: the switch is a thing a person presses, and the file remembers
   * it like any other choice. A server started with `PRIVATIC_TALK=0` has
   * nothing to switch.
   */
  async setTalk(on: boolean): Promise<void> {
    if (!this.settings.talk) {
      throw new RefusedError(
        'the conversation is switched off on this server (PRIVATIC_TALK=0)',
      );
    }
    if (on === this.live.talkOn) return;
    this.live.talkOn = on;
    await this.persistBool('talkEnabled', on);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** The two languages, kept as the pair they are. */
  async setTalkPair(my: SpokenLanguage, their: SpokenLanguage): Promise<void> {
    if (my === their)
      throw new RefusedError('a conversation needs two different languages');
    if (my === this.live.talkMy && their === this.live.talkTheir) return;
    this.live.talkMy = my;
    this.live.talkTheir = their;
    await Promise.all([
      this.persist('talkMyLanguage', my),
      this.persist('talkTheirLanguage', their),
    ]);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** The model that hears the microphone and the model that writes the answer. */
  async setTalkModels(speechModel: string, textModel: string): Promise<void> {
    const speech = speechModel.trim();
    const text = textModel.trim();
    if (!speech || !text)
      throw new RefusedError('a conversation needs a model for each half');
    if (
      speech === this.live.talkSpeechModel &&
      text === this.live.talkTextModel
    )
      return;
    this.live.talkSpeechModel = speech;
    this.live.talkTextModel = text;
    await Promise.all([
      this.persist('talkSpeechModel', speech),
      this.persist('talkTextModel', text),
    ]);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** Whether the other person's sentence is read aloud as well as shown. */
  async setTalkSpeakTheirs(on: boolean): Promise<void> {
    if (on === this.live.talkSpeakTheirs) return;
    this.live.talkSpeakTheirs = on;
    await this.persistBool('talkSpeakTheirs', on);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Forget the conversation and nothing else. The frames the camera analysed
   * stay in the record: erasing what two people said is not a request to lose
   * what the camera saw.
   */
  async clearTurns(): Promise<{ count: number }> {
    const store = await this.openRecord();
    if (!store)
      throw new RefusedError('recording is off, so there is nothing to erase');
    const erased = store.clearTurns();
    if (!erased.ok)
      throw new Error(erased.error ?? 'the turns could not be erased');
    return { count: erased.removed };
  }

  /** Why no turn can be taken right now, in the words a page shows, or null. */
  private talkRefusal(): string | null {
    if (!this.settings.talk)
      return 'the conversation is switched off on this server';
    if (!this.live.talkOn)
      return 'the conversation is switched off on this page';
    if (this.live.talkMy === this.live.talkTheir) {
      return 'both languages are the same — choose two different ones';
    }
    return null;
  }

  /**
   * The conversation for the settings in force, built the first time a turn asks
   * for one.
   *
   * Another pair of languages or another model is another conversation: the pair
   * is what every answer is checked against, so a turn must not be answered by a
   * model the page stopped naming.
   */
  private conversationFor(): Conversation | null {
    if (this.talkRefusal()) return null;
    const settings: ConversationSettings = {
      languages: [this.live.talkMy, this.live.talkTheir],
      transcribeModel: this.live.talkSpeechModel,
      translateModel: this.live.talkTextModel,
      tashkeelModel: this.live.tashkeelModel,
      tashkeelEngine: this.live.tashkeelEngine,
      timeoutMs: TALK_TIMEOUT_MS,
    };
    const key = JSON.stringify(settings);
    if (this.conversation && this.conversationKey === key)
      return this.conversation;

    const conversation = new Conversation({
      speech: new OllamaTranscriber({
        baseUrl: this.visionCfg.baseUrl,
        model: settings.transcribeModel,
        timeoutMs: settings.timeoutMs,
        authorization: this.visionCfg.authorization,
      }),
      text: new OllamaVision(this.visionCfg),
      settings,
    });
    conversation.on('turn', (turn) => {
      this.lastTurn = turn;
      this.talkEvents.turns += 1;
      this.broadcast({ type: 'turn', turn });
      void this.recordTurn(turn);
    });
    conversation.on('silent', (info) => {
      this.talkEvents.silent += 1;
      this.pushLog('info', `heard no words (${info.seq})`);
    });
    conversation.on('error', (err, ctx) => {
      this.lastTalkError = `${ctx.stage} failed (${err.message})`;
      this.pushLog('warn', this.lastTalkError);
    });
    conversation.on('status', (message) => this.pushLog('info', message));
    this.conversation = conversation;
    this.conversationKey = key;
    return conversation;
  }

  /**
   * One turn into the record. What a person said belongs in the same file as
   * what the camera saw, in its own table; a row that will not write costs one
   * warning line and never a lost sentence, because the page already has it.
   */
  private async recordTurn(turn: ConversationTurn): Promise<void> {
    if (!this.live.recording) return;
    const store = await this.openRecord();
    if (!store) return;
    try {
      store.recordTurn(turn);
    } catch (err) {
      this.pushLog('warn', `turn not stored (${this.reason(err)})`);
    }
  }

  /** The ffmpeg binary, or null when there is none. Found once per process. */
  private async ffmpegPath(): Promise<string | null> {
    if (this.ffmpeg === undefined) {
      // A machine without ffmpeg loses the microphone and keeps the keyboard, so
      // this is an answer for one turn, never a failed start.
      this.ffmpeg = await findFfmpeg()
        .then((bin) => bin.ffmpeg)
        .catch(() => null);
    }
    return this.ffmpeg;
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
    const [rows, total] = await Promise.all([
      store.list(query),
      store.total(query),
    ]);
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
  async historyImage(
    id: number,
  ): Promise<{ body: Buffer; mime: string } | null> {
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
      },
      languages: this.languageChoices,
      mode: this.mode,
      question: this.question,
      language: this.language,
      speak: this.speak,
      stats: this.stats(),
      caption: this.caption,
      frameSeq: this.latest?.seq ?? null,
      // The same reason the SSE stream opens with a caption: a tab that opens
      // mid-conversation must not show an empty Live.
      lastTurn: this.lastTalkTurn,
      modes: this.modeList(),
    };
  }

  // ---- commands ----------------------------------------------------------

  async setMode(mode: AssistMode, question?: string): Promise<void> {
    const engine = await this.ensure();
    if (question !== undefined && question.trim()) {
      this.question = question.trim();
      engine.setQuestion(this.question);
      await this.persist('question', this.question);
    }
    this.mode = mode;
    engine.setMode(mode);
    await this.persist('mode', mode);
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
    await this.persist('language', language);
    this.broadcast({ type: 'language', language });
  }

  async setQuestion(question: string): Promise<void> {
    const engine = await this.ensure();
    this.question = question.trim();
    engine.setQuestion(this.question);
    await this.persist('question', this.question);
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
      tashkeelEngine: this.live.tashkeelEngine,
      // The page can change the model that hears a sentence, so a re-check has to
      // report on the one in use, not the one the process started with.
      talkSpeechModel: this.live.talkSpeechModel,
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
      await Promise.all([
        this.persist('sourceKind', kind),
        this.persist('device', this.live.device),
      ]);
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
    await Promise.all([
      this.persist('sourceKind', kind),
      this.persist('device', this.live.device),
    ]);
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
    await this.persist('intervalSec', String(sec));
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** Frames between hazard checks; 0 turns the extra pass off. */
  async setHazardCheckEvery(every: number): Promise<void> {
    this.live.hazardCheckEvery = every;
    const engine = await this.ensure();
    engine.setHazardCheckEvery(every);
    await this.persist('hazardCheckEvery', String(every));
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** Repeat suppression, the CLI's `--no-dedup` as a switch. */
  async setDedup(on: boolean): Promise<void> {
    this.live.dedup = on;
    const engine = await this.ensure();
    engine.setDedupEnabled(on);
    await this.persistBool('dedup', on);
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
    this.visionCfg = visionConfig(this.live);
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
    await this.persist('visionModel', this.live.model);
    await this.applyVision();
  }

  /** Text model for the Arabic vowelling pass; the next Arabic sentence uses it. */
  async setTashkeelModel(model: string): Promise<void> {
    this.live.tashkeelModel = model.trim();
    const engine = await this.ensure();
    engine.setTashkeelModel(this.live.tashkeelModel);
    await this.persist('tashkeelModel', this.live.tashkeelModel);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Which engine is tried first when Arabic is vowelled. The other one stays
   * as the fallback, so choosing the local model on a machine that has not
   * installed it changes nothing except the note the page shows.
   */
  async setTashkeelEngine(engine: TashkeelEngine): Promise<void> {
    if (engine === this.live.tashkeelEngine) return;
    this.live.tashkeelEngine = engine;
    const running = await this.ensure();
    running.setTashkeelEngine(engine);
    await this.persist('tashkeelEngine', engine);
    // The Environment panel says which voweller a sentence would use.
    await this.refreshHealth(true);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Vowel Arabic replies or let them through as the vision model wrote them.
   * Turning the pass off also stops the extra model call.
   */
  async setTashkeel(on: boolean): Promise<void> {
    if (on === this.live.tashkeel) return;
    this.live.tashkeel = on;
    const engine = await this.ensure();
    engine.setTashkeel(on);
    await this.persistBool('tashkeel', on);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Whether a new sentence is read out when the page has no voice of its own.
   *
   * A browser that already picked speech settings in the HUD keeps them; this
   * value is what a new tab, or a browser with nothing stored, starts from.
   */
  async setSpeak(on: boolean): Promise<void> {
    if (on === this.speak) return;
    this.speak = on;
    await this.persistBool('speak', on);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Change how many analyses the record keeps.
   *
   * The limit is fixed when the database is opened, so the file is reopened
   * with the new one and the oldest rows beyond it are dropped at that point.
   */
  async setHistoryLimit(rows: number): Promise<void> {
    const limit = Math.max(1, Math.round(rows));
    if (limit === this.live.historyLimit) return;
    this.live.historyLimit = limit;
    await this.persist('historyLimit', String(limit));
    if (this.history) {
      await this.closeRecord();
      const store = await this.openRecord();
      if (store) this.attachRecorder();
    }
    await this.refreshStored();
    this.broadcast({ type: 'stats', stats: this.stats() });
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
    // The address is a preference and is remembered; the credential never is.
    await this.persist('ollamaUrl', nextUrl);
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
    await this.persistBool('recording', on);
    if (!on) {
      await this.closeRecord();
      this.broadcast({ type: 'stats', stats: this.stats() });
      return;
    }
    const store = await this.openRecord();
    if (store) this.attachRecorder();
    await this.refreshStored();
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Point the record writer at the open file.
   *
   * `relay()` subscribes to `analysis` exactly once, for the life of the engine,
   * and calls whatever forwarder is standing at that moment. So a file opened
   * later — recording switched on, or the limit changed — only needs a
   * forwarder, never a second subscription: a second one writes every frame
   * twice into the same file.
   */
  private attachRecorder(): void {
    const store = this.history;
    if (!store) return;
    this.forwardAll = forwardAnalyses(store, (message) =>
      this.pushLog('warn', message),
    );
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
    await (forwarder ? forwarder.flush() : this.storeRefresh).catch(
      () => undefined,
    );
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
    if (!store)
      throw new RefusedError('recording is off, so there is nothing to clear');
    await store.clear();
    await this.refreshStored();
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * Kick off the first environment check in the background.
   *
   * Without this the Diagnostics page says "Not checked yet" until you press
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
