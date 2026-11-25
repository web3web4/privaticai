/**
 * Shared types for the assistive-vision POC.
 *
 * Design goals:
 *  - FrameSource is the only abstraction the pipeline depends on, so the same
 *    "brain" can be driven by a webcam, an IP camera (V720/Naxclow), a folder
 *    of images (tests / CI), or a phone camera later.
 *  - Everything downstream of `Frame` is plain data + HTTP, so it is portable
 *    to Windows/Linux and eventually to a React-Native shell on mobile.
 */

/** A single captured image. Payload is JPEG (or PNG) bytes as produced by the source. */
export interface Frame {
  /** Image payload (JPEG from ffmpeg/cameras, PNG from the demo path). */
  jpeg: Buffer;
  /** Wall-clock capture time (ms since epoch). */
  capturedAt: number;
  /** Which source produced it (label, e.g. "avfoundation:0"). */
  source: string;
  /** Monotonic sequence number from the source. */
  seq: number;
}

/**
 * Assistive task the model is asked to perform.
 * `ask` needs a question (config `question`); every other mode is a standing
 * prompt. Adding a mode = one entry in prompts.ts MODES + this union.
 */
export type AssistMode = 'guide' | 'read' | 'find' | 'person' | 'social' | 'hazard' | 'ask';

/** Speech urgency. `high` interrupts the current utterance. */
export type Priority = 'low' | 'normal' | 'high';

/** A description produced by the vision model for one frame. */
export interface Description {
  text: string;
  frameSeq: number;
  capturedAt: number;
  spokenAt: number;
  /** Milliseconds the model call took. */
  latencyMs: number;
  model: string;
  mode: AssistMode;
  /** Speech urgency; drives interruption/priority in the audio layer. */
  priority: Priority;
  /** True if the sentence was actually spoken aloud (dedup may suppress it). */
  spoken: boolean;
}

export interface FrameSource {
  /** Human readable id, e.g. "file:/tmp/frames". */
  readonly id: string;
  /** Begin acquiring frames. Must be safe to call once. */
  start(): Promise<void>;
  /** Return the most recent frame, or null if none yet. Cheap, non-blocking. */
  latest(): Frame | null;
  /** Wait until at least one frame is available (or timeout). */
  waitForFirstFrame(timeoutMs: number): Promise<Frame | null>;
  /** Most recent acquisition failure, if any — used to explain a black screen. */
  readonly lastErrorMessage?: string;
  stop(): Promise<void>;
}
