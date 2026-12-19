/**
 * Two-layer repetition filter for spoken output.
 *
 * A live camera hands us near-identical frames over and over, and a small VLM
 * re-describes the same scene in slightly different words each time. Saying it
 * twice is worse than saying nothing, so an utterance is dropped when
 *
 *   1. the same bag of words was already spoken inside the dedup window, or
 *   2. its content words overlap >= 75% with a recent utterance (rephrase), or
 *   3. we spoke less than `minGapMs` ago (throttle).
 *
 * Callers decide whether layer 2 applies: hazard wording legitimately changes
 * as an obstacle moves, so over-warning beats under-warning there.
 */

/**
 * Comparison form shared by both layers. Letters and digits of any script
 * survive; an ASCII-only class would erase Arabic entirely and collapse every
 * sentence onto the same key.
 *
 * Combining marks are removed here and only here: the model may re-state a
 * scene with different vowel marks, and that is still the same sentence. The
 * text the user hears keeps them — see the split described in D33.
 */
function matchForm(text: string): string {
  return text.toLowerCase().replace(/\p{M}/gu, '');
}

/**
 * Bag-of-words key so tiny rewordings of the same scene count as repeats.
 * Digits survive at any length (same rule as `contentWords`), otherwise
 * "at 2 o'clock" and "at 3 o'clock" would share a key and the second would be
 * swallowed as a repeat.
 */
function nearKey(text: string): string {
  return matchForm(text)
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .split(/\s+/)
    .filter((w) => w.length > 2 || /\d/.test(w))
    .sort()
    .slice(0, 14)
    .join(' ');
}

/** Words that carry no information about *what* is in front of the person. */
const STOPWORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'with',
  'without',
  'that',
  'this',
  'these',
  'those',
  'from',
  'into',
  'onto',
  'its',
  'you',
  'your',
  'there',
  'here',
  'they',
  'them',
  'their',
  'what',
  'which',
  'about',
  'would',
  'could',
  'should',
  'while',
  'some',
  'more',
  'most',
  'very',
  'also',
  'then',
  'than',
  'for',
  'not',
  'all',
  'can',
  'see',
  'just',
  'have',
  'has',
  'had',
  'are',
  'was',
  'were',
  'been',
  'being',
  'seems',
  'seem',
  'looks',
  'look',
  'appears',
  'appear',
  'thing',
  'things',
  'image',
  'photo',
  'picture',
  'frame',
  'view',
  'camera',
  'yes',
  'probably',
  'maybe',
  'likely',
]);

/** Content words of an utterance; numbers are kept at any length ("2 o'clock"). */
function contentWords(text: string): Set<string> {
  const words = new Set<string>();
  for (const raw of matchForm(text)
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/)) {
    if (raw.length > 2 || /\d/.test(raw)) {
      if (!STOPWORDS.has(raw)) words.add(raw);
    }
  }
  return words;
}

/**
 * True when `a` is essentially a rewording of `b`. The denominator is the
 * smaller set, so "A door." matches "A door, on the left, open.", while two
 * clock positions ("at 2 o'clock" vs "at 3 o'clock") stay distinct.
 */
function sharesMostly(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / Math.min(a.size, b.size) >= 0.75;
}

export class Deduper {
  private readonly recent = new Map<string, number>();
  /** Content-word sets of recent utterances, for rephrase-tolerant dedup. */
  private recentWords: { words: Set<string>; at: number }[] = [];
  private lastSpeechAt = 0;

  constructor(
    private readonly windowMs: number,
    private readonly minGapMs: number,
  ) {}

  /** Forget everything said so far — used when the assist mode changes. */
  reset(): void {
    this.recent.clear();
    this.recentWords = [];
    this.lastSpeechAt = 0;
  }

  /**
   * Should we stay quiet about this text? Recording it as "already said" is a
   * side effect of answering "no".
   */
  check(text: string, fuzzy: boolean): boolean {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    for (const [k, t] of this.recent) if (t <= cutoff) this.recent.delete(k);
    this.recentWords = this.recentWords.filter((r) => r.at > cutoff);

    const key = nearKey(text);
    // An empty key means "nothing left to compare", not "repeat of everything":
    // matching it would silence every sentence after the first one that had no
    // letters or digits. It is still recorded, so the speech throttle keeps
    // counting this utterance.
    if (key !== '' && this.recent.get(key) !== undefined) return true;

    // Throttle: never two utterances back-to-back faster than minGapMs.
    // Checked before recording so a throttled sentence is only delayed, not
    // silently swallowed forever.
    const throttled =
      this.recent.size > 0 && now - this.lastSpeechAt < this.minGapMs;
    if (fuzzy) {
      const words = contentWords(text);
      if (!throttled) {
        for (const r of this.recentWords)
          if (sharesMostly(words, r.words)) return true;
        this.recentWords.push({ words, at: now });
      }
    }
    if (throttled) return true;

    this.recent.set(key, now);
    this.lastSpeechAt = now;
    return false;
  }
}
