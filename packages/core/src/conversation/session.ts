/**
 * A continuous session: one room, several languages, nobody pressing anything.
 *
 * {@link Conversation} answers one sentence at a time and refuses a second while one
 * is running, which is exactly right for two people with one phone and exactly wrong
 * for a lecture: nobody presses, nobody waits for a reply, and each listener wants a
 * different language. This is that other shape. Audio is pushed in as it is captured,
 * cut into utterances, read once, and answered once per channel. It is a session
 * rather than another assist mode because a session has no camera frame, no "other
 * person", and a lifecycle of its own — it is started, steered and stopped, and it
 * keeps a backlog while an assist-mode loop drops frames.
 *
 * Two rules hold it together.
 *
 * **One segment at a time, in order; its channels in parallel.** Two transcriptions
 * against one local model do not finish sooner, they finish later and out of order,
 * and captions that arrive out of order are worse than late ones. Once a segment is
 * read, the wait for its channels is the slowest channel rather than the sum of them.
 *
 * **Nothing is invented.** The same checks a spoken turn passes decide a caption: an
 * answer in the wrong script or several times the length it was given is not shown as
 * though the speaker had said it. When a channel's answer is refused, that channel
 * falls back to the room's own words and says so — a caption labelled with the wrong
 * language is an accessibility failure, and a missing caption is only an inconvenience.
 *
 * The stage names are the conversation's (`hear`, `answer`, `check`, `vowelling`), so
 * one vocabulary covers both. The order here is short and fixed rather than read from
 * the stage table: that table exists to spend one press's deadline and one press's
 * model budget, and a session has a backlog instead of a deadline. The deviation is
 * recorded in `docs/DESIGN-DECISIONS.md`.
 *
 * Like {@link Engine}, nothing here speaks, opens a microphone, or writes a file.
 */
import { EventEmitter } from 'node:events';
import { createLogger } from '../logger.js';
import type {
  CaptionOutcome,
  CaptionRecord,
  SegmentInfo,
  SessionChannel,
  SessionGap,
  SpokenLanguage,
  StepTiming,
  TashkeelEngine,
  VarietyId,
} from '../types.js';
import { stepMeter } from '../timing.js';
import type { OllamaTextClient } from '../vision/ollama.js';
import type { OllamaTranscriber } from '../llm/transcribe.js';
import { warmTashkeelEngine } from '../vision/ichkilTashkeel.js';
import { addTashkeel } from '../vision/tashkeel.js';
import { normalizeForSpeech } from '../vision/prompts.js';
import {
  SpeechSegmenter,
  type SegmenterOptions,
  type SpeechSegment,
} from '../audio/segment.js';
import { toWav16kMono, speechDurationSeconds } from '../audio/pcm.js';
import { ROOM_SOUND } from './runners.js';
import { missingNumbers, splitSentences } from './sentences.js';
import {
  carriesNotes,
  checkTranslation,
  translateSystem,
  withTalkNotes,
  type TalkNotes,
} from './translate.js';
import {
  checkRewrite,
  needsRewrite,
  varietyById,
  VARIETIES,
  rewriteSystem,
  type Variety,
} from './variety.js';
import type { TranslateStage } from './stages.js';

const log = createLogger('session');

/** So a host holding a session needs one import for both. */
export type { CaptionOutcome, CaptionRecord, SessionGap } from '../types.js';

export {
  SpeechSegmenter,
  type SegmenterOptions,
  type SegmenterResult,
  type SpeechSegment,
} from '../audio/segment.js';

/**
 * Both types are declared with the rest of the caption surface in `types.ts`:
 * a page sends a channel list and renders a segment, so they cross the boundary.
 */
export type { SegmentInfo, SessionChannel } from '../types.js';

export declare interface ContinuousSession {
  on<E extends keyof SessionEvents>(event: E, listener: SessionEvents[E]): this;
  emit<E extends keyof SessionEvents>(
    event: E,
    ...args: Parameters<SessionEvents[E]>
  ): boolean;
}

/** The audio of one segment and what the speech model made of it. */
export interface HeardSegment {
  segment: number;
  saidAt: number;
  /** 16 kHz mono PCM WAV, the bytes the speech model was sent. */
  wav: Buffer;
  /** Its answer as it arrived; empty when it heard nothing or failed. */
  text: string;
}

export interface SessionEvents {
  /** One caption, one channel, one segment. */
  caption: (caption: CaptionRecord) => void;
  /**
   * One segment left the speech model, before any caption of it. A host that
   * keeps audio writes it from here; core writes nothing.
   */
  heard: (heard: HeardSegment) => void;
  /** One segment of the room was read, whether or not it produced captions. */
  segment: (info: SegmentInfo) => void;
  /**
   * Captions that will never arrive, because the backlog overflowed. A listener is
   * always told: a silent hole in a transcript reads as a sentence nobody said.
   */
  gap: (gap: SessionGap) => void;
  /** A model call failed. The session carries on. */
  error: (
    err: Error,
    ctx: { segment: number; channel?: string; step: TranslateStage },
  ) => void;
  /** A line for a status log. */
  status: (message: string) => void;
}

export interface SessionSettings {
  /**
   * What the room speaks, declared by the presenter. Nothing infers it: a model call
   * cannot reliably tell Egyptian from Standard Arabic, and the script check cannot
   * tell them at all.
   */
  variety: VarietyId;
  /** The languages on show. At least one, or a session has nothing to do. */
  channels: SessionChannel[];
  /** Model that reads audio. Its own client carries the name; this is for the record. */
  transcribeModel: string;
  /** Model that rewrites the dialect and answers each channel. */
  translateModel: string;
  /** Model that adds the Arabic vowel marks. */
  tashkeelModel: string;
  /** Which vowel engine is tried first. */
  tashkeelEngine: TashkeelEngine;
  /**
   * Rules for the dialect rewrite, in place of the built-in ones. The two variety
   * names are put back by `rewriteSystem`, so the target is always named.
   */
  rewritePrompt?: string;
  /**
   * Rules for a channel's translation, in place of the built-in ones. The same
   * text a spoken conversation uses, because both answer a sentence in the other
   * language; the two language names are put back by `translateSystem`.
   */
  translatePrompt?: string;
  /** Names and terms of the talk, one a line, given to the rewrite and translations. */
  glossary?: string;
  /** What one model call is given. */
  timeoutMs: number;
  /**
   * Segments accepted but not yet read. Past this, new audio is refused with a gap
   * event rather than queued: queueing unbounded audio means captions from ten
   * minutes ago, which is not a caption service but a transcript of the past.
   */
  maxBacklog?: number;
}

export interface SessionOptions {
  /** `null` where no audio model is configured: the session cannot be started. */
  speech: OllamaTranscriber | null;
  /** The client a text pass is made through. */
  text: OllamaTextClient | null;
  settings: SessionSettings;
  /** How the audio is cut. The defaults match the browser recorder. */
  segmenter?: SegmenterOptions;
  /** Sample rate of what {@link ContinuousSession.pushPcm} is given. */
  sampleRate?: number;
}

/** Everything a page shows about a running session. Live values, not startup ones. */
export interface SessionStats {
  running: boolean;
  variety: VarietyId;
  channels: string[];
  /** Segments read since the session started. */
  segments: number;
  /** Captions emitted. */
  captions: number;
  /** Segments refused because the backlog was full — the reason behind every gap. */
  dropped: number;
  /** Short sounds dropped by the segmenter: a cough, a knock. */
  noise: number;
  /** Segments accepted and waiting. */
  backlog: number;
  /** The last failure, in words, or `null`. */
  lastError: string | null;
}

/** A segment is not a caption: it is the unit of work, and it owns its number. */
interface QueuedSegment {
  number: number;
  segment: SpeechSegment;
  acceptedAt: number;
}

/**
 * What one segment of the room became.
 *
 * `heard` is what the speech model wrote down; `base` is that sentence after the
 * room's dialect rewrite, and is what every translation is made from. A room that
 * needed no rewrite has one sentence, and both fields hold it.
 */
interface SegmentText {
  heard: string;
  base: string;
  /** `base` as a screen or a voice gets it: Arabic with its vowel marks. */
  shown: () => Promise<{ text: string; steps: StepTiming[] }>;
  /** Whether the rewrite changed the words. */
  rewritten: boolean;
  /** What the speaker said before this segment, for the translator to read. */
  earlier: readonly string[];
  /** A doubt about the words as heard, which every channel inherits. */
  warning?: string;
  /** What every channel waited for before its own work. */
  steps: StepTiming[];
}

/** How one sentence of a segment came out of one channel's translation. */
type Sentence =
  | { text: string; source: string }
  | { text: null; source: string; rule: string };

const DEFAULT_MAX_BACKLOG = 4;

/** Sentences the translator is shown besides the one it is working on. */
const CONTEXT_SENTENCES = 2;

/** Stands in a `partial` caption for a sentence that has no translation. */
const MISSING_SENTENCE = '…';

/** How long a gap waits for the captions that came before it, in milliseconds. */
const GAP_ORDERING_MS = 250;

/** A wait in line shorter than this is the scheduler, not a busy room. */
const NOTABLE_QUEUE_MS = 100;

export class ContinuousSession extends EventEmitter {
  private seq = 0;
  private segments = 0;
  private captions = 0;
  private dropped = 0;
  private running = false;
  private lastError: string | null = null;
  /** Segments accepted and not yet read. */
  private backlog: QueuedSegment[] = [];
  /** Bumped by stop(); a queued segment from an older generation is dropped. */
  private generation = 0;
  /** Resolved after the last queued segment, so work is strictly in order. */
  private chain: Promise<void> = Promise.resolve();
  /** Captions refused while the room's answer for a later channel was pending. */
  private gap: { first: number; last: number; count: number } | null = null;
  private gapTimer: ReturnType<typeof setTimeout> | null = null;
  private segmenter: SpeechSegmenter;
  private pending: Buffer;
  /** The last sentences of the room, the context of the next segment. */
  private recent: string[] = [];

  constructor(private opts: SessionOptions) {
    super();
    this.pending = Buffer.alloc(0);
    this.segmenter = new SpeechSegmenter(opts.segmenter);
    // A session outlives the code that started it; nobody is holding the promise.
    this.on('error', () => {});
  }

  get settings(): SessionSettings {
    return this.opts.settings;
  }

  get stats(): SessionStats {
    return {
      running: this.running,
      variety: this.opts.settings.variety,
      channels: this.opts.settings.channels.map((c) => c.id),
      segments: this.segments,
      captions: this.captions,
      dropped: this.dropped,
      noise: this.segmenter.discardedSegments,
      backlog: this.backlog.length,
      lastError: this.lastError,
    };
  }

  /**
   * Retune the session while it runs: the channels, the room's variety, the models.
   *
   * A presenter adds a language mid-talk, and a listener who joined a channel must
   * see its captions from the next sentence rather than after a restart. Segments
   * already in the backlog are answered with the channels they were queued under,
   * which is what a listener expects: the caption they got was for the room as it was.
   */
  update(settings: Partial<SessionSettings>): void {
    this.opts.settings = { ...this.opts.settings, ...settings };
  }

  /** Whether the session will take audio. */
  get active(): boolean {
    return this.running;
  }

  /**
   * Why this session cannot be started, in words a person can act on, or `null`.
   *
   * A host asks before opening a microphone: a session that starts and then fails on
   * every segment is worse than one that refuses to start.
   */
  refusal(): string | null {
    if (!this.opts.speech)
      return 'No speech model is configured, so nothing can be heard. Pick an audio model on the Models page.';
    if (!this.opts.text)
      return 'No text model is configured, so nothing can be answered.';
    if (this.opts.settings.channels.length === 0)
      return 'No channels yet. Pick at least one language to caption into.';
    if (!varietyById(this.opts.settings.variety))
      return 'The room variety is not one the system knows.';
    for (const channel of this.opts.settings.channels) {
      if (!varietyById(channel.variety))
        return `The channel "${channel.id}" names a variety the system does not know.`;
    }
    return null;
  }

  /**
   * Open the session. It captures nothing by itself — a host pushes audio into
   * {@link pushPcm} or {@link pushSegment} for as long as this returns true.
   */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.generation++;
    this.pending = Buffer.alloc(0);
    this.segmenter.reset();
    this.recent = [];
    this.warmVowels();
    this.emit('status', `Session open: ${this.describeChannels()}`);
  }

  /**
   * Close it, and whatever the microphone was mid-way through.
   *
   * The backlog is dropped rather than answered: a session that was stopped ten
   * minutes ago should not keep producing captions for it. The room's last half
   * sentence is still finished, because a person who stopped talking when the session
   * stopped deserves the caption for what they said.
   */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    const waiting = this.backlog;
    this.backlog = [];
    this.generation++;
    this.flushGap('overflow');
    const first = waiting[0];
    const last = waiting[waiting.length - 1];
    if (first && last)
      this.emitGap(first.number, last.number, waiting.length, 'stopped');
    const tail = this.segmenter.flush();
    if (tail) {
      const generation = this.generation;
      const queued: QueuedSegment = {
        number: ++this.segments,
        segment: tail,
        acceptedAt: this.now(),
      };
      this.chain = this.chain.then(() =>
        generation === this.generation ? this.runSegment(queued) : undefined,
      );
    }
    this.flushGap('stopped');
    this.emit(
      'status',
      `Session closed after ${this.segments} segments and ${this.captions} captions`,
    );
  }

  /** Replace the channels. Takes effect from the next segment read. */
  setChannels(channels: SessionChannel[]): void {
    this.update({ channels });
    if (this.running) this.warmVowels();
    this.emit('status', `Channels: ${this.describeChannels()}`);
  }

  /**
   * Load the local voweller before the first Arabic caption. Without it every
   * one of them goes to a text model, which takes seconds instead of
   * milliseconds.
   */
  private warmVowels(): void {
    const { tashkeelEngine, variety, channels } = this.opts.settings;
    if (tashkeelEngine !== 'ichkil') return;
    const arabic = [variety, ...channels.map((c) => c.variety)].some(
      (id) => this.roomLanguage(id) === 'ar',
    );
    if (arabic) void warmTashkeelEngine();
  }

  /**
   * Samples as the capture layer produced them: 16-bit signed mono PCM at
   * `sampleRate`. Returns how many segments ended in this chunk.
   *
   * Chunks arrive faster than models answer, which is the whole reason for the
   * backlog and the gap event. A chunk that cannot be queued is refused and announced
   * the moment the captions before it have been emitted, so a listener is never left
   * looking at an unexplained hole.
   */
  pushPcm(pcm: Buffer, at: number = Date.now()): void {
    if (!this.running) return;
    const bytes =
      this.pending.byteLength > 0
        ? Buffer.concat([this.pending, pcm])
        : Buffer.from(pcm);
    const whole = bytes.byteLength - (bytes.byteLength % 2);
    this.pending = Buffer.from(bytes.subarray(whole));
    const result = this.segmenter.push(
      Buffer.from(bytes.subarray(0, whole)),
      at,
    );
    for (const segment of result.segments) this.enqueue(segment);
  }

  /**
   * A segment a host bounded itself — a CLI that cuts on a fixed interval, a test
   * that hands over one recorded file. Goes through the same backlog as a pushed
   * stream, so a host cannot bypass the ordering by capturing its own way.
   */
  pushSegment(segment: SpeechSegment): void {
    if (!this.running) return;
    this.enqueue(segment);
  }

  /**
   * Resolves once everything pushed so far has been read.
   *
   * A host needs this before it reports counts: `stats.segments` only means what it
   * says after the backlog is empty, and a record that is read early shows one row
   * short.
   */
  async settled(): Promise<void> {
    do {
      await this.chain;
    } while (this.backlog.length > 0);
    this.flushGap('overflow');
  }

  /* --------------------------------------------------------------------- *
   * The loop
   * --------------------------------------------------------------------- */

  private describeChannels(): string {
    return (
      this.opts.settings.channels
        .map((c) => {
          const v = varietyById(c.variety);
          return `${c.id}=${v ? v.name : c.variety}${c.mode === 'source' ? ' (as heard)' : ''}`;
        })
        .join(', ') || 'none'
    );
  }

  private enqueue(segment: SpeechSegment): void {
    // The number is taken whether or not the segment is queued, so a refused segment
    // leaves a real hole in the sequence and a page can show it as one.
    const number = ++this.segments;
    const max = this.opts.settings.maxBacklog ?? DEFAULT_MAX_BACKLOG;
    if (this.backlog.length >= max) {
      this.recordGap(number);
      return;
    }
    const queued: QueuedSegment = {
      number,
      segment,
      acceptedAt: this.now(),
    };
    this.backlog.push(queued);
    const generation = this.generation;
    const previous = this.chain;
    this.chain = previous.then(() => {
      const index = this.backlog.indexOf(queued);
      if (index >= 0) this.backlog.splice(index, 1);
      if (generation !== this.generation) return;
      return this.runSegment(queued);
    });
  }

  /**
   * Note one refused segment. It is buffered rather than announced at once: the
   * captions it came after may still be on their way, and a listener who is told
   * about the hole before reaching it sees the captions arrive out of order.
   */
  private recordGap(number: number): void {
    this.dropped++;
    this.gap = this.gap
      ? { first: this.gap.first, last: number, count: this.gap.count + 1 }
      : { first: number, last: number, count: 1 };
    if (this.gapTimer) clearTimeout(this.gapTimer);
    this.gapTimer = setTimeout(
      () => this.flushGap('overflow'),
      GAP_ORDERING_MS,
    );
    if (
      typeof this.gapTimer === 'object' &&
      this.gapTimer &&
      'unref' in this.gapTimer
    ) {
      this.gapTimer.unref();
    }
  }

  private flushGap(reason: SessionGap['reason']): void {
    const gap = this.gap;
    this.gap = null;
    if (this.gapTimer) {
      clearTimeout(this.gapTimer);
      this.gapTimer = null;
    }
    if (!gap) return;
    this.emitGap(gap.first, gap.last, gap.count, reason);
  }

  private emitGap(
    first: number,
    last: number,
    count: number,
    reason: SessionGap['reason'],
  ): void {
    this.emit('gap', {
      at: this.now(),
      segments: count,
      firstSegment: first,
      lastSegment: last,
      reason,
      channels: this.opts.settings.channels.map((c) => c.id),
    });
  }

  /** A gap is announced only after the captions it came after, so numbers ascend. */
  private orderGapBefore(segment: number): void {
    if (this.gap && this.gap.last < segment) this.flushGap('overflow');
  }

  private now(): number {
    return Date.now();
  }

  private fail(
    err: unknown,
    ctx: { segment: number; channel?: string; step: TranslateStage },
  ): Error {
    const error = err instanceof Error ? err : new Error(String(err));
    this.lastError = error.message;
    this.emit('error', error, ctx);
    log.debug(`segment ${ctx.segment} ${ctx.step} failed: ${error.message}`);
    return error;
  }

  /**
   * Read one segment and answer every channel.
   *
   * Never rejects. Everything a session can do wrong — no audio model, a model that
   * is not installed, an answer that failed its checks — ends as an event, because a
   * conference is over by the time anyone could act on a rejection.
   */
  private async runSegment(queued: QueuedSegment | undefined): Promise<void> {
    if (!queued) return;
    const started = this.now();
    const settings = this.opts.settings;
    const durationMs = Math.round(
      speechDurationSeconds(queued.segment.samples) * 1_000,
    );
    const info = (
      outcome: SegmentInfo['outcome'],
      spoken: boolean,
      error?: string,
    ): SegmentInfo => ({
      segment: queued.number,
      saidAt: queued.segment.startedAt,
      durationMs,
      forced: queued.segment.forced,
      spoken,
      outcome,
      latencyMs: this.now() - started,
      ...(error ? { error } : {}),
    });

    if (!this.opts.speech) {
      const error = this.fail(new Error('No speech model is configured'), {
        segment: queued.number,
        step: 'hear',
      });
      this.emit('segment', info('failed', false, error.message));
      return;
    }

    // `hear`. One call for the whole segment, whatever the channel count: the room
    // said one thing, and asking N models what they heard is N chances to disagree.
    //
    // The language hint is not a speed-up here: without it a speech model hearing
    // Egyptian answers in Standard Arabic, and the rewrite downstream then has
    // nothing dialectal left to work on. Naming the language is what keeps the
    // room's own words in the transcript.
    let heardRaw: string;
    let transcribedAt: number;
    const wav = toWav16kMono(queued.segment.pcm);
    const heardAs = (text: string) =>
      this.emit('heard', {
        segment: queued.number,
        saidAt: queued.segment.startedAt,
        wav,
        text,
      });
    const steps: StepTiming[] = [];
    const quietMs = queued.segment.quietMs ?? 0;
    if (quietMs > 0) steps.push({ step: 'end-of-speech', ms: quietMs });
    const queuedMs = started - queued.acceptedAt;
    if (queuedMs >= NOTABLE_QUEUE_MS)
      steps.push({ step: 'queue', ms: queuedMs });
    const hearing = stepMeter('hear');
    try {
      hearing.asked(this.opts.speech.model);
      heardRaw = await this.opts.speech.transcribe(
        wav,
        this.speechHint(settings.variety),
      );
      transcribedAt = this.now();
      hearing.into(steps);
    } catch (e) {
      heardAs('');
      const error = this.fail(e, { segment: queued.number, step: 'hear' });
      const timed = /timeout|abort/i.test(error.message);
      this.emit(
        'segment',
        info(timed ? 'timeout' : 'failed', false, error.message),
      );
      return;
    }

    const said = heardRaw.trim();
    heardAs(said);
    if (!said || ROOM_SOUND.test(said)) {
      this.emit('segment', info('quiet', false));
      return;
    }
    const heard = normalizeForSpeech(said, this.roomLanguage(settings.variety));
    if (!heard) {
      this.emit('segment', info('no-words', false));
      return;
    }

    // `answer`, once: the dialect rewrite belongs to the segment, not to a channel.
    // Doing it per channel would pay the same call N times and could hand two
    // listeners two different versions of one sentence.
    const spokeUntil = queued.acceptedAt - quietMs;
    const audio = { audioMs: durationMs, spokeUntil, transcribedAt };
    const warning = this.scriptWarning(heard, settings.variety);
    const answer = (channels: SessionChannel[], words: SegmentText) =>
      Promise.all(
        channels.map(async (channel) => {
          try {
            await this.answerChannel(queued, words, channel, audio);
          } catch (e) {
            // One channel's model call going wrong cannot take the room's other
            // captions with it; the listener of that channel sees no caption here.
            this.fail(e, {
              segment: queued.number,
              channel: channel.id,
              step: 'answer',
            });
          }
        }),
      );
    const asHeard: SegmentText = {
      heard,
      base: heard,
      shown: () => Promise.resolve({ text: heard, steps: [] }),
      rewritten: false,
      earlier: this.recent,
      ...(warning ? { warning } : {}),
      steps: [...steps],
    };

    // The room's own words need no further work, so they do not wait for the
    // rewrite.
    const channels = settings.channels;
    await answer(
      channels.filter((channel) => channel.mode === 'source'),
      asHeard,
    );

    // `answer`, once: the dialect rewrite belongs to the segment, not to a channel.
    // Doing it per channel would pay the same call N times and could hand two
    // listeners two different versions of one sentence.
    const rewrite = await this.rewriteSegment(queued, heard, steps);
    let marked: ReturnType<SegmentText['shown']> | null = null;
    const text: SegmentText = {
      ...asHeard,
      base: rewrite.source,
      // Once, and only for a channel that shows the standard form: a translation
      // is made from the sentence without the marks and must not wait for them.
      shown: () =>
        (marked ??= rewrite.accepted
          ? this.vowelRewrite(rewrite.source)
          : asHeard.shown()),
      rewritten: rewrite.source !== heard,
      steps,
    };
    this.recent = [...this.recent, ...splitSentences(rewrite.source)].slice(
      -CONTEXT_SENTENCES,
    );

    this.orderGapBefore(queued.number);
    this.emit('segment', info('ok', true, rewrite.error));

    await answer(
      channels.filter((channel) => channel.mode !== 'source'),
      text,
    );
  }

  private roomLanguage(varietyId: VarietyId): SpokenLanguage {
    return varietyById(varietyId)?.language ?? 'en';
  }

  private speechHint(varietyId: VarietyId): string {
    return varietyById(varietyId)?.speechHint ?? this.roomLanguage(varietyId);
  }

  /** A speech model that lost the language may write in any script at all. */
  private scriptWarning(
    heard: string,
    varietyId: VarietyId,
  ): string | undefined {
    const expected =
      this.roomLanguage(varietyId) === 'ar'
        ? /\p{Script=Arabic}/u
        : /\p{Script=Latin}/u;
    const letters = heard.match(/\p{L}/gu) ?? [];
    const matching = letters.filter((letter) => expected.test(letter)).length;
    return matching * 2 < letters.length
      ? 'The words heard are not in the script of the room’s language'
      : undefined;
  }

  private standardOf(varietyId: VarietyId): Variety {
    const variety = varietyById(varietyId) ?? VARIETIES.en;
    return VARIETIES[variety.standard] ?? VARIETIES.en;
  }

  /**
   * The room's sentence in the variety the channels are translated from.
   *
   * An Egyptian room is rewritten into Standard Arabic once, and every channel then
   * translates from that. A room that needs no rewrite costs no call, which is the
   * common case and the reason this is a separate step rather than part of a channel.
   */
  private async rewriteSegment(
    queued: QueuedSegment,
    source: string,
    steps: StepTiming[],
  ): Promise<{ source: string; accepted: boolean; error?: string }> {
    const settings = this.opts.settings;
    const asHeard = { source, accepted: false };
    const room = varietyById(settings.variety);
    if (!room || !needsRewrite(room)) return asHeard;
    const client = this.opts.text;
    if (!client)
      return {
        ...asHeard,
        error: 'No text model is configured, so the room is captioned as heard',
      };
    const standard = this.standardOf(settings.variety);
    const rewriting = stepMeter('rewrite');
    try {
      const answer = await rewriting
        .client(client)
        .textPass({
          system: withTalkNotes(
            rewriteSystem(room, standard, settings.rewritePrompt),
            { glossary: settings.glossary },
          ),
          prompt: source,
          model: settings.translateModel,
          timeoutMs: settings.timeoutMs,
        })
        .finally(() => rewriting.into(steps));
      const checked = checkRewrite(source, answer, room, standard);

      if (!checked.text) {
        this.emit(
          'status',
          `Dialect rewrite refused (${checked.rule ?? checked.outcome}); captions use the words as heard`,
        );
        return asHeard;
      }
      return { source: checked.text, accepted: true };
    } catch (e) {
      const error = this.fail(e, { segment: queued.number, step: 'answer' });
      return { ...asHeard, error: error.message };
    }
  }

  /**
   * The vowel marks of a rewritten sentence. They are for a reader and a voice;
   * the translators get the sentence without them.
   */
  private async vowelRewrite(
    sentence: string,
  ): Promise<{ text: string; steps: StepTiming[] }> {
    const settings = this.opts.settings;
    const client = this.opts.text;
    const steps: StepTiming[] = [];
    if (!client || this.standardOf(settings.variety).language !== 'ar')
      return { text: sentence, steps };
    const vowelling = stepMeter('vowelling');
    const text = await addTashkeel(
      sentence,
      client,
      settings.tashkeelModel,
      settings.timeoutMs,
      settings.tashkeelEngine,
      vowelling,
    );
    vowelling.into(steps);
    return { text, steps };
  }

  /**
   * One channel's caption of one segment.
   *
   * A `source` channel is the words as the speech model heard them; a `target`
   * channel is built from `base`, which is the same sentence after the room's
   * dialect rewrite. Keeping both in one object is what lets the room's own
   * column show the dialect: the rewrite is not visible anywhere else, and a
   * person tuning the rewrite rule has to be able to compare the two.
   */
  private async answerChannel(
    queued: QueuedSegment,
    words: SegmentText,
    channel: SessionChannel,
    audio: { audioMs: number; spokeUntil: number; transcribedAt: number },
  ): Promise<void> {
    const settings = this.opts.settings;
    const variety = varietyById(channel.variety) ?? VARIETIES.en;
    const room = varietyById(settings.variety) ?? VARIETIES.en;
    const standard = this.standardOf(settings.variety);
    const baseLanguage = needsRewrite(room) ? standard.language : room.language;
    const { base, rewritten } = words;
    const steps = [...words.steps];

    const emit = (
      text: string,
      outcome: CaptionOutcome,
      extra: {
        rewritten: boolean;
        source: string;
        rule?: string;
        untranslated?: string;
        warning?: string;
      },
    ): void => {
      this.captions++;
      this.orderGapBefore(queued.number);
      const warning = [words.warning, extra.warning].filter(Boolean).join('; ');
      const readyAt = this.now();
      const standardArabic =
        channel.mode === 'target' &&
        needsRewrite(room) &&
        standard.id === 'ar' &&
        variety.id === standard.id;
      this.emit('caption', {
        seq: this.seq++,
        segment: queued.number,
        saidAt: queued.segment.startedAt,
        channel: channel.id,
        variety: variety.id,
        roomVariety: room.id,
        source: extra.source,
        text,
        rewritten: extra.rewritten,
        outcome,
        ...(extra.rule ? { rule: extra.rule } : {}),
        ...(extra.untranslated ? { untranslated: extra.untranslated } : {}),
        ...(warning ? { warning } : {}),
        latencyMs: readyAt - audio.spokeUntil,
        ...(standardArabic
          ? { postTranscriptionMs: readyAt - audio.transcribedAt }
          : {}),
        steps,
        audioMs: audio.audioMs,
        readyAt,
        transcribeModel: settings.transcribeModel,
        translateModel: settings.translateModel,
      });
    };

    // A source channel is the room's own words, exactly as they were heard: no
    // call, nothing to refuse, and deliberately not the rewritten sentence. The
    // standard form of a dialect room is a channel of its own, so a reader who
    // wants it opens that one, and the person tuning the rewrite rule can put the
    // two side by side.
    if (channel.mode === 'source') {
      emit(words.heard, 'ok', { rewritten: false, source: words.heard });
      return;
    }

    if (baseLanguage === variety.language && standard.id === variety.id) {
      // Same language and the same variety: there is nothing to change, and pretending
      // otherwise spends a model call to produce a caption identical to this one.
      const marked = await words.shown();
      steps.push(...marked.steps);
      emit(marked.text, 'ok', {
        rewritten: marked.text !== words.heard,
        source: marked.text,
      });
      return;
    }

    const client = this.opts.text;
    if (!client) {
      emit(base, 'source-only', {
        rule: 'no text model is configured',
        rewritten: false,
        source: base,
      });
      return;
    }

    const answering = stepMeter('answer');
    const sentences = await this.translateSentences(
      queued,
      words,
      channel,
      answering.client(client),
      baseLanguage,
      variety.language,
    );
    answering.into(steps);
    const translated = sentences.filter((s) => s.text !== null);
    const refused = sentences.filter((s) => s.text === null);

    if (translated.length === 0) {
      // Nothing is shown as a translation, and the channel says why rather than
      // going quiet.
      emit(base, 'source-only', {
        rule: refused[0]?.rule ?? 'nothing-to-say',
        rewritten: false,
        source: base,
      });
      return;
    }

    const joined = sentences
      .map((s) => s.text ?? MISSING_SENTENCE)
      .join(' ')
      .replace(/…(?: …)+/gu, MISSING_SENTENCE);
    const vowelling = stepMeter('vowelling');
    const text =
      variety.language === 'ar'
        ? await addTashkeel(
            joined,
            client,
            settings.tashkeelModel,
            settings.timeoutMs,
            settings.tashkeelEngine,
            vowelling,
          )
        : joined;
    vowelling.into(steps);
    const missing = missingNumbers(
      translated.map((s) => s.source).join(' '),
      translated.map((s) => s.text).join(' '),
    );
    emit(text, refused.length === 0 ? 'ok' : 'partial', {
      rewritten,
      source: base,
      ...(refused[0]
        ? {
            rule: refused[0].rule,
            untranslated: refused.map((s) => s.source).join(' '),
          }
        : {}),
      ...(missing.length > 0
        ? { warning: `Check the numbers: ${missing.join(', ')}` }
        : {}),
    });
  }

  /**
   * Translate one segment sentence by sentence, so one answer that is refused
   * costs one sentence and not the whole segment.
   *
   * A call that fails is not repeated for the sentences after it: a model that is
   * gone or too slow would cost the same wait once per sentence.
   */
  private async translateSentences(
    queued: QueuedSegment,
    words: SegmentText,
    channel: SessionChannel,
    client: OllamaTextClient,
    from: SpokenLanguage,
    to: SpokenLanguage,
  ): Promise<Sentence[]> {
    const settings = this.opts.settings;
    const system = translateSystem(from, to, settings.translatePrompt);
    const sentences = splitSentences(words.base);
    const out: Sentence[] = [];
    for (const [index, source] of sentences.entries()) {
      const ask = (notes: TalkNotes) =>
        client.textPass({
          system: withTalkNotes(system, notes),
          prompt: source,
          model: settings.translateModel,
          timeoutMs: settings.timeoutMs,
        });
      const notes: TalkNotes = {
        glossary: settings.glossary,
        earlier: [...words.earlier, ...sentences.slice(0, index)]
          .slice(-CONTEXT_SENTENCES)
          .join(' '),
      };
      let replied: string;
      try {
        replied = await ask(notes);
        if ((notes.earlier || notes.glossary) && carriesNotes(source, replied))
          replied = await ask({});
      } catch (e) {
        const error = this.fail(e, {
          segment: queued.number,
          channel: channel.id,
          step: 'answer',
        });
        return [
          ...out,
          ...sentences
            .slice(index)
            .map((rest) => ({ text: null, source: rest, rule: error.message })),
        ];
      }
      const checked = checkTranslation(source, replied, from, to);
      out.push(
        checked.text
          ? { text: checked.text, source }
          : { text: null, source, rule: checked.rule ?? checked.outcome },
      );
    }
    return out;
  }
}
