/**
 * What each stage of a turn actually does.
 *
 * `stages.ts` says what a stage is allowed — its model, its budget, its
 * fallback, the failure it raises. This file is the work itself, in one table
 * keyed by the same stage names, so that `Conversation.run()` can walk
 * `STAGE_ORDER` without knowing what any stage does and without a branch on a
 * stage name. Both tables are keyed by `TranslateStage`, so a stage cannot be
 * added to one and forgotten in the other.
 *
 * A runner may fill in `turn`, and answers with a verdict: it produced what the
 * next stage needs, it did not, or the turn ends quietly right here. What "it
 * did not" means is the row's fallback deciding, not the runner — a runner
 * never chooses silence over a failure, and never decides whether anything is
 * spoken.
 */

import { addTashkeel } from '../vision/tashkeel.js';
import { inputScript, normalizeForSpeech } from '../vision/prompts.js';
import type { OllamaTextClient } from '../vision/ollama.js';
import type { OllamaTranscriber } from '../llm/transcribe.js';
import type { ConversationTurn, SpokenLanguage } from '../types.js';
import { detectLanguage } from './language.js';
import { checkTranslation, translateSystem } from './translate.js';
import type { ConversationSettings, TurnInput } from './index.js';
import type { CheckRule, TranslateStage } from './stages.js';
import type { StepMeter } from '../timing.js';

/** The turn as it is being built. Stages fill it in as the run goes along. */
export interface TurnState {
  seq: number;
  saidAt: number;
  started: number;
  via: 'voice' | 'text';
  /** The page's own order, kept until a language is known. */
  first: SpokenLanguage;
  second: SpokenLanguage;
  heard: SpokenLanguage;
  answer: SpokenLanguage;
  /** What arrived, as it arrived: typed words, or what the audio model wrote. */
  raw: string;
  /** `raw` without the spaces around it. */
  said: string;
  /** `said` cleaned for a voice: what the record keeps as the sentence. */
  source: string;
  /** The answer as the model returned it, before the check. */
  replied: string;
  /** The answer the check accepted, or `null` when it refused one. */
  translation: string | null;
  outcome: ConversationTurn['outcome'];
  /** Which rule refused the answer, when one did. */
  rule?: CheckRule;
}

/**
 * What a stage hands back to the loop. The loop acts on the verdict, and only
 * on the verdict: what a stage that did not produce is worth is the row's
 * `fallback` deciding, so a runner never chooses silence over a failure, and
 * never chooses what is spoken.
 */
export type StageOutcome =
  /** The stage produced what the next one needs. */
  | { kind: 'ok' }
  /** The stage did not produce. `error` is why, when there is one to report. */
  | { kind: 'failed'; error?: Error }
  /**
   * End the turn quietly, right here. Used only by a press that held neither a
   * recording nor any typed words, before anything was read: a stage that finds
   * no words in what did arrive `failed` instead, so its row decides what that
   * is worth.
   */
  | { kind: 'silent'; latencyMs?: number };

/** One call of one stage. */
export interface StageCall {
  /**
   * Milliseconds this stage may spend on one call, already capped by what the
   * turn has left. Zero means the loop does not call the model at all — a
   * client handed zero aborts on the spot — so a stage out of time answers the
   * same way a stage with nothing configured does.
   */
  budgetMs: number;
  settings: ConversationSettings;
  speech: OllamaTranscriber | null;
  text: OllamaTextClient | null;
  input: TurnInput;
  turn: TurnState;
  /** The stopwatch of this stage. `text` already reports to it. */
  meter: StepMeter;
}

export type StageRunner = (
  call: StageCall,
) => StageOutcome | Promise<StageOutcome>;

/**
 * An audio model writing down what the room sounded like instead of what someone said:
 * `(noise)`, `[inaudible]`, `(silence)`. Brackets are the mark of it — a person does
 * not speak them, and a bare word like «Nothing» may well be what was answered.
 */
export const ROOM_SOUND = /^[([]\s*[^\])]*\s*[)\]]$/u;

/** Anything at all a voice could read: a letter or a digit. */
function sayable(text: string): boolean {
  return /\p{L}|\p{N}/u.test(text);
}

/** A short form of a sentence for a log or a status line. */
function shorten(text: string): string {
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

/** The failure the two text stages share when there is nothing to call. */
function noWriter(): Error {
  return new Error('No text model is configured, so nothing can be answered');
}

/**
 * The stage's text client, or `null` when it has nothing to call — because no
 * client was configured, or because the turn has no time left for a call.
 */
function writer(call: StageCall): OllamaTextClient | null {
  return call.budgetMs > 0 ? call.text : null;
}

/**
 * The stages, in turn order, doing their work.
 *
 * Every model call this file can time is given `budgetMs` as its timeout, which
 * is why no number is written here: a stage's time is its row's, or it is not
 * spent. The one call that cannot be timed per call is the transcriber's, and
 * its row explains why.
 */
export const STAGE_RUNNERS: Record<TranslateStage, StageRunner> = {
  async hear({ speech, input, turn, meter }) {
    if (input.text !== undefined) {
      turn.raw = input.text;
      return { kind: 'ok' };
    }
    if (!input.audio) return { kind: 'silent', latencyMs: 0 };
    if (!speech) {
      return {
        kind: 'failed',
        error: new Error(
          'No speech model is configured, so a recording cannot be read',
        ),
      };
    }
    try {
      // The hint is the page's own language, and either person may be speaking.
      // Ollama's audio models read it as a hint; a client for a model that
      // obeys it is built with candidates, which replace it. The language is
      // settled by the stage that works it out, from what actually arrived.
      // The audio client keeps the timeout it was built with — `transcribe()`
      // has no per-call budget, and a client the host owns is not rewritten in
      // the middle of a turn.
      meter.asked(speech.model);
      turn.raw = await speech.transcribe(input.audio, turn.first);
      return { kind: 'ok' };
    } catch (e) {
      return { kind: 'failed', error: asError(e) };
    }
  },

  'quiet-test'({ turn }) {
    // A model listening to a cough or a knocked table answers with nothing,
    // with punctuation, or with the room written down. Letters are what a
    // sentence in either language is made of, and brackets are what a model
    // puts around a sound — a person does not speak them, and a one-word
    // answer like «Nothing» is worth translating. Typed words are taken as
    // they stand: a person who typed «42» means it, and nothing about that
    // needs a model call.
    const said = turn.raw.trim();
    turn.said = said;
    if (!said || ROOM_SOUND.test(said)) return { kind: 'failed' };
    if (turn.via === 'voice' && !inputScript(said)) return { kind: 'failed' };
    return { kind: 'ok' };
  },

  async language(call) {
    const { settings, turn } = call;
    // Decided on the words as they arrived, because the clean-up below depends
    // on the language: the same letters mean different things, and an Arabic
    // sentence has to keep its vowel marks. A turn with no letters in it at
    // all — a typed «42» — keeps the page's own order, because that is the
    // only evidence there is about who meant it.
    if (!inputScript(turn.said)) return { kind: 'ok' };
    const client = writer(call);
    if (!client) return { kind: 'failed', error: noWriter() };
    const named = await detectLanguage(
      turn.said,
      settings.languages,
      client,
      settings.languageModel || settings.translateModel,
      call.budgetMs,
    );
    if (!named) {
      return {
        kind: 'failed',
        error: new Error(
          `Could not tell which language "${shorten(turn.said)}" is in`,
        ),
      };
    }
    turn.heard = named;
    turn.answer = named === turn.first ? turn.second : turn.first;
    return { kind: 'ok' };
  },

  clean({ turn }) {
    // The words as the person said them, cleaned for a voice and not otherwise
    // rewritten: what arrives is already the content, so the caption rule that
    // takes an opener off the front would take the subject off a sentence.
    turn.source = normalizeForSpeech(turn.said, turn.heard);
    if (!sayable(turn.source)) return { kind: 'failed' };
    return { kind: 'ok' };
  },

  async answer(call) {
    const { settings, turn } = call;
    const client = writer(call);
    if (!client) return { kind: 'failed', error: noWriter() };
    try {
      turn.replied = await client.textPass({
        system: translateSystem(
          turn.heard,
          turn.answer,
          settings.translatePrompt,
        ),
        prompt: turn.source,
        model: settings.translateModel,
        timeoutMs: call.budgetMs,
      });
      return { kind: 'ok' };
    } catch (e) {
      return { kind: 'failed', error: asError(e) };
    }
  },

  check({ turn }) {
    // The judge is `checkTranslation` alone, and it changes nothing: which rule
    // refused an answer is kept, so the person can be told how it failed.
    const checked = checkTranslation(
      turn.source,
      turn.replied,
      turn.heard,
      turn.answer,
    );
    turn.translation = checked.text;
    turn.outcome = checked.outcome;
    turn.rule = checked.rule;
    return checked.outcome === 'ok'
      ? { kind: 'ok' }
      : { kind: 'failed', error: new Error(checked.rule ?? checked.outcome) };
  },

  async vowelling(call) {
    const { settings, turn } = call;
    // An Arabic answer is vowelised the same way a caption is, or a voice reads
    // it with guessed vowels. `addTashkeel` decides nothing about the turn: it
    // returns its input unchanged when the text needs no marks or none of the
    // selected engines can answer.
    if (!turn.translation || turn.answer !== 'ar') return { kind: 'ok' };
    const client = writer(call);
    if (!client) return { kind: 'ok' };
    turn.translation = await addTashkeel(
      turn.translation,
      client,
      settings.tashkeelModel,
      call.budgetMs,
      settings.tashkeelSelection,
      call.meter,
    );
    return { kind: 'ok' };
  },
};
