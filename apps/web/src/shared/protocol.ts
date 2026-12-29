/**
 * What the browser is told about, and what it may ask the server to do.
 *
 * Deliberately dependency-free apart from a type-only import of the assist-mode
 * union, so client components can import it without dragging the Node-only
 * engine into the browser bundle.
 */
import type {
  AnalysisOutcome,
  AssistMode,
  CaptionRecord,
  ConversationTurn,
  DiscardedInfo,
  HeardTurn,
  LanguageOption,
  LoadedModel,
  ModelInfo,
  Priority,
  SegmentInfo,
  SessionChannel,
  SessionGap,
  SpokenLanguage,
  StepTiming,
  TashkeelEngine,
  VarietyId,
} from '@web3web4/privatic-core/types';

/**
 * The source's name before the camera has actually been opened.
 *
 * The server puts it in `StatsDto.source`, and the browser uses the same word
 * for its own placeholder, so it lives in the shared layer rather than being
 * spelled twice.
 */
export const SOURCE_PENDING = 'starting…';

/**
 * Frame sources the web app can drive: the CLI's `--source` list without
 * `--once`. The page's radio buttons, the request validator and the server's
 * startup config all come from here, so a new source is added in one place.
 */
export const WEB_SOURCE_KINDS = ['demo', 'webcam', 'file'] as const;

/**
 * How many languages one room is captioned into.
 *
 * Each channel is one more model call per segment, and every call competes with
 * the segment behind it for the same model. Past a handful, the backlog overflows
 * and every channel loses captions to gain one. The page caps its picker, the
 * command validator refuses a longer list and the host slices to this, so the
 * number lives where all three can see it.
 */
export const MAX_CONFERENCE_CHANNELS = 8;
export type WebSourceKind = (typeof WEB_SOURCE_KINDS)[number];

/** A sentence the engine produced, ready to render (and optionally speak). */
export interface CaptionDto {
  text: string;
  mode: AssistMode;
  frameSeq: number;
  capturedAt: number;
  spokenAt: number;
  latencyMs: number;
  steps: StepTiming[];
  model: string;
  priority: Priority;
}

/** The frame was understood but there was nothing worth saying. */
export interface SilentDto {
  mode: AssistMode;
  frameSeq: number;
  /** `no-result` = the model said "nothing here"; `empty` = a soft failure. */
  reason: 'no-result' | 'empty';
  latencyMs: number;
}

/**
 * An answer the model wrote in two scripts, so it was not spoken as written.
 *
 * `raw` keeps the foreign letters because a leak is only fixable while it is
 * visible. It goes in a box the screen reader skips and is never passed to
 * `speechSynthesis`, so it stays out of every voice.
 */
export type DiscardedDto = DiscardedInfo;

/** Engine counters, mirrored for the HUD. */
export interface StatsDto {
  running: boolean;
  /** Source id, e.g. `demo` or `avfoundation:0`. */
  source: string;
  /** Most recent capture failure, used to explain a frozen picture. */
  sourceError: string | null;
  analyses: number;
  descriptions: number;
  /** Frames understood but reported as "nothing here". */
  noResult: number;
  /** Frames that produced no usable text — a soft failure, worth showing. */
  empty: number;
  /** Milliseconds of the most recent model call, or null before the first. */
  lastLatencyMs: number | null;
  /**
   * Rows in the SQLite record, or null when recording is off — the HUD shows
   * the number only where there is something to inspect.
   *
   * It is re-sent after every write, so a history panel reloads itself when
   * the number moves instead of polling or tracking one event per frame.
   */
  stored: number | null;
  runtime: RuntimeDto;
}

/**
 * What the server can do with the local Arabic voweller right now.
 *
 * Mirrors `LocalTashkeelStatus` from `@web3web4/privatic-core`, redeclared
 * because that module pulls in Node APIs and cannot be imported by a client
 * component.
 */
export interface TashkeelLocalDto {
  /** The optional vowelling package is installed on the server. */
  installed: boolean;
  /** Its model is loaded and answering. */
  ready: boolean;
  /** A load was attempted and failed; `detail` says why. */
  failed: boolean;
  /** The model is being downloaded or loaded; `ready` follows. */
  loading: boolean;
  /** One line explaining the state, `''` when there is nothing to report. */
  detail: string;
}

/**
 * The configuration the page may change while the server runs.
 *
 * These live in `StatsDto` rather than `StateDto.settings`: `settings` is the
 * snapshot taken at startup and never changes, so a control bound to it would
 * show the startup value forever.
 */
export interface RuntimeDto {
  /** Which kind of frames are in use now: `demo`, `webcam` or `file`. */
  sourceKind: WebSourceKind;
  /** Device reference in use: a camera index, a folder, or empty for the demo. */
  device: string;
  intervalSec: number;
  model: string;
  ollamaUrl: string;
  /** Frames between hazard checks; 0 disables the check. */
  hazardCheckEvery: number;
  /** Text model the Arabic tashkeel pass asks. */
  tashkeelModel: string;
  /** Which engine is tried first when Arabic is vowelled. */
  tashkeelEngine: TashkeelEngine;
  /** What the server can actually do with the local vowelling model right now. */
  tashkeelLocal: TashkeelLocalDto;
  /** The process for the speech models Ollama cannot run. */
  speechEngine: SpeechEngineDto;
  /** Whether repeated sentences are silenced. */
  dedup: boolean;
  /** Whether frames are being written to the SQLite record. */
  recording: boolean;
  /** Whether the Arabic tashkeel pass runs on an Arabic reply. */
  tashkeel: boolean;
  /** Rows the record keeps before the oldest are dropped. */
  historyLimit: number;
  /**
   * Whether a new sentence is read out by a browser that has no speech
   * settings of its own. A tab that already chose keeps its own choice.
   */
  speak: boolean;
  /** The spoken conversation between two languages, as the pages show it. */
  talk: TalkRuntimeDto;
  /** One room captioned into several languages at once, as the page shows it. */
  session: SessionRuntimeDto;
  /** The rules a person can rewrite, with the built-in each one replaces. */
  prompts: PromptDto[];
  /**
   * Where remembered settings live, or null when they are switched off
   * (`PRIVATIC_SETTINGS=0` or `PRIVATIC_SETTINGS_DB=off`). With the file in
   * use, every change made here survives a restart and the page can offer to
   * forget them.
   */
  settingsFile: string | null;
  /** Model downloads in progress or failed, newest last. */
  downloads: DownloadDto[];
}

/** One model being downloaded onto the Ollama server. */
export interface DownloadDto {
  model: string;
  /** Ollama's own words for the step. */
  status: string;
  completedBytes: number;
  /** 0 until the server has named the size. */
  totalBytes: number;
  /** Why it stopped; null while it is still running. */
  error: string | null;
}

/** What a model is asked to do, one section of `/models` each. */
export type ModelJob = 'vision' | 'speech' | 'translate' | 'tashkeel';

/** What a model can be given, which decides the jobs it can be offered for. */
export type ModelInput = 'vision' | 'audio' | 'text';

export interface InstalledModelDto extends ModelInfo {
  takes: ModelInput[];
}

export type ModelRating = 'best' | 'good' | 'fair' | 'poor';

/** What is known about one model for one job: tried here, so it can be compared. */
export interface ModelFactsDto {
  name: string;
  job: ModelJob;
  /** Download size in bytes. */
  sizeBytes: number;
  /** Offered for download. A model that was tried and does badly is not. */
  offer: boolean;
  /** The one a fresh start uses. */
  default?: boolean;
  /** Against the others for this job; absent where quality was not scored. */
  rating?: ModelRating;
  speed: string;
  quality: string;
  note?: string;
  /** A figure its maker published, with where to read it. */
  published?: { text: string; url: string };
  /** Run by this app: not an Ollama model, so a page cannot download it. */
  local?: boolean;
  /** The command that installs a `local` model. */
  install?: string;
}

/** The process that runs the speech models Ollama cannot. */
export interface SpeechEngineDto {
  state: 'off' | 'loading' | 'ready' | 'failed';
  /** Why it failed; empty otherwise. */
  detail: string;
}

/**
 * One system prompt a person may rewrite, with the built-in it replaces.
 *
 * The built-in is sent as it ships, with `{{from}}` and `{{to}}` where the two
 * language or variety names go. Those two names are always put back by the code,
 * so an edit can drop them and still ask for the right languages; nothing else in
 * the rules is added, removed or reworded behind the editor's back.
 */
export interface PromptDto {
  kind: PromptKind;
  /** Human label for the edit box. */
  label: string;
  /**
   * Which page edits this one, and therefore which other page also follows it:
   * a rule shared by two surfaces is edited in one place, not in two.
   */
  pages: string[];
  /** The rules this build ships with. */
  builtIn: string;
  /** What is in force now: the saved rules, or the built-in when nothing is saved. */
  value: string;
  /** Whether `value` is an edit rather than the built-in. */
  edited: boolean;
}

/** The prompts a person can rewrite. */
export type PromptKind = 'translate' | 'rewrite' | 'glossary';

/**
 * One selectable variety, flattened from core's variety table.
 *
 * The table itself lives in a module that also carries the prompt text, so a
 * client component cannot import it; the page picks from this instead, the same
 * way it picks a mode from `ModeDto`.
 */
export interface VarietyDto {
  id: VarietyId;
  name: string;
  nativeName: string;
  /** The language its words are written and spoken in. */
  language: SpokenLanguage;
  /**
   * The standard variety it is rewritten into. Equal to `id` when it is already
   * standard, which is how a page knows a channel for it needs no rewrite.
   */
  standard: VarietyId;
}

/**
 * The continuous session — one room captioned into several languages at once.
 *
 * Only the server's side is here: what the room was declared to speak, which
 * channels are on show, and how much of the room has been read. Whether a tab is
 * sending its microphone is never server state, exactly as with the talk pages:
 * a tab holds its own microphone, and the tab that opened one knows about it.
 */
export interface SessionRuntimeDto {
  /** Whether a session is offered at all (`PRIVATIC_CONFERENCE=0` closes it). */
  allowed: boolean;
  running: boolean;
  /** What the room was declared to speak. Never inferred. */
  variety: VarietyId;
  /** The channels on show. At least one while a session runs. */
  channels: SessionChannel[];
  /** Segments of the room read since the session started. */
  segments: number;
  /** Captions produced since the session started. */
  captions: number;
  /** Segments refused because the backlog was full — what every gap is made of. */
  dropped: number;
  /** Short sounds the bounder threw away: a cough, a knock. */
  noise: number;
  /** Segments accepted and waiting for a model. */
  backlog: number;
  /** The last failure, in words, or null. */
  lastError: string | null;
  /**
   * Why a start would be refused right now, in words a person can act on, or
   * null when starting is possible. The page shows it on the control instead of
   * letting the press fail.
   */
  refusal: string | null;
  /** Model that reads the room's audio. */
  speechModel: string;
  /** Model that rewrites the dialect and answers each channel. */
  textModel: string;
  /** The speech model chosen for the room; empty means the conversation's. */
  speechChoice: string;
  /** The answering model chosen for the room; empty means the conversation's. */
  textChoice: string;
  /**
   * Whether a browser that has chosen nothing of its own speaks the captions of
   * the channel it opened. A first-run default in exactly the sense of the
   * `speak` on `StateDto`: the browser's own choice wins from the moment the
   * person there touches the control.
   */
  speakDefault: boolean;
  /**
   * Rows of captions in the record, or null while recording is off — the same
   * rule the frame record follows, so the number only appears where there is
   * something to inspect.
   */
  storedCaptions: number | null;
  /** Whether the audio and text of the room are written to a folder. */
  keepAudio: boolean;
  /** That folder, so a person can find the files. */
  audioDir: string;
}

/**
 * The two-language conversation, as every page shows it.
 *
 * Only the server's side is here: what the process was started to do, and the
 * two languages and the models it answers with. Whether a microphone is open is
 * never server state — a tab holds its own microphone, and the page that opened
 * one knows about it.
 */
export interface TalkRuntimeDto {
  /** Whether a conversation is offered at all (`PRIVATIC_TALK=0` closes it). */
  allowed: boolean;
  /** The page's switch: a conversation is off until someone turns it on. */
  on: boolean;
  /** The language of the person who opened the page. */
  my: SpokenLanguage;
  /** The language of the other person. */
  their: SpokenLanguage;
  /** Model that reads the microphone aloud into words. */
  speechModel: string;
  /** Model that writes the sentence in the other language. */
  textModel: string;
  /**
   * Model that names the language of a spoken sentence. Empty means the model
   * that answers also names it: one model for the whole exchange, which is why
   * it is the default and not a choice someone forgot to make.
   */
  languageModel: string;
  /**
   * How many different models one turn may name. A page cannot offer a model
   * that would push past it, and a request that does is refused with this
   * number in the reason. Core owns the number and the reason behind it.
   */
  modelCap: number;
  /** Whether the other person's sentence is read aloud too. */
  speakTheirs: boolean;
}

/** A capture device the server can open, as listed by ffmpeg. */
export interface DeviceDto {
  index: number;
  name: string;
}

/** What the server can offer as frames and as a model, for the settings page. */
export interface SourcesDto {
  /** Live value, not the startup one: the page preselects what is in use now. */
  sourceKind: WebSourceKind;
  device: string;
  devices: DeviceDto[];
  /** Why the device list is empty, e.g. ffmpeg is missing. Null when it worked. */
  devicesError: string | null;
  /** Models pulled on the Ollama server, with the jobs each one can take. */
  models: InstalledModelDto[];
  /** Why the model list is empty, e.g. Ollama is not running. Null on success. */
  modelsError: string | null;
  facts: ModelFactsDto[];
  /** What Ollama holds in memory now; empty when it could not be asked. */
  loaded: LoadedModel[];
  intervalSec: number;
  hazardCheckEvery: number;
  dedup: boolean;
  recording: boolean;
  /** Absolute path of the record file, so the page can name what it clears. */
  recordPath: string;
}

/**
 * One stored analysis, as the browser sees it.
 *
 * Mirrors `HistoryEntry` from `@web3web4/privatic-history`, redeclared because
 * that module pulls in `node:sqlite` and cannot be imported by a client
 * component. `mode`/`language`/`outcome` stay plain strings for the same
 * reason: the list may contain values from an older file.
 */
export interface HistoryEntryDto {
  id: number;
  capturedAt: number;
  spokenAt: number;
  source: string;
  mode: string;
  question: string;
  model: string;
  language: string;
  outcome: AnalysisOutcome | string;
  text: string;
  error: string;
  latencyMs: number;
  /** True when an image can be fetched from `/api/history/<id>`. */
  hasImage: boolean;
}

/** One stored analysis with the verbatim prompts, for the detail view. */
export interface HistoryDetailDto extends HistoryEntryDto {
  /** System prompt handed to the model, verbatim. */
  system: string;
  /** User prompt handed to the model, verbatim. */
  prompt: string;
  steps: StepTiming[];
}

/** A page of stored analyses, newest first. */
export interface HistoryPageDto {
  entries: HistoryEntryDto[];
  /** Rows matching the same filters, ignoring the `before` cursor. */
  total: number;
  /** Path of the database file, so the user knows which file they are reading. */
  path: string;
  /** Id to pass as `before` for the next (older) page, or null at the end. */
  next: number | null;
}

/**
 * A page of stored captions.
 *
 * Paged by offset rather than by an id cursor: a caption's number restarts with
 * every session, so no field of the row is a stable pointer into the table, while
 * the rows themselves are appended in order.
 */
export interface CaptionPageDto {
  captions: CaptionRecord[];
  /** Rows matching the same filters, ignoring the offset. */
  total: number;
  /** Path of the database file, so a person knows which file they are reading. */
  path: string;
  /** Offset of the next (older) page, or null at the end. */
  next: number | null;
}

/** Machine health, flattened from core's `HealthReport`. */
export interface HealthDto {
  ok: boolean;
  checkedAt: number;
  cached: boolean;
  problems: number;
  items: {
    status: 'ok' | 'warn' | 'problem';
    group: string;
    text: string;
    hint?: string;
  }[];
  /** Worth telling the user, but does not affect `ok` (e.g. who is speaking). */
  notes: string[];
  warnings: string[];
}

/** One selectable assist mode, flattened from core's mode table. */
export interface ModeDto {
  key: AssistMode;
  label: string;
  hint: string;
  /** Keyboard key the CLI uses for this mode, shown as a hint. */
  keyHint: string;
}

/** Everything the HUD needs the moment it connects. */
export interface StateDto {
  settings: {
    /** Configured source kind (`demo`, `webcam`, …), not the live source id. */
    source: string;
    model: string;
    ollamaUrl: string;
    intervalSec: number;
    question: string;
    /** What `PRIVATIC_LANGUAGE` resolved to at startup. */
    language: SpokenLanguage;
    /**
     * Whether the Arabic tashkeel pass was asked for at startup
     * (`PRIVATIC_TASHKEEL`). The live switch is `stats.runtime.tashkeel`, which
     * the page can change.
     */
    tashkeel: boolean;
  };
  /**
   * The last exchange of the conversation, or null when nobody has spoken in this
   * process yet. A snapshot, not the transcript: a page opened after the press
   * still shows what was last said instead of an empty panel.
   */
  lastTurn: ConversationTurn | null;
  /**
   * Every caption of the newest segment of a session, empty before the first one
   * or when no session has run in this process.
   *
   * A listener opens their page in the middle of a talk and needs the sentence
   * the room is on, not a blank panel until the next one lands. One segment is
   * the honest size: a transcript is the record's job, and a machine that is not
   * recording has no transcript to hand out.
   */
  lastCaptions: CaptionRecord[];
  /**
   * Every variety a room or a channel may be set to, for the conference page's
   * pickers. `modes` has the same job for the assist modes: a client component
   * cannot read core's tables, which carry prompt text.
   */
  varieties: VarietyDto[];
  /**
   * Pickable languages with the model's support. `voice` is always empty: the
   * server cannot know which voices this *browser* can speak, so the client
   * checks `speechSynthesis.getVoices()` itself.
   */
  languages: LanguageOption[];
  mode: AssistMode;
  question: string;
  /** Live spoken language; the HUD follows this for voice and text direction. */
  language: SpokenLanguage;
  /**
   * Server-side speech default. The browser treats it as a default only: its
   * own stored choice wins until the page clears this browser's settings.
   */
  speak: boolean;
  stats: StatsDto;
  caption: CaptionDto | null;
  /** Sequence of the newest analysed frame, or null before the first. */
  frameSeq: number | null;
  modes: ModeDto[];
}

/** Events pushed to the browser over SSE. */
export type ServerEvent =
  | { type: 'state'; state: StateDto }
  | { type: 'mode'; mode: AssistMode; question: string }
  | { type: 'language'; language: SpokenLanguage }
  | { type: 'caption'; caption: CaptionDto }
  | { type: 'silent'; silent: SilentDto }
  | { type: 'discarded'; discarded: DiscardedDto }
  /**
   * One thing someone said in a spoken conversation, checked and answered. A
   * turn that was refused on purpose arrives here too, with `speak` false and
   * the reason in `outcome`; a press that heard no words arrives as `silent`.
   */
  | { type: 'turn'; turn: ConversationTurn }
  /**
   * The words of the turn being answered, shown until it arrives. `null` means
   * no turn is coming. Never spoken.
   */
  | { type: 'heard'; heard: HeardTurn | null }
  /**
   * One caption of the continuous session: one segment of the room, in one
   * channel. The channel is named on the caption, so a listener who follows one
   * language ignores the rest without a second subscription.
   *
   * It is not called `caption`: that name already belongs to the vision caption
   * the Live page shows, and the two are different things.
   */
  | { type: 'sessionCaption'; caption: CaptionRecord }
  /**
   * One segment of the room was read, whether or not it produced captions. This
   * is what tells a page the room is still being heard — a room that goes quiet
   * has to look quiet, not broken.
   */
  | { type: 'sessionSegment'; segment: SegmentInfo }
  /**
   * Captions that will never arrive. A listener is always told: a silent hole in
   * a transcript reads as a sentence nobody said.
   */
  | { type: 'sessionGap'; gap: SessionGap }
  /**
   * The session's running state, its channels, or its counters moved. Sent with
   * the full block rather than a delta, so a page that subscribed late or missed
   * an event is correct after the next one.
   */
  | { type: 'session'; session: SessionRuntimeDto }
  | { type: 'stats'; stats: StatsDto }
  /** A new thumbnail is ready to fetch; sent even when the caption was deduped. */
  | { type: 'frame'; seq: number }
  | { type: 'log'; level: 'error' | 'warn' | 'info' | 'debug'; text: string }
  | { type: 'health'; health: HealthDto };

/** Requests the browser may POST. Mirrors the CLI flags and keyboard. */
export type ClientCommand =
  | { type: 'mode'; mode: AssistMode; question?: string }
  | { type: 'describe'; mode?: AssistMode }
  | { type: 'question'; question: string }
  | { type: 'language'; language: SpokenLanguage }
  | { type: 'run'; run: boolean }
  | { type: 'health' }
  /**
   * Switch the frame source. `device` is a camera index for `webcam` and a
   * folder for `file`; the server default is used when it is omitted. A source
   * that cannot be opened leaves the current one running and explains why.
   */
  | { type: 'source'; kind: WebSourceKind; device?: string }
  /** Seconds between analyses; takes effect on the next tick. */
  | { type: 'interval'; intervalSec: number }
  /** Vision model, chosen from the list the Ollama server reports. */
  | { type: 'model'; model: string }
  /** Text model that adds the Arabic vowel marks; applies from the next sentence. */
  | { type: 'tashkeelModel'; model: string }
  /**
   * Which engine adds the marks: the local vowelling model or a text model.
   * The unavailable one is always the fallback, so this decides what is tried
   * first, not what is used when the choice is missing.
   */
  | { type: 'tashkeelEngine'; engine: TashkeelEngine }
  /** Run or skip the Arabic vowelling pass; applies from the next sentence. */
  | { type: 'tashkeel'; on: boolean }
  /**
   * Whether a browser with no speech settings of its own should read sentences
   * out loud. A tab that already chose keeps its own choice.
   */
  | { type: 'speak'; on: boolean }
  /**
   * Point the engine at an AI endpoint. `authorization` is the optional Bearer
   * token; omitting it keeps the credential the server already holds, sending
   * `''` drops it. The value is never echoed back in any DTO.
   */
  | { type: 'ollama'; url: string; authorization?: string }
  /** Frames between hazard checks; 0 turns the check off. */
  | { type: 'hazard'; every: number }
  | { type: 'dedup'; on: boolean }
  /** Turn the record on or off without restarting the server. */
  | { type: 'record'; on: boolean }
  /** How many analyses the record keeps; the oldest go when the limit drops. */
  | { type: 'historyLimit'; rows: number }
  /** Delete every stored frame. The page asks before sending this. */
  | { type: 'clearRecord' }
  /**
   * The switch on the conversation page. Off means no microphone: a tab cannot
   * open one and a turn is refused. Switched off on the server
   * (`PRIVATIC_TALK=0`) this has nothing to switch on.
   */
  | { type: 'talk'; on: boolean }
  /**
   * The two languages of a spoken conversation, chosen together: they are only
   * a pair when they differ, and one press cannot put the page in a state where
   * someone's sentence is handed back to them.
   */
  | { type: 'talkPair'; my: SpokenLanguage; their: SpokenLanguage }
  /**
   * The two models of a conversation: the one that reads the microphone and the
   * one that writes the answer. Chosen from the same model list, and never the
   * vision model, which cannot take audio.
   */
  | { type: 'talkModels'; speechModel: string; textModel: string }
  /**
   * The model that names the language of a spoken sentence. Empty hands that
   * back to the model that answers, which is how the conversation starts. A
   * name here is the one thing a person can add to what one turn costs.
   */
  | { type: 'talkLanguageModel'; model: string }
  /** Whether the other person's sentence is read aloud as well as shown. */
  | { type: 'talkSpeakTheirs'; on: boolean }
  /**
   * Start reading the room. The room's variety and the channels come with the
   * start rather than as separate settings: a session with no channels has
   * nothing to do, and starting with a channel list that is not the one shown is
   * exactly the mistake a control should not be able to make.
   */
  | { type: 'sessionStart'; variety: VarietyId; channels: string[] }
  /** Stop reading the room. Whatever is still queued is dropped, and said so. */
  | { type: 'sessionStop' }
  /**
   * Change the channels while the room is being read. The room's variety does
   * not change under a running session — captions before the change would be
   * standardised from a different declaration than the ones after it.
   *
   * A channel is named by its id alone (`ar`, `ar-eg!`), and the server derives
   * the variety and the mode from it: the id is what every caption is filed
   * under, so it is the only thing worth sending and the only thing trusted.
   */
  | { type: 'sessionChannels'; channels: string[] }
  /** Delete every stored caption. The page asks first. */
  | { type: 'sessionClear' }
  /** Start or stop writing the audio and text of the room to a folder. */
  | { type: 'sessionKeepAudio'; on: boolean }
  /** Delete every stored turn of the conversation. The page asks first. */
  | { type: 'clearTurns' }
  /**
   * Rewrite one rule the models are given, or hand it back to the one this build
   * ships with by sending empty text.
   *
   * One command for both rules rather than one each: the pages show whatever
   * `runtime.prompts` lists, so a client never has to know how many rules exist.
   */
  | { type: 'prompt'; kind: PromptKind; text: string }
  /**
   * Forget every remembered setting and hand this run back to the environment
   * variables. The page asks before sending this; it does not touch what this
   * browser holds locally, which is a separate button.
   */
  | { type: 'resetSettings' }
  /** The conference's own models. Empty means the conversation's model. */
  | { type: 'conferenceModels'; speechModel: string; textModel: string }
  /** Download a model onto the Ollama server, or retry one that failed. */
  | { type: 'modelDownload'; model: string }
  /** Stop a download, or clear one that failed. */
  | { type: 'modelDownloadCancel'; model: string };
