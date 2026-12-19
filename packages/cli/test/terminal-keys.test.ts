/**
 * The terminal's bytes, named.
 *
 * A ring announces itself as a keyboard, so in a terminal it arrives as escape
 * sequences, and a wrong name here means a mapping that never fires. These
 * tests are the contract the key logger's output and a hand-written map depend
 * on: the same press must produce the same code the browser would report.
 */
import { describe, it, expect } from 'vitest';
import { decodeTerminalKeys, flushTerminalKeys } from '../src/terminal-keys.js';

/** Codes in the order a chunk produced them. */
const codes = (chunk: string): string[] =>
  decodeTerminalKeys(chunk, 0).keys.map((k) => k.code);

/** The code and exact bytes of the first key in a chunk. */
function first(chunk: string): { code: string; text: string; raw: string } {
  const key = decodeTerminalKeys(chunk, 0).keys[0];
  return { code: key?.code ?? '', text: key?.text ?? '', raw: key?.raw ?? '' };
}

describe('decodeTerminalKeys: plain keys', () => {
  it('names a letter the way a browser would', () => {
    expect(first('g')).toEqual({ code: 'KeyG', text: 'g', raw: 'g' });
    expect(first('M').code).toBe('KeyM');
    expect(first('5').code).toBe('Digit5');
  });

  it('names the control bytes a ring uses', () => {
    expect(first('\r').code).toBe('Enter');
    expect(first(' ').code).toBe('Space');
    expect(first('\t').code).toBe('Tab');
    expect(first('\x7f').code).toBe('Backspace');
  });

  it('keeps the raw bytes so the local keyboard still sees what arrived', () => {
    // Ctrl+C must stay distinguishable from the letter c, or quit stops working.
    expect(first('\u0003').code).toBe('Ctrl+KeyC');
    expect(first('\u0003').text).toBe('\u0003');
    expect(first('q').text).toBe('q');
  });

  it('takes every key out of one read, in order', () => {
    // A burst lands in a single chunk: the settle window needs all of them.
    expect(codes('g\r\x1b[A m')).toEqual([
      'KeyG',
      'Enter',
      'ArrowUp',
      'Space',
      'KeyM',
    ]);
  });
});

describe('decodeTerminalKeys: escape sequences', () => {
  it('names arrows from both spellings a device sends', () => {
    expect(first('\x1b[A').code).toBe('ArrowUp'); // CSI, what a terminal writes
    expect(first('\x1bOA').code).toBe('ArrowUp'); // SS3, what many dongles send
    expect(codes('\x1b[B\x1b[C\x1b[D')).toEqual([
      'ArrowDown',
      'ArrowRight',
      'ArrowLeft',
    ]);
  });

  it('names Home, End and Shift+Tab', () => {
    expect(first('\x1b[H').code).toBe('Home');
    expect(first('\x1b[F').code).toBe('End');
    expect(first('\x1b[1~').code).toBe('Home');
    expect(first('\x1b[4~').code).toBe('End');
    expect(first('\x1b[Z').code).toBe('Shift+Tab');
  });

  it('names the function keys a ring uses for its side buttons', () => {
    expect(first('\x1b[15~').code).toBe('F5');
    expect(first('\x1b[17~').code).toBe('F6');
    expect(first('\x1bOP').code).toBe('F1');
    expect(first('\x1bOS').code).toBe('F4');
  });

  it('keeps a modifier that arrived with the key', () => {
    expect(first('\x1b[1;5A').code).toBe('Ctrl+ArrowUp');
    expect(first('\x1b[1;2C').code).toBe('Shift+ArrowRight');
  });

  it('names a lone Escape only when told to stop waiting', () => {
    const partial = decodeTerminalKeys('\x1b', 0);
    expect(partial.keys).toEqual([]);
    expect(partial.rest).toBe('\x1b');
    expect(partial.restDeadlineMs).toBeGreaterThan(0);
    expect(flushTerminalKeys(partial.rest, 0).map((k) => k.code)).toEqual([
      'Escape',
    ]);
  });

  it('hands back a sequence split across two reads and finishes it on the next', () => {
    // The host keeps `rest` and puts it in front of the next read; that is what
    // stops an arrow key arriving in two pieces from becoming three keys.
    const half = decodeTerminalKeys('\x1b[', 0);
    expect(half.keys).toEqual([]);
    expect(half.rest).toBe('\x1b[');
    const rest = decodeTerminalKeys(`${half.rest}A`, 0);
    expect(rest.keys.map((k) => k.code)).toEqual(['ArrowUp']);
    expect(rest.rest).toBe('');
  });

  it('does not hold the keys that arrived before an incomplete sequence', () => {
    const read = decodeTerminalKeys('g\x1b[', 0);
    expect(read.keys.map((k) => k.code)).toEqual(['KeyG']);
    expect(read.rest).toBe('\x1b[');
  });

  it('still reports a sequence it cannot name, and does not act on it', () => {
    // A code of '' is how "bytes with no key name" reaches the key logger: the
    // logger prints them, and the remote never matches them against a map.
    const unnamed = decodeTerminalKeys('\x1b[?62;c', 0).keys;
    expect(unnamed.map((k) => k.code)).toEqual(['']);
    expect(unnamed[0]?.raw).toBe('\x1b[?62;c');
    expect(flushTerminalKeys('\x1b[5n', 0).map((k) => k.code)).toEqual(['']);
  });

  it('stamps the time the host passed in', () => {
    const read = decodeTerminalKeys('\r', 1234);
    expect(read.keys).toHaveLength(1);
    expect(read.keys[0]).toMatchObject({ code: 'Enter', kind: 'press' });
  });
});
