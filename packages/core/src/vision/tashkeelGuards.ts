/**
 * The rules a vowelled answer must obey, shared by every engine.
 *
 * Whatever produced the marks — a text model over HTTP or the local model on
 * the CPU — the sentence the vision model chose is the thing being spoken. An
 * engine may add marks and nothing else. These are pure string rules: no model,
 * no I/O, so both engines and the tests can hold them to the same bar.
 */

import { foldArabic } from './prompts.js';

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
const LETTER_AND_MARKS =
  /([\u0621-\u063F\u0641-\u064A\u0671])([\u064B-\u0652\u0670]*)/gu;

export function markCount(text: string): number {
  return (text.match(TASHKEEL_MARKS_G) ?? []).length;
}

/**
 * The marks on each letter of `text`, in order (`''` for a bare letter).
 * Everything that is not a letter is skipped, so two renderings of the same
 * words can be compared letter by letter.
 */
export function letterMarks(text: string): string[] {
  return [...text.matchAll(LETTER_AND_MARKS)].map((groups) => groups[2] ?? '');
}

/** Rewrites each letter and its marks; all other characters stay as they are. */
export function mapLetters(
  text: string,
  map: (letter: string, marks: string) => string,
): string {
  return text.replace(
    LETTER_AND_MARKS,
    (_match, letter: string, marks: string) => map(letter, marks),
  );
}

const ARABIC_INDIGIT = /[٠-٩]/gu;

/**
 * A word stripped for comparison. Vowel marks and the interchangeable spellings
 * go, because an engine is allowed to pick one of them. Digits stay, and both
 * digit systems compare equal, because a changed number is a wrong instruction
 * and the whole point of the comparison is to catch that.
 */
export function canonical(word: string): string {
  return foldArabic(word)
    .replace(ARABIC_INDIGIT, (d) => String(d.codePointAt(0)! - 0x0660))
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function words(text: string): string[] {
  return text.split(/\s+/u).filter(Boolean);
}

/** The word itself, without the punctuation carried at its end. */
export function wordBody(word: string): string {
  return word.replace(/[\p{P}\p{S}]+$/gu, '');
}

/** The punctuation a word carries after its last letter. */
export function wordTail(word: string): string {
  return word.slice(wordBody(word).length);
}

/**
 * The voweled words whose letters and digits are the input's, in the same
 * order; every other position keeps the plain word. A different word count
 * means the engine merged, split or dropped a word, which leaves nothing to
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
 * rather than trading them away, and the engine added nothing of its own.
 */
export function isFaithful(raw: string, voweled: string): boolean {
  const wanted = words(raw);
  const given = words(voweled);
  if (wanted.length === 0 || given.length !== wanted.length) return false;
  const kept = wanted.filter(
    (w, i) => canonical(w) === canonical(given[i] ?? ''),
  ).length;
  const marked = given.filter((w) => TASHKEEL_MARKS.test(wordBody(w))).length;
  return (
    kept * 2 >= wanted.length &&
    marked * 2 >= wanted.length &&
    markCount(voweled) > markCount(raw) &&
    !/[[\](){}]/u.test(voweled)
  );
}

/**
 * The caption with an engine's marks, or `null` when the answer must not be
 * used. Every engine's answer goes through here: the caption's own words,
 * spacing and punctuation are what a voice reads.
 */
export function acceptVowelled(caption: string, answer: string): string | null {
  const voweled = answer.replace(/[\r\n]+/gu, ' ').trim();
  if (!voweled || !isFaithful(caption, voweled)) return null;
  const marked = vowelWords(caption, voweled);
  if (!marked.length) return null;
  let wordIndex = 0;
  return caption.replace(/\S+/gu, (word) => {
    const marks = letterMarks(marked[wordIndex++] ?? '');
    if (marks.length !== letterMarks(word).length) return word;
    let letterIndex = 0;
    return mapLetters(word, (letter, own) => {
      const proposed = marks[letterIndex++] ?? '';
      return (
        letter +
        ([...own].every((mark) => proposed.includes(mark)) ? proposed : own)
      );
    });
  });
}

/**
 * True when the word can still gain from a mark pass. In fully voweled Arabic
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
    if (LONG_VOWEL.test(letter) && (i >= last - 2 || ALEF.test(next)))
      return false;
    // وَالنَّافِذَة: the article's lam is silent before the sun letter it
    // merges into, so the missing mark there is correct spelling. A doubled
    // lam of the root itself carries the shadda, not the letter after it.
    if (letter === '\u0644' && SHADDA.test(nextMarks)) return false;
    return true;
  });
}

/** True when some word of the text still has a letter a pass could mark. */
export function needsTashkeel(text: string): boolean {
  return words(text).some(wordNeedsTashkeel);
}
