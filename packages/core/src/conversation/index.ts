/**
 * A spoken conversation between two people who share no language.
 *
 * This is the one output of the system with no camera frame in it. Someone says a
 * sentence; it is read back by a speech model, worked into the other language by a
 * text model, and both halves are emitted so a host can speak them with a pause
 * between. Nothing here speaks, opens a microphone, or writes a file: like
 * {@link Engine}, it takes input and emits events.
 *
 * The pair of languages is a property of the conversation, not of a session's
 * language setting. {@link Engine}'s `language` decides what a blind user is told
 * about their surroundings; here each turn carries the two languages of the two
 * people talking, and either of them may speak next.
 */
import { EventEmitter } from 'node:events';
import { createLogger } from '../logger.js';
import type {
  ConversationTurn,
  HeardTurn,
  SpokenLanguage,
  StepTiming,
  TashkeelSelection,
} from '../types.js';
import { stepMeter } from '../timing.js';
import type { OllamaTextClient } from '../vision/ollama.js';
import type { OllamaTranscriber } from '../llm/transcribe.js';
import {
  CHECK_RULES,
  stageBudgetMs,
  STAGE_ORDER,
  TRANSLATE_STAGES,
  turnDeadlineMs,
  type TranslateStage,
} from './stages.js';
import { STAGE_RUNNERS, type StageOutcome, type TurnState } from './runners.js';

export {
  CHECK_RULES,
  STAGE_ORDER,
  TRANSLATE_STAGES,
  isTranslateStage,
  stageBudgetMs,
  MAX_TURN_MODELS,
  stageModels,
  turnModelCount,
  type CheckRule,
  type TurnModelNames,
  type StageFallback,
  type StageModel,
  type TranslateStage,
  type TranslateStageSpec,
} from './stages.js';

const log = createLogger('conversation');

/** So a host that holds a conversation needs one import for both. */
export type {
  ConversationTurn,
  SpokenLanguage,
  TurnOutcome,
} from '../types.js';

/** The two languages of one conversation. */
export type LanguagePair = [SpokenLanguage, SpokenLanguage];

export interface ConversationSettings {
  /** The two languages, in the order the page shows them. */
  languages: LanguagePair;
  /** Model that reads audio. Must accept audio, or every turn fails. */
  transcribeModel: string;
  /** Model that rewrites a sentence in the other language. */
  translateModel: string;
  /**
   * Model that names the language a sentence was spoken in. Left out, the
   * model that answers also names it, so one model carries the whole exchange.
   * A name here is a second
   * model to load, so a host that offers it counts what a turn would name.
   */
  languageModel?: string;
  /** Model that adds the Arabic vowel marks to an Arabic answer. */
  tashkeelModel: string;
  /** Selected vowel engines and preferred engine for an Arabic answer. */
  tashkeelSelection: TashkeelSelection;
  /**
   * Rules for the answer, in place of the built-in ones. A conference session uses
   * the same text, so one field covers both surfaces and one edit box on the
   * Setup page is honest about what it changes. The two language names are put
   * back by `translateSystem`.
   */
  translatePrompt?: string;
  /** How long each model call is given. */
  timeoutMs: number;
}

export interface ConversationOptions {
  /** `null` where no audio model is configured: the host must refuse a turn. */
  speech: OllamaTranscriber | null;
  /** The client a text pass is made through. `null` closes the conversation too. */
  text: OllamaTextClient | null;
  settings: ConversationSettings;
}

/**
 * A press that heard nothing: nothing said, or a recording of a room that stayed
 * quiet. Every other reason a turn says nothing travels on the turn itself, because
 * only a press with no words in it has no sentence to show.
 */
export interface SilentTurn {
  seq: number;
  reason: 'silent';
  heard: SpokenLanguage;
  answer: SpokenLanguage;
  latencyMs: number;
  via: 'voice' | 'text';
}

/** What went wrong, and where. */
export interface TurnFailure {
  seq: number;
  /**
   * Which half of the exchange broke, in the two words a host already speaks:
   * listening, or answering. `step` says which stage within it.
   */
  stage: 'transcribe' | 'translate';
  /** The stage in the table that failed, so a timeout is not reported as an uncalled stage. */
  step: TranslateStage;
  heard: SpokenLanguage;
  answer: SpokenLanguage;
  via: 'voice' | 'text';
}

export declare interface Conversation {
  on<E extends keyof ConversationEvents>(
    event: E,
    listener: ConversationEvents[E],
  ): this;
  emit<E extends keyof ConversationEvents>(
    event: E,
    ...args: Parameters<ConversationEvents[E]>
  ): boolean;
}

export interface ConversationEvents {
  /**
   * One thing one person said, checked or refused. `speak` is the whole speech rule:
   * a host says `text` and then `translation` when it is true, and nothing at all
   * when it is not. `outcome` explains a turn that stayed quiet, to a page and to
   * the record, both of which show every turn.
   */
  turn: (turn: ConversationTurn) => void;
  /**
   * The words of a turn that is about to be answered. A `turn` or an `error`
   * with the same `seq` follows.
   */
  heard: (heard: HeardTurn) => void;
  /** A press that heard no words. */
  silent: (info: SilentTurn) => void;
  /** A model call failed. */
  error: (err: Error, ctx: TurnFailure) => void;
  /** A line for a status log. */
  status: (message: string) => void;
}

/** One thing one person said. */
export interface TurnInput {
  /** A 16 kHz mono PCM WAV, from `decodeToWav16kMono()`. */
  audio?: Buffer;
  /** What was typed, when there was no microphone. Takes precedence over `audio`. */
  text?: string;
  /** Who spoke, as the page should name them. Defaults to the language they used. */
  speaker?: string;
  /** What the host spent between the end of the sentence and this call. */
  waits?: StepTiming[];
  /** How long the recording is. */
  audioMs?: number;
}

export class Conversation extends EventEmitter {
  private seq = 0;
  private working: Promise<void> | null = null;
  private last: ConversationTurn | null = null;
  /**
   * The exchange a listener most recently saw. A page that opens mid-conversation
   * renders this instead of waiting for the next turn.
   */
  get lastTurn(): ConversationTurn | null {
    return this.last;
  }

  constructor(private opts: ConversationOptions) {
    super();
    // Like the frame loop, one missed turn must not be an unhandled rejection.
    this.on('error', () => {});
  }

  get settings(): ConversationSettings {
    return this.opts.settings;
  }

  /** True while a turn is being read and answered. A second press is refused. */
  get busy(): boolean {
    return this.working !== null;
  }

  /** Retune the conversation: the languages, or which model answers. */
  update(settings: Partial<ConversationSettings>): void {
    this.opts.settings = { ...this.opts.settings, ...settings };
  }

  /**
   * Read one sentence, answer it in the other language, and emit the turn.
   *
   * Resolves when the turn is finished, spoken or not; every failure arrives as an
   * event, and never as a rejection. Two turns at once is a bug in a host rather
   * than a decision to make, so the second caller is told to wait.
   */
  say(input: TurnInput): Promise<void> {
    if (this.working)
      return Promise.reject(new Error('A turn is already in progress'));
    this.working = this.run(input).finally(() => {
      this.working = null;
    });
    return this.working;
  }

  /**
   * One turn: the stages in the table's order, each with the budget and the
   * fallback its row names. Nothing here knows what a stage does — that is in
   * `STAGE_RUNNERS` — and nothing here decides what a bad stage is worth: the
   * row's `fallback` does. So there is no branch on a stage name, and adding a
   * stage means adding a row and a runner, not editing this loop.
   */
  private async run(input: TurnInput): Promise<void> {
    const settings = this.opts.settings;
    const [first, second] = settings.languages;
    const started = Date.now();
    const turn: TurnState = {
      // From the clock, so no later conversation or process reuses a number the
      // record already holds.
      seq: (this.seq = Math.max(this.seq + 1, started)),
      saidAt: started,
      started,
      via: input.text !== undefined ? 'text' : 'voice',
      first,
      second,
      // Until a language is known, the page's own order is the guess: the first
      // is the person who opened the page, so most turns are theirs.
      heard: first,
      answer: second,
      raw: '',
      said: '',
      source: '',
      replied: '',
      translation: null,
      outcome: 'ok',
    };
    /** A press that heard nothing: one event, no speech, no error. */
    const quiet = (latencyMs = Date.now() - started): void => {
      this.emit('silent', {
        seq: turn.seq,
        reason: 'silent',
        heard: turn.heard,
        answer: turn.answer,
        latencyMs,
        via: turn.via,
      });
    };
    /** A stage that failed: the host is told which half broke and which stage. */
    const fail = (error: Error, failure: TranslateStage): void => {
      const ctx: TurnFailure = {
        seq: turn.seq,
        stage: TRANSLATE_STAGES[failure].raises,
        step: failure,
        heard: turn.heard,
        answer: turn.answer,
        via: turn.via,
      };
      log.debug(`turn ${ctx.seq} failed in ${ctx.step}: ${error.message}`);
      this.emit('error', error, ctx);
    };

    const deadline = turnDeadlineMs(settings.timeoutMs);
    const steps: StepTiming[] = [...(input.waits ?? [])];
    const waitedMs = steps.reduce((sum, wait) => sum + wait.ms, 0);
    let announced = false;
    for (const step of STAGE_ORDER) {
      const spec = TRANSLATE_STAGES[step];
      const budgetMs = stageBudgetMs(
        step,
        settings,
        deadline - (Date.now() - started),
      );
      // A stage out of time is not a stage with a short timeout: it is a stage
      // that is not called, and it ends the turn the same way a missing model
      // would. Handing a client zero milliseconds would only look like a
      // failure of the model.
      let outcome: StageOutcome;
      if (spec.model !== null && budgetMs === 0) {
        outcome = {
          kind: 'failed',
          error: new Error(
            `There was no time left to ${spec.label.toLowerCase()}`,
          ),
        };
      } else {
        const meter = stepMeter(spec.timed);
        try {
          outcome = await STAGE_RUNNERS[step]({
            budgetMs,
            settings,
            speech: this.opts.speech,
            text: this.opts.text && meter.client(this.opts.text),
            input,
            turn,
            meter,
          });
        } catch (e) {
          outcome = {
            kind: 'failed',
            error: e instanceof Error ? e : new Error(String(e)),
          };
        }
        meter.into(steps);
      }

      if (outcome.kind === 'ok') {
        // The words are worth showing as soon as they are clean: the answer is
        // the slow part.
        if (!announced && turn.source) {
          announced = true;
          this.emit('heard', {
            seq: turn.seq,
            saidAt: turn.saidAt,
            text: turn.source,
            heard: turn.heard,
            answer: turn.answer,
            via: turn.via,
          });
        }
        continue;
      }
      if (outcome.kind === 'silent') {
        quiet(outcome.latencyMs ?? Date.now() - started);
        return;
      }

      // What the stage not producing means is the row's, and only the row's.
      if (spec.fallback === 'silence') {
        quiet();
        return;
      }
      if (spec.fallback === 'source') continue;
      if (spec.fallback === 'unsaid') {
        // The sentence the person said is still worth showing and worth
        // keeping, so the turn is emitted; only the answer is withheld. Which
        // rule refused it is named, because that is what a person can act on.
        this.emit(
          'status',
          `The answer was not spoken: ${CHECK_RULES[turn.rule ?? 'nothing-to-say']}.`,
        );
        continue;
      }
      fail(outcome.error ?? new Error(`${spec.label} did not finish`), step);
      return;
    }

    // Only an answer that passed every check is spoken. A refused one is still
    // a record of what the person said, so it stays a turn with `speak` false:
    // the page shows the sentence beside the reason nothing came back, and the
    // turn is not silently missing from the record.
    const spoken = turn.outcome === 'ok' && turn.translation !== null;
    const record: ConversationTurn = {
      seq: turn.seq,
      saidAt: turn.saidAt,
      speaker: input.speaker?.trim() || LANGUAGE_LABELS[turn.heard],
      text: turn.source,
      translation: spoken ? turn.translation : null,
      heard: turn.heard,
      answer: turn.answer,
      latencyMs: waitedMs + (Date.now() - started),
      steps,
      readyAt: Date.now(),
      ...(input.audioMs !== undefined ? { audioMs: input.audioMs } : {}),
      transcribeModel: this.opts.speech?.model ?? '',
      translateModel: settings.translateModel,
      speak: spoken,
      outcome: turn.outcome,
      via: turn.via,
    };
    this.last = record;
    this.emit('turn', record);
  }
}

/** How a turn is labelled when no host named the speaker. */
const LANGUAGE_LABELS: Record<SpokenLanguage, string> = {
  en: 'English',
  de: 'German',
  ar: 'Arabic',
  tr: 'Turkish',
};
