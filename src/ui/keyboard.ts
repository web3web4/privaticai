/**
 * Keyboard control for a live run.
 *
 * Deliberately a free function rather than a class: it owns exactly one piece
 * of state (the current mode, needed to advance with `tab`) and no lifecycle
 * beyond "leave the terminal alone on exit". Keeping it out of index.ts means
 * adding a key touches this file plus the mode table, nothing else.
 *
 * Mode keys are not listed here — they come from `MODE_BY_KEY`, which
 * `vision/prompts.ts` derives from the same table that builds the prompts.
 */
import type { AssistMode } from '../types.js';
import type { Engine } from '../pipeline/engine.js';
import type { Speech } from '../audio/speech.js';
import { MODE_BY_KEY, MODE_ORDER } from '../vision/prompts.js';

export interface KeyboardOptions {
  engine: Engine;
  speech: Speech;
  mode: AssistMode;
  quit: () => void;
}

/** Arm raw-mode key handling. Does nothing when stdin is not a terminal. */
export function installKeyboard({ engine, speech, mode, quit }: KeyboardOptions): void {
  if (!process.stdin.isTTY) return;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');

  let current = mode;
  const setMode = (next: AssistMode) => {
    current = next;
    engine.setMode(current);
  };

  process.stdin.on('data', (key: string) => {
    if (key === 'q' || key === '\u0003') {
      process.stdin.setRawMode(false);
      quit();
      return;
    }
    const mapped = MODE_BY_KEY[key];
    if (mapped) return setMode(mapped);
    if (key === 'm') speech.setMuted(!speech.isMuted);
    else if (key === ' ') void engine.describeNow();
    else if (key === '\t') {
      const i = MODE_ORDER.indexOf(current);
      setMode(MODE_ORDER[(i + 1) % MODE_ORDER.length] ?? 'guide');
    }
  });
}
