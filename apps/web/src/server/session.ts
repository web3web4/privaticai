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
  isVarietyId,
  languageOptions,
  isReasoningModel,
  Conversation,
  ContinuousSession,
  VARIETY_ORDER,
  varietyById,
  decodeToWav16kMono,
  speechDurationSeconds,
  selectTashkeelEngine,
  closeTashkeelEngines,
  type OllamaTranscriberConfig,
  OllamaVision,
  parseTashkeelSelection,
  formatTashkeelSelection,
  listVideoDevices,
  tashkeelStatuses,
  setLogSink,
  MAX_TURN_MODELS,
  REWRITE_SYSTEM_DEFAULT,
  TRANSLATE_STAGES,
  TRANSLATE_SYSTEM_DEFAULT,
  turnModelCount,
  WebcamSource,
  type AssistMode,
  type ConversationSettings,
  type Description,
  type SessionSettings,
  type Frame,
  type LanguageOption,
  type OllamaConfig,
  type SpokenLanguage,
  type FrameSource,
  type LogRecord,
  type SessionChannel,
  type TashkeelSelection,
  type VarietyId,
} from '@web3web4/privatic-core';
import { ModelDownloads } from './downloads';
import { installedModel, MODEL_FACTS } from './model-catalog';
import {
  installedSpeechModels,
  HostTranscriber,
  onSpeechEngine,
  SpeechEngine,
  speechInstallCommand,
} from './speech-engine';
import type {
  CaptionRecord,
  ConversationTurn,
  LoadedModel,
  ModelInfo,
  SegmentInfo,
  SessionGap,
  StepTiming,
} from '@web3web4/privatic-core/types';
import {
  DEFAULT_LIST_LIMIT,
  defaultHistoryPath,
  forwardAnalyses,
  forwardCaptions,
  openHistory,
  type AnalysisForwarder,
  type CaptionQuery,
  type CaptionWriter,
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
import { ConferenceAudio, defaultConferenceAudioDir } from './conference-audio';
import { protectToken } from './connection';
import { RefusedError } from './errors';
import { getHealth } from './health';
import {
  WEB_SOURCE_KINDS,
  channelsForRoom,
  parseChannel,
  parseConferenceChannels,
  readSettings,
  resolveDevice,
  serializeChannels,
  type WebSettings,
  type WebSourceKind,
} from './settings';
import { MAX_CONFERENCE_CHANNELS, SOURCE_PENDING } from '../shared/protocol';
import type {
  CaptionDto,
  CaptionPageDto,
  DeviceDto,
  HealthDto,
  HistoryDetailDto,
  HistoryEntryDto,
  HistoryPageDto,
  ModeDto,
  PromptDto,
  PromptKind,
  RuntimeDto,
  ServerEvent,
  SessionRuntimeDto,
  SilentDto,
  SourcesDto,
  StatsDto,
  StateDto,
  VarietyDto,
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
    steps: d.steps,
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
  tashkeelSelection: TashkeelSelection;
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
  /**
   * Model that names the language of a spoken sentence. Empty means the model
   * that answers also names it.
   */
  talkLanguageModel: string;
  /** Whether the other person's sentence is read aloud. */
  talkSpeakTheirs: boolean;
  /**
   * Rules for an answer, in place of the ones this build ships with. Empty means
   * the built-in. A conference session answers with the same rules, which is why
   * this lives beside the conversation's values but is not switched off with them.
   * The settings file is the only place it is stored, so the environment never
   * seeds it and a start begins empty.
   */
  translatePrompt: string;
  /**
   * The variety of Arabic spoken in the room, or the language the room speaks.
   * A dialect here is what the transcription is asked for, not a rewrite of every
   * caption: the room's own words keep the dialect, and its standard form is a
   * channel of its own.
   */
  conferenceVariety: VarietyId;
  /** The channels a listener can open, in the order the page lists them. */
  conferenceChannels: SessionChannel[];
  /** Model that turns the room into words during a conference; empty means the conversation's. */
  conferenceSpeechModel: string;
  /** Model that rewrites or translates one segment; empty means the conversation's. */
  conferenceTextModel: string;
  /**
   * Whether a browser that has chosen nothing of its own speaks the captions of
   * the channel it opened. A default only, exactly like `speak`: the browser's
   * own stored choice wins.
   */
  conferenceSpeak: boolean;
  /**
   * Rules for the dialect rewrite, in place of the ones this build ships with.
   * Empty means the built-in, and, like the translation rules, it is stored in
   * the settings file alone.
   */
  rewritePrompt: string;
  /** Names and terms of the talk, given to the translator. */
  conferenceGlossary: string;
  /** Whether the audio and text of a conference are kept. */
  conferenceKeepAudio: boolean;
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
 * What one model call of a conference is given.
 *
 * Longer than a turn's budget on purpose. A turn is one short sentence asked for
 * by a press; a session's segment is up to two minutes of a room, and the same
 * call answers every channel of it. There is nobody waiting on a deadline for a
 * caption the way there is for a spoken answer — a segment that runs long only
 * makes the captions behind it late, and those are bounded by the backlog, not by
 * this number.
 */
const SESSION_STAGE_TIMEOUT_MS = 45_000;

/** Captions of one segment kept for a page that subscribes late: one per channel. */
const MAX_SEGMENT_CAPTIONS = MAX_CONFERENCE_CHANNELS;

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

/** What one spoken question produced. */
export type QuestionResult =
  | { state: 'question'; question: string }
  | { state: 'silent' }
  | { state: 'refused'; reason: string }
  | { state: 'busy' }
  | { state: 'failed'; reason: string };

/**
 * Longer text than this is not one spoken question: a recording is capped at a
 * few seconds, so it is a model writing on, and it must not be read back.
 */
const MAX_QUESTION_CHARS = 300;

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
    tashkeelSelection: s.tashkeelSelection,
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
    talkLanguageModel: s.talkLanguageModel,
    talkSpeakTheirs: s.talkSpeakTheirs,
    // Not from the environment: both rules are stored in the settings file alone
    // and are edited in the page, so a first start uses the rules this build
    // ships with until someone changes them.
    translatePrompt: '',
    rewritePrompt: '',
    conferenceGlossary: '',
    conferenceKeepAudio: s.conferenceKeepAudio,
    conferenceVariety: s.conferenceVariety,
    conferenceChannels: s.conferenceChannels,
    conferenceSpeechModel: s.conferenceSpeechModel,
    conferenceTextModel: s.conferenceTextModel,
    // Whether to hear a caption is a thing each browser decides for itself, so
    // there is no variable for it. This is only where a browser that has chosen
    // nothing of its own starts, and it starts from the machine's speech default.
    conferenceSpeak: s.speakDefault,
  };
}

/**
 * One prompt as the browser sees it: the built-in, what is in force, and whether
 * that is an edit. The label and the page names live here so the words come from
 * the server that knows which rules exist and which pages answer by them.
 */
const PROMPT_INFO: Record<
  PromptKind,
  { label: string; pages: string[]; builtIn: string }
> = {
  translate: {
    label: 'Rules for an answer in the other language',
    pages: ['Setup', 'Talk', 'Conference'],
    builtIn: TRANSLATE_SYSTEM_DEFAULT,
  },
  rewrite: {
    label: 'Rules for turning a dialect into its standard form',
    pages: ['Conference'],
    builtIn: REWRITE_SYSTEM_DEFAULT,
  },
  glossary: {
    label: 'Names and terms of this talk',
    pages: ['Conference'],
    builtIn: '',
  },
};

function promptDto(kind: PromptKind, saved: string): PromptDto {
  const info = PROMPT_INFO[kind];
  const edited = saved.trim().length > 0;
  return {
    kind,
    label: info.label,
    pages: info.pages,
    builtIn: info.builtIn,
    value: edited ? saved : info.builtIn,
    edited,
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
  private readonly speechEngine = new SpeechEngine(() =>
    this.broadcast({ type: 'stats', stats: this.stats() }),
  );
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
  private questionBusy = false;
  /** Whether the latest analysis failed, for the spoken status. */
  private modelFault = false;
  /** The newest exchange, for a page that opens in the middle of a conversation. */
  private lastTurn: ConversationTurn | null = null;
  /** Turns and quiet presses this process has answered, for the press to compare against. */
  private talkEvents = { turns: 0, silent: 0 };
  /** Why the newest turn did not reach the page, in one line. */
  private lastTalkError = '';

  /** The conference, built the first time one is asked for, then reused. */
  private session: ContinuousSession | null = null;
  /** The room variety the session was built for, so another room rebuilds it. */
  private sessionKey = '';
  /**
   * The session's speech client and the server it was built for, kept so a model
   * can change while the room is read.
   */
  private sessionEars: {
    transcriber: HostTranscriber;
    server: OllamaConfig;
  } | null = null;
  private readonly downloads = new ModelDownloads({
    changed: () => this.broadcast({ type: 'stats', stats: this.stats() }),
    done: (model) => {
      this.pushLog('info', `model ${model} downloaded`);
      this.broadcast({ type: 'stats', stats: this.stats() });
      void this.refreshHealth(true).catch(() => undefined);
    },
    failed: (model, reason) => {
      this.pushLog('warn', `download of ${model} failed: ${reason}`);
      this.broadcast({ type: 'stats', stats: this.stats() });
    },
  });
  /**
   * Captions of the newest segment, kept so a listener who opens their page in
   * the middle of a talk reads the sentence the room is on instead of a blank
   * panel until the next one lands.
   */
  private sessionCaptions: CaptionRecord[] = [];
  /** Which segment those captions belong to. */
  private sessionSegment = -1;
  /** Where captions go while the record is on; null while it is off. */
  private captionWriter: CaptionWriter | null = null;
  /** Rows of captions in the record, or null while nothing is recorded. */
  private storedCaptions: number | null = null;
  /** Writes the audio and text of a conference, while that is switched on. */
  private readonly conferenceAudio = new ConferenceAudio(
    this.settings.conferenceAudioDir || defaultConferenceAudioDir(),
    (reason) => this.pushLog('warn', `conference audio not kept (${reason})`),
  );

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
    if (values.tashkeelSelection) {
      const selection = parseTashkeelSelection(values.tashkeelSelection);
      if (selection) live.tashkeelSelection = selection;
      else
        this.pushLog(
          'warn',
          'settings: invalid tashkeel selection was ignored',
        );
    }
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
    // Empty is a value here: it means the model that answers also names the
    // language. So a stored row wins even when it is blank.
    if (values.talkLanguageModel !== undefined)
      live.talkLanguageModel = values.talkLanguageModel;
    const speakTheirs = storedBool(values.talkSpeakTheirs);
    if (speakTheirs !== undefined) live.talkSpeakTheirs = speakTheirs;
    // A blank row is a value: it means the built-in rules. A conference answers
    // with the translation rules too, so they apply even on a server that only
    // offers the conference.
    if (values.translatePrompt !== undefined)
      live.translatePrompt = values.translatePrompt;
    // The conference has no stored values unless it is offered at all.
    if (this.settings.conference) {
      if (values.conferenceVariety) {
        if (isVarietyId(values.conferenceVariety)) {
          live.conferenceVariety = values.conferenceVariety;
        } else {
          this.pushLog(
            'warn',
            `settings: there is no ${values.conferenceVariety} variety, so it was ignored`,
          );
        }
      }
      if (values.conferenceChannels) {
        const channels = parseConferenceChannels(values.conferenceChannels);
        if (channels) {
          live.conferenceChannels = channelsForRoom(
            channels,
            live.conferenceVariety,
          );
        } else {
          this.pushLog(
            'warn',
            'settings: none of the stored conference channels names a variety this build knows, so they were ignored',
          );
        }
      }
      // Whether a listener's captions are read aloud belongs to the browser, not
      // to the server: this row is only what a browser with nothing of its own
      // starts from, the same way `speak` is the default for the other pages.
      const speakCaptions = storedBool(values.conferenceSpeak);
      if (speakCaptions !== undefined) live.conferenceSpeak = speakCaptions;
      const keepAudio = storedBool(values.conferenceKeepAudio);
      if (keepAudio !== undefined) live.conferenceKeepAudio = keepAudio;
      // Blank is a value: the room follows the conversation's model.
      if (values.conferenceSpeechModel !== undefined)
        live.conferenceSpeechModel = values.conferenceSpeechModel;
      if (values.conferenceTextModel !== undefined)
        live.conferenceTextModel = values.conferenceTextModel;
    }
    if (values.conferenceGlossary !== undefined)
      live.conferenceGlossary = values.conferenceGlossary;
    // Rewriting the rewrite rules only means anything while a conference runs,
    // but the value is read out of the block above: the row stays in the file
    // when the conference is switched off, so switching it back on must find the
    // rule that was last chosen, not the built-in.
    if (values.rewritePrompt !== undefined)
      live.rewritePrompt = values.rewritePrompt;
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
    this.retuneSession();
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
      tashkeelSelection: this.live.tashkeelSelection,
      frameSink: makeThumbnailSink((frame) => {
        this.latest = frame;
        this.broadcast({ type: 'frame', seq: frame.seq });
      }),
    });
    engine.setDedupEnabled(this.live.dedup);

    // Every analysis is recorded. The store must never block or fail the
    // assistive loop, so the shared forwarder writes in the background and
    // reports the first failure only.
    if (this.history) {
      this.attachRecorder();
      this.attachCaptionWriter();
    }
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
      this.modelFault = record.outcome === 'error';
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
      this.storedCaptions = store.countCaptions();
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
    // A session is a microphone and a queue of model calls; both belong to this
    // process, so shutdown ends it before the record file goes away.
    this.session?.stop();
    this.session = null;
    this.downloads.abortAll();
    this.speechEngine.stop();
    // The conference may be the only thing that loaded the voweller, and its
    // worker threads would hold the process open.
    await closeTashkeelEngines();
    await this.conferenceAudio.settled();
    if (this.source) await this.source.stop();
    // Shutdown is final for this process, so the record stays closed: a late
    // API call must not open the file again through the cached open.
    this.recordClosed = true;
    this.recordOpening = null;
    const store = this.history;
    this.history = null;
    const forwarder = this.forwardAll;
    this.forwardAll = null;
    this.captionWriter = null;
    this.storedCaptions = null;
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
      modelFault: this.modelFault,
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
      tashkeelSelection: this.live.tashkeelSelection,
      tashkeelEngines: tashkeelStatuses(),
      speechEngine: this.speechEngine.status(),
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
        languageModel: this.live.talkLanguageModel,
        modelCap: MAX_TURN_MODELS,
        speakTheirs: this.live.talkSpeakTheirs,
      },
      session: this.sessionRuntime(),
      prompts: this.promptDtos(),
      settingsFile: this.settingsRemembered ? this.settingsPath() : null,
      downloads: this.downloads.list(),
    };
  }

  /**
   * The rules a person may rewrite, each with the built-in it replaces.
   *
   * Only the rules this server can actually use are listed: a rewrite is
   * meaningless where no conference runs, and the edit box would ask for a
   * paragraph that changes nothing.
   */
  private promptDtos(): PromptDto[] {
    const out: PromptDto[] = [];
    if (this.settings.talk || this.settings.conference) {
      out.push(promptDto('translate', this.live.translatePrompt));
    }
    if (this.settings.conference) {
      out.push(promptDto('rewrite', this.live.rewritePrompt));
      out.push(promptDto('glossary', this.live.conferenceGlossary));
    }
    return out;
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
    const [devices, models, loaded, speech] = await Promise.all([
      this.listDevices(),
      this.listModels(),
      this.listLoaded(),
      this.listSpeechModels(),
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
      models: [...models.models, ...speech].map(installedModel),
      modelsError: models.error,
      facts: MODEL_FACTS,
      loaded,
      recordPath: this.historyPath(),
    };
  }

  /** Empty when Ollama cannot be asked: the model list already says why. */
  private async listLoaded(): Promise<LoadedModel[]> {
    try {
      return await new OllamaVision(this.visionCfg).listLoadedModels();
    } catch {
      return [];
    }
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

  private async listSpeechModels(): Promise<ModelInfo[]> {
    try {
      return await installedSpeechModels();
    } catch (err) {
      this.pushLog(
        'warn',
        `could not check the speech models: ${this.reason(err)}`,
      );
      return [];
    }
  }

  /**
   * Loads the speech models as soon as one is chosen, so the first sentence does
   * not wait for them, and frees their memory when none is.
   */
  private syncSpeechEngine(): void {
    const chosen = [
      this.live.talkSpeechModel,
      this.conferenceModels().speech,
    ].some(onSpeechEngine);
    if (!chosen) return this.speechEngine.stop();
    this.speechEngine
      .url()
      .catch((err: unknown) => this.pushLog('warn', this.reason(err)));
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
    /** What the recording waited for before it got here. */
    waits?: StepTiming[];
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
    let audioMs: number | undefined;
    const waits = [...(input.waits ?? [])];
    if (input.audio) {
      const ffmpeg = await this.ffmpegPath();
      if (!ffmpeg) {
        return {
          state: 'refused',
          reason: 'this machine has no ffmpeg to read a recording with',
        };
      }
      try {
        const decoding = performance.now();
        const decoded = await decodeToWav16kMono(input.audio, ffmpeg);
        audio = decoded.wav;
        audioMs = Math.round(speechDurationSeconds(decoded.samples) * 1_000);
        waits.push({
          step: 'decode',
          ms: Math.round(performance.now() - decoding),
        });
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
      await conversation.say({
        audio,
        text: input.text,
        ...(waits.length > 0 ? { waits } : {}),
        ...(audioMs !== undefined ? { audioMs } : {}),
      });
    } finally {
      this.turnBusy = false;
      // A turn that failed after its words were shown must not leave them there.
      if (this.talkEvents.turns === before.turns)
        this.broadcast({ type: 'heard', heard: null });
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

  /**
   * A question spoken about the picture: heard by the speech model of the
   * conversation, then kept as the standing question of the `ask` mode. The
   * conversation itself may be off; the server must still allow it.
   */
  async hearQuestion(recording: Buffer): Promise<QuestionResult> {
    if (!this.settings.talk) {
      return {
        state: 'refused',
        reason:
          'the microphone is switched off on this server (PRIVATIC_TALK=0)',
      };
    }
    if (this.questionBusy) return { state: 'busy' };
    this.questionBusy = true;
    try {
      const ffmpeg = await this.ffmpegPath();
      if (!ffmpeg) {
        return {
          state: 'refused',
          reason: 'this machine has no ffmpeg to read a recording with',
        };
      }
      let wav: Buffer;
      try {
        ({ wav } = await decodeToWav16kMono(recording, ffmpeg));
      } catch (err) {
        return {
          state: 'refused',
          reason: `that recording could not be read (${this.reason(err)})`,
        };
      }

      // Starts the pipeline, so the language is the stored one.
      await this.ensure();
      const model = this.live.talkSpeechModel;
      const config = this.transcriberConfig(
        model,
        this.visionCfg,
        TALK_TIMEOUT_MS,
      );
      if (onSpeechEngine(model)) config.candidates = [this.language];
      let heard: string;
      try {
        heard = await new HostTranscriber(config, this.speechEngine).transcribe(
          wav,
          this.language,
        );
      } catch (err) {
        const reason = `the question could not be heard (${this.reason(err)})`;
        this.pushLog('warn', reason);
        return { state: 'failed', reason };
      }

      // A sound written in brackets is not a question.
      const question = heard.replace(/[([][^)\]]*[)\]]/g, ' ').trim();
      if (!/\p{L}/u.test(question)) return { state: 'silent' };
      if (question.length > MAX_QUESTION_CHARS) {
        return { state: 'failed', reason: 'that was not one short question' };
      }
      await this.setMode('ask', question);
      return { state: 'question', question };
    } finally {
      this.questionBusy = false;
    }
  }

  /* -------------------- conference: one room, one language each -------- */

  /**
   * The conference as every page shows it: the `session` block of `stats.runtime`,
   * which is where live values come from.
   *
   * The counters come from the session object when one exists. Before the first
   * start there is no object, and a page that was shown zeros would claim a
   * finished session rather than one that has not happened.
   */
  sessionRuntime(): SessionRuntimeDto {
    const session = this.session;
    const stats = session?.stats;
    return {
      allowed: this.settings.conference,
      running: session?.active ?? false,
      variety: stats?.variety ?? this.live.conferenceVariety,
      channels: session?.settings.channels ?? this.live.conferenceChannels,
      segments: stats?.segments ?? 0,
      captions: stats?.captions ?? 0,
      dropped: stats?.dropped ?? 0,
      noise: stats?.noise ?? 0,
      backlog: stats?.backlog ?? 0,
      lastError: stats?.lastError ?? null,
      refusal:
        this.sessionRefusal(undefined, undefined) ?? session?.refusal() ?? null,
      speechModel: this.conferenceModels().speech,
      textModel: this.conferenceModels().text,
      speechChoice: this.live.conferenceSpeechModel,
      textChoice: this.live.conferenceTextModel,
      speakDefault: this.live.conferenceSpeak,
      storedCaptions: this.storedCaptions,
      keepAudio: this.live.conferenceKeepAudio,
      audioDir: this.conferenceAudio.root,
    };
  }

  /**
   * Why a session cannot be started or kept running right now, in the words a page
   * shows on its control, or null. The same shape as the conversation's refusal.
   *
   * Only the things a person can fix on this page are checked here. Whether the
   * models are actually loaded needs a request to Ollama, so {@link startSession}
   * checks that and says which model is missing.
   */
  sessionRefusal(variety: unknown, channels: unknown): string | null {
    if (!this.settings.conference)
      return 'the conference is switched off on this server (PRIVATIC_CONFERENCE=0)';
    const id = this.resolveVariety(variety);
    if (id === null)
      return `the room variety "${String(variety)}" is not one this build knows`;
    if (this.resolveChannels(channels, id).length === 0)
      return 'pick at least one language to caption into';
    return null;
  }

  /** The models in force for the room: its own choice, else the conversation's. */
  private conferenceModels(): { speech: string; text: string } {
    return {
      speech: this.live.conferenceSpeechModel || this.live.talkSpeechModel,
      text: this.live.conferenceTextModel || this.live.talkTextModel,
    };
  }

  /** How `model` is reached: by the speech engine, or the Ollama server given. */
  private transcriberConfig(
    model: string,
    ollama: OllamaConfig,
    timeoutMs: number,
  ): OllamaTranscriberConfig {
    return onSpeechEngine(model)
      ? // The engine says where it listens when it is asked to hear.
        { baseUrl: '', model, timeoutMs, server: 'Speech engine' }
      : {
          baseUrl: ollama.baseUrl,
          model,
          timeoutMs,
          authorization: ollama.authorization,
        };
  }

  /**
   * A new model reaches a session from its next segment. A rebuild would stop
   * the room and drop the audio that is already queued. The room stays on the
   * server it was built for, where its text step already is.
   */
  private retuneSession(): void {
    if (!this.session || !this.sessionEars) return;
    const { speech, text } = this.conferenceModels();
    const { transcriber, server } = this.sessionEars;
    transcriber.update(
      this.transcriberConfig(speech, server, SESSION_STAGE_TIMEOUT_MS),
    );
    this.session.update({
      transcribeModel: speech,
      translateModel: text,
      tashkeelModel: this.live.tashkeelModel,
      tashkeelSelection: this.live.tashkeelSelection,
      tashkeel: this.live.tashkeel,
    });
  }

  /**
   * The session for the setup in force, built once and reused.
   *
   * The same shape as {@link conversationFor}, with two differences that come from
   * a session being long lived. It exists even when it cannot run, because a
   * listener's page has to read the reason. And a change of channels or models
   * updates it in place instead of rebuilding it, because a rebuild would throw
   * away the audio that is already queued.
   */
  sessionFor(variety: unknown, channels: unknown): ContinuousSession | null {
    const id = this.resolveVariety(variety);
    if (id === null) return null;
    const wanted = this.resolveChannels(channels, id);
    if (wanted.length === 0) return null;

    const settings: SessionSettings = {
      variety: id,
      channels: wanted,
      transcribeModel: this.conferenceModels().speech,
      translateModel: this.conferenceModels().text,
      // Vowel marks have one live setting per process, shared with the conversation.
      tashkeelModel: this.live.tashkeelModel,
      tashkeelSelection: this.live.tashkeelSelection,
      tashkeel: this.live.tashkeel,
      rewritePrompt: this.live.rewritePrompt,
      translatePrompt: this.live.translatePrompt,
      glossary: this.live.conferenceGlossary,
      timeoutMs: SESSION_STAGE_TIMEOUT_MS,
    };
    // The room's variety picks the object. Channels, models and rules only pick
    // its content, so changing them costs a running session nothing.
    const key = settings.variety;

    const existing = this.session;
    if (existing && this.sessionKey === key) {
      const current = existing.settings.channels.map((c) => c.id).join(' ');
      const next = wanted.map((c) => c.id).join(' ');
      if (current !== next) existing.setChannels(wanted);
      this.retuneSession();
      existing.update({
        rewritePrompt: settings.rewritePrompt,
        translatePrompt: settings.translatePrompt,
        glossary: settings.glossary,
      });
      return existing;
    }

    // A session that is being replaced stops first: its audio would otherwise be
    // answered for a room the page stopped naming.
    existing?.stop();
    const server = this.visionCfg;
    const transcriber = new HostTranscriber(
      this.transcriberConfig(
        settings.transcribeModel,
        server,
        SESSION_STAGE_TIMEOUT_MS,
      ),
      this.speechEngine,
    );
    const session = new ContinuousSession({
      speech: transcriber,
      // One client serves every text step: the model name travels with each call.
      text: new OllamaVision(server),
      settings,
    });
    this.session = session;
    this.sessionKey = key;
    this.sessionEars = { transcriber, server };

    session.on('caption', (caption) => {
      // The newest segment's captions, kept whole so a page that opens mid-talk can
      // show the sentence the room is on. Captions of one segment arrive together.
      if (this.sessionSegment !== caption.segment) {
        this.sessionSegment = caption.segment;
        this.sessionCaptions = [];
      }
      this.sessionCaptions = [...this.sessionCaptions, caption].slice(
        -MAX_SEGMENT_CAPTIONS,
      );
      this.broadcast({ type: 'sessionCaption', caption });
      void this.writeCaption(caption);
      if (this.live.conferenceKeepAudio) this.conferenceAudio.caption(caption);
    });
    session.on('heard', ({ segment, wav, text }) => {
      if (this.live.conferenceKeepAudio)
        this.conferenceAudio.heard(segment, wav, text);
    });
    session.on('segment', (segment: SegmentInfo) => {
      // One segment of the room is finished, whether or not it produced captions:
      // this is what tells a page the room is still being heard. The stored count
      // waits for the queued writes, and the run's counters travel with it.
      this.broadcast({ type: 'sessionSegment', segment });
      void this.refreshStored().then(() => {
        this.broadcast({ type: 'session', session: this.sessionRuntime() });
      });
    });
    session.on('gap', (gap: SessionGap) =>
      this.broadcast({ type: 'sessionGap', gap }),
    );
    session.on('error', (err, ctx) => {
      // Named by the stage that broke, so a segment that ran out of time and a
      // segment whose model is not loaded do not read as the same failure. The
      // session keeps the newest of these in its own stats for the page.
      const label = TRANSLATE_STAGES[ctx.step].label.toLowerCase();
      this.pushLog(
        'warn',
        `Failed to ${label}: ${err.message} (segment ${ctx.segment}${ctx.channel ? `, channel ${ctx.channel}` : ''})`,
      );
    });
    session.on('status', (message: string) => this.pushLog('info', message));
    return session;
  }

  /** Audio the browser captured, straight into the segmenter. */
  pushSessionAudio(pcm: Buffer): void {
    try {
      this.session?.pushPcm(pcm);
    } catch (err) {
      this.pushLog('warn', `session audio dropped (${this.reason(err)})`);
    }
  }

  /**
   * Starts reading the room.
   *
   * The variety and the channels are the presenter's setup, so they are stored with
   * the rest of it: a laptop that has run one session opens the page the next day
   * with the same room and the same languages.
   */
  async startSession(input: {
    variety?: unknown;
    channels?: unknown;
  }): Promise<void> {
    const refusal = this.sessionRefusal(input.variety, input.channels);
    if (refusal) throw new RefusedError(refusal);
    const variety = this.resolveVariety(input.variety);
    if (variety === null) throw new RefusedError(refusal ?? 'unknown variety');
    const channels = this.resolveChannels(input.channels, variety);

    // The two models have to be on the machine, and a start is the moment worth
    // spending one request to find that out: a session that starts and then
    // answers every segment with a gap is worse than one that refuses to start.
    const missing = await this.missingConferenceModel();
    if (missing) throw new RefusedError(missing);

    const session = this.sessionFor(variety, channels);
    if (!session)
      throw new RefusedError(
        this.sessionRefusal(variety, channels) ??
          'the session could not be built',
      );
    await Promise.all([
      this.persist('conferenceVariety', variety),
      this.persist('conferenceChannels', serializeChannels(channels)),
    ]);
    this.sessionSegment = -1;
    this.sessionCaptions = [];
    // Segment numbers carry on inside one session object, so a run folder of its
    // own is what keeps one start's files apart from the next one's.
    this.conferenceAudio.begin({
      variety,
      channels,
      speechModel: this.conferenceModels().speech,
      textModel: this.conferenceModels().text,
      glossary: this.live.conferenceGlossary,
    });
    session.start();
    this.broadcast({ type: 'session', session: this.sessionRuntime() });
  }

  /** Stops reading the room. Whatever is queued is dropped, and said so. */
  async stopSession(): Promise<void> {
    this.session?.stop();
    this.broadcast({ type: 'session', session: this.sessionRuntime() });
  }

  /** Adds or removes a listener's language while the room is being read. */
  async setSessionChannels(channels: unknown): Promise<void> {
    const variety =
      this.session?.settings.variety ?? this.live.conferenceVariety;
    const list = this.resolveChannels(channels, variety);
    if (list.length === 0)
      throw new RefusedError(
        'a session needs at least one language to caption into',
      );
    const refusal = this.sessionRefusal(variety, channels);
    if (refusal) throw new RefusedError(refusal);
    if (!this.sessionFor(variety, channels))
      throw new RefusedError('the session could not be built');
    await this.persist('conferenceChannels', serializeChannels(list));
    this.broadcast({ type: 'session', session: this.sessionRuntime() });
  }

  /**
   * Forget the stored captions and nothing else, exactly as clearing the turns
   * leaves the frames alone.
   */
  async clearSessionCaptions(): Promise<{ count: number }> {
    const store = await this.openRecord();
    if (!store)
      throw new RefusedError('recording is off, so there is nothing to erase');
    const erased = store.clearCaptions();
    if (!erased.ok)
      throw new Error(erased.error ?? 'the captions could not be erased');
    this.sessionCaptions = [];
    return { count: erased.removed };
  }

  /**
   * Stored captions, newest first. Null when nothing is being recorded, which is
   * not an empty transcript and must not be shown as one.
   */
  async listCaptions(query: CaptionQuery): Promise<CaptionPageDto | null> {
    const store = await this.openRecord();
    if (!store) return null;
    const limit = Math.max(1, Math.min(500, query.limit ?? DEFAULT_LIST_LIMIT));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const { rows, total } = store.listCaptions({ ...query, limit, offset });
    // `seq` restarts with each session, so no row field is a stable cursor; the
    // page asks for the next offset and accepts that a row arriving mid-read can
    // shift one caption onto the next page.
    const full = rows.length >= limit && rows.length > 0;
    return {
      captions: rows,
      total,
      path: store.path,
      next: full ? offset + rows.length : null,
    };
  }

  /** Captions of the newest segment, for a page that subscribed late. */
  get sessionCaptionsSnapshot(): CaptionRecord[] {
    return this.sessionCaptions;
  }

  /** Whether the room is being read, which is the only state a chunk of audio needs. */
  get sessionRunning(): boolean {
    return this.session?.active ?? false;
  }

  /** The room variety a command asks for, or the stored one, or null if unknown. */
  private resolveVariety(value: unknown): VarietyId | null {
    if (value === undefined || value === null || value === '')
      return this.live.conferenceVariety;
    return isVarietyId(value) ? value : null;
  }

  /**
   * The channels a command asked for, corrected for `room`, deduplicated and capped.
   *
   * A command carries the whole list and not a delta: a listener's page can only
   * ever know about its own tab, and the presenter's page is the one that shows
   * every channel. An absent list means the stored setup, which always holds at
   * least one channel — a machine that configured none gets the room's own words.
   *
   * The correction happens here rather than where the list is stored because the
   * room is what gives a source channel its meaning, and a start can name a room
   * the stored list was never written for.
   */
  private resolveChannels(value: unknown, room: VarietyId): SessionChannel[] {
    if (value === undefined || value === null)
      return channelsForRoom(this.live.conferenceChannels, room);
    if (!Array.isArray(value)) return [];
    const out: SessionChannel[] = [];
    for (const item of value) {
      const raw =
        typeof item === 'string'
          ? item
          : item && typeof item === 'object' && 'id' in item
            ? String((item as { id: unknown }).id)
            : '';
      const parsed = parseChannel(raw);
      if (parsed && !out.some((c) => c.id === parsed.id)) out.push(parsed);
    }
    return channelsForRoom(out, room).slice(0, MAX_CONFERENCE_CHANNELS);
  }

  /** Which conference model is not on the machine, in one line, or null. */
  private async missingConferenceModel(): Promise<string | null> {
    const { models, error } = await this.listModels();
    if (error) return `I cannot reach Ollama to check the models: ${error}`;
    if (models.length === 0)
      return 'Ollama reports no models. Download one before starting a session.';
    const have = (name: string) =>
      models.some((m) => m.name === name || m.name.startsWith(`${name}:`));
    const speech = this.conferenceModels().speech;
    if (onSpeechEngine(speech)) {
      const installed = await this.listSpeechModels();
      if (!installed.some((m) => m.name === speech))
        return `I need the speech model ${speech} to hear the room. Install it with "${speechInstallCommand(speech)}" or choose another on the Models page.`;
      try {
        await this.speechEngine.url();
      } catch (err) {
        return `${this.reason(err)}. Choose another speech model on the Models page.`;
      }
    } else if (!have(speech))
      return `I need the speech model ${speech} to hear the room. Download it or choose another on the Models page.`;
    const text = this.conferenceModels().text;
    if (!have(text))
      return `I need the model ${text} to answer each channel. Download it or choose another on the Models page.`;
    return null;
  }

  /** The conference's own models; empty follows the conversation's. */
  async setConferenceModels(
    speechModel: string,
    textModel: string,
  ): Promise<void> {
    if (!this.settings.conference) {
      throw new RefusedError(
        'the conference is switched off on this server (PRIVATIC_CONFERENCE=0)',
      );
    }
    this.live.conferenceSpeechModel = speechModel.trim();
    this.live.conferenceTextModel = textModel.trim();
    this.retuneSession();
    this.syncSpeechEngine();
    await Promise.all([
      this.persist('conferenceSpeechModel', this.live.conferenceSpeechModel),
      this.persist('conferenceTextModel', this.live.conferenceTextModel),
    ]);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** Download a model onto the server the engine is using now. */
  async startModelDownload(model: string): Promise<void> {
    this.downloads.start(model, {
      baseUrl: this.live.ollamaUrl,
      authorization: this.live.authorization || undefined,
    });
  }

  async cancelModelDownload(model: string): Promise<void> {
    this.downloads.cancel(model);
  }

  /** The newest exchange, or null before the first. A late page starts from this. */
  get lastTalkTurn(): ConversationTurn | null {
    return this.lastTurn;
  }

  /**
   * The conversation as the pages show it: the two languages, the models,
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
    if (on && onSpeechEngine(this.live.talkSpeechModel))
      this.syncSpeechEngine();
    this.warmTalkVowels();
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
    this.warmTalkVowels();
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
    this.retuneSession();
    this.syncSpeechEngine();
    await Promise.all([
      this.persist('talkSpeechModel', speech),
      this.persist('talkTextModel', text),
    ]);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * The model that names the language of a spoken sentence. Empty hands that
   * back to the model that answers.
   *
   * The only model a person can add to a turn, so the only one that has to be
   * checked against what a turn may cost: a name the defaults did not already
   * pay for pushes past `MAX_TURN_MODELS`, and Ollama would spend the turn's
   * deadline loading it instead of answering.
   */
  async setTalkLanguageModel(model: string): Promise<void> {
    const name = model.trim();
    if (name === this.live.talkLanguageModel) return;
    const count = turnModelCount(
      {
        transcribe: this.live.talkSpeechModel,
        language: name,
        answer: this.live.talkTextModel,
        vowels: this.live.tashkeelModel,
      },
      { vowelMarks: this.live.tashkeel },
    );
    if (count > MAX_TURN_MODELS) {
      throw new RefusedError(
        `one conversation can use ${MAX_TURN_MODELS} models at most — ` +
          'every extra model is a load Ollama may have to do before the first word, ' +
          'and the turn has no time for it',
      );
    }
    this.live.talkLanguageModel = name;
    await this.persist('talkLanguageModel', name);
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
   * The rules an answer in the other language is written by. Empty text hands
   * them back to the ones this build ships with.
   *
   * The rules are read when a call is made rather than when an object is built,
   * so an edit reaches a running conversation from its next turn and reaches a
   * running conference too — a session is never rebuilt for it, because that
   * would throw away the audio already queued.
   */
  async setTranslatePrompt(text: string): Promise<void> {
    if (!this.settings.talk && !this.settings.conference)
      throw new RefusedError('no conversation runs on this server');
    const value = text.trim();
    if (value === this.live.translatePrompt) return;
    this.live.translatePrompt = value;
    await this.persist('translatePrompt', value);
    this.conversation?.update({ translatePrompt: value });
    this.session?.update({ translatePrompt: value });
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /**
   * The rules a dialect is rewritten by. Empty text hands them back to the ones
   * this build ships with.
   */
  async setRewritePrompt(text: string): Promise<void> {
    if (!this.settings.conference)
      throw new RefusedError('the conference is switched off on this server');
    const value = text.trim();
    if (value === this.live.rewritePrompt) return;
    this.live.rewritePrompt = value;
    await this.persist('rewritePrompt', value);
    this.session?.update({ rewritePrompt: value });
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** Names and terms of the talk; used from the next sentence on. */
  async setGlossary(text: string): Promise<void> {
    if (!this.settings.conference)
      throw new RefusedError('the conference is switched off on this server');
    const value = text.trim();
    if (value === this.live.conferenceGlossary) return;
    this.live.conferenceGlossary = value;
    await this.persist('conferenceGlossary', value);
    this.session?.update({ glossary: value });
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  /** Whether the audio and text of the room are written to a folder. */
  async setSessionKeepAudio(on: boolean): Promise<void> {
    if (!this.settings.conference)
      throw new RefusedError('the conference is switched off on this server');
    this.live.conferenceKeepAudio = on;
    await this.persist('conferenceKeepAudio', on ? '1' : '0');
    this.broadcast({ type: 'session', session: this.sessionRuntime() });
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
      languageModel: this.live.talkLanguageModel || undefined,
      tashkeelModel: this.live.tashkeelModel,
      tashkeelSelection: this.live.tashkeelSelection,
      translatePrompt: this.live.translatePrompt,
      timeoutMs: TALK_TIMEOUT_MS,
    };
    // The rules are deliberately not part of the key: another pair of languages
    // or another model is another conversation, but a reworded rule is the same
    // conversation asked politely, and a turn in progress must survive the edit.
    const key = JSON.stringify([
      settings.languages,
      settings.transcribeModel,
      settings.translateModel,
      settings.languageModel,
      settings.tashkeelModel,
      settings.tashkeelSelection,
    ]);
    if (this.conversation && this.conversationKey === key) {
      this.conversation.update({ translatePrompt: settings.translatePrompt });
      return this.conversation;
    }

    const speech = this.transcriberConfig(
      settings.transcribeModel,
      this.visionCfg,
      TALK_TIMEOUT_MS,
    );
    // Either person may speak, and the speech engine's models obey a language
    // hint, so it is told both languages and works out which one it hears.
    if (onSpeechEngine(settings.transcribeModel))
      speech.candidates = settings.languages;
    const conversation = new Conversation({
      speech: new HostTranscriber(speech, this.speechEngine),
      text: new OllamaVision(this.visionCfg),
      settings,
    });
    conversation.on('heard', (heard) =>
      this.broadcast({ type: 'heard', heard }),
    );
    conversation.on('turn', (turn) => {
      this.lastTurn = turn;
      this.talkEvents.turns += 1;
      this.broadcast({ type: 'turn', turn });
      void this.recordTurn(turn);
    });
    conversation.on('silent', () => {
      this.talkEvents.silent += 1;
      this.pushLog('info', 'heard no words');
    });
    conversation.on('error', (err, ctx) => {
      // Named by the stage that broke, in the words the table carries, so a
      // turn that ran out of time and a turn whose model is not loaded do not
      // arrive as the same sentence. `ctx.stage` stays in the log line: it is
      // which half of the exchange the person was on.
      this.lastTalkError = `Failed to ${TRANSLATE_STAGES[ctx.step].label.toLowerCase()}: ${err.message}`;
      this.pushLog('warn', `${this.lastTalkError} (${ctx.stage})`);
    });
    conversation.on('status', (message) => this.pushLog('info', message));
    this.conversation = conversation;
    this.conversationKey = key;
    this.warmTalkVowels();
    return conversation;
  }

  /**
   * Load the selected local vowellers before the first Arabic answer.
   */
  private warmTalkVowels(): void {
    const { talkOn, talkMy, talkTheir, tashkeelSelection } = this.live;
    if (!talkOn) return;
    if (talkMy !== 'ar' && talkTheir !== 'ar') return;
    selectTashkeelEngine(tashkeelSelection);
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
      if (!store.recordTurn(turn))
        this.pushLog('warn', 'turn not stored (the record refused the row)');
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
    return {
      ...toEntryDto(row),
      system: row.system,
      prompt: row.prompt,
      steps: row.steps,
    };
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
      lastCaptions: this.sessionCaptionsSnapshot,
      varieties: this.varietyList(),
      modes: this.modeList(),
    };
  }

  /**
   * Every variety a room or a channel may be set to, in declaration order.
   * `modeList()` has the same job for the assist modes.
   */
  varietyList(): VarietyDto[] {
    return VARIETY_ORDER.map((id) => varietyById(id)).flatMap((variety) =>
      variety
        ? [
            {
              id: variety.id,
              name: variety.name,
              nativeName: variety.nativeName,
              language: variety.language,
              standard: variety.standard,
            },
          ]
        : [],
    );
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
      tashkeelSelection: this.live.tashkeelSelection,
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
    this.retuneSession();
    const engine = await this.ensure();
    engine.setTashkeelModel(this.live.tashkeelModel);
    await this.persist('tashkeelModel', this.live.tashkeelModel);
    this.broadcast({ type: 'stats', stats: this.stats() });
  }

  async setTashkeelSelection(selection: TashkeelSelection): Promise<void> {
    const value = formatTashkeelSelection(selection);
    if (value === formatTashkeelSelection(this.live.tashkeelSelection)) return;
    this.live.tashkeelSelection = selection;
    this.retuneSession();
    const running = await this.ensure();
    running.setTashkeelSelection(selection);
    this.warmTalkVowels();
    await this.persist('tashkeelSelection', value);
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
    this.retuneSession();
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
      if (store) {
        this.attachRecorder();
        this.attachCaptionWriter();
      }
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
    // A download goes to the server it was started for; that one is left behind.
    if (addressChanged) this.downloads.abortAll();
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
    if (store) {
      this.attachRecorder();
      this.attachCaptionWriter();
    }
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

  /**
   * Point the caption writer at the open file.
   *
   * Unlike the analysis forwarder this one is called synchronously by the
   * session's own `caption` handler, so there is nothing to flush: switching
   * recording off only means the next caption has nowhere to go.
   */
  private attachCaptionWriter(): void {
    const store = this.history;
    if (!store) return;
    this.captionWriter = forwardCaptions(store, (message) =>
      this.pushLog('warn', message),
    );
  }

  /**
   * One caption into the record.
   *
   * A session can be started in a process that never built an engine — by the
   * ring or by `POST /api/session` on a fresh page — and then no writer was ever
   * attached, so the captions of the whole talk would be lost in silence. The
   * first caption opens the file, exactly as an API read would. Every caption
   * of one segment awaits the same open, so they still land in order.
   */
  private async writeCaption(caption: CaptionRecord): Promise<void> {
    if (!this.captionWriter) {
      const store = await this.openRecord();
      if (!store) return;
      this.attachRecorder();
      this.attachCaptionWriter();
    }
    this.captionWriter?.(caption);
  }

  /** Flush and close the record file without ending the session. */
  private async closeRecord(): Promise<void> {
    this.recordOpening = null;
    const store = this.history;
    this.history = null;
    const forwarder = this.forwardAll;
    this.forwardAll = null;
    this.captionWriter = null;
    this.storedCount = null;
    this.storedCaptions = null;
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
