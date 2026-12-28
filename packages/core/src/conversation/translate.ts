/**
 * Saying the same sentence in the other language.
 *
 * A conversation needs a language model that is *not* the vision model. Measured
 * on this machine: the small vision tag mangles what it is given (`Eczane nerede?`
 * came back as `أينarmacy؟`), while a text tag of the same server translated
 * Turkish ↔ Arabic correctly on every one of five exchanges, including a question
 * about a pharmacy in both directions. So the conversation asks its own model, and
 * the page can name a different one for each side.
 *
 * The answer is held to two rules before a voice reads it. It must arrive in the
 * script that was asked for — the same check a caption passes, because mixed
 * letters come out of a voice as broken words — and it must be about the sentence
 * it was given. The second rule is a size test rather than a quality one: a small
 * model that decides to explain, continue, or answer the question produces far more
 * text than it was shown, and the only certain thing about extra sentences is that
 * they were not said.
 */
import type { SpokenLanguage } from '../types.js';
import { inputScript, normalizeForSpeech } from '../vision/prompts.js';
import type { CheckRule } from './stages.js';

/**
 * How much longer than the input a translation may be.
 *
 * Generous on purpose: Arabic written without vowel marks is commonly shorter
 * than English, and German stacks a sentence into fewer words than Turkish. A
 * model that rewrites rather than translates produces several sentences, which is
 * far outside this band, so the test cannot reject a correct answer for being
 * wordy.
 */
export const MAX_ANSWER_RATIO = 4;

/** Below this, a rewrite is the model giving up ("ok", "…"), not an answer. */
const MIN_ANSWER_LETTERS = 2;

/** A label a model puts in front of what it was asked for. */
const LABEL_PREFIX =
  /^\s*(?:translation|übersetzung|çeviri|الترجمة|ترجمة)\s*[:=-]\s*/iu;

/**
 * A model reporting that it cannot do the job, rather than doing it.
 *
 * Two shapes: the whole answer is a refusal, or it reports an inability while naming
 * the job. The short one matters, because it is small enough to pass the size rule
 * below and would otherwise be read out as the other person's sentence. Every language
 * is checked whatever the answer was meant to be: a small model refuses in the language
 * it was asked in, which is not always the language it was told to answer in.
 *
 * The cost is a sentence *about* translating — telling the other person «I cannot
 * translate this» — comes back as a turn that said nothing. That is the rarer of the
 * two, and those words stay on the page and in the record either way.
 */
const CANNOT =
  /(?:\b(?:cannot|can not|can'?t|unable|impossible|failed)\b|\bnot\s+able\b|kann\s+(?:[\p{L}]+\s+)?nicht|\bunmöglich\b|mümkün\s+değil|çeviremiyorum|çeviremem|لا\s+أستطيع|لا\s+يمكنني|غير\s+قادر|يستحيل)/iu;
const THE_JOB = /(?:translat|übersetz|çevir|tercüme|الترجمة|ترجمة)/iu;
/** A refusal that needs no object to be one. */
const WHOLE_ANSWER =
  /^(?:i (?:do not know|don't know|cannot|ca nnot|can't)|ich weiß nicht|ich kann nicht|weiß nicht|weiss nicht|bilmiyorum|çeviremiyorum|çeviremem|tercüme edemiyorum|لا أعرف|لا أستطيع)$/u;

/** The letters each supported language is written with. */
const WRITTEN_IN: Record<SpokenLanguage, 'arabic' | 'latin'> = {
  ar: 'arabic',
  en: 'latin',
  de: 'latin',
  tr: 'latin',
};

const SCRIPT: Record<'arabic' | 'latin', RegExp> = {
  arabic: /\p{Script=Arabic}/u,
  latin: /\p{Script=Latin}/u,
};

const LETTER = /\p{L}/gu;

/**
 * The built-in instruction for a translation, with the two language names open.
 *
 * It names the two languages, forbids answering, and forbids adding anything. A
 * small model asked to translate a question will answer it; the sentence the other
 * person needs is the question, so that reflex has to be closed off in words.
 *
 * `{{from}}` and `{{to}}` are the only parts a person may want to change, and they
 * are the only two the code puts back: a saved prompt that drops them still gets
 * the two languages it is supposed to work between.
 */
export const TRANSLATE_SYSTEM_DEFAULT = [
  'You translate what a person said from {{from}} to {{to}}.',
  'Rules:',
  '- Say exactly what the input says. Do not answer it, do not react to it, do not add anything.',
  '- Keep names, numbers, places and the order of the words.',
  '- Write a number with digits where the input does.',
  '- If you cannot translate it, write the input again unchanged.',
  '- Output only the translation of the whole input. No preface, no quotes, no explanation.',
].join('\n');

/** What a model may be told about a talk besides the rules. */
export interface TalkNotes {
  /** Names and terms, one a line, as the presenter wrote them. */
  glossary?: string;
  /** What the speaker said just before, in the language being translated from. */
  earlier?: string;
}

/**
 * `system` with what is known about the talk behind it.
 *
 * The earlier words settle what "it" or "she" stands for. They are quoted and
 * marked as background, because a model that translates them too would say them
 * to the listener a second time.
 */
export function withTalkNotes(system: string, notes: TalkNotes): string {
  const out = [system];
  const glossary = notes.glossary?.trim();
  if (glossary) {
    out.push(
      `Names and terms of this talk. Use these spellings and translations:\n${glossary}`,
    );
  }
  const earlier = notes.earlier?.trim();
  if (earlier) {
    out.push(
      `Just before the input the speaker said the following. It is background only: never translate it and never repeat it.\n"""\n${earlier}\n"""`,
    );
  }
  return out.join('\n\n');
}

/**
 * Whether a reply looks as if the talk notes came with it. A model made only to
 * translate reads everything it is given as text to translate, and the earlier
 * words would reach the listener a second time, short of the size rule.
 */
export function carriesNotes(source: string, reply: string): boolean {
  const text = reply.trim();
  return (
    text.includes('"""') ||
    text.includes('\n') ||
    letters(text).length > letters(source).length * 2 + 20
  );
}

/**
 * The instruction for one direction of a conversation.
 *
 * `override` is what a person typed in place of the built-in rules. Every
 * language is named — the one it arrives in, the one the answer has to be written
 * in, or both — because a prompt that names neither cannot be checked, and
 * `checkTranslation` refuses an answer that is not written in the target language.
 */
export function translateSystem(
  from: SpokenLanguage,
  to: SpokenLanguage,
  override?: string,
): string {
  const template = override?.trim() || TRANSLATE_SYSTEM_DEFAULT;
  return fillLanguageNames(template, LANGUAGE_NAMES[from], LANGUAGE_NAMES[to]);
}

/**
 * Put the two language names back into a prompt.
 *
 * A placeholder that is not there is appended rather than ignored: without the
 * target name the model has to guess which language the sentence comes back in.
 */
export function fillLanguageNames(
  template: string,
  from: string,
  to: string,
): string {
  const filled = template.replaceAll('{{from}}', from).replaceAll('{{to}}', to);
  if (template.includes('{{from}}') || template.includes('{{to}}')) {
    return filled;
  }
  return `${filled}\nTranslate from ${from} into ${to}.`;
}

/** The names a model needs: its own vocabulary, not a code it has to infer. */
const LANGUAGE_NAMES: Record<SpokenLanguage, string> = {
  en: 'English',
  de: 'German',
  ar: 'Modern Standard Arabic',
  tr: 'Turkish',
};

/** What one translation pass produced, before any host decides what to do with it. */
export interface Translation {
  /** The sentence in the target language, or `null` when the answer was refused. */
  text: string | null;
  /** Why there is no text. */
  outcome: 'ok' | 'none' | 'language-mismatch' | 'too-much';
  /**
   * Which rule refused it, in words, when one did. `outcome` says what happened
   * to the turn; this says why, which is what a person can act on. Absent on an
   * answer that passed.
   */
  rule?: CheckRule;
  /** The model's answer as it arrived, for the record. */
  raw: string;
}

/**
 * One translation, checked the way a spoken answer has to be checked.
 *
 * `source` is what the person said, `answer` is what the model returned. A model
 * that returns the input unchanged has followed its own rule for "I cannot", and
 * that is not something to speak in the other person's language: the page shows it
 * as a turn that did not work.
 */
export function checkTranslation(
  source: string,
  answer: string,
  from: SpokenLanguage,
  to: SpokenLanguage,
): Translation {
  const raw = answer;
  const text = normalizeForSpeech(answer.replace(LABEL_PREFIX, ''), to);
  // An ellipsis, a dash, a stray bracket: nothing a voice could say.
  if (!text || !letters(text))
    return { text: null, outcome: 'none', rule: 'nothing-to-say', raw };
  if (refuses(text))
    return { text: null, outcome: 'none', rule: 'refused', raw };
  if (keepsSourceLetters(text, from, to)) {
    return {
      text: null,
      outcome: 'language-mismatch',
      rule: 'source-letters',
      raw,
    };
  }
  // Nothing to compare against — a typed fragment with no letters, say. Whatever
  // came back is the only thing there is to show.
  const wanted = letters(source).length;
  if (wanted >= MIN_ANSWER_LETTERS) {
    const got = letters(text).length;
    if (got > wanted * MAX_ANSWER_RATIO)
      return { text: null, outcome: 'too-much', rule: 'too-much', raw };
    // The same letters in the same order is the model's own way of saying it gave
    // up. A person who dictated in the other language's script is unaffected: this
    // only fires when the two languages are written the same way.
    if (
      inputScript(source) === inputScript(text) &&
      got >= wanted * 0.8 &&
      folded(source) === folded(text)
    ) {
      return { text: null, outcome: 'none', rule: 'unchanged', raw };
    }
  }
  return { text, outcome: 'ok', raw };
}

/**
 * Letters of the language the sentence arrived in, still sitting in the answer.
 *
 * This is stricter than the rule a caption follows on purpose: an Arabic caption may
 * keep a Latin brand name because that is what the sign said, while a translated
 * sentence has no reason to keep one letter of the other person's language. A small
 * model that mixes the two — measured as `أينarmacy؟` — comes out of a voice as
 * broken words, which is the failure this exists to stop.
 */
function keepsSourceLetters(
  text: string,
  from: SpokenLanguage,
  to: SpokenLanguage,
): boolean {
  if (WRITTEN_IN[from] === WRITTEN_IN[to]) return false;
  const source = SCRIPT[WRITTEN_IN[from]];
  for (const [letter] of text.matchAll(LETTER)) {
    if (source.test(letter)) return true;
  }
  return false;
}

/** A model reporting that it cannot do the job, rather than doing it. */
function refuses(text: string): boolean {
  const words = text
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return (
    WHOLE_ANSWER.test(words) || (CANNOT.test(words) && THE_JOB.test(words))
  );
}

/** Letters only, so a length test counts words rather than their punctuation. */
function letters(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, '');
}

/** Case- and mark-folded, so two writings of one sentence compare equal. */
function folded(text: string): string {
  return letters(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}
