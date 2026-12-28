/**
 * Microphone samples brought down to the rate the speech model reads.
 *
 * Taking every third sample folds everything above half the new rate back into
 * the speech: a fan's whine or an "s" becomes a tone that was never in the room.
 * This filters first, with a Hann-windowed sinc, and carries its state from one
 * buffer to the next so a buffer edge is not audible.
 */

/** Cutoff as a share of the lower rate; half of it is the theoretical limit. */
const CUTOFF = 0.45;

export function createResampler(
  fromRate: number,
  toRate: number,
): (input: Float32Array) => Float32Array {
  const ratio = fromRate / toRate;
  /** Cycles per input sample that pass. */
  const cutoff = CUTOFF * Math.min(1, 1 / ratio);
  /** Input samples read on each side of an output sample. */
  const half = Math.ceil(8 * Math.max(1, ratio));
  let held = new Float32Array(half);
  /** Where the next output sample sits, in samples of `held` plus the input. */
  let position = half;

  return (input) => {
    const samples = new Float32Array(held.length + input.length);
    samples.set(held);
    samples.set(input, held.length);
    const out: number[] = [];
    while (position + half < samples.length) {
      const first = Math.ceil(position - half);
      const last = Math.floor(position + half);
      let sum = 0;
      let weights = 0;
      for (let i = first; i <= last; i += 1) {
        const offset = i - position;
        const angle = 2 * Math.PI * cutoff * offset;
        const sinc = offset === 0 ? 1 : Math.sin(angle) / angle;
        const weight = sinc * (0.5 + 0.5 * Math.cos((Math.PI * offset) / half));
        sum += (samples[i] ?? 0) * weight;
        weights += weight;
      }
      out.push(sum / weights);
      position += ratio;
    }
    const used = Math.max(0, Math.floor(position) - half);
    held = samples.slice(used);
    position -= used;
    return Float32Array.from(out);
  };
}
