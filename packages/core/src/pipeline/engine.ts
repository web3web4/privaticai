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
import { addTashkeel, TASHKEEL_ENGINE, TASHKEEL_MODEL } from '../vision/tashkeel.js';
import { closeTashkeelEngine, warmTashkeelEngine } from '../vision/ichkilTashkeel.js';
import type { OllamaConfig, OllamaVision } from '../vision/ollama.js';
import type {
  AnalysisRecord,
  AssistMode,
  Description,
  Frame,
  FrameSource,
  Priority,
  SpokenLanguage,
  TashkeelEngine,
} from '../types.js';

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
  /**
   * Language the model answers in and the host speaks. Prompt wording,
   * "nothing to report" detection and normalisation all follow it.
   */
  language: SpokenLanguage;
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
  /**
   * Arabic only: add the vowel marks the vision model leaves out, so the voice
   * pronounces the sentence instead of guessing. Default true.
   */
  tashkeel?: boolean;
  /**
   * Which engine adds the marks. `ichkil` is the local model with the vision
   * model as fallback; `llm` never uses the local one. See {@link addTashkeel}.
   */
  tashkeelEngine?: TashkeelEngine;
  /** Text model for the mark pass, used by the `llm` engine. */
  tashkeelModel?: string;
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
  /**
   * Every analysis, including the ones that said nothing. Speech hosts ignore
   * it; a recorder wants it, which is why it covers outcomes the other events
   * skip and carries the prompt text verbatim.
   */
  analysis: (record: AnalysisRecord) => void;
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
  private currentLanguage: SpokenLanguage;
  private visionBroken = false;
  private savedCount = 0;
  /** After a vision failure, wait this long before the next attempt. */
  private nextAttemptAt = 0;
  private consecutiveFailures = 0;
  private modelMissingReported = false;
  private noResults = 0;
  private empties = 0;

  /**
   * The tick reads the frame source through this box instead of holding one
   * itself. `setSource` swaps the contents, so a host can change where frames
   * come from without throwing away the analysis counters or the subscribers.
   */
  private readonly sourceRef: { current: FrameSource };

  constructor(
    source: FrameSource,
    private readonly vision: OllamaVision,
    private readonly opts: EngineOptions,
  ) {
    super();
    this.sourceRef = { current: source };
    this.currentMode = opts.mode;
    this.currentLanguage = opts.language;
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

  get language(): SpokenLanguage {
    return this.currentLanguage;
  }

  /**
   * Switch the answer + speech language mid-run. Like {@link setMode}, the
   * previous sentences were produced under the old rules, so dedup starts
   * fresh; the host announces the change.
   */
  setLanguage(language: SpokenLanguage): void {
    if (language === this.currentLanguage) return;
    this.currentLanguage = language;
    this.deduper.reset();
    log.info(`language -> ${language}`);
    this.warmTashkeel();
  }

  /** Live-tune the question asked in `ask` mode. */
  setQuestion(question: string): void {
    this.opts.question = question;
  }

  /**
   * Live-tune the background hazard cadence: `0` checks hazards only in hazard
   * mode, `n` adds a safety check every n-th analysis.
   */
  setHazardCheckEvery(every: number): void {
    this.opts.hazardCheckEvery = every;
  }

  /** Live-tune the text model that adds the Arabic vowel marks, from the next sentence on. */
  setTashkeelModel(model: string): void {
    this.opts.tashkeelModel = model;
  }

  /**
   * Choose which engine adds the Arabic vowel marks, from the next sentence on.
   * Switching to the local one starts loading it; switching away leaves the
   * loaded model alone until {@link stop}, since the user may switch back.
   */
  setTashkeelEngine(engine: TashkeelEngine): void {
    this.opts.tashkeelEngine = engine;
    log.info(`tashkeel engine -> ${engine}`);
    this.warmTashkeel();
  }

  /**
   * Switch the Arabic tashkeel pass on or off. The decision is made per
   * sentence, so the next answer already follows the new setting; text already
   * spoken stays as it was spoken.
   */
  setTashkeel(enabled: boolean): void {
    this.opts.tashkeel = enabled;
  }

  /**
   * Turn the repetition filter on or off. Off means every sentence is spoken,
   * which is how a tester hears each mode's wording on the same scene. The
   * memory is cleared on every change so neither setting inherits the other's
   * history.
   */
  setDedupEnabled(enabled: boolean): void {
    const current = this.opts.dedup !== false;
    if (enabled === current) return;
    this.opts.dedup = enabled;
    this.deduper.reset();
  }

  /**
   * Change how often a frame is analysed, from now on. Re-arming the timer is
   * the whole job: the next tick waits the new interval from this moment, so a
   * host that shortens the interval sees an effect within one old interval.
   */
  setAnalyzeIntervalSec(sec: number): void {
    if (sec === this.opts.analyzeIntervalSec) return;
    this.opts.analyzeIntervalSec = sec;
    if (this.running && this.timer) {
      clearInterval(this.timer);
      this.armTimer();
    }
    log.info(`interval -> ${sec}s`);
  }

  /**
   * Change where frames come from, without restarting the run. The caller owns
   * both sources: the engine never opens or closes one. It only analyses what
   * the new source hands out, starting with the next tick, so the host must
   * hand it something that is already producing frames. Analysis counters,
   * subscribers and the current mode stay as they were; the repetition memory
   * is cleared because the previous sentences described a different scene.
   */
  setSource(source: FrameSource): void {
    this.sourceRef.current = source;
    this.deduper.reset();
    log.info('frame source changed');
  }

  /**
   * Repoint the run at another model or another Ollama server. The whole
   * config is replaced, never merged, so an endpoint that carried a token stops
   * being held in memory the moment the user types a new one.
   */
  updateVision(cfg: OllamaConfig): void {
    this.vision.update(cfg);
    // The previous sentences were written by a different model, so comparing
    // them against the new one's would silence it from the very first frame.
    this.deduper.reset();
    this.resetVisionFailures();
    log.info('vision target changed');
  }

  /**
   * Forget why the loop stopped asking the model. Without this, a run parked on
   * a model that rejects images (or a server that was down) stays parked after
   * the user points it at one that works, and looks identical to a dead run.
   */
  private resetVisionFailures(): void {
    this.visionBroken = false;
    this.modelMissingReported = false;
    this.consecutiveFailures = 0;
    this.nextAttemptAt = 0;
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
    this.warmTashkeel();
    void this.tick();
    this.armTimer();
  }

  private armTimer(): void {
    // A sub-second interval is capped at 500 ms: the model cannot answer that
    // fast, and a tighter loop only piles up skipped ticks.
    this.timer = setInterval(
      () => void this.tick(),
      Math.max(500, this.opts.analyzeIntervalSec * 1000),
    );
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // The local voweller owns worker threads; a released session is what lets
    // the process exit. Hosts that want the wait can await the same call.
    void closeTashkeelEngine();
  }

  /**
   * Load the local voweller when the current settings could need it. Cheap and
   * idempotent; a machine without the package or without the model file simply
   * stays unloaded and every caption falls back.
   */
  private warmTashkeel(): void {
    if (this.opts.tashkeel === false) return;
    if ((this.opts.tashkeelEngine ?? TASHKEEL_ENGINE) !== 'ichkil') return;
    if (this.currentLanguage !== 'ar') return;
    void warmTashkeelEngine();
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
    const frame = this.sourceRef.current.latest();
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
    // Built once so the model, the log and the record all see the same bytes;
    // the prompts are language-dependent, so a record needs the language too.
    const system = systemPrompt(mode, this.currentLanguage);
    const prompt = resolvePrompt(mode, this.opts.question ?? '', this.currentLanguage);
    const record = (outcome: AnalysisRecord['outcome'], over: Partial<AnalysisRecord> = {}) => {
      this.emit('analysis', {
        outcome,
        system,
        prompt,
        mode,
        question: this.opts.question ?? '',
        model: this.vision.model,
        language: this.currentLanguage,
        source: frame.source,
        frameSeq: frame.seq,
        capturedAt: frame.capturedAt,
        latencyMs: Date.now() - started,
        text: '',
        error: '',
        spokenAt: 0,
        image: frame.jpeg,
        ...over,
      });
    };
    let raw: string;
    try {
      ({ text: raw } = await this.vision.describe({ system, prompt, jpeg: frame.jpeg }));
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
        record('error', { error: e.message });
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
      record('error', { error: e.message });
      return;
    }
    this.consecutiveFailures = 0;
    this.nextAttemptAt = 0;
    // Any answer proves the model can see again, so a forced analysis that
    // succeeds re-arms the scheduled loop.
    this.visionBroken = false;
    const visionMs = Date.now() - started;
    const plain = normalize(raw, this.currentLanguage);
    log.debug(`[${mode}] ${visionMs}ms -> ${plain}`);
    if (
      !plain ||
      isBareNone(plain, this.currentLanguage) ||
      (spec.canBeSilent && isNone(plain, this.currentLanguage))
    ) {
      if (plain) this.noResults++;
      else this.empties++;
      if (announceSilent) {
        this.emit('silent', {
          mode,
          frameSeq: frame.seq,
          reason: plain ? 'no-result' : 'empty',
          latencyMs: visionMs,
        });
      }
      record(plain ? 'no-result' : 'empty', { text: plain, latencyMs: visionMs });
      return;
    }
    // The marks are added to a sentence that is already worth speaking: they
    // cost a second model call, and "nothing to report" needs no good diction.
    const text = await this.markArabic(plain, spec.priority);
    const latencyMs = Date.now() - started;
    // Hazard wording legitimately changes as an obstacle moves, so hazards
    // are dropped only on an exact repeat; other modes may be reworded loops.
    if (this.opts.dedup !== false && this.deduper.check(text, spec.priority !== 'high')) {
      log.debug(`deduped: ${text}`);
      record('deduped', { text, latencyMs });
      return;
    }
    this.seq++;
    const spokenAt = Date.now();
    const desc: Description = {
      text,
      frameSeq: frame.seq,
      capturedAt: frame.capturedAt,
      spokenAt,
      latencyMs,
      model: this.vision.model,
      mode,
      priority: spec.priority,
      spoken: true,
    };
    this.emit('description', desc);
    record('description', { text, latencyMs, spokenAt });
  }

  /**
   * Arabic captions only, and only where the wait is affordable: a hazard
   * warning is worth more a second early than a second better spoken.
   * `addTashkeel` skips the call itself when no word is left unmarked.
   */
  private async markArabic(text: string, priority: Priority): Promise<string> {
    if (this.opts.tashkeel === false) return text;
    if (this.currentLanguage !== 'ar') return text;
    if (priority === 'high') return text;
    return addTashkeel(
      text,
      this.vision,
      this.opts.tashkeelModel ?? TASHKEEL_MODEL,
      undefined,
      this.opts.tashkeelEngine ?? TASHKEEL_ENGINE,
    );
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
