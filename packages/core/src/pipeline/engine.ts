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
  dropForeignClauses,
  isBareNone,
  isNone,
  isScriptContaminated,
  MODES,
  normalize,
  resolvePrompt,
  systemPrompt,
} from '../vision/prompts.js';
import {
  addTashkeel,
  TASHKEEL_SELECTION,
  TASHKEEL_MODEL,
} from '../vision/tashkeel.js';
import {
  closeTashkeelEngines,
  selectTashkeelEngine,
} from '../vision/tashkeelEngines.js';
import { formatTashkeelSelection } from '../types.js';
import type { OllamaConfig, OllamaVision } from '../vision/ollama.js';
import type {
  AnalysisRecord,
  AssistMode,
  Description,
  DiscardedInfo,
  Frame,
  FrameSource,
  Priority,
  SpokenLanguage,
  StepTiming,
  TashkeelSelection,
} from '../types.js';
import { stepMeter } from '../timing.js';

const log = createLogger('engine');

/**
 * A first model call slower than this is a model at its limit, so a second one
 * about the same frame would be slow too, and the sentence is late either way.
 */
const SCRIPT_RETRY_LIMIT_MS = 8_000;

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
  tashkeelSelection?: TashkeelSelection;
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
  /**
   * An answer that mixed another script into the sentence, and what happened
   * instead of speaking it. Nothing here is ever passed to speech; it exists so
   * a person can see the leak while it is still reproducible.
   */
  discarded: (info: DiscardedInfo) => void;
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
  emit<E extends keyof EngineEvents>(
    event: E,
    ...args: Parameters<EngineEvents[E]>
  ): boolean;
}

export class Engine extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  /** Settles when the analysis that made the engine busy ends. */
  private inFlight: Promise<void> = Promise.resolve();
  private forcedRequest = 0;
  /** The loop has been told to take frames; see {@link running}. */
  private wantsFrames = false;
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
  /** The last answer reported as discarded, so a still scene reports it once. */
  private lastDiscardedRaw = '';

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
    this.deduper = new Deduper(
      opts.dedupWindowMs ?? 20_000,
      opts.minSpeechGapMs ?? 2_500,
    );
  }

  get mode(): AssistMode {
    return this.currentMode;
  }

  /**
   * Whether the loop is taking frames. A button that starts the camera and a
   * button that stops it are the same button on a worn ring, so a host has to be
   * able to ask which of the two this press is.
   */
  get running(): boolean {
    return this.wantsFrames;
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
   * Choose the vowel engines from the next sentence on. Selected local engines
   * start loading and unselected engines are released.
   */
  setTashkeelSelection(engine: TashkeelSelection): void {
    this.opts.tashkeelSelection = engine;
    log.info(`tashkeel selection -> ${formatTashkeelSelection(engine)}`);
    this.warmTashkeel();
  }

  /**
   * Switch the Arabic tashkeel pass on or off. The decision is made per
   * sentence, so the next answer already follows the new setting; text already
   * spoken stays as it was spoken.
   */
  setTashkeel(enabled: boolean): void {
    this.opts.tashkeel = enabled;
    if (enabled) this.warmTashkeel();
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
    if (this.wantsFrames && this.timer) {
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
    if (this.wantsFrames) return;
    this.wantsFrames = true;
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
    this.wantsFrames = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // The local voweller owns worker threads; a released session is what lets
    // the process exit. Hosts that want the wait can await the same call.
    void closeTashkeelEngines();
  }

  /**
   * Load the selected local voweller while Arabic is being written, and release
   * the ones the selection does not use. Cheap and idempotent; a machine without
   * the engine stays unloaded and every caption falls back.
   */
  private warmTashkeel(): void {
    selectTashkeelEngine(
      this.opts.tashkeelSelection ?? TASHKEEL_SELECTION,
      this.opts.tashkeel !== false && this.currentLanguage === 'ar',
    );
  }

  /**
   * Force an analysis now (keyboard shortcut / one-shot CLI mode). A request
   * that arrives during an analysis waits for it, so a press is never lost;
   * only the latest waiting request runs.
   */
  async describeNow(modeOverride?: AssistMode): Promise<void> {
    const request = ++this.forcedRequest;
    while (this.busy) {
      await this.inFlight;
      if (request !== this.forcedRequest) return;
    }
    await this.tick(true, modeOverride);
  }

  private async tick(force = false, modeOverride?: AssistMode): Promise<void> {
    if (this.busy || (!this.wantsFrames && !force)) return;
    if (!force && Date.now() < this.nextAttemptAt) return; // cooling down after a failure
    // A model that rejects images will keep rejecting them; stop polling and
    // stop archiving frames nobody can look at. A forced tick still runs, so
    // the host can retry after pointing at a different model.
    if (this.visionBroken && !force) return;
    const frame = this.sourceRef.current.latest();
    if (!frame) return;
    if (!force && frame.seq === this.lastAnalyzedFrameSeq) return; // nothing new
    this.busy = true;
    let done = (): void => {};
    this.inFlight = new Promise<void>((resolve) => (done = resolve));
    this.lastAnalyzedFrameSeq = frame.seq;
    this.analyses++;
    void this.archiveFrame(frame);
    try {
      const every = this.opts.hazardCheckEvery ?? 0;
      const hazardPass =
        !modeOverride &&
        this.currentMode !== 'hazard' &&
        every > 0 &&
        this.analyses % every === 0;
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
      done();
    }
  }

  private async analyze(
    frame: Frame,
    mode: AssistMode,
    announceSilent = true,
  ): Promise<void> {
    const spec = MODES[mode];
    const started = Date.now();
    // Built once so the model, the log and the record all see the same bytes;
    // the prompts are language-dependent, so a record needs the language too.
    const system = systemPrompt(mode, this.currentLanguage);
    const prompt = resolvePrompt(
      mode,
      this.opts.question ?? '',
      this.currentLanguage,
    );
    const steps: StepTiming[] = [];
    const look = stepMeter('look');
    const record = (
      outcome: AnalysisRecord['outcome'],
      over: Partial<AnalysisRecord> = {},
    ) => {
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
        steps,
        text: '',
        error: '',
        spokenAt: 0,
        image: frame.jpeg,
        ...over,
      });
    };
    let raw: string;
    try {
      look.asked(this.vision.model);
      ({ text: raw } = await this.vision
        .describe({
          system,
          prompt,
          jpeg: frame.jpeg,
          onLoad: look.loaded,
        })
        .finally(() => look.into(steps)));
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
    // A sentence with letters from another script must not be spoken as it is,
    // and it is often worth saving: `answer` is what the repair left, `''` when
    // the repair left nothing.
    const answer =
      plain && isScriptContaminated(plain, this.currentLanguage, mode)
        ? await this.recoverScript({
            frame,
            mode,
            system,
            prompt,
            raw: plain,
            firstMs: visionMs,
            steps,
          })
        : plain;
    // The reject floor is checked again rather than trusted from the repair: an
    // answer that is still not speakable is dropped here whatever made it so.
    const unusable =
      !answer || isScriptContaminated(answer, this.currentLanguage, mode);
    if (
      unusable ||
      isBareNone(answer, this.currentLanguage) ||
      (spec.canBeSilent && isNone(answer, this.currentLanguage))
    ) {
      if (unusable) this.empties++;
      else this.noResults++;
      if (announceSilent) {
        this.emit('silent', {
          mode,
          frameSeq: frame.seq,
          reason: unusable ? 'empty' : 'no-result',
          latencyMs: visionMs,
        });
      }
      // The record keeps what the model wrote, foreign letters included: it is
      // the only place the rejected answer survives.
      record(unusable ? 'empty' : 'no-result', {
        text: plain,
        latencyMs: visionMs,
      });
      return;
    }
    // The marks are added to a sentence that is already worth speaking: they
    // cost a second model call, and "nothing to report" needs no good diction.
    const text = await this.markArabic(answer, spec.priority, steps);
    const latencyMs = Date.now() - started;
    // Hazard wording legitimately changes as an obstacle moves, so hazards
    // are dropped only on an exact repeat; other modes may be reworded loops.
    if (
      this.opts.dedup !== false &&
      this.deduper.check(text, spec.priority !== 'high')
    ) {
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
      steps,
      model: this.vision.model,
      mode,
      priority: spec.priority,
      spoken: true,
    };
    this.emit('description', desc);
    record('description', { text, latencyMs, spokenAt });
  }

  /**
   * A sentence with letters from another script must not be spoken as written,
   * and it can often be saved. Two repairs, in the order of what they give up:
   * ask about the same frame once more, which is a fresh answer that can keep the
   * whole sentence; then delete the clauses that hold the foreign letters, which
   * costs the facts those clauses carried and nothing else. `''` means neither
   * worked, and the caller drops the answer as unusable.
   *
   * The high-priority channel repairs nothing and waits for nothing: half a
   * hazard warning is worse than the next one, which asks about a newer frame.
   */
  private async recoverScript(opts: {
    frame: Frame;
    mode: AssistMode;
    system: string;
    prompt: string;
    raw: string;
    firstMs: number;
    steps: StepTiming[];
  }): Promise<string> {
    const { frame, mode, system, prompt, raw, firstMs, steps } = opts;
    const spec = MODES[mode];
    const started = Date.now();
    let spoken: string | null = null;
    let outcome: DiscardedInfo['outcome'] = 'rejected';
    if (spec.priority !== 'high' && firstMs < SCRIPT_RETRY_LIMIT_MS) {
      // Best-effort on purpose: a retry that fails or comes back contaminated has
      // lost nothing the first answer had either, so it must not reach the error
      // path, and a late one is treated the same way as a missing one.
      const repair = stepMeter('repair');
      try {
        repair.asked(this.vision.model);
        const again = await this.vision
          .describe({
            system,
            prompt,
            jpeg: frame.jpeg,
            onLoad: repair.loaded,
          })
          .finally(() => repair.into(steps));
        const clean = normalize(again.text, this.currentLanguage);
        if (clean && !isScriptContaminated(clean, this.currentLanguage, mode)) {
          spoken = clean;
          outcome = 'retried';
        }
      } catch (err) {
        log.debug(`script retry failed: ${(err as Error).message}`);
      }
    }
    if (spoken === null && spec.prunable) {
      const kept = dropForeignClauses(raw, this.currentLanguage);
      if (kept) {
        spoken = kept;
        outcome = 'pruned';
      }
    }
    this.reportDiscarded({
      mode,
      frameSeq: frame.seq,
      raw,
      outcome,
      spoken,
      repairMs: Date.now() - started,
    });
    return spoken ?? '';
  }

  /**
   * One report per distinct answer: a still scene produces the same mixed-script
   * sentence every cycle, and the second sighting tells nobody anything new.
   */
  private reportDiscarded(info: DiscardedInfo): void {
    if (info.raw === this.lastDiscardedRaw) return;
    this.lastDiscardedRaw = info.raw;
    this.emit('discarded', info);
  }

  /**
   * Arabic captions only, and only where the wait is affordable: a hazard
   * warning is worth more a second early than a second better spoken.
   * `addTashkeel` skips the call itself when no word is left unmarked.
   */
  private async markArabic(
    text: string,
    priority: Priority,
    steps: StepTiming[],
  ): Promise<string> {
    if (this.opts.tashkeel === false) return text;
    if (this.currentLanguage !== 'ar') return text;
    if (priority === 'high') return text;
    const vowelling = stepMeter('vowelling');
    const marked = await addTashkeel(
      text,
      this.vision,
      this.opts.tashkeelModel ?? TASHKEEL_MODEL,
      undefined,
      this.opts.tashkeelSelection ?? TASHKEEL_SELECTION,
      vowelling,
    );
    vowelling.into(steps);
    return marked;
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
