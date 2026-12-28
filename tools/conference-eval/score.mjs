/**
 * Scores for a conference test set: how far a transcript or a translation is from
 * the text a person wrote.
 */

/** Letters and digits of a text, in the form two writings of it share. */
function normalise(text) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\u0640/gu, '')
    .replace(/ٱ/gu, 'ا')
    .replace(/ى/gu, 'ي')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function edits(reference, heard) {
  let row = Array.from({ length: heard.length + 1 }, (_, i) => i);
  for (let i = 1; i <= reference.length; i++) {
    const next = [i];
    for (let j = 1; j <= heard.length; j++) {
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (reference[i - 1] === heard[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[heard.length];
}

/** Word errors and reference words, to be summed over a set before dividing. */
export function wordErrors(reference, heard) {
  const words = (text) => normalise(text).split(' ').filter(Boolean);
  const expected = words(reference);
  return { errors: edits(expected, words(heard)), words: expected.length };
}

/**
 * chrF: the F-score of shared character runs of length 1 to 6, recall weighted
 * twice. It needs no tokenizer, so it is fair to Arabic and Turkish. 0 to 100.
 */
export function chrF(reference, answer) {
  const ref = normalise(reference);
  const got = normalise(answer);
  const scores = [];
  for (let n = 1; n <= 6; n++) {
    const count = (text) => {
      const grams = new Map();
      for (let i = 0; i + n <= text.length; i++) {
        const gram = text.slice(i, i + n);
        grams.set(gram, (grams.get(gram) ?? 0) + 1);
      }
      return grams;
    };
    const expected = count(ref);
    const found = count(got);
    let shared = 0;
    let total = 0;
    let produced = 0;
    for (const [gram, times] of expected) {
      shared += Math.min(times, found.get(gram) ?? 0);
      total += times;
    }
    for (const times of found.values()) produced += times;
    if (total === 0) continue;
    const precision = produced ? shared / produced : 0;
    const recall = shared / total;
    scores.push(
      precision + recall
        ? (5 * precision * recall) / (4 * precision + recall)
        : 0,
    );
  }
  return scores.length
    ? (100 * scores.reduce((a, b) => a + b, 0)) / scores.length
    : 0;
}
