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
  TashkeelEngine,
  VarietyId,
} from '../types.js';
import type { OllamaTextClient } from '../vision/ollama.js';
import type { OllamaTranscriber } from '../llm/transcribe.js';
import { addTashkeel } from '../vision/tashkeel.js';
import { normalizeForSpeech } from '../vision/prompts.js';
import {
  SpeechSegmenter,
  type SegmenterOptions,
  type SpeechSegment,
} from '../audio/segment.js';
import { toWav16kMono, speechDurationSeconds } from '../audio/pcm.js';
import { ROOM_SOUND } from './runners.js';
import { checkTranslation, translateSystem } from './translate.js';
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

export interface SessionEvents {
  /** One caption, one channel, one segment. */
  caption: (caption: CaptionRecord) => void;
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
 * The two sentences one segment of the room became.
 *
 * `heard` is what the speech model wrote down; `base` is that sentence after the
 * room's dialect rewrite, and is what every translation is made from. A room that
 * needed no rewrite has one sentence, and both fields hold it.
 */
interface SegmentText {
  heard: string;
  base: string;
  /** Whether `base` differs from `heard` because the rewrite changed it. */
  rewritten: boolean;
}

const DEFAULT_MAX_BACKLOG = 4;

/** How long a gap waits for the captions that came before it, in milliseconds. */
const GAP_ORDERING_MS = 250;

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
      return 'No speech model is configured, so nothing can be heard. Pick an audio model on the Voice page.';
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
    this.emit('status', `Channels: ${this.describeChannels()}`);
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
    try {
      const wav = toWav16kMono(queued.segment.pcm);
      heardRaw = await this.opts.speech.transcribe(
        wav,
        this.roomLanguage(settings.variety),
      );
    } catch (e) {
      const error = this.fail(e, { segment: queued.number, step: 'hear' });
      const timed = /timeout|abort/i.test(error.message);
      this.emit(
        'segment',
        info(timed ? 'timeout' : 'failed', false, error.message),
      );
      return;
    }

    const said = heardRaw.trim();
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
    const rewrite = await this.rewriteSegment(queued, heard);
    const base = rewrite.source;
    const text: SegmentText = {
      heard,
      base,
      rewritten: rewrite.rewritten,
    };

    this.orderGapBefore(queued.number);
    this.emit('segment', info('ok', true, rewrite.error));

    const channels = settings.channels;
    await Promise.all(
      channels.map(async (channel) => {
        try {
          await this.answerChannel(queued, text, channel, started);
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
  }

  private roomLanguage(varietyId: VarietyId): SpokenLanguage {
    return varietyById(varietyId)?.language ?? 'en';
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
  ): Promise<{ source: string; rewritten: boolean; error?: string }> {
    const settings = this.opts.settings;
    const room = varietyById(settings.variety);
    if (!room || !needsRewrite(room)) return { source, rewritten: false };
    const client = this.opts.text;
    if (!client)
      return {
        source,
        rewritten: false,
        error: 'No text model is configured, so the room is captioned as heard',
      };
    const standard = this.standardOf(settings.variety);
    try {
      const answer = await client.textPass({
        system: rewriteSystem(room, standard, settings.rewritePrompt),
        prompt: source,
        model: settings.translateModel,
        timeoutMs: settings.timeoutMs,
      });
      const checked = checkRewrite(source, answer, room, standard);

      if (!checked.text) {
        this.emit(
          'status',
          `Dialect rewrite refused (${checked.rule ?? checked.outcome}); captions use the words as heard`,
        );
        return { source, rewritten: false };
      }
      const vowelised =
        standard.language === 'ar'
          ? await addTashkeel(
              checked.text,
              client,
              settings.tashkeelModel,
              settings.timeoutMs,
              settings.tashkeelEngine,
            )
          : checked.text;
      return { source: vowelised, rewritten: vowelised !== source };
    } catch (e) {
      const error = this.fail(e, { segment: queued.number, step: 'answer' });
      return { source, rewritten: false, error: error.message };
    }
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
    started: number,
  ): Promise<void> {
    const settings = this.opts.settings;
    const variety = varietyById(channel.variety) ?? VARIETIES.en;
    const room = varietyById(settings.variety) ?? VARIETIES.en;
    const standard = this.standardOf(settings.variety);
    const baseLanguage = needsRewrite(room) ? standard.language : room.language;
    const { base, rewritten } = words;

    const caption = (
      text: string,
      outcome: CaptionOutcome,
      extra: { rule?: string; rewritten: boolean; source?: string },
    ): CaptionRecord => {
      this.captions++;
      this.orderGapBefore(queued.number);
      return {
        seq: this.seq++,
        segment: queued.number,
        saidAt: queued.segment.startedAt,
        channel: channel.id,
        variety: variety.id,
        roomVariety: room.id,
        // Every caption shows either the sentence it was made from or that
        // sentence itself, so `source` is never a third text nobody was shown.
        source: extra.source ?? base,
        text,
        rewritten: extra.rewritten,
        outcome,
        ...(extra.rule ? { rule: extra.rule } : {}),
        latencyMs: this.now() - started,
        transcribeModel: settings.transcribeModel,
        translateModel: settings.translateModel,
      };
    };

    // A source channel is the room's own words, exactly as they were heard: no
    // call, nothing to refuse, and deliberately not the rewritten sentence. The
    // standard form of a dialect room is a channel of its own, so a reader who
    // wants it opens that one, and the person tuning the rewrite rule can put the
    // two side by side.
    if (channel.mode === 'source') {
      this.emit(
        'caption',
        caption(words.heard, 'ok', { rewritten: false, source: words.heard }),
      );
      return;
    }

    if (baseLanguage === variety.language && standard.id === variety.id) {
      // Same language and the same variety: there is nothing to change, and pretending
      // otherwise spends a model call to produce a caption identical to this one.
      this.emit('caption', caption(base, 'ok', { rewritten }));
      return;
    }

    const client = this.opts.text;
    if (!client) {
      this.emit(
        'caption',
        caption(base, 'source-only', {
          rule: 'no text model is configured',
          rewritten: false,
        }),
      );
      return;
    }

    let replied: string;
    try {
      replied = await client.textPass({
        system: translateSystem(
          baseLanguage,
          variety.language,
          settings.translatePrompt,
        ),
        prompt: base,
        model: settings.translateModel,
        timeoutMs: settings.timeoutMs,
      });
    } catch (e) {
      const error = this.fail(e, {
        segment: queued.number,
        channel: channel.id,
        step: 'answer',
      });
      this.emit(
        'caption',
        caption(base, 'source-only', {
          rule: error.message,
          rewritten: false,
        }),
      );
      return;
    }

    const checked = checkTranslation(
      base,
      replied,
      baseLanguage,
      variety.language,
    );
    if (!checked.text) {
      // The answer is not shown, and the channel says why rather than going quiet.
      this.emit(
        'caption',
        caption(base, 'source-only', {
          rule: checked.rule ?? checked.outcome,
          rewritten: false,
        }),
      );
      return;
    }

    const text =
      variety.language === 'ar'
        ? await addTashkeel(
            checked.text,
            client,
            settings.tashkeelModel,
            settings.timeoutMs,
            settings.tashkeelEngine,
          )
        : checked.text;
    this.emit('caption', caption(text, 'ok', { rewritten }));
  }
}
