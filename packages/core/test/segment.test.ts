/**
 * The bounder is arithmetic over samples, so every rule it implements can be
 * tested with a hand-built buffer: no microphone, no model, no clock.
 *
 * The level of a window is what drives everything, so the fixtures are built
 * from amplitudes: `LOUD` is well above the default floor, `QUIET` well under it.
 */
import { describe, expect, it } from 'vitest';
import { SpeechSegmenter } from '../src/audio/segment.js';
import { SPEECH_SAMPLE_RATE } from '../src/audio/pcm.js';

/** Samples per millisecond at the rate the bounder defaults to. */
const SPM = SPEECH_SAMPLE_RATE / 1000;

const LOUD = 8000;
const QUIET = 40;

/** `ms` of 16-bit mono samples at a constant level. */
function tone(ms: number, amplitude: number): Buffer {
  const samples = Math.round(ms * SPM);
  const buffer = Buffer.allocUnsafe(samples * 2);
  for (let index = 0; index < samples; index++)
    buffer.writeInt16LE(amplitude, index * 2);
  return buffer;
}

/** Speech for `speechMs`, silence for `silenceMs`, as one push. */
function said(speechMs: number, silenceMs: number): Buffer {
  return Buffer.concat([tone(speechMs, LOUD), tone(silenceMs, QUIET)]);
}

describe('cutting a stream into utterances', () => {
  it('ends a segment after a silence gap and reports when it started', () => {
    const segmenter = new SpeechSegmenter();
    const at = 1_700_000_000_000;
    const result = segmenter.push(said(1200, 900), at);

    expect(result.segments).toHaveLength(1);
    const segment = result.segments[0];
    expect(segment?.forced).toBe(false);
    expect(segment?.startedAt).toBe(at);
    // 1.2 s of speech plus the 0.7 s of silence that closed it.
    expect(segment?.samples).toBeCloseTo(1900 * SPM, -2);
    expect(segment?.quietMs).toBeCloseTo(700, -2);
    expect(result.received).toBe((1200 + 900) * SPM);
    expect(segmenter.speaking).toBe(false);
  });

  it('keeps the audio before the speech, so the first syllable survives', () => {
    const segmenter = new SpeechSegmenter({ leadInMs: 500 });
    // 400 ms of quiet is still held when the speech starts, and belongs to it.
    const result = segmenter.push(
      Buffer.concat([tone(400, QUIET), tone(600, LOUD), tone(900, QUIET)]),
      0,
    );

    const segment = result.segments[0];
    expect(segment?.samples).toBeCloseTo(1700 * SPM, -2);
  });

  it('drops a short sound and counts it, so a knock is not a caption', () => {
    const segmenter = new SpeechSegmenter();
    const result = segmenter.push(said(150, 900), 0);

    expect(result.segments).toHaveLength(0);
    expect(result.discarded).toBe(1);
    expect(segmenter.discardedSegments).toBe(1);
  });

  it('cuts a speaker who will not stop and keeps them talking', () => {
    const segmenter = new SpeechSegmenter({ maxSpeechMs: 1000 });
    const first = segmenter.push(tone(2500, LOUD), 0);

    // A ceiling of 1 s over 2.5 s of speech: nothing longer than the ceiling, and
    // every one of them reported as forced rather than as a sentence that ended.
    for (const segment of first.segments) {
      expect(segment.forced).toBe(true);
      expect(segment.samples).toBe(1000 * SPM);
    }
    expect(first.segments).toHaveLength(2);
    // The third second is still open: a forced cut is not the end of a sentence.
    expect(segmenter.speaking).toBe(true);

    const last = segmenter.flush();
    expect(last?.forced).toBe(false);
    // Not one sample of the speech was dropped on the way.
    const total =
      first.segments.reduce((sum, segment) => sum + segment.samples, 0) +
      (last?.samples ?? 0);
    expect(total).toBe(2500 * SPM);
  });

  it('holds the whole lead-in it was given and no more', () => {
    const segmenter = new SpeechSegmenter({ leadInMs: 4_000 });
    const result = segmenter.push(
      Buffer.concat([tone(10_000, QUIET), tone(600, LOUD), tone(900, QUIET)]),
      0,
    );

    const segment = result.segments[0];
    // 4 s of lead-in, not 10 s of room hiss: 3.99 s held, 0.6 s of speech, and the
    // 0.7 s of silence that closed it.
    expect(segment?.samples).toBe(5290 * SPM);
  });

  it('carries an odd trailing byte into the next push instead of losing it', () => {
    const segmenter = new SpeechSegmenter();
    const stream = said(1200, 900);
    // An offset in the middle of the silence, so the byte lands mid-sentence.
    const split = 1200 * SPM * 2 + 1;

    const first = segmenter.push(stream.subarray(0, split), 0);
    const second = segmenter.push(stream.subarray(split), 0);

    expect(first.received).toBe(1200 * SPM);
    // One byte of the second push could not form a sample, so it is not counted as
    // received — it is counted the time after it arrives whole.
    expect(second.received).toBe(900 * SPM - 1);
    const closed = [...first.segments, ...second.segments];
    expect(closed).toHaveLength(1);
    expect(closed[0]?.samples).toBe(1900 * SPM);
  });

  it('returns the sentence still open when capture stops', () => {
    const segmenter = new SpeechSegmenter();
    segmenter.push(tone(800, LOUD), 0);
    expect(segmenter.speaking).toBe(true);

    const segment = segmenter.flush();
    expect(segment?.forced).toBe(false);
    expect(segment?.samples).toBeGreaterThanOrEqual(800 * SPM);
    expect(segmenter.flush()).toBeNull();
  });

  it('never returns a segment for silence alone', () => {
    const segmenter = new SpeechSegmenter();
    const result = segmenter.push(tone(30_000, QUIET), 0);

    expect(result.segments).toHaveLength(0);
    expect(result.discarded).toBe(0);
    expect(segmenter.flush()).toBeNull();
  });

  it('keeps up with a stream that never stops', () => {
    const segmenter = new SpeechSegmenter({ maxSpeechMs: 2_000 });
    let segments = 0;
    // 60 s of a talker who pauses every 3 s — 5 s chunks, the size the browser sends.
    for (let second = 0; second < 60; second += 5) {
      const chunk = Buffer.concat([
        tone(2000, LOUD),
        tone(500, QUIET),
        tone(2000, LOUD),
        tone(500, QUIET),
      ]);
      for (const segment of segmenter.push(chunk, second * 1000).segments) {
        expect(segment.samples).toBeLessThanOrEqual(2_000 * SPM + SPM * 20);
        segments++;
      }
    }
    expect(segments).toBeGreaterThanOrEqual(20);
  });

  it('forgets everything on reset', () => {
    const segmenter = new SpeechSegmenter();
    segmenter.push(tone(800, LOUD), 0);
    segmenter.reset();

    expect(segmenter.speaking).toBe(false);
    expect(segmenter.flush()).toBeNull();
    expect(segmenter.discardedSegments).toBe(0);
  });

  it('measures the level against the floor it was given', () => {
    const strict = new SpeechSegmenter({ levelFloor: 0.5 });
    // 8000 of 32767 is about 0.24: sound for the default, silence for this one.
    const result = strict.push(said(1200, 900), 0);
    expect(result.segments).toHaveLength(0);
    expect(strict.speaking).toBe(false);
  });

  it('takes a short pause as the end of a long segment only', () => {
    const segmenter = new SpeechSegmenter();
    const short = segmenter.push(said(3_000, 300), 0);
    expect(short.segments).toHaveLength(0);

    const long = segmenter.push(said(8_000, 300), 0);
    expect(long.segments).toHaveLength(1);
    expect(long.segments[0]?.forced).toBe(false);
  });

  it('cuts at the ceiling in the quietest recent moment', () => {
    const segmenter = new SpeechSegmenter({ maxSpeechMs: 6_000 });
    const { segments } = segmenter.push(
      Buffer.concat([tone(4_000, LOUD), tone(150, QUIET), tone(2_500, LOUD)]),
      0,
    );

    expect(segments).toHaveLength(1);
    // Inside the 150 ms dip, not at the six-second ceiling.
    expect(segments[0]?.samples).toBeGreaterThanOrEqual(4_000 * SPM);
    expect(segments[0]?.samples).toBeLessThanOrEqual(4_150 * SPM);
    const rest = segmenter.flush();
    expect((segments[0]?.samples ?? 0) + (rest?.samples ?? 0)).toBe(
      6_650 * SPM,
    );
  });

  it('keeps the last short words after a forced cut', () => {
    const segmenter = new SpeechSegmenter({ maxSpeechMs: 1_000 });
    const { segments } = segmenter.push(said(1_200, 900), 0);

    expect(segments.map((segment) => segment.forced)).toEqual([true, false]);
    expect(segmenter.discardedSegments).toBe(0);
  });

  it('finds the pauses in a room with a steady noise', () => {
    const noise = 500;
    const segmenter = new SpeechSegmenter();
    segmenter.push(tone(3_000, noise), 0);
    const { segments } = segmenter.push(
      Buffer.concat([tone(1_500, LOUD), tone(900, noise)]),
      0,
    );

    expect(segments).toHaveLength(1);
    expect(segments[0]?.forced).toBe(false);
  });

  it('hears a quiet speaker in a quiet room', () => {
    // 200 of 32767 is about 0.006: under the floor a session starts with.
    const segmenter = new SpeechSegmenter();
    segmenter.push(tone(1_000, QUIET), 0);
    const { segments } = segmenter.push(
      Buffer.concat([tone(1_500, 200), tone(900, QUIET)]),
      0,
    );

    expect(segments).toHaveLength(1);
  });
});
