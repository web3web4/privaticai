/**
 * Cutting a stream of microphone samples into things a speech model can read.
 *
 * The speech model takes one whole recording per call, so a room that talks for an
 * hour is not one recording: it is a series of utterances, and the only way to find
 * them without a model is the level of the sound. A level above a floor starts a
 * segment and silence for a moment ends it. A speaker who leaves no such silence
 * would make captions minutes late, so a long segment also ends at a shorter pause,
 * and at the ceiling it is cut at the quietest recent moment rather than inside a
 * word. The floor follows the room: steady noise must not read as speech, and a
 * quiet speaker in a quiet room must not read as silence.
 *
 * Nothing here opens a microphone or a network. It is arithmetic over 16-bit signed
 * mono samples, so it runs the same on a server, in a browser (the samples arrive as
 * `Uint8Array` either way), and in a test with a hand-built buffer.
 *
 * A segment is returned whole, with its `startedAt`: the time the first sample of it
 * was pushed, so a caption can be placed in the order it was said even when the
 * answer for it arrives later.
 */
import { SPEECH_SAMPLE_RATE } from './pcm.js';

/** Milliseconds of audio kept before the speech starts, so the first syllable survives. */
const DEFAULT_LEAD_IN_MS = 400;

/** How long the level must stay under the floor before a segment is considered ended. */
const DEFAULT_SILENCE_GAP_MS = 700;

/** Past this length a segment takes the next short pause as its end. */
const DEFAULT_SOFT_SPEECH_MS = 10_000;

/** The pause that ends a segment past {@link DEFAULT_SOFT_SPEECH_MS}. */
const DEFAULT_SOFT_SILENCE_GAP_MS = 250;

/** A segment is thrown away below this, the way a too-short tap on Talk is. */
const DEFAULT_MIN_SPEECH_MS = 400;

/**
 * A speaker who will not stop is cut here. It stays under the 30 s a Gemma 4
 * speech model takes in one clip, so the server never splits a segment itself.
 */
const DEFAULT_MAX_SPEECH_MS = 22_000;

/** How far back from the ceiling a quieter place to cut is looked for. */
const CUT_SEARCH_MS = 5_000;

/** The stretch whose average level says how quiet a place to cut is. */
const CUT_WINDOW_MS = 100;

/** A place is only worth cutting early when it is this much quieter than the end. */
const CUT_CLEARLY_QUIETER = 0.8;

/** The floor used until the room has been heard for {@link NOISE_MIN_STEPS}. */
const START_LEVEL_FLOOR = 0.01;

/** The floor never goes under this in a silent room, nor over the other in a loud one. */
const MIN_LEVEL_FLOOR = 0.003;
const MAX_LEVEL_FLOOR = 0.05;

/** How far above the background noise a sound must be. */
const NOISE_MARGIN = 3;

/** The background noise is the level this share of recent steps stays under. */
const NOISE_PERCENTILE = 0.1;

/** Levels kept to estimate the noise, one per 10 ms. */
const NOISE_WINDOW_STEPS = 1_000;

/** Steps heard before the estimate is used, and between two estimates. */
const NOISE_MIN_STEPS = 50;

/** One utterance cut out of the stream. */
export interface SpeechSegment {
  /** 16-bit signed mono PCM at the segmenter's rate — send it to `toWav16kMono()`. */
  pcm: Buffer;
  /** Milliseconds since epoch, taken when the segment's first sample arrived. */
  startedAt: number;
  /** Samples, so a duration is arithmetic rather than a guess. */
  samples: number;
  /** True when the segment hit the ceiling rather than a silence gap. */
  forced: boolean;
  /** Silence at the end of the segment: the wait that closed it. */
  quietMs?: number;
}

export interface SegmenterOptions {
  /** Sample rate of what is pushed in. Defaults to {@link SPEECH_SAMPLE_RATE}. */
  sampleRate?: number;
  /** Fixed root-mean-square floor, 0 to 1. Without it the floor follows the room. */
  levelFloor?: number;
  /** Silence that ends a segment. */
  silenceGapMs?: number;
  /** Length after which `softSilenceGapMs` is enough to end a segment. */
  softSpeechMs?: number;
  /** The shorter silence that ends a long segment. */
  softSilenceGapMs?: number;
  /** Audio kept before the speech starts. */
  leadInMs?: number;
  /** Shorter than this, the segment is dropped as a noise. */
  minSpeechMs?: number;
  /** Longest segment; it is cut and reported as `forced`. */
  maxSpeechMs?: number;
}

/** What a segmenter did with one `push()`, so a host can log and bound a backlog. */
export interface SegmenterResult {
  /** Segments that ended during this push, in the order they were said. */
  segments: SpeechSegment[];
  /** Samples accepted. */
  received: number;
  /** Segments dropped for being shorter than `minSpeechMs`, so far. */
  discarded: number;
}

/** 16-bit signed samples are two bytes each. */
const BYTES_PER_SAMPLE = 2;

/** One measured step of the stream. */
interface Step {
  data: Buffer;
  samples: number;
  level: number;
  loud: boolean;
}

function rms(pcm: Buffer, from: number, to: number): number {
  let sum = 0;
  let count = 0;
  for (let i = from; i + BYTES_PER_SAMPLE <= to; i += BYTES_PER_SAMPLE) {
    const s = pcm.readInt16LE(i) / 32_768;
    sum += s * s;
    count++;
  }
  return count === 0 ? 0 : Math.sqrt(sum / count);
}

/**
 * A bounder of a continuous microphone stream.
 *
 * `push()` is called with whatever the capture layer produced — 20 ms, 100 ms, it
 * does not matter — and returns the segments that ended inside it.
 *
 * The object holds audio in memory: at most the lead-in plus one segment. A host
 * that pushes faster than the models answer must bound its own backlog; this class
 * does not queue, it only cuts.
 */
export class SpeechSegmenter {
  private readonly sampleRate: number;
  private readonly fixedFloor: number | null;
  private readonly leadInSamples: number;
  private readonly silenceGapSamples: number;
  private readonly softSpeechSamples: number;
  private readonly softSilenceGapSamples: number;
  private readonly minSpeechSamples: number;
  private readonly maxSpeechSamples: number;
  private readonly cutSearchSamples: number;
  private readonly stepSamples: number;

  /** Audio held before speech started, newest at the end. */
  private leadIn: Step[] = [];
  private leadInLength = 0;
  /** The segment being built; `null` while the room is quiet. */
  private current: Step[] | null = null;
  private currentSamples = 0;
  private currentStart = 0;
  /**
   * Where the sound inside the current segment starts and ends, counted in samples
   * of the segment itself.
   *
   * The shortest-speech rule has to measure this and not the segment's length: a
   * segment always carries its lead-in, so a length test would let a single knock
   * through as a sentence.
   */
  private speechStart = 0;
  private speechEnd = 0;
  /** Samples of continuous silence at the end of the current segment. */
  private silenceSamples = 0;
  /**
   * Whether the current segment carries on a forced cut. Its few last words may be
   * shorter than the shortest sentence, and they are still words.
   */
  private continuation = false;
  /** Bytes that could not form a sample, carried to the next push. */
  private remainder: Buffer | null = null;
  private discarded = 0;
  /** Recent levels, a ring, for the noise estimate. */
  private levels: number[] = [];
  private heardSteps = 0;
  private floor = START_LEVEL_FLOOR;

  constructor(opts: SegmenterOptions = {}) {
    this.sampleRate = opts.sampleRate ?? SPEECH_SAMPLE_RATE;
    this.fixedFloor = opts.levelFloor ?? null;
    const samples = (ms: number) => msToSamples(ms, this.sampleRate);
    // The level is measured every 10 ms, the same resolution the browser recorder uses.
    this.stepSamples = samples(10);
    const leadInMs = opts.leadInMs ?? DEFAULT_LEAD_IN_MS;
    this.leadInSamples = leadInMs > 0 ? samples(leadInMs) : 0;
    this.silenceGapSamples = samples(
      opts.silenceGapMs ?? DEFAULT_SILENCE_GAP_MS,
    );
    this.softSpeechSamples = samples(
      opts.softSpeechMs ?? DEFAULT_SOFT_SPEECH_MS,
    );
    this.softSilenceGapSamples = samples(
      opts.softSilenceGapMs ?? DEFAULT_SOFT_SILENCE_GAP_MS,
    );
    this.minSpeechSamples = samples(opts.minSpeechMs ?? DEFAULT_MIN_SPEECH_MS);
    this.maxSpeechSamples = samples(opts.maxSpeechMs ?? DEFAULT_MAX_SPEECH_MS);
    this.cutSearchSamples = samples(CUT_SEARCH_MS);
  }

  /** Segments dropped for being too short so far. A host shows this as "noise ignored". */
  get discardedSegments(): number {
    return this.discarded;
  }

  /** True while a segment is open, i.e. someone is mid-sentence. */
  get speaking(): boolean {
    return this.current !== null;
  }

  /**
   * `pcm` is 16-bit signed mono at the configured rate. Returns the segments that
   * ended in it.
   *
   * `at` is when the push happened; a host that captures in chunks passes the chunk's
   * own timestamp so a caption carries when it was said, not when it was read.
   */
  push(pcm: Buffer, at: number = Date.now()): SegmenterResult {
    const received = Math.floor(pcm.byteLength / BYTES_PER_SAMPLE);
    const bytes = this.remainder
      ? Buffer.concat([this.remainder, pcm])
      : Buffer.from(pcm);
    this.remainder = null;
    const whole = bytes.byteLength - (bytes.byteLength % BYTES_PER_SAMPLE);
    if (whole < bytes.byteLength) {
      this.remainder = Buffer.from(bytes.subarray(whole));
    }

    const segments: SpeechSegment[] = [];
    let offset = 0;
    while (offset < whole) {
      const from = offset;
      const take = Math.min(this.stepSamples * BYTES_PER_SAMPLE, whole - from);
      const to = from + take;
      const level = rms(bytes, from, to);
      this.consume(
        {
          data: Buffer.from(bytes.subarray(from, to)),
          samples: take / BYTES_PER_SAMPLE,
          level,
          loud: level >= this.floorFor(level),
        },
        at,
        segments,
      );
      offset = to;
    }
    return { segments, received, discarded: this.discarded };
  }

  /**
   * Whatever is open, as a final segment. Called when capture stops; a half-spoken
   * sentence is still worth a caption.
   */
  flush(): SpeechSegment | null {
    const segment = this.closeSegment(false);
    this.leadIn = [];
    this.leadInLength = 0;
    this.remainder = null;
    return segment;
  }

  /** Forgets everything buffered, for a host that restarted capture. */
  reset(): void {
    this.leadIn = [];
    this.leadInLength = 0;
    this.current = null;
    this.currentSamples = 0;
    this.silenceSamples = 0;
    this.continuation = false;
    this.remainder = null;
    this.discarded = 0;
    this.levels = [];
    this.heardSteps = 0;
    this.floor = START_LEVEL_FLOOR;
  }

  private floorFor(level: number): number {
    if (this.fixedFloor !== null) return this.fixedFloor;
    this.levels[this.heardSteps % NOISE_WINDOW_STEPS] = level;
    this.heardSteps++;
    if (this.heardSteps % NOISE_MIN_STEPS === 0) {
      const sorted = [...this.levels].sort((a, b) => a - b);
      const noise = sorted[Math.floor(sorted.length * NOISE_PERCENTILE)] ?? 0;
      this.floor = Math.min(
        MAX_LEVEL_FLOOR,
        Math.max(MIN_LEVEL_FLOOR, noise * NOISE_MARGIN),
      );
    }
    return this.floor;
  }

  private consume(step: Step, at: number, out: SpeechSegment[]): void {
    if (!this.current) {
      this.pushLeadIn(step);
      if (!step.loud) return;
      const held = this.leadIn;
      this.leadIn = [];
      this.leadInLength = 0;
      this.beginSegment(at, false);
      // The step that started the segment is its last one, and the lead-in before
      // it is not sound.
      for (const item of held) this.append({ ...item, loud: item === step });
      return;
    }

    this.append(step);
    const long = this.currentSamples >= this.softSpeechSamples;
    const gap = long
      ? Math.min(this.softSilenceGapSamples, this.silenceGapSamples)
      : this.silenceGapSamples;
    if (!step.loud && this.silenceSamples >= gap) {
      const closed = this.closeSegment(false);
      if (closed) out.push(closed);
      this.pushLeadIn(step);
      return;
    }
    if (this.currentSamples >= this.maxSpeechSamples) this.cut(at, out);
  }

  /**
   * End a segment at the ceiling. What follows the cut belongs to the next one: a
   * sample heard twice at every cut is a click in the middle of a word.
   */
  private cut(at: number, out: SpeechSegment[]): void {
    const steps = this.current ?? [];
    const tail = steps.splice(this.quietestCut(steps));
    let tailSamples = 0;
    for (const step of tail) tailSamples += step.samples;
    this.currentSamples -= tailSamples;
    const closed = this.closeSegment(true);
    if (closed) out.push(closed);
    this.beginSegment(at - (tailSamples * 1_000) / this.sampleRate, true);
    for (const step of tail) this.append(step);
  }

  /** How many steps stay in the segment being cut. */
  private quietestCut(steps: readonly Step[]): number {
    const window = Math.max(
      1,
      Math.round(
        msToSamples(CUT_WINDOW_MS, this.sampleRate) / this.stepSamples,
      ),
    );
    const search = Math.min(this.cutSearchSamples, this.currentSamples / 2);
    const earliest = Math.max(
      window,
      steps.length - Math.floor(search / this.stepSamples),
    );
    const levelBefore = (end: number) => {
      let sum = 0;
      for (let i = end - window; i < end; i++) sum += steps[i]?.level ?? 0;
      return sum / window;
    };
    let best = steps.length;
    let quietest = levelBefore(steps.length) * CUT_CLEARLY_QUIETER;
    for (let end = steps.length - 1; end >= earliest; end--) {
      const level = levelBefore(end);
      if (level < quietest) {
        quietest = level;
        best = end - Math.floor(window / 2);
      }
    }
    return best;
  }

  private beginSegment(at: number, continuation: boolean): void {
    this.current = [];
    this.currentSamples = 0;
    this.currentStart = at;
    this.silenceSamples = 0;
    this.speechStart = 0;
    this.speechEnd = 0;
    this.continuation = continuation;
  }

  private append(step: Step): void {
    if (!this.current) return;
    const before = this.currentSamples;
    this.current.push(step);
    this.currentSamples += step.samples;
    if (step.loud) {
      if (this.speechEnd === 0) this.speechStart = before;
      this.speechEnd = this.currentSamples;
      this.silenceSamples = 0;
    } else {
      this.silenceSamples += step.samples;
    }
  }

  /** The step that just arrived is always held, so a segment can start on it. */
  private pushLeadIn(step: Step): void {
    this.leadIn.push(step);
    this.leadInLength += step.samples;
    while (this.leadInLength > this.leadInSamples && this.leadIn.length > 1) {
      const first = this.leadIn.shift();
      if (!first) break;
      this.leadInLength -= first.samples;
    }
  }

  private closeSegment(forced: boolean): SpeechSegment | null {
    const steps = this.current;
    const samples = this.currentSamples;
    const startedAt = this.currentStart;
    const spoken = this.speechEnd - this.speechStart;
    const continuation = this.continuation;
    this.current = null;
    this.currentSamples = 0;
    this.silenceSamples = 0;
    this.continuation = false;
    if (!steps || samples === 0) return null;
    if (!forced) {
      if (continuation && spoken === 0) return null;
      if (!continuation && spoken < this.minSpeechSamples) {
        this.discarded++;
        return null;
      }
    }
    return {
      pcm: Buffer.concat(steps.map((step) => step.data)),
      startedAt,
      samples,
      forced,
      quietMs: Math.round(
        (Math.max(0, samples - this.speechEnd) * 1_000) / this.sampleRate,
      ),
    };
  }
}

function msToSamples(ms: number, sampleRate: number): number {
  return Math.max(1, Math.round((ms * sampleRate) / 1_000));
}
