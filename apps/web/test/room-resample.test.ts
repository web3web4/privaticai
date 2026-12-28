import { describe, expect, it } from 'vitest';
import { createResampler } from '../src/components/room-resample';

function tone(hz: number, rate: number, samples: number): Float32Array {
  return Float32Array.from(
    { length: samples },
    (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate),
  );
}

/** Root-mean-square, past the filter's first samples. */
function level(samples: Float32Array): number {
  const settled = samples.subarray(100);
  return Math.sqrt(settled.reduce((sum, s) => sum + s * s, 0) / settled.length);
}

describe('createResampler', () => {
  it('keeps speech frequencies and removes what would fold into them', () => {
    const speech = createResampler(48_000, 16_000)(tone(1_000, 48_000, 48_000));
    expect(speech.length).toBeCloseTo(16_000, -2);
    expect(level(speech)).toBeCloseTo(0.5 / Math.SQRT2, 2);

    // 12 kHz read at 16 kHz would be heard as a 4 kHz tone.
    const whine = createResampler(48_000, 16_000)(tone(12_000, 48_000, 48_000));
    expect(level(whine)).toBeLessThan(0.01);
  });

  it('gives the same samples whatever the buffers it is fed', () => {
    const input = tone(440, 44_100, 9_000);
    const whole = createResampler(44_100, 16_000)(input);
    const resample = createResampler(44_100, 16_000);
    const parts = [
      ...resample(input.subarray(0, 4_096)),
      ...resample(input.subarray(4_096, 4_097)),
      ...resample(input.subarray(4_097)),
    ];

    expect(parts).toHaveLength(whole.length);
    parts.forEach((sample, i) => expect(sample).toBeCloseTo(whole[i] ?? 0, 6));
  });
});
