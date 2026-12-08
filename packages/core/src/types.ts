/**
 * Shared types for the assistive-vision POC.
 *
 * Design goals:
 *  - FrameSource is the only abstraction the pipeline depends on, so the same
 *    "brain" can be driven by a webcam, a folder of images (tests / CI), or a
 *    phone camera later.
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

/**
 * A language the app can answer in and speak. Adding one = an entry in
 * `audio/languages.ts` LANGUAGE_TABLE + a prompt block in `vision/prompts.ts`.
 */
export type SpokenLanguage = 'en' | 'de' | 'ar' | 'tr';

/**
 * What adds the Arabic vowel marks.
 *
 * `ichkil` is a 5.6 million parameter vowelling model that runs on the CPU in
 * milliseconds and never rewrites a word; it needs the optional `ichkil`
 * package, so it is not always available. `llm` asks a text model through
 * Ollama, which always works where a model is installed but is slower and can
 * change a word. An unavailable engine falls back to the other one, and a
 * failed pass falls back to the caption as the vision model wrote it.
 */
export type TashkeelEngine = 'ichkil' | 'llm';

/** Data describing one supported language, so no host branches on the code. */
export interface SpeechLanguage {
  code: SpokenLanguage;
  /** English name, for a mixed-language picker. */
  name: string;
  /** Name in its own language, what a user recognises. */
  nativeName: string;
  /** BCP-47 tag handed to `speechSynthesis` / used to match voices. */
  tag: string;
  /** True when the script reads right to left. */
  rtl: boolean;
}

/**
 * One pickable language: the static table entry annotated with what this
 * machine and model can actually do. Both hosts build their picker from
 * `languageOptions()` so their lists agree.
 */
export interface LanguageOption extends SpeechLanguage {
  /** Name of the installed voice that would speak it, `''` when none can. */
  voice: string;
  /**
   * False only when the model is *known* not to answer in this language. This
   * is the flag that may disable a pick.
   */
  supports: boolean;
  /**
   * False for an unrecognised model family, whose answers are untested. A note,
   * never a lockout: an untested family is still offered every language.
   */
  known: boolean;
}

/**
 * One model pulled on the Ollama server, and whether it can take an image.
 * `vision` is `null` when the server reports no capabilities at all, which is
 * not the same claim as `false`.
 */
export interface ModelInfo {
  name: string;
  vision: boolean | null;
}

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

/**
 * How one analysis ended. `description` produced a sentence; every other value
 * explains why there was none.
 *
 * `no-result` = the model reported nothing, `empty` = no usable text at all,
 * `deduped` = the text was a near-duplicate of a recent one,
 * `error` = the model call failed.
 */
export type AnalysisOutcome = 'description' | 'no-result' | 'empty' | 'deduped' | 'error';

/**
 * True when `value` names an outcome. A host that accepts one from an untrusted
 * boundary (query string, JSON body) validates with this before casting, so an
 * arbitrary URL fragment never reaches a SQL parameter.
 */
export function isAnalysisOutcome(value: unknown): value is AnalysisOutcome {
  return (
    value === 'description' ||
    value === 'no-result' ||
    value === 'empty' ||
    value === 'deduped' ||
    value === 'error'
  );
}

/**
 * Everything one analysis consumed and produced, for later inspection.
 *
 * `description` and `silent` exist to drive speech, so they drop the parts
 * that would explain a bad answer. This record keeps them: the prompt exactly
 * as the model saw it, and the outcomes that never reach the user (a repeat
 * that was deduped, a call that failed). Hosts persist it; core emits it and
 * stores nothing.
 */
export interface AnalysisRecord {
  outcome: AnalysisOutcome;
  /** System prompt handed to the model, verbatim. */
  system: string;
  /** User prompt handed to the model, verbatim. */
  prompt: string;
  mode: AssistMode;
  /** Question in effect for `ask` mode, `''` when unset. */
  question: string;
  model: string;
  /** Language the prompts were rendered in — they are language-dependent. */
  language: SpokenLanguage;
  /** `Frame.source`: the capturing `FrameSource.id`, plus the scene for demo frames. */
  source: string;
  /** Source frame sequence number; a hazard pass reuses the frame's. */
  frameSeq: number;
  capturedAt: number;
  /** Milliseconds the model call took, measured up to the failure. */
  latencyMs: number;
  /** Model output after normalisation, `''` for `error`. */
  text: string;
  /** Failure message, `''` unless the outcome is `error`. */
  error: string;
  /** Wall-clock time the sentence was spoken, `0` unless it was. */
  spokenAt: number;
  /** The analysed image, original bytes. */
  image: Buffer;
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
