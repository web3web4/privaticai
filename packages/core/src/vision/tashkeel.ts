/**
 * The Arabic text pass.
 *
 * A vision model is asked to be brief, and a brief Arabic answer arrives
 * without vowel marks: measured on the live request shape, the vision models
 * emit about one mark per hundred letters in every mode, whatever the rule
 * says. A voice reading that text guesses, and an unvoiced hamza or ta marbuta
 * is heard as the wrong word.
 *
 * Vowelising a finished sentence is a language task rather than a vision one,
 * and a text model does it well. So the sentence is handed to a second model
 * afterwards. The risk is a rewrite of what was seen — the measured failures
 * are digit corruption (`3` coming back as `٣٠`), a consonant swapped inside a
 * word, one word replaced by another — so the answer is kept word by word only
 * where it is the same word, and every other word keeps what the vision model
 * wrote.
 */

import { createLogger } from '../logger.js';
import { foldArabic, writeArabic } from './prompts.js';
import type { OllamaVision } from './ollama.js';

/** Text model the mark pass asks, when the host does not name another. */
export const TASHKEEL_MODEL = 'qwen3-vl:4b-instruct';

/**
 * Ceiling on the pass. It must cover a cold model: Ollama unloads a model
 * after its keep-alive, and a request that has to load the voweller first
 * measured 3.1–4.3 s, against 1.2–3.4 s once it is resident. A shorter ceiling
 * does not fail loudly — it aborts, and the caption is spoken as it came.
 * A slow or absent text model must not delay a caption either, which is why
 * the pass is never on the hazard path.
 */
export const TASHKEEL_TIMEOUT_MS = 8_000;

/** Marks that count as tashkeel: short vowels, tanwin, shadda, sukun, wasla, dagger alif. */
const TASHKEEL_MARKS = /[\u064B-\u0652\u0670]/u;

/** The same marks, for counting. */
const TASHKEEL_MARKS_G = /[\u064B-\u0652\u0670]/gu;

/**
 * Letters that carry no vowel of their own even in fully voweled text: the
 * alef, which is a long vowel rather than a consonant, and the hamza carriers,
 * which take the mark of the letter they sit on.
 */
const NEVER_VOWELED = /[\u0622\u0623\u0625\u0627\u0671\u0624\u0626\u0621]/u;

/**
 * A waw or ya is bare when it is the long vowel rather than a consonant, which
 * it is in the last three letters of a word and before an alef.
 */
const LONG_VOWEL = /[\u0648\u064A]/u;

/** The shadda, the sign that the next letter is doubled. */
const SHADDA = /\u0651/u;

/** The alef that opens the definite article. */
const ALEF = /\u0627|\u0671/u;

/** One Arabic letter together with the marks that follow it. */
const LETTER_AND_MARKS = /([\u0621-\u064A\u0671])([\u064B-\u0652\u0670]*)/gu;

function markCount(text: string): number {
  return (text.match(TASHKEEL_MARKS_G) ?? []).length;
}

const PASS_SYSTEM = [
  'You add Arabic vowel marks (tashkeel) to Arabic text so that a voice can read it aloud correctly.',
  'Rules:',
  '- Write every word of the input again, with complete tashkeel: fatha, damma, kasra, tanwin, shadda, sukun.',
  '- The input may already carry some marks. Keep every mark that is there and add the ones that are missing.',
  '- Put a mark on every letter. Put a sukun on a letter that takes no vowel.',
  '- Put a shadda on every letter that is doubled.',
  '- Never change, drop, add, translate or reorder a word. Never change a digit or a number.',
  '- Keep every letter and every digit exactly as it appears in the input.',
  '- Output only the text. No preface, no explanation, no quotes, no brackets.',
].join('\n');

const ARABIC_INDIGIT = /[٠-٩]/gu;

/**
 * A word stripped for comparison. Vowel marks and the interchangeable spellings
 * go, because the pass is allowed to pick one of them. Digits stay, and both
 * digit systems compare equal, because a changed number is a wrong instruction
 * and the whole point of the comparison is to catch that.
 */
function canonical(word: string): string {
  return foldArabic(word)
    .replace(ARABIC_INDIGIT, (d) => String(d.codePointAt(0)! - 0x0660))
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function words(text: string): string[] {
  return text.split(/\s+/u).filter(Boolean);
}

/** The word itself, without the punctuation carried at its end. */
function wordBody(word: string): string {
  return word.replace(/[\p{P}\p{S}]+$/gu, '');
}

/** The punctuation a word carries after its last letter. */
function wordTail(word: string): string {
  return word.replace(/^[\p{L}\p{N}\p{M}]+/gu, '');
}

/**
 * The voweled words whose letters and digits are the input's, in the same
 * order; every other position keeps the plain word. A different word count
 * means the model merged, split or dropped a word, which leaves nothing to
 * align, so the answer is rejected whole. Exported so a test can pin exactly
 * which words were accepted.
 */
export function vowelWords(raw: string, voweled: string): string[] {
  const wanted = words(raw);
  const given = words(voweled);
  if (given.length !== wanted.length) return [];
  return wanted.map((word, i) => {
    const v = given[i] ?? '';
    if (canonical(word) !== canonical(v)) return word;
    // The caption's own punctuation wins: it is not speech content, and
    // keeping it means stripping an opener later cannot expose text the model
    // added behind it.
    const aligned = wordBody(v) + wordTail(word);
    // A word answered with fewer marks than the caption already carried would
    // be spoken with less care than before, so that one word keeps its own.
    return markCount(aligned) >= markCount(word) ? aligned : word;
  });
}

/**
 * True when the answer is an improvement rather than a rewrite: enough words
 * come back as the same word, at least half of them carry marks, it adds marks
 * rather than trading them away, and the model added nothing of its own.
 */
function isFaithful(raw: string, voweled: string): boolean {
  const wanted = words(raw);
  const given = words(voweled);
  if (wanted.length === 0 || given.length !== wanted.length) return false;
  const kept = wanted.filter((w, i) => canonical(w) === canonical(given[i] ?? '')).length;
  const marked = given.filter((w) => TASHKEEL_MARKS.test(wordBody(w))).length;
  return (
    kept * 2 >= wanted.length &&
    marked * 2 >= wanted.length &&
    markCount(voweled) > markCount(raw) &&
    !/[[\](){}]/u.test(voweled)
  );
}

/**
 * True when the word can still gain from the pass. In fully voweled Arabic
 * every consonant carries a mark — at least a sukun — except a word's last
 * letter, which the voice leaves unmarked at the word boundary. The exceptions
 * are the letters that carry no vowel of their own: the alef and the hamza
 * carriers, a waw or ya acting as the long vowel, and the lam of the definite
 * article before a doubled letter.
 */
export function wordNeedsTashkeel(word: string): boolean {
  const body = wordBody(word);
  const letters = [...body.matchAll(LETTER_AND_MARKS)];
  if (letters.length < 2) return false;
  const last = letters.length - 1;
  return letters.some((groups, i) => {
    const letter = groups[1] ?? '';
    if (groups[2]) return false;
    if (i === last) return false;
    if (NEVER_VOWELED.test(letter)) return false;
    const next = letters[i + 1]?.[1] ?? '';
    const nextMarks = letters[i + 1]?.[2] ?? '';
    if (ALEF.test(next)) return false;
    if (LONG_VOWEL.test(letter) && (i >= last - 2 || ALEF.test(next))) return false;
    // وَالنَّافِذَة: the article's lam is silent before the sun letter it
    // merges into, so the missing mark there is correct spelling. A doubled
    // lam of the root itself carries the shadda, not the letter after it.
    if (letter === '\u0644' && SHADDA.test(nextMarks)) return false;
    return true;
  });
}

/** True when some word of the text still has a letter the pass could mark. */
export function needsTashkeel(text: string): boolean {
  return words(text).some(wordNeedsTashkeel);
}

const log = createLogger('tashkeel');

/**
 * Add tashkeel to an Arabic caption by asking a text model for the marks.
 *
 * The caption comes back unchanged whenever the pass would be a risk or a
 * delay: the text model is missing or unreachable, it runs out of time, it
 * answers with nothing, or it answers by changing what was seen. An analysis
 * must never fail or wait because this improvement did not work.
 */
export async function addTashkeel(
  caption: string,
  vision: OllamaVision,
  model: string,
  timeoutMs: number = TASHKEEL_TIMEOUT_MS,
): Promise<string> {
  const text = caption.trim();
  if (!text || !needsTashkeel(text)) return caption;
  let answer: string;
  try {
    answer = await vision.textPass({ system: PASS_SYSTEM, prompt: text, model, timeoutMs });
  } catch (err) {
    log.debug(`skipped: ${err instanceof Error ? err.message : String(err)}`);
    return caption;
  }
  // An opener in the answer ("تفضل:") would survive as a plain word and be
  // spoken, so only an answer that repeats the caption's own words can pass.
  const voweled = answer.replace(/[\r\n]+/gu, ' ').trim();
  if (!voweled || !isFaithful(text, voweled)) {
    log.debug('answer changed the sentence; kept the original');
    return caption;
  }
  return writeArabic(vowelWords(text, voweled).join(' '));
}
