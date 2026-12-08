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
  LanguageOption,
  Priority,
  SpokenLanguage,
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
export type WebSourceKind = (typeof WEB_SOURCE_KINDS)[number];

/** A sentence the engine produced, ready to render (and optionally speak). */
export interface CaptionDto {
  text: string;
  mode: AssistMode;
  frameSeq: number;
  capturedAt: number;
  spokenAt: number;
  latencyMs: number;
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
  /** Whether repeated sentences are silenced. */
  dedup: boolean;
  /** Whether frames are being written to the SQLite record. */
  recording: boolean;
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
  /** Models pulled on the Ollama server. */
  models: string[];
  /** Why the model list is empty, e.g. Ollama is not running. Null on success. */
  modelsError: string | null;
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

/** Machine health, flattened from core's `HealthReport`. */
export interface HealthDto {
  ok: boolean;
  checkedAt: number;
  cached: boolean;
  problems: number;
  items: { status: 'ok' | 'warn' | 'problem'; group: string; text: string; hint?: string }[];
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
     * Whether the Arabic tashkeel pass runs (`PRIVATIC_TASHKEEL`).
     *
     * Configuration, like the rest of this block: it is fixed at startup and
     * cannot be changed by a command, which is exactly why the page may show it
     * without lying about a live value.
     */
    tashkeel: boolean;
    /** Text model the tashkeel pass asks (`PRIVATIC_TASHKEEL_MODEL`). */
    tashkeelModel: string;
  };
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
   * Server-side speech default (`PRIVATIC_SPEAK`). The browser treats it as a
   * first-run default only; its own toggle wins once the user has used it.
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
  /** Base URL of the Ollama server. */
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
  /** Delete every stored frame. The page asks before sending this. */
  | { type: 'clearRecord' };
