/**
 * Cutting a stream of microphone samples into things a speech model can read.
 *
 * The speech model takes one whole recording per call, so a room that talks for an
 * hour is not one recording: it is a series of utterances, and the only way to find
 * them without a model is the level of the sound. That is the same test the browser
 * recorder already applies to one press of the Talk page — a level above a floor
 * starts a sentence, silence for a moment ends it, and a hard ceiling cuts a
 * sentence that will not end. The defaults are copied from that recorder on purpose:
 * a session should cut a sentence the way a press already cuts one, or the same
 * person's speech produces two different results depending on which page they used.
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
const DEFAULT_LEAD_IN_MS = 4_000;

/** How long the level must stay under the floor before a segment is considered ended. */
const DEFAULT_SILENCE_GAP_MS = 700;

/** A segment is thrown away below this, the way a too-short tap on Talk is. */
const DEFAULT_MIN_SPEECH_MS = 400;

/** A speaker who will not stop is cut here. */
const DEFAULT_MAX_SPEECH_MS = 120_000;

/**
 * Root-mean-square level that counts as sound.
 *
 * Measured on the browser recorder's own input: normal speech sits well above this,
 * and room hiss and a distant keyboard sit under it. It is a floor for "is anyone
 * making a sound", not a volume control.
 */
const DEFAULT_LEVEL_FLOOR = 0.01;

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
}

export interface SegmenterOptions {
  /** Sample rate of what is pushed in. Defaults to {@link SPEECH_SAMPLE_RATE}. */
  sampleRate?: number;
  /** Root-mean-square floor, 0 to 1. */
  levelFloor?: number;
  /** Silence that ends a segment. */
  silenceGapMs?: number;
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
 * does not matter — and returns the segments that ended inside it. A segment is
 * emitted only once its trailing silence has arrived, which means a caption is
 * always a whole utterance rather than the middle of one.
 *
 * The object holds audio in memory: at most the lead-in plus one segment. A host
 * that pushes faster than the models answer must bound its own backlog; this class
 * does not queue, it only cuts.
 */
export class SpeechSegmenter {
  private readonly sampleRate: number;
  private readonly levelFloor: number;
  private readonly leadInBytes: number;
  private readonly silenceGapSamples: number;
  private readonly minSpeechSamples: number;
  private readonly maxSpeechSamples: number;
  private readonly stepSamples: number;

  /** Audio held before speech started, newest at the end. */
  private leadIn: Buffer[] = [];
  private leadInLength = 0;
  /** The segment being built; `null` while the room is quiet. */
  private current: Buffer[] | null = null;
  private currentSamples = 0;
  private currentStart = 0;
  /**
   * Where the sound inside the current segment starts and ends, counted in samples
   * of the segment itself.
   *
   * The shortest-speech rule has to measure this and not the segment's length: a
   * segment always carries its lead-in, so a length test would let a single knock
   * through as a four-second sentence.
   */
  private speechStart = 0;
  private speechEnd = 0;
  /** Samples of continuous silence at the end of the current segment. */
  private silenceSamples = 0;
  /** Bytes that could not form a sample, carried to the next push. */
  private remainder: Buffer | null = null;
  private discarded = 0;

  constructor(opts: SegmenterOptions = {}) {
    this.sampleRate = opts.sampleRate ?? SPEECH_SAMPLE_RATE;
    this.levelFloor = opts.levelFloor ?? DEFAULT_LEVEL_FLOOR;
    // The level is measured every 10 ms, the same resolution the browser recorder uses.
    this.stepSamples = Math.max(1, Math.round(this.sampleRate * 0.01));
    this.leadInBytes =
      Math.round(
        msToSamples(opts.leadInMs ?? DEFAULT_LEAD_IN_MS, this.sampleRate),
      ) * BYTES_PER_SAMPLE;
    this.silenceGapSamples = msToSamples(
      opts.silenceGapMs ?? DEFAULT_SILENCE_GAP_MS,
      this.sampleRate,
    );
    this.minSpeechSamples = msToSamples(
      opts.minSpeechMs ?? DEFAULT_MIN_SPEECH_MS,
      this.sampleRate,
    );
    this.maxSpeechSamples = msToSamples(
      opts.maxSpeechMs ?? DEFAULT_MAX_SPEECH_MS,
      this.sampleRate,
    );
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
        bytes.subarray(from, to),
        level >= this.levelFloor,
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
    this.remainder = null;
    this.discarded = 0;
  }

  private consume(
    chunk: Buffer,
    loud: boolean,
    at: number,
    out: SpeechSegment[],
  ): void {
    if (this.current) {
      const before = this.currentSamples;
      this.append(chunk);
      const samples = chunk.byteLength / BYTES_PER_SAMPLE;
      if (loud) {
        if (this.speechEnd === 0) this.speechStart = before;
        this.speechEnd = this.currentSamples;
        this.silenceSamples = 0;
      } else {
        this.silenceSamples += samples;
        if (this.silenceSamples >= this.silenceGapSamples) {
          const closed = this.closeSegment(false);
          if (closed) out.push(closed);
          this.reseedLeadIn(chunk);
          return;
        }
      }
      if (this.currentSamples >= this.maxSpeechSamples) {
        const closed = this.closeSegment(true);
        if (closed) out.push(closed);
        // A speaker still going starts the next segment at once. This chunk already
        // went into the segment that just closed, so it is not added again: a sample
        // heard twice at every cut is a click in the middle of a word.
        this.beginSegment(at);
      }
      return;
    }

    this.pushLeadIn(chunk);
    if (loud) {
      this.beginSegment(at);
      for (const held of this.leadIn) this.append(held);
      this.leadIn = [];
      this.leadInLength = 0;
      // The chunk that started the segment is its last sample of sound, and the
      // lead-in before it is not sound.
      this.speechEnd = this.currentSamples;
      this.speechStart = Math.max(
        0,
        this.currentSamples - chunk.byteLength / BYTES_PER_SAMPLE,
      );
    }
  }

  private beginSegment(at: number): void {
    this.current = [];
    this.currentSamples = 0;
    this.currentStart = at;
    this.silenceSamples = 0;
    this.speechStart = 0;
    this.speechEnd = 0;
  }

  private append(chunk: Buffer): void {
    if (!this.current) return;
    this.current.push(Buffer.from(chunk));
    this.currentSamples += chunk.byteLength / BYTES_PER_SAMPLE;
  }

  /** After a segment ends, the tail of what just ended becomes the next lead-in. */
  private reseedLeadIn(chunk: Buffer): void {
    this.leadIn = [];
    this.leadInLength = 0;
    this.pushLeadIn(chunk);
  }

  private pushLeadIn(chunk: Buffer): void {
    if (this.leadInBytes <= 0) return;
    this.leadIn.push(Buffer.from(chunk));
    this.leadInLength += chunk.byteLength;
    while (this.leadInLength > this.leadInBytes && this.leadIn.length > 0) {
      const first = this.leadIn.shift();
      if (!first) break;
      this.leadInLength -= first.byteLength;
    }
  }

  private closeSegment(forced: boolean): SpeechSegment | null {
    const chunks = this.current;
    const samples = this.currentSamples;
    const startedAt = this.currentStart;
    this.current = null;
    this.currentSamples = 0;
    this.silenceSamples = 0;
    if (!chunks || samples === 0) return null;
    if (this.speechEnd - this.speechStart < this.minSpeechSamples && !forced) {
      this.discarded++;
      return null;
    }
    return {
      pcm: Buffer.concat(chunks),
      startedAt,
      samples,
      forced,
    };
  }
}

function msToSamples(ms: number, sampleRate: number): number {
  return Math.max(1, Math.round((ms * sampleRate) / 1_000));
}
