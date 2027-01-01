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
export type AssistMode =
  'guide' | 'read' | 'find' | 'person' | 'social' | 'hazard' | 'ask';

/** Speech urgency. `high` interrupts the current utterance. */
export type Priority = 'low' | 'normal' | 'high';

/**
 * A language the app can answer in and speak. Adding one = an entry in
 * `audio/languages.ts` LANGUAGE_TABLE + a prompt block in `vision/prompts.ts`.
 */
export type SpokenLanguage = 'en' | 'de' | 'ar' | 'tr';

/** The vowellers that run on this machine. */
export type LocalVowellerName = 'ichkil' | 'catt' | 'kuwain';

/** One source of Arabic vowel marks. */
export type TashkeelEngine = LocalVowellerName | 'llm';

export const TASHKEEL_ENGINES: readonly TashkeelEngine[] = [
  'ichkil',
  'catt',
  'kuwain',
  'llm',
];

export function isTashkeelEngine(value: unknown): value is TashkeelEngine {
  return (TASHKEEL_ENGINES as readonly unknown[]).includes(value);
}

export interface TashkeelSelection {
  engines: readonly TashkeelEngine[];
  preferred: TashkeelEngine;
}

export function isTashkeelSelection(
  value: unknown,
): value is TashkeelSelection {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('engines' in value) ||
    !Array.isArray(value.engines) ||
    !value.engines.length ||
    !value.engines.every(isTashkeelEngine) ||
    new Set(value.engines).size !== value.engines.length ||
    !('preferred' in value) ||
    !isTashkeelEngine(value.preferred)
  )
    return false;
  return value.engines.includes(value.preferred);
}

/** `ichkil,catt:catt`: selected engines, then the preferred engine. */
export function parseTashkeelSelection(
  value: string,
): TashkeelSelection | null {
  const parts = value.trim().toLowerCase().split(':');
  if (parts.length !== 2) return null;
  const candidate = {
    engines: (parts[0] ?? '').split(',').map((name) => name.trim()),
    preferred: (parts[1] ?? '').trim(),
  };
  return isTashkeelSelection(candidate) ? candidate : null;
}

export function formatTashkeelSelection(selection: TashkeelSelection): string {
  return `${selection.engines.join(',')}:${selection.preferred}`;
}

export function vowellersFor(
  selection: TashkeelSelection,
): LocalVowellerName[] {
  return selection.engines.filter(
    (engine): engine is LocalVowellerName => engine !== 'llm',
  );
}

/**
 * What one local voweller can do right now, so a host can tell the user why
 * their pick will not run, or that it is loading.
 */
export interface TashkeelEngineStatus {
  /** Its package or weights are on disk. */
  installed: boolean;
  /** It is loaded and answers. */
  ready: boolean;
  /** Loading it failed; `detail` says why. */
  failed: boolean;
  /** It is loading; `ready` follows. */
  loading: boolean;
  /** One line explaining the state, `''` when there is nothing to report. */
  detail: string;
}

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
  /**
   * Whether the server says this model accepts an image. `null` when the server
   * reported no capability list for it, so the caller can fall back to a name
   * table instead of assuming the model is text-only.
   */
  vision: boolean | null;
  /**
   * Whether the server says this model accepts audio. `null` follows the same
   * rule as `vision`. A model without it answers a transcription request with
   * 400, so a picker that offers only audio models never offers one that fails.
   */
  audio?: boolean | null;
  /** Whether the model answers text at all; an embedding model does not. */
  text?: boolean | null;
  /** Size on the server's disk, or `null` when the server did not say. */
  sizeBytes?: number | null;
}

/** A model Ollama holds in memory. */
export interface LoadedModel {
  name: string;
  /** Memory it takes, or `null` when the server did not say. */
  bytes: number | null;
  /** Tokens it was loaded with room for; a long one costs much memory. */
  contextLength: number | null;
}

/** How far a model download has come, as Ollama reports it. */
export interface PullProgress {
  /** Ollama's own words for the step, for example "pulling manifest". */
  status: string;
  completedBytes: number;
  /** 0 until the server has named the size of the files. */
  totalBytes: number;
}

/**
 * One thing one person said, and the same thing in the other language.
 *
 * A spoken conversation is the one output of this system with no camera frame in
 * it, so it is not an `AnalysisRecord`: there is no image, no prompt table entry,
 * no mode and no dedup state. What it does carry is a pair of speakers, because
 * the point of the exchange is that two people who share no language can follow
 * it — the answer is for the person who did not speak.
 *
 * `text` and `answer` are what the models actually said. `heard` and `spoken`
 * name the languages, and the two are never the same on a turn that worked.
 */
export interface ConversationTurn {
  /**
   * Increasing, and not reused by a later conversation or process, so a record
   * can key on it and a host can sort and de-duplicate.
   */
  seq: number;
  /** When the input was finished (ms since epoch). */
  saidAt: number;
  /** Who spoke, as the host named them. */
  speaker: string;
  /** What was understood, in `heard`. Empty when nothing was recognised. */
  text: string;
  /** The same words in `answer`, or `null` when the exchange did not get this far. */
  translation: string | null;
  /** The language the input arrived in. */
  heard: SpokenLanguage;
  /** The language the answer is in. */
  answer: SpokenLanguage;
  /**
   * Milliseconds from the end of the sentence to the finished answer: the host's
   * waits before the turn, and the turn itself.
   */
  latencyMs: number;
  steps: StepTiming[];
  /**
   * The length of the audio a person said: the slice of the room, or one press.
   * Absent for typed words.
   */
  audioMs?: number;
  /** When the answer was ready, which is when a page could show it. */
  readyAt?: number;
  /** The model that read the audio, and the one that rewrote the sentence. */
  transcribeModel: string;
  translateModel: string;
  /** Whether this turn may be spoken. False when it is noise or the answer is not safe. */
  speak: boolean;
  /** Why this turn produced nothing spoken. */
  outcome: TurnOutcome;
  /** How the input arrived: the microphone or the keyboard. */
  via: 'voice' | 'text';
}

/**
 * One caption: one segment of a room, shown in one channel.
 *
 * A caption is not a turn. A turn is one person speaking to one other person and has
 * exactly two sides; a session reads one segment once and answers it for every channel
 * listening, so the sentence the room said is shared and only the answer differs. It is
 * declared here because it crosses the core boundary: the web host puts it on an event,
 * the record stores it, and a page renders it.
 */
export interface CaptionRecord {
  /** Monotonic per session, so a page can sort captions that arrive out of order. */
  seq: number;
  /** Which cut of the room's audio this is. Two channels share one segment number. */
  segment: number;
  /** When the segment started, from the capture layer. */
  saidAt: number;
  /** The channel this caption is for, as the host named it. */
  channel: string;
  /** The variety this caption is written in. */
  variety: string;
  /** The variety the room was declared to speak. */
  roomVariety: string;
  /**
   * The sentence this caption was made from. For a channel that shows the words
   * as heard it is those words; for every other channel it is the standard form
   * of the room's sentence, which is the text the translation was built on.
   */
  source: string;
  /** What the listener sees. Same as `source` for a channel that shows the words as heard. */
  text: string;
  /**
   * Whether the sentence in `text` came from a dialect rewrite of the room's words.
   * A channel that shows the words as heard was not rewritten, whatever the room
   * was speaking.
   */
  rewritten: boolean;
  /** Why the caption is what it is. */
  outcome: CaptionOutcome;
  /** Which rule refused an answer, when one did. */
  rule?: string;
  /**
   * The sentences of a `partial` caption that have no translation, in the room's
   * words. `text` holds "…" where each was.
   */
  untranslated?: string;
  /** Something a reader should doubt, such as a number missing from the caption. */
  warning?: string;
  /** Milliseconds from the speaker's pause that ended the segment to this caption. */
  latencyMs: number;
  /**
   * The work done once for the segment, as far as this caption waited for it: the
   * pause, the queue, the transcription and the standard form.
   */
  sharedSteps: StepTiming[];
  /**
   * Why the room's dialect has no standard form, when it has none. A caption that
   * carries it was made from the words as heard, and a page says so.
   */
  standardRule?: string;
  /** The work of this channel only. */
  steps: StepTiming[];
  /** Length of the slice of audio the caption was made from. */
  audioMs?: number;
  /** When the caption was ready, which is when a page could show it. */
  readyAt?: number;
  transcribeModel: string;
  translateModel: string;
}

/**
 * Why one caption says what it says.
 *
 * `source-only` is the important one: the channel's answer was refused, so the
 * listener is shown the room's own words and told why. Showing nothing would look like
 * the speaker said nothing; showing a refused answer as a translation would put words
 * in their mouth.
 */
export type CaptionOutcome =
  /** The caption is what the listener asked for. */
  | 'ok'
  /** Some sentences were translated; `untranslated` holds the others. */
  | 'partial'
  /** The answer was refused or failed, so the room's words are shown instead. */
  | 'source-only';

/** Captions that will never arrive. Always announced; a gap is never silent. */
export interface SessionGap {
  /** When the gap was detected. */
  at: number;
  /** How many segments were refused. */
  segments: number;
  /** Number range those segments would have had, for a page that shows the hole. */
  firstSegment: number;
  lastSegment: number;
  /** Why. `overflow` means the models could not keep up with the room. */
  reason: 'overflow' | 'stopped';
  /** Every channel that missed them. */
  channels: string[];
}

/**
 * A variety of a language that a session can be told the room speaks.
 *
 * Declared here because a page picks it: the identifier crosses the host boundary
 * while the table behind it stays in `conversation/variety.ts`.
 */
export type VarietyId = 'en' | 'de' | 'tr' | 'ar' | 'ar-eg';

/**
 * One listener's language in a continuous session.
 *
 * `source` shows the words exactly as the room said them — no model call, and
 * what every channel shows when an answer was refused. `target` shows the
 * sentence rewritten into `variety`, which is also how a dialect's standard form
 * becomes a column of its own.
 */
export interface SessionChannel {
  /** Stable id chosen by the host; it travels on every caption and event. */
  id: string;
  variety: VarietyId;
  mode: 'source' | 'target';
}

/** What one segment of the room produced, before any channel answered it. */
export interface SegmentInfo {
  segment: number;
  /** When the segment started, as the capture layer reported it. */
  saidAt: number;
  /** Length of the audio, so a page can show how much of the room this was. */
  durationMs: number;
  /** A segment cut by the ceiling rather than by a silence gap. */
  forced: boolean;
  /**
   * Whether captions follow. False means the room said nothing that could be
   * captioned, which a page shows as a gap rather than as a failure.
   */
  spoken: boolean;
  outcome: 'ok' | 'quiet' | 'no-words' | 'timeout' | 'failed';
  /** Milliseconds the segment spent, so a slow room is visible. */
  latencyMs: number;
  /** Set when the audio model was the problem, in the words it used. */
  error?: string;
}

/**
 * Why a turn ended the way it did. Mirrors {@link SilentReason} in shape, not in meaning.
 *
 * A finished turn carries `ok`, `none`, `language-mismatch` or `too-much`. The other
 * three are what a host records for a press that produced no turn at all — a room
 * that stayed quiet, a call that ran out of time, a call that failed — so the record
 * can hold one row per press, including the presses that said nothing.
 */
export type TurnOutcome =
  /** Both sides are present and may be spoken. */
  | 'ok'
  /** Nothing was recognised: a cough, a tap, a room that stayed quiet. */
  | 'silent'
  /** The model answered with something that is not a sentence. */
  | 'none'
  /** The answer mixed scripts, so it would have been read as broken words. */
  | 'language-mismatch'
  /** The answer was far longer than the sentence, so it was not only a translation. */
  | 'too-much'
  /** A model call was cut short by its deadline. */
  | 'timeout'
  /** A model call failed: the server was gone, or the model is not installed. */
  | 'error';

/**
 * One step a person waited for, on the way to an output.
 *
 * `end-of-speech`, `upload`, `decode` and `speech-start` happen in a host; the
 * others happen in core. `queue` is a segment waiting for the one before it.
 */
export type PipelineStep =
  | 'end-of-speech'
  | 'upload'
  | 'decode'
  | 'queue'
  | 'look'
  | 'repair'
  | 'hear'
  | 'language'
  | 'rewrite'
  | 'answer'
  | 'vowelling'
  | 'speech-start';

export type VowellerOutcome =
  | 'contributed'
  | 'not-installed'
  | 'loading'
  | 'load-failed'
  | 'not-ready'
  | 'too-long'
  | 'timed-out'
  | 'busy'
  | 'rejected'
  | 'request-failed';

export interface VowellerAttempt {
  engine: TashkeelEngine;
  outcome: VowellerOutcome;
}

/**
 * How long one step of one output took. A step that did not run has no entry, and
 * the channels of a session overlap, so entries are never a total.
 */
export interface StepTiming {
  step: PipelineStep;
  ms: number;
  /** The part of `ms` the model server spent loading the model. */
  loadMs?: number;
  /** The model or engine that was asked, when the step asks one. */
  model?: string;
  /** Per-caption outcomes, captured when the vowel engines were asked. */
  vowellers?: VowellerAttempt[];
}

/**
 * What one person said, before it is answered. A host may show it at once; it is
 * never spoken, because the {@link ConversationTurn} that follows decides that.
 */
export interface HeardTurn {
  seq: number;
  saidAt: number;
  text: string;
  heard: SpokenLanguage;
  answer: SpokenLanguage;
  via: 'voice' | 'text';
}

/** A description produced by the vision model for one frame. */
export interface Description {
  steps: StepTiming[];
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
export type AnalysisOutcome =
  'description' | 'no-result' | 'empty' | 'deduped' | 'error';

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
 * A model answer that was not spoken as the model wrote it, because the sentence
 * carried letters from another script.
 *
 * Speech never sees `raw`: a voice reading a half-Arabic sentence out loud
 * teaches the listener to distrust it. The text is still worth showing, because a
 * leak is only fixable if someone can see it, and the answer it became is worth
 * showing next to it.
 */
export interface DiscardedInfo {
  mode: AssistMode;
  frameSeq: number;
  /** The normalised answer as the model wrote it, foreign letters included. */
  raw: string;
  /**
   * `retried`  = a second answer about the same frame replaced it,
   * `pruned`   = the clauses that held the foreign letters were dropped,
   * `rejected` = nothing was spoken for this frame.
   */
  outcome: 'retried' | 'pruned' | 'rejected';
  /** What was spoken instead, `null` when nothing was. */
  spoken: string | null;
  /** Milliseconds the repair attempt took, on top of the first model call. */
  repairMs: number;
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
  steps: StepTiming[];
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
