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
 *
 * Bytes are named by `terminal-keys.ts`, and every key is offered to the remote
 * layer first: a bound key belongs to the remote, anything else stays here. A
 * key the remote does not own is matched on the exact bytes it arrived as, so
 * `q`, Ctrl+C and the mode letters behave exactly as they did before a remote
 * existed — the decoder cannot rename its way into changing them.
 */
import type { AssistMode, Engine, Speech } from '@web3web4/privatic-core';
import { MODE_BY_KEY, MODE_ORDER } from '@web3web4/privatic-core';
import { decodeTerminalKeys, flushTerminalKeys } from '../terminal-keys.js';
import type { TerminalKey } from '../terminal-keys.js';

export interface KeyboardOptions {
  engine: Engine;
  speech: Speech;
  mode: AssistMode;
  quit: () => void;
  /** The physical remote, when one is in use. It sees each key first. */
  remote?: RemoteKeySink;
}

/** The part of the remote layer this file needs (see `src/remote.ts`). */
export interface RemoteKeySink {
  readonly listening: boolean;
  /** True when the remote owns the key, so nothing here may act on it. */
  claim(key: TerminalKey): boolean;
}

/** Arm raw-mode key handling. Does nothing when stdin is not a terminal. */
export function installKeyboard({
  engine,
  speech,
  mode,
  quit,
  remote,
}: KeyboardOptions): void {
  if (!process.stdin.isTTY) return;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');

  let current = mode;
  const setMode = (next: AssistMode) => {
    current = next;
    engine.setMode(current);
  };

  /** Bytes of a key that arrived in pieces, and the timer watching them. */
  let buffered = '';
  let waiter: NodeJS.Timeout | null = null;

  const press = (key: TerminalKey): void => {
    if (remote?.listening && remote.claim(key)) return;
    const text = key.text;
    if (text === 'q' || text === '\u0003') {
      process.stdin.setRawMode(false);
      quit();
      return;
    }
    const mapped = MODE_BY_KEY[text];
    if (mapped) return setMode(mapped);
    if (text === 'm') speech.setMuted(!speech.isMuted);
    else if (text === ' ') void engine.describeNow();
    else if (text === '\t') {
      const i = MODE_ORDER.indexOf(current);
      setMode(MODE_ORDER[(i + 1) % MODE_ORDER.length] ?? 'guide');
    }
  };

  const releaseBuffered = (): void => {
    waiter = null;
    if (buffered === '') return;
    const keys = flushTerminalKeys(buffered, Date.now());
    buffered = '';
    for (const key of keys) press(key);
  };

  process.stdin.on('data', (chunk: string) => {
    const decoded = decodeTerminalKeys(buffered + chunk, Date.now());
    buffered = decoded.rest;
    if (waiter) {
      clearTimeout(waiter);
      waiter = null;
    }
    // A lone Escape, or a sequence split across reads, is only a key if no more
    // bytes follow. Waiting is what keeps an arrow key from reaching the
    // keyboard as three keys the moment its bytes arrive in two reads.
    if (buffered !== '') {
      waiter = setTimeout(releaseBuffered, decoded.restDeadlineMs);
      waiter.unref();
    }
    for (const key of decoded.keys) press(key);
  });
}
