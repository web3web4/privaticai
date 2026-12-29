/**
 * The stages of one spoken turn, and what each one is allowed to cost.
 *
 * A turn is not "a call to a model". Someone speaks; the audio is turned into
 * words; the words have to be placed in one of the two languages; they are
 * cleaned for a voice; a second model answers them in the other language; the
 * answer is checked before anything is spoken; and, for Arabic, the vowel
 * marks are put on so the voice reads the sentence correctly. Seven steps,
 * four of which may call a model, on a machine that may only have one small
 * model warm.
 *
 * This table says what each step costs and what it does when the model answers
 * badly, and the loop that runs a turn reads it. Every stage a person can
 * aim at, every model the conversation may name, and every timeout it can set
 * is listed here or follows from a row here.
 *
 * ## The rule about changing a default
 *
 * **A stage defaults to a model the turn already needs.** Switching a model
 * costs seconds on the hardware this runs on, so a stage is not given its own
 * model because that reads better. Only an explicit setting names another one,
 * and the reasons are in
 * `docs/DESIGN-DECISIONS.md`: D45 for which kind of model hears and which
 * writes, D35 and D37 for the Arabic voweller and its fallback.
 *
 * ## The rule about budgets
 *
 * `timeoutMs` is what a host waits for one model call, and it gives the turn
 * a deadline a little shorter than itself — `turnDeadlineMs()`. That deadline
 * is the one clock a turn is measured against: a stage gets the smaller of its
 * own budget and what the turn has left, so the calls never add up to several
 * times the host's patience.
 *
 * A budget that reaches zero is not a short timeout: it means do not call at
 * all. A client handed zero milliseconds aborts on the spot, so a stage with
 * nothing left is treated exactly like a stage whose model is missing, and the
 * row's fallback decides what the person is told.
 *
 * No stage is re-run on the same engine — the only second attempt a stage gets
 * is a *different* engine, and only where this table says so.
 */

import { TASHKEEL_TIMEOUT_MS } from '../vision/tashkeel.js';
import type { PipelineStep } from '../types.js';
import type { ConversationSettings } from './index.js';

/** One step of a spoken turn. The order is the order they run. */
export type TranslateStage =
  /** audio → the words that were said */
  | 'hear'
  /** whether anything was said at all */
  | 'quiet-test'
  /** which of the two languages those words are in */
  | 'language'
  /** strip what a voice cannot say */
  | 'clean'
  /** the answer, in the other language */
  | 'answer'
  /** whether that answer may be spoken */
  | 'check'
  /** vowel marks, for Arabic only */
  | 'vowelling';

/**
 * What a stage runs on. `null` is a stage that calls no model — it cannot be
 * moved, and it cannot run out of time.
 *
 * Each name is one of the models the settings may call, so the list of models
 * a conversation needs is read off this table.
 */
export type StageModel =
  /** the speech model: audio to words */
  | 'transcribe'
  /** the model that answers a turn, and names a language */
  | 'turn'
  /** the model that puts the vowel marks on */
  | 'vowels'
  /** a stage that calls no model */
  | null;

/**
 * What happens when a stage does not produce.
 *
 * `silence`
 * : the turn ends quietly. There is nothing to speak, and the page shows why.
 *   Used where guessing would speak something the person never heard.
 * `source`
 * : the words go on as they are. Used where the stage only improves the text,
 *   and the text without the improvement is still worth saying.
 * `fail`
 * : the host is told the turn failed, with the reason. Used where the only
 *   other choice is to speak nothing and leave the person holding the phone.
 * `unsaid`
 * : the words stay a turn, and nothing is spoken. The one fallback that does
 *   not end the run: the sentence the person said is still worth showing and
 *   worth keeping in the record, so the turn is emitted with `speak` false.
 *   Only the check stage may choose it, because only it has an answer to refuse.
 */
export type StageFallback = 'silence' | 'source' | 'fail' | 'unsaid';

/** One row: what the stage is, what it runs on, what it costs, what it does badly. */
export interface TranslateStageSpec {
  /** Plain words, for the log and the diagnostics page. */
  label: string;
  /**
   * Which model answers it by default. `turn` is the model the conversation
   * uses to answer, so a row naming it adds no model to the turn.
   */
  model: StageModel;
  /**
   * Milliseconds for one call. `'turn'` means the conversation's own timeout;
   * `null` is a stage that calls nothing.
   */
  budgetMs: number | 'turn' | null;
  /** What the stage does when the answer is bad, the model is down or the time is up. */
  fallback: StageFallback;
  /**
   * Whether a second engine may be tried. The only stage that may is the one
   * where a second engine genuinely exists; everywhere else a re-run is the
   * same answer after another wait.
   */
  secondEngine: boolean;
  /** The stage the host is told about when this one fails. */
  raises: 'transcribe' | 'translate';
  /** The name its time is listed under, or `null` for a stage that asks nothing. */
  timed: PipelineStep | null;
}

/**
 * The table. A turn runs top to bottom.
 *
 * The two stages no button names — `language` and `vowelling` — each cost a
 * model call of their own, so a person needs to see them here.
 */
export const TRANSLATE_STAGES: Record<TranslateStage, TranslateStageSpec> = {
  hear: {
    label: 'Hear the words',
    model: 'transcribe',
    // A recording may use the whole turn: the audio client reads the timeout
    // it was built with, and no per-call budget is handed to it. `transcribe()`
    // has no such argument, and a client the host owns must not be rewritten
    // mid-turn.
    budgetMs: 'turn',
    // A failed transcription is the one failure the host reports by name: the
    // person is holding the phone and needs to know the mic or the speech
    // model was the problem, not that they spoke badly.
    fallback: 'fail',
    secondEngine: false,
    raises: 'transcribe',
    timed: 'hear',
  },
  'quiet-test': {
    label: 'Check that anyone spoke',
    model: null,
    budgetMs: null,
    // Silence is not a failure. It is a room with nothing in it, and the page
    // says "nothing was said" rather than treating it as an error.
    fallback: 'silence',
    secondEngine: false,
    raises: 'transcribe',
    timed: null,
  },
  language: {
    label: 'Work out which language was spoken',
    // A wrong answer here is a sentence read out in the wrong language, so
    // this stage is allowed to ask a model. The model it asks is the one that
    // answers the turn, and a setup may name a different one, which costs a
    // second model in the turn.
    model: 'turn',
    // Shorter than the answer on purpose: this decides *whether* to spend the
    // long call, and a script check settles most Arabic turns with no call at all.
    budgetMs: 5_000,
    // Guessing picks a language, and a wrong one speaks a sentence in a language
    // the person cannot check. So the turn ends, and the host is told, because
    // "I could not place those words" is something the person can act on.
    fallback: 'fail',
    secondEngine: false,
    raises: 'translate',
    timed: 'language',
  },
  clean: {
    label: 'Clean the words for a voice',
    model: null,
    budgetMs: null,
    // A sentence with nothing left in it after the clean-up was never a sentence.
    fallback: 'silence',
    secondEngine: false,
    raises: 'translate',
    timed: null,
  },
  answer: {
    label: 'Answer in the other language',
    model: 'turn',
    budgetMs: 'turn',
    // No second try with the same model: it would take the same time and give
    // the same answer. The host tells the person the turn did not work.
    fallback: 'fail',
    secondEngine: false,
    raises: 'translate',
    timed: 'answer',
  },
  check: {
    label: 'Check the answer is safe to speak',
    model: null,
    budgetMs: null,
    // A refused, wrong-language or padded answer is never spoken. Which rule
    // rejected it is the reason the turn ended, and it is named: `CHECK_RULES`
    // below is the whole list.
    fallback: 'unsaid',
    secondEngine: false,
    raises: 'translate',
    timed: null,
  },
  vowelling: {
    label: 'Put the vowel marks on the answer',
    // Asked only when the answer is Arabic. Its default is the model that was
    // already asked, and the other engine stays as the fallback: the two cost
    // each other seconds in opposite directions, which is why both are kept.
    model: 'vowels',
    budgetMs: TASHKEEL_TIMEOUT_MS,
    // The sentence without its vowel marks is still the sentence.
    fallback: 'source',
    secondEngine: true,
    raises: 'translate',
    timed: 'vowelling',
  },
};

/**
 * The rules that can stop an answer being spoken, by name.
 *
 * `checkTranslation` is the only judge and this is the only list of its
 * verdicts: when a turn ends because of one of them, the page and the log say
 * which, and the record keeps the words a voice was not given.
 */
export const CHECK_RULES = {
  'nothing-to-say': 'the answer has nothing a voice could say',
  refused: 'the model refused to answer',
  'source-letters': 'the answer is still written in the language it came from',
  unchanged: 'the answer is the same words that were spoken',
  'too-much': 'the answer is much longer than what was said',
} as const;

/** Why an answer was not spoken, named. */
export type CheckRule = keyof typeof CHECK_RULES;

/* ------------------------------------------------------------------------- *
 * Everything below is DERIVED from the table above.
 *
 * The order a turn runs in, the budget a stage is given, and the list of
 * models a conversation may name are read off these rows, never written out
 * again.
 * ------------------------------------------------------------------------- */

/** The stages, in the order a turn runs them. */
export const STAGE_ORDER: TranslateStage[] = Object.keys(
  TRANSLATE_STAGES,
) as TranslateStage[];

/** Is `value` one of the stages? */
export function isTranslateStage(value: unknown): value is TranslateStage {
  return typeof value === 'string' && Object.hasOwn(TRANSLATE_STAGES, value);
}

/**
 * Milliseconds this stage may use for one call, given what the turn has left.
 *
 * A stage that calls nothing gets nothing; a stage on the conversation's own
 * model gets the whole turn's budget, capped by what is left.
 */
export function stageBudgetMs(
  stage: TranslateStage,
  settings: Pick<ConversationSettings, 'timeoutMs'>,
  remainingMs: number,
): number {
  const spec = TRANSLATE_STAGES[stage];
  if (spec.budgetMs === null) return 0;
  const own = spec.budgetMs === 'turn' ? settings.timeoutMs : spec.budgetMs;
  return Math.max(0, Math.min(own, remainingMs));
}

/**
 * How long the whole turn may take.
 *
 * A host waits `timeoutMs` for one call and then gives up on the turn, so the
 * turn stops a little earlier than that: enough time left over to say why it
 * stopped. This is the deadline every stage's budget is measured against.
 */
export const TURN_HEADROOM_MS = 2_000;

export function turnDeadlineMs(timeoutMs: number): number {
  return Math.max(0, timeoutMs - TURN_HEADROOM_MS);
}

/**
 * The model *slots* a turn uses, in the order it meets them.
 *
 * A slot is not a name: `transcribe` and `turn` may both be `gemma4:e4b`, and
 * `vowels` is a slot only while the Arabic pass is on. What a person configured
 * is a separate question — `turnModelCount()` counts the distinct names — and
 * the cap is measured against that count, not against this list.
 */
export function stageModels(
  opts: { vowelMarks?: boolean } = {},
): Exclude<StageModel, null>[] {
  const named: Exclude<StageModel, null>[] = [];
  for (const stage of STAGE_ORDER) {
    const spec = TRANSLATE_STAGES[stage];
    if (spec.model === null) continue;
    if (spec.model === 'vowels' && !opts.vowelMarks) continue;
    if (!named.includes(spec.model)) named.push(spec.model);
  }
  return named;
}

/**
 * How many different models one turn may name.
 *
 * Each name beyond the first is a model Ollama may have to load before the
 * person hears the first word — seconds, on the hardware this runs on, and the
 * turn's deadline has room for two of them, not three. Three is also what the
 * defaults already cost: one model to hear, one to name the language and answer,
 * one to vowel Arabic. So a fourth name is refused rather than tried, and the
 * reason travels with the refusal so the page can say it.
 */
export const MAX_TURN_MODELS = 3;

/** The model names a conversation is configured to use, in the order a turn meets them. */
export interface TurnModelNames {
  transcribe: string;
  /** the model that names the language; same as `answer` when unset */
  language?: string;
  answer: string;
  /**
   * The voweller. Count it whenever the Arabic pass is on: the engine that is
   * not selected is the fallback, so a pass that can reach a model may reach it
   * even when the other engine goes first.
   */
  vowels?: string;
}

/**
 * How many model names the conversation would ask for in one turn, counted once
 * each: the same model named by two stages is one load, not two. Measured
 * against `MAX_TURN_MODELS`, this is the cap on what one press can cost, which
 * is why a surface that offers a model per stage shows the number and the
 * reason for it.
 */
export function turnModelCount(
  names: TurnModelNames,
  opts: { vowelMarks: boolean },
): number {
  const listed = [
    names.transcribe,
    names.language || names.answer,
    names.answer,
    ...(opts.vowelMarks ? [names.vowels] : []),
  ];
  const named = listed.filter(
    (name): name is string => typeof name === 'string' && !!name.trim(),
  );
  return new Set(named).size;
}
