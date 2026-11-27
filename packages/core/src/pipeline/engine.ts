/**
 * Analysis loop: newest frame -> vision model -> description events.
 *
 * Deliberately decoupled from capture: the source keeps its own latest frame
 * and we poll it on a timer. A single-flight guard means a slow LLM never
 * queues work — we always analyse the *newest* frame and skip stale ones,
 * which is the right behaviour for a live assistive feed.
 */
import { EventEmitter } from 'node:events';
import { createLogger } from '../logger.js';
import { Deduper } from './dedup.js';
import {
  isBareNone,
  isNone,
  MODES,
  normalize,
  resolvePrompt,
  systemPrompt,
} from '../vision/prompts.js';
import type { OllamaVision } from '../vision/ollama.js';
import type { AssistMode, Description, Frame, FrameSource } from '../types.js';

const log = createLogger('engine');

/** Retry after a vision failure: 2s, 4s, 8s ... capped, so an outage isn't spammed. */
const MAX_BACKOFF_MS = 30_000;
function backoffMs(consecutiveFailures: number): number {
  return Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(5, consecutiveFailures));
}

/**
 * Optional archival hook, called for every analysed frame. The library does
 * not know about the filesystem: the CLI hands in a directory writer, a
 * server can hand in nothing at all. Errors are swallowed by the engine.
 */
export type FrameSink = (frame: Frame) => void | Promise<void>;

/** Everything the loop can be tuned with. Plain data, no CLI knowledge. */
export interface EngineOptions {
  /** Mode the loop starts in. */
  mode: AssistMode;
  /** How often the LLM is asked about a frame (seconds; floor 0.5s). */
  analyzeIntervalSec: number;
  /** The user's question, used when the mode is `ask`. */
  question?: string;
  /** Also run the hazard check every Nth analysis regardless of mode (0 = off). */
  hazardCheckEvery?: number;
  /** Suppress near-duplicate narration. Default true. */
  dedup?: boolean;
  /** Dedup window in ms (see {@link Deduper}). */
  dedupWindowMs?: number;
  /** Minimum gap between utterances in ms (see {@link Deduper}). */
  minSpeechGapMs?: number;
  /** Called for each analysed frame; a slow sink never delays an analysis. */
  frameSink?: FrameSink;
}

export interface SilentInfo {
  mode: AssistMode;
  frameSeq: number;
  reason: 'no-result' | 'empty';
  latencyMs: number;
}

export interface EngineEvents {
  description: (d: Description) => void;
  /**
   * The frame was understood but there is nothing to say.
   * `no-result` = the model explicitly reported nothing (e.g. "none"),
   * `empty`     = the model returned no usable text at all (a soft failure).
   */
  silent: (info: SilentInfo) => void;
  error: (err: Error, frameSeq: number) => void;
  /** Emitted once if the model rejects images. */
  'vision-unsupported': (model: string) => void;
}

export declare interface Engine {
  on<E extends keyof EngineEvents>(event: E, listener: EngineEvents[E]): this;
  emit<E extends keyof EngineEvents>(event: E, ...args: Parameters<EngineEvents[E]>): boolean;
}

export class Engine extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private running = false;
  private seq = 0;
  private analyses = 0;
  private lastAnalyzedFrameSeq = 0;
  private readonly deduper: Deduper;
  private currentMode: AssistMode;
  private visionBroken = false;
  private savedCount = 0;
  /** After a vision failure, wait this long before the next attempt. */
  private nextAttemptAt = 0;
  private consecutiveFailures = 0;
  private modelMissingReported = false;
  private noResults = 0;
  private empties = 0;

  constructor(
    private readonly source: FrameSource,
    private readonly vision: OllamaVision,
    private readonly opts: EngineOptions,
  ) {
    super();
    this.currentMode = opts.mode;
    this.deduper = new Deduper(opts.dedupWindowMs ?? 20_000, opts.minSpeechGapMs ?? 2_500);
  }

  get mode(): AssistMode {
    return this.currentMode;
  }

  setMode(mode: AssistMode): void {
    if (mode === this.currentMode) return;
    this.currentMode = mode;
    this.deduper.reset();
    log.info(`mode -> ${mode} (${MODES[mode].label})`);
  }

  /** Live-tune the question asked in `ask` mode. */
  setQuestion(question: string): void {
    this.opts.question = question;
  }

  get stats(): {
    analyses: number;
    descriptions: number;
    saved: number;
    /** Frames that were understood but had nothing to report ("none"). */
    noResult: number;
    /** Frames that produced no usable text — a soft failure, worth showing. */
    empty: number;
  } {
    return {
      analyses: this.analyses,
      descriptions: this.seq,
      saved: this.savedCount,
      noResult: this.noResults,
      empty: this.empties,
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.tick();
    this.timer = setInterval(
      () => void this.tick(),
      Math.max(500, this.opts.analyzeIntervalSec * 1000),
    );
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Force an analysis now (keyboard shortcut / one-shot CLI mode). */
  async describeNow(modeOverride?: AssistMode): Promise<void> {
    await this.tick(true, modeOverride);
  }

  private async tick(force = false, modeOverride?: AssistMode): Promise<void> {
    if (this.busy || (!this.running && !force)) return;
    if (!force && Date.now() < this.nextAttemptAt) return; // cooling down after a failure
    // A model that rejects images will keep rejecting them; stop polling and
    // stop archiving frames nobody can look at. A forced tick still runs, so
    // the host can retry after pointing at a different model.
    if (this.visionBroken && !force) return;
    const frame = this.source.latest();
    if (!frame) return;
    if (!force && frame.seq === this.lastAnalyzedFrameSeq) return; // nothing new
    this.busy = true;
    this.lastAnalyzedFrameSeq = frame.seq;
    this.analyses++;
    void this.archiveFrame(frame);
    try {
      const every = this.opts.hazardCheckEvery ?? 0;
      const hazardPass =
        !modeOverride && this.currentMode !== 'hazard' && every > 0 && this.analyses % every === 0;
      // Hazard pass first so an obstacle preempts the scene description.
      // Its "nothing in the way" result is not announced: in guide mode that
      // would put a line on the screen every other cycle.
      if (hazardPass) await this.analyze(frame, 'hazard', false);
      // A failed hazard pass opens a backoff window; don't double-fail in the
      // same tick. A forced tick asked for this analysis, so it runs anyway —
      // otherwise pressing a key right after a hazard failure would do nothing
      // at all and the user would get no feedback.
      if (!force && Date.now() < this.nextAttemptAt) return;
      await this.analyze(frame, modeOverride ?? this.currentMode, true);
    } finally {
      this.busy = false;
    }
  }

  private async analyze(frame: Frame, mode: AssistMode, announceSilent = true): Promise<void> {
    const spec = MODES[mode];
    const started = Date.now();
    let raw: string;
    try {
      ({ text: raw } = await this.vision.describe({
        system: systemPrompt(mode),
        prompt: resolvePrompt(mode, this.opts.question ?? ''),
        jpeg: frame.jpeg,
      }));
    } catch (err) {
      const e = err as Error;
      // A model that cannot accept images is a configuration mistake, not a
      // blip: retrying it every cycle would re-analyse (and re-archive) frames
      // forever and never succeed. `visionBroken` parks the loop instead —
      // see the guard in `tick` — until a forced analysis proves otherwise.
      if (/multimodal|does not support images/i.test(e.message)) {
        if (!this.visionBroken) {
          this.visionBroken = true;
          this.emit('vision-unsupported', this.vision.model);
        }
        return;
      }
      // Back off so a stopped/absent model doesn't spam the same error:
      // 2s, 4s, 8s … capped at 30s. A missing model is reported once only.
      this.consecutiveFailures++;
      const notFound = /not found|404/i.test(e.message);
      if (notFound) {
        if (!this.modelMissingReported) {
          this.modelMissingReported = true;
          this.emit('error', e, frame.seq);
        }
        this.nextAttemptAt = Date.now() + MAX_BACKOFF_MS;
      } else {
        this.emit('error', e, frame.seq);
        this.nextAttemptAt = Date.now() + backoffMs(this.consecutiveFailures);
      }
      return;
    }
    this.consecutiveFailures = 0;
    this.nextAttemptAt = 0;
    // Any answer proves the model can see again, so a forced analysis that
    // succeeds re-arms the scheduled loop.
    this.visionBroken = false;
    const latencyMs = Date.now() - started;
    const text = normalize(raw);
    log.debug(`[${mode}] ${latencyMs}ms -> ${text}`);
    if (!text || isBareNone(text) || (spec.canBeSilent && isNone(text))) {
      if (text) this.noResults++;
      else this.empties++;
      if (announceSilent) {
        this.emit('silent', {
          mode,
          frameSeq: frame.seq,
          reason: text ? 'no-result' : 'empty',
          latencyMs,
        });
      }
      return;
    }
    // Hazard wording legitimately changes as an obstacle moves, so hazards
    // are dropped only on an exact repeat; other modes may be reworded loops.
    if (this.opts.dedup !== false && this.deduper.check(text, spec.priority !== 'high')) {
      log.debug(`deduped: ${text}`);
      return;
    }
    this.seq++;
    const desc: Description = {
      text,
      frameSeq: frame.seq,
      capturedAt: frame.capturedAt,
      spokenAt: Date.now(),
      latencyMs,
      model: this.vision.model,
      mode,
      priority: spec.priority,
      spoken: true,
    };
    this.emit('description', desc);
  }

  /** Best-effort archival copy; awaited off the hot path on purpose. */
  private async archiveFrame(frame: Frame): Promise<void> {
    const sink = this.opts.frameSink;
    if (!sink) return;
    try {
      await sink(frame);
      this.savedCount++;
    } catch (err) {
      log.debug(`could not save frame: ${(err as Error).message}`);
    }
  }
}
