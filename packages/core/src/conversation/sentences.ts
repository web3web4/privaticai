/**
 * What a caption is checked and cut with, apart from the models.
 */

/** A full stop after one of these does not end a sentence. */
const ABBREVIATIONS = new Set(
  [
    'dr mr mrs ms prof st no nr vs etc ca bzw usw inkl z.b d.h e.g i.e',
    'sn doç yrd bkz örn vb',
  ]
    .join(' ')
    .split(' '),
);

const SENTENCE_BREAK = /(?<=[.!?。؟…])\s+/u;

/**
 * Fewer words than this do not travel alone: "Okay." comes back unchanged, which
 * reads as a model that gave up.
 */
const MIN_WORDS = 4;

/**
 * The sentences of one segment, in order, short ones kept with their neighbour.
 *
 * It errs towards not cutting: two sentences translated together are fine, half a
 * sentence translated alone is not. A full stop after a number, a single letter
 * or an abbreviation ("am 5. März", "Dr. Weber") therefore stays inside.
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let open = '';
  for (const part of text.trim().split(SENTENCE_BREAK)) {
    open = open ? `${open} ${part}` : part;
    if (endsWithAbbreviation(open) || wordCount(open) < MIN_WORDS) continue;
    out.push(open);
    open = '';
  }
  if (open) {
    const last = out.pop();
    out.push(last ? `${last} ${open}` : open);
  }
  return out;
}

function wordCount(text: string): number {
  return text.split(/\s+/u).length;
}

function endsWithAbbreviation(text: string): boolean {
  if (!text.endsWith('.')) return false;
  const last = text.slice(text.lastIndexOf(' ') + 1, -1).toLowerCase();
  return /^(?:\p{N}+|\p{L})$/u.test(last) || ABBREVIATIONS.has(last);
}

/** Arabic-Indic digits, and the extended ones Persian keyboards write. */
const EASTERN_DIGIT = /[\u0660-\u0669\u06F0-\u06F9]/gu;

/** A separator inside a large number: 1,000 · 1.000 · 1 000. */
const THOUSANDS = /(?<=\d)[.,\u066C\u00A0\u202F](?=\d{3}(?!\d))/gu;

function numbersIn(text: string): string[] {
  const western = text
    .replace(EASTERN_DIGIT, (digit) => String(digit.charCodeAt(0) & 0xf))
    .replace(THOUSANDS, '');
  return (western.match(/\d+/g) ?? []).map((n) => n.replace(/^0+(?=\d)/, ''));
}

/**
 * The numbers of `source` that are not written as digits in `translation`.
 *
 * A warning and never a refusal: a model may rightly write a number as a word, or
 * turn "5 PM" into "17 Uhr".
 */
export function missingNumbers(source: string, translation: string): string[] {
  const left = numbersIn(translation);
  return numbersIn(source).filter((number) => {
    const at = left.indexOf(number);
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
}
