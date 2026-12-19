import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Deduper } from '../src/pipeline/dedup.js';

/**
 * The deduper reads `Date.now()` internally, so the suites drive a fake clock:
 * window expiry and the speech throttle must be testable without sleeping.
 *
 * `check()` returns true when the caller should stay quiet.
 */
function makeDeduper(windowMs = 20_000, minGapMs = 2_500): Deduper {
  return new Deduper(windowMs, minGapMs);
}

function advance(ms: number): void {
  // Date.now() is the faked clock while `useFakeTimers()` is active.
  vi.setSystemTime(Date.now() + ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Deduper', () => {
  it('speaks the first sentence and suppresses an identical repeat', () => {
    const d = makeDeduper();
    expect(d.check('A mug on the desk', false)).toBe(false);
    advance(1_000);
    expect(d.check('A mug on the desk', false)).toBe(true);
  });

  it('ignores case, punctuation and word order when comparing', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('A red mug is on the desk.', false)).toBe(false);
    expect(d.check('desk the on is mug red a', false)).toBe(true);
  });

  it('announces genuinely new information', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('A red mug on the desk', false)).toBe(false);
    expect(d.check('A blue bicycle leaning on the wall', false)).toBe(false);
  });

  it('suppresses a reworded sentence in fuzzy mode', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('A red mug and a black laptop are on the desk', true)).toBe(
      false,
    );
    expect(
      d.check('There is a red mug plus a black laptop on the desk', true),
    ).toBe(true);
  });

  it('keeps rewordings when fuzzy matching is off (hazard wording)', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('A cable across the floor ahead', false)).toBe(false);
    expect(d.check('There is a cable across the floor', false)).toBe(false);
  });

  it('keeps two clock positions distinct', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('The door is at 2 oclock', true)).toBe(false);
    expect(d.check('The door is at 3 oclock', true)).toBe(false);
  });

  it('keeps clock positions distinct via the exact-key layer too', () => {
    // Layer 2 already separates them; the bag-of-words key must not merge them,
    // otherwise the second reading is lost even in non-fuzzy (hazard) mode.
    const d = makeDeduper(20_000, 0);
    expect(d.check('Turn left at 2 oclock', false)).toBe(false);
    expect(d.check('Turn left at 3 oclock', false)).toBe(false);
  });

  it('throttles back-to-back utterances below the minimum gap', () => {
    const d = makeDeduper(20_000, 2_500);
    expect(d.check('A red mug on the desk', false)).toBe(false);
    advance(1_000);
    expect(d.check('A blue bicycle on the wall', false)).toBe(true);
    advance(2_000); // 3s after the last utterance
    expect(d.check('A blue bicycle on the wall', false)).toBe(false);
  });

  it('forgets everything when the mode changes', () => {
    const d = makeDeduper();
    expect(d.check('A red mug on the desk', false)).toBe(false);
    d.reset();
    expect(d.check('A red mug on the desk', false)).toBe(false);
  });

  it('speaks again once a memory ages out of the window', () => {
    const d = makeDeduper(5_000, 0);
    expect(d.check('A red mug on the desk', false)).toBe(false);
    advance(6_000);
    expect(d.check('A red mug on the desk', false)).toBe(false);
  });

  it('suppresses an expansion that keeps the earlier wording (fuzzy)', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('A red mug near the window', true)).toBe(false);
    expect(d.check('A red mug near the window and a lamp', true)).toBe(true);
  });

  it('announces a sentence whose content words mostly changed', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('A red mug near the window', true)).toBe(false);
    expect(d.check('A green sofa near the window', true)).toBe(false);
  });

  it('does not swallow a stop-words-only answer', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('the', false)).toBe(false);
  });

  it('speaks every different Arabic sentence', () => {
    const d = makeDeduper(20_000, 0);
    // A key built from `[^a-z0-9]` is empty for Arabic, so the first sentence
    // would match every later one and nothing else ever gets spoken.
    expect(d.check('إغلاق باب', false)).toBe(false);
    expect(d.check('شخص يمشي نحوك', false)).toBe(false);
    expect(d.check('درج نازل أمامك', false)).toBe(false);
  });

  it('still suppresses an identical Arabic sentence', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('إغلاق باب', false)).toBe(false);
    expect(d.check('إغلاق باب', false)).toBe(true);
  });

  it('treats short vowels alone as the same Arabic sentence', () => {
    const d = makeDeduper(20_000, 0);
    expect(d.check('بابٌ مفتوحٌ', false)).toBe(false);
    expect(d.check('باب مفتوح', false)).toBe(true);
  });

  it('does not swallow a sentence with no letters or digits', () => {
    const d = makeDeduper(20_000, 2_500);
    expect(d.check('…', false)).toBe(false);
    // Still recorded: the next sentence waits for the minimum gap, so an empty
    // key does not disable the throttle.
    expect(d.check('باب مفتوح', false)).toBe(true);
  });
});
