/**
 * Terminal bytes to named keys.
 *
 * A Bluetooth ring announces itself as a keyboard, so in a terminal it arrives
 * as bytes: an arrow is `ESC [ A`, an F-key is `ESC [ 1 5 ~`, and the stick
 * press is `\r`. Nothing in Node names those bytes, and this is the only place
 * that guesses at them — so the guesses are in one file, tested, and every name
 * it produces is the browser's own `KeyboardEvent.code` spelling. That is what
 * lets one remote map work in the terminal and in the web page.
 *
 * A chunk can hold several keys at once (a burst arrives in one read) and a key
 * can be split across two chunks, so the caller keeps whatever came back
 * unfinished and hands it back with the next read.
 */
import type { RemoteInput } from '@web3web4/privatic-remote';
import { charToCode } from '@web3web4/privatic-remote';

/** One key, as the terminal delivered it. */
export interface TerminalKey {
  /** Canonical code for the remote layer, or '' when the byte names no key. */
  code: string;
  /** The exact text this key consumed: what the terminal keyboard should see. */
  text: string;
  /** What really arrived, control bytes included. Printed by the key logger. */
  raw: string;
  /** The kind of event. A terminal never reports release, so this is always press. */
  kind: 'press';
}

export interface DecodedKeys {
  keys: TerminalKey[];
  /** Bytes that may be the start of a longer sequence; feed them back next read. */
  rest: string;
  /** When `rest` is not empty, the caller must flush it after this long. */
  restDeadlineMs: number;
}

/** `ESC O A` style sequences: one letter after SS3. */
const SS3: Readonly<Record<string, string>> = {
  P: 'F1',
  Q: 'F2',
  R: 'F3',
  S: 'F4',
  A: 'ArrowUp',
  B: 'ArrowDown',
  C: 'ArrowRight',
  D: 'ArrowLeft',
  E: 'Kp5',
  H: 'Home',
  F: 'End',
};

/** `ESC [ <letter>` with no parameters, or with a plain `1`. */
const CSI_LETTER: Readonly<Record<string, string>> = {
  A: 'ArrowUp',
  B: 'ArrowDown',
  C: 'ArrowRight',
  D: 'ArrowLeft',
  H: 'Home',
  F: 'End',
};

/** `ESC [ <n> ~`, where the number is the only part that matters. */
const CSI_TILDE: Readonly<Record<string, string>> = {
  '1': 'Home',
  '2': 'Insert',
  '3': 'Delete',
  '4': 'End',
  '5': 'PageUp',
  '6': 'PageDown',
  '7': 'Home',
  '8': 'PageUp',
  '11': 'F1',
  '12': 'F2',
  '13': 'F3',
  '14': 'F4',
  '15': 'F5',
  '17': 'F6',
  '18': 'F7',
  '19': 'F8',
  '20': 'F9',
  '21': 'F10',
  '23': 'F11',
  '24': 'F12',
};

/** How many bytes a CSI parameter section may have before it is not a key. */
const MAX_SEQUENCE_LENGTH = 16;

/**
 * Split a stdin chunk into keys.
 *
 * `at` is stamped onto each key, so a decision made later can still tell how
 * long the press really was.
 */
export function decodeTerminalKeys(chunk: string, at: number): DecodedKeys {
  return scan(chunk, at, false);
}

/**
 * Name what is buffered when no more bytes follow: a lone `ESC` becomes the
 * Escape key, anything else that still looks like a key is decoded as it is,
 * and the rest is dropped so it cannot block the next key forever.
 */
export function flushTerminalKeys(buffered: string, at: number): TerminalKey[] {
  if (buffered === '') return [];
  return scan(buffered, at, true).keys;
}

function scan(chunk: string, at: number, flush: boolean): DecodedKeys {
  const keys: TerminalKey[] = [];
  let index = 0;

  while (index < chunk.length) {
    const char = chunk[index] ?? '';
    if (char !== '\x1b') {
      const byte = chunk.slice(index, index + 1);
      keys.push({
        code: charToCode(byte),
        text: byte,
        raw: byte,
        kind: 'press',
      });
      index += 1;
      continue;
    }

    const sequence = readSequence(chunk, index);
    if (sequence === null) {
      // An incomplete sequence. Keep it rather than act on half a key: the rest
      // arrives in the next read, or a flush names it.
      if (!flush)
        return { keys, rest: chunk.slice(index), restDeadlineMs: ESC_WAIT_MS };
      const code = nameSequence(chunk.slice(index + 1));
      keys.push({
        code: code === '' ? 'Escape' : code,
        text: code === '' ? '\x1b' : '',
        raw: chunk.slice(index),
        kind: 'press',
      });
      return { keys, rest: '', restDeadlineMs: 0 };
    }

    const body = chunk.slice(index + 1, index + sequence);
    const code = nameSequence(body);
    keys.push({
      code,
      text: '',
      raw: chunk.slice(index, index + sequence),
      kind: 'press',
    });
    index += sequence;
  }

  return { keys, rest: '', restDeadlineMs: 0 };
}

/**
 * How long the caller waits for the rest of a split escape sequence. Terminals
 * write a key as one write, so this only covers a read that happened to cut in
 * the middle; a held Escape must not freeze the keyboard for longer than this.
 */
export const ESC_WAIT_MS = 50;

/**
 * Length of the escape sequence starting at `start`, or null when the bytes so
 * far could still become a longer one.
 */
function readSequence(chunk: string, start: number): number | null {
  const second = chunk[start + 1];
  if (second === undefined) return null;
  if (second !== '[' && second !== 'O') return 2; // `ESC` plus one char: M-x, or a lone ESC.
  if (chunk.length < start + 3) return null;

  if (second === 'O') return start + 3 <= chunk.length ? 3 : null;

  // CSI: parameter bytes, then a final byte in the range 0x40-0x7e. `~` (0x7e)
  // is what a function key ends with, so leaving it out would wait forever for
  // a key that is already complete.
  for (let i = start + 2; i < chunk.length; i += 1) {
    const code = (chunk[i] ?? '').charCodeAt(0);
    if (code >= 0x40 && code <= 0x7e) return i + 1 - start;
    if (i - start > MAX_SEQUENCE_LENGTH) return i + 1 - start;
  }
  return null;
}

/** The name of a sequence's body (`[A`, `OA`, `[15~`, `[1;5A`), or ''. */
function nameSequence(body: string): string {
  if (body.startsWith('O')) return SS3[body.slice(1)] ?? '';
  if (body.startsWith('[')) return csiName(body.slice(1));
  return ''; // `ESC` plus another char (Meta-x): no key name to invent.
}

/** What `ESC [ <params> <final>` means, parameters and all. */
function csiName(inner: string): string {
  if (inner === '') return '';
  if (inner.endsWith('~')) return CSI_TILDE[inner.slice(0, -1)] ?? '';
  if (inner === 'Z') return 'Shift+Tab';
  const final = inner.at(-1) ?? '';
  const base = CSI_LETTER[final] ?? '';
  if (base === '') return '';
  const fields = inner.slice(0, -1).split(';');
  const modifier = modifierOf(fields[1] ?? fields[0]);
  return modifier === '' ? base : `${modifier}+${base}`;
}

/** xterm's modifier field: 2 shift, 3 alt, 5 ctrl. Anything else is left alone. */
function modifierOf(field: string | undefined): string {
  switch (field) {
    case '2':
      return 'Shift';
    case '3':
      return 'Alt';
    case '5':
      return 'Ctrl';
    default:
      return '';
  }
}

/** A key event for the controller: a terminal only ever reports a press. */
export function toRemoteInput(key: TerminalKey, at: number): RemoteInput {
  return { code: key.code, kind: 'press', at, raw: key.raw };
}
