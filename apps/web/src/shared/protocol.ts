/**
 * What the browser is told about, and what it may ask the server to do.
 *
 * Deliberately dependency-free apart from a type-only import of the assist-mode
 * union, so client components can import it without dragging the Node-only
 * engine into the browser bundle.
 */
import type { AssistMode, Priority } from '@web3web4/privatic-core/types';

/**
 * The source's name before the camera has actually been opened.
 *
 * The server puts it in `StatsDto.source`, and the browser uses the same word
 * for its own placeholder, so it lives in the shared layer rather than being
 * spelled twice.
 */
export const SOURCE_PENDING = 'starting…';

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
  };
  mode: AssistMode;
  question: string;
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
  | { type: 'caption'; caption: CaptionDto }
  | { type: 'silent'; silent: SilentDto }
  | { type: 'stats'; stats: StatsDto }
  /** A new thumbnail is ready to fetch; sent even when the caption was deduped. */
  | { type: 'frame'; seq: number }
  | { type: 'log'; level: 'error' | 'warn' | 'info' | 'debug'; text: string }
  | { type: 'health'; health: HealthDto };

/** Requests the browser may POST. */
export type ClientCommand =
  | { type: 'mode'; mode: AssistMode; question?: string }
  | { type: 'describe'; mode?: AssistMode }
  | { type: 'question'; question: string }
  | { type: 'run'; run: boolean }
  | { type: 'health' };
