/**
 * Scores the real local model on invented customer messages.
 * Needs Ollama with the model: `pnpm --filter @web3web4/privatic-setup-agent eval`.
 */
import { describe, expect, it } from 'vitest';
import { READ_FIELDS, acceptReading } from '../src/lib/domain';
import { readMessage } from '../src/lib/model';
import cases from './model-cases.json';

describe.skipIf(!process.env['SETUP_EVAL'])('model reading', () => {
  it.each(Object.entries(cases))(
    'reads the %s messages',
    async (set, messages) => {
      let right = 0;
      let wrong = 0;
      let total = 0;
      const times: number[] = [];
      const misses: string[] = [];
      for (const { text, expect: want } of messages) {
        const started = performance.now();
        const readings = await readMessage(text, READ_FIELDS);
        times.push(performance.now() - started);
        const wanted = new Map(Object.entries(want));
        for (const field of READ_FIELDS) {
          const got =
            acceptReading(field, readings[field], text, false)?.value ??
            'not read';
          const target = wanted.get(field) ?? 'not read';
          total += 1;
          if (got === target) right += 1;
          else {
            if (got !== 'not read') wrong += 1;
            misses.push(
              `${field}: ${got}, expected ${target} | ${text.slice(0, 50)}`,
            );
          }
        }
      }
      times.sort((a, b) => a - b);
      const median = Math.round(times[Math.floor(times.length / 2)] ?? 0);
      process.stdout.write(
        `\n${set}: ${right} of ${total} fields right, ${wrong} wrong values, median ${median} ms a message\n${misses.join('\n')}\n`,
      );
      // A miss only costs one question. A wrong value could mislead.
      expect(right / total).toBeGreaterThanOrEqual(0.8);
      expect(wrong).toBeLessThanOrEqual(2);
    },
    300_000,
  );
});
