/**
 * One canonical name per key, because a key reaches the two hosts with
 * different spellings: the browser reports `ArrowUp` and `MediaPlayPause`, a
 * terminal reports bytes, and a hand-written map says whatever the person who
 * wrote it thought was obvious. The controller only ever sees the canonical
 * name, so one map works in both hosts.
 *
 * Canonical spellings follow the browser's `KeyboardEvent.code` (`KeyQ`,
 * `Digit1`, `ArrowUp`, `Enter`, `MediaPlayPause`, `F5`), because that is the
 * naming a person can read in a browser inspector while pairing a device.
 */
import type { RemoteLogLevel } from './types.js';

/** Directions that cancel each other: one bump cannot be both of them. */
const OPPOSITE: Readonly<Record<string, string>> = {
  ArrowUp: 'ArrowDown',
  ArrowDown: 'ArrowUp',
  ArrowLeft: 'ArrowRight',
  ArrowRight: 'ArrowLeft',
};

/** Aliases that fold onto a name the canonical rules below would not reach. */
const ALIAS: Readonly<Record<string, string>> = {
  escape: 'Escape',
  esc: 'Escape',
  return: 'Enter',
  enter: 'Enter',
  newline: 'Enter',
  cr: 'Enter',
  linefeed: 'Enter',
  lf: 'Enter',
  space: 'Space',
  spacebar: 'Space',
  tab: 'Tab',
  backtab: 'Backtab',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  ins: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  prior: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown',
  next: 'PageDown',
  menu: 'ContextMenu',
  capslock: 'CapsLock',
  numlock: 'NumLock',
  scrolllock: 'ScrollLock',
  printscreen: 'PrintScreen',
  mediaplaypause: 'MediaPlayPause',
  playpause: 'MediaPlayPause',
  play: 'MediaPlayPause',
  mediaplay: 'MediaPlayPause',
  mediapause: 'MediaPlayPause',
  mediastop: 'MediaStop',
  medianexttrack: 'MediaTrackNext',
  mediaprevioustrack: 'MediaTrackPrevious',
  volumemute: 'VolumeMute',
  mute: 'VolumeMute',
  volumedown: 'VolumeDown',
  volumeup: 'VolumeUp',
  browserback: 'BrowserBack',
  browserforward: 'BrowserForward',
  browserrefresh: 'BrowserRefresh',
  browserhome: 'BrowserHome',
  launchmail: 'LaunchMail',
  back: 'Back',
  cancel: 'Abort',
};

/**
 * The name a code is stored and looked up under.
 *
 * `arrow:up`, `arrow-up`, `ARROW_UP`, `up` and `ArrowUp` all mean the up
 * direction; `play-pause` and `MediaPlayPause` are the same media key; a bare
 * letter is a key, so `q` becomes `KeyQ`. A modifier prefix is kept, because
 * `Ctrl+KeyC` is a different press from `KeyC`.
 */
export function normalizeCode(raw: string): string {
  // A control byte never reaches the name rules below, and trimming it first
  // would delete it.
  if (raw !== '' && !isPrintable(raw)) return charToCode(raw);

  const value = raw.trim();
  if (value === '') return '';

  const plus = value.split('+');
  if (plus.length > 1) {
    const last = plus.at(-1) ?? '';
    const mods = plus
      .slice(0, -1)
      .map((m) => modifierName(m))
      .filter((m) => m !== '');
    const key = normalizeCode(last);
    if (key === '') return '';
    return mods.length > 0 ? `${[...new Set(mods)].join('+')}+${key}` : key;
  }

  // `arrow:up`, `arrow-up`, `arrow up`, `arrowup` → the same direction.
  const spaced = value.replace(/[\s_:-]+/g, ' ').trim();
  const compact = spaced.replace(/ /g, '').toLowerCase();

  const directional =
    /^(arrow|dir|direction|dpad|hat|stick) (up|down|left|right)$/.exec(
      spaced.toLowerCase(),
    );
  if (directional) return `Arrow${cap(directional[2] ?? '')}`;
  if (/^(up|down|left|right)$/.test(compact)) return `Arrow${cap(compact)}`;

  const aliased = ALIAS[compact];
  if (aliased) return aliased;

  const fn = /^f(?:unction)?(\d{1,2})$/.exec(compact);
  if (fn) return `F${fn[1]}`;

  if (/^[a-z]$/.test(compact)) return `Key${compact.toUpperCase()}`;
  if (/^\d$/.test(compact)) return `Digit${compact}`;

  // Already canonical, or a name this function does not know: keep it, so a
  // code the logger printed can be pasted into a map unchanged.
  return value;
}

/**
 * The code a *character* stands for, for a host that only receives characters
 * (a terminal hands over bytes, never key codes). Named the way the browser
 * would name the key that produced it, so one profile covers both hosts.
 */
export function charToCode(char: string): string {
  if (char.length === 0) return '';
  const code = char.charCodeAt(0);
  if (code === 0x09) return 'Tab';
  if (code === 0x0d || code === 0x0a) return 'Enter';
  if (code === 0x20) return 'Space';
  if (code === 0x7f || code === 0x08) return 'Backspace';
  if (code === 0x1b) return 'Escape';
  if (code < 0x20) return `Ctrl+Key${String.fromCharCode(code + 64)}`;
  return normalizeCode(char);
}

/** A character a keyboard produced, rather than a control byte. */
function isPrintable(value: string): boolean {
  const code = value.charCodeAt(0);
  return code > 0x1f && code !== 0x7f;
}

function modifierName(raw: string): string {
  const name = raw.trim().toLowerCase();
  if (name === 'ctrl' || name === 'control') return 'Ctrl';
  if (name === 'alt' || name === 'opt' || name === 'option' || name === 'meta')
    return 'Alt';
  if (name === 'shift') return 'Shift';
  if (
    name === 'cmd' ||
    name === 'command' ||
    name === 'win' ||
    name === 'super'
  )
    return 'Meta';
  return '';
}

function cap(value: string): string {
  return value === ''
    ? value
    : value[0]!.toUpperCase() + value.slice(1).toLowerCase();
}

/** Two directions that cannot both have been meant. */
export function areOpposite(a: string, b: string): boolean {
  return OPPOSITE[a] === b;
}

/**
 * A key a phone or laptop treats as a system media key. These are the codes a
 * terminal emulator usually swallows before stdin, and the ones a browser tab
 * only gets while it is focused, so a host names them separately.
 */
export function isMediaCode(code: string): boolean {
  return code.startsWith('Media') || code.startsWith('Volume');
}

/** Words for the codes a person sees on a ring rather than in a key list. */
const KEY_WORDS: Readonly<Record<string, string>> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  MediaPlayPause: 'Play/pause',
  MediaTrackNext: 'Track next',
  MediaTrackPrevious: 'Track previous',
  VolumeMute: 'Mute',
  VolumeUp: 'Louder',
  VolumeDown: 'Quieter',
  ContextMenu: 'Menu',
  PrintScreen: 'Print screen',
  PageUp: 'Page up',
  PageDown: 'Page down',
  Escape: 'Esc',
};

/**
 * What to call a code on a screen or in a log line: short, and in the words a
 * person reads off a ring. `keyName(normalizeCode(x))` is what the logger prints,
 * so the text a person copies out of the logger is a code the map accepts.
 */
export function keyName(code: string): string {
  const word = KEY_WORDS[code];
  if (word) return word;
  const keyed = /^(Key|Digit)([A-Z0-9])$/.exec(code);
  if (keyed) return keyed[2] ?? code;
  const plus = code.lastIndexOf('+');
  if (plus > 0)
    return `${code.slice(0, plus)}+${keyName(code.slice(plus + 1))}`;
  return code;
}

/**
 * A key in the words a person reads, with the code beside it when they differ.
 *
 * A friendly name alone is no use for writing a map line, and a bare code is no use for
 * knowing which button on your finger it was, so a key is shown both ways.
 */
export function keyLabel(code: string): string {
  const shown = keyName(code) || '(unnamed)';
  return code === '' || code === shown ? shown : `${shown} (${code})`;
}

/**
 * What a key logger may print, from quietest to loudest. Both hosts offer the
 * same three, because the pairing procedure is the same whatever is reading the
 * keys: turn `all` on, press every button, write down the codes it prints.
 */
export const REMOTE_LOG_LEVELS: readonly RemoteLogLevel[] = [
  'off',
  'press',
  'all',
];

/**
 * One line describing what a host received, for the key logger: the short name,
 * and what really arrived when it is not printable or was renamed.
 *
 * The raw text has control bytes turned into `ESC`, `\r` and `\x00` so the line
 * cannot move the cursor, ring the terminal, or cut the log line short.
 */
export function describeKeyEvent(input: {
  code: string;
  kind: 'press' | 'repeat' | 'release';
  raw?: string;
}): string {
  // The exact code is printed next to a friendly name, and on its own when the
  // bytes named no key at all — that is the case the logger exists for.
  const name = keyLabel(input.code);
  const raw =
    input.raw === undefined || input.raw === input.code
      ? ''
      : ` raw ${escapeRaw(input.raw)}`;
  return `${name} ${input.kind}${raw}`;
}

/** Control bytes spelled so they can be printed inside one log line. */
export function escapeRaw(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (char === '\x1b') out += 'ESC';
    else if (char === '\r') out += '\\r';
    else if (char === '\n') out += '\\n';
    else if (char === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f)
      out += `\\x${code.toString(16).padStart(2, '0')}`;
    else out += char;
  }
  return out === '' ? '(empty)' : out;
}

/** The name of the direction that cancels `code`, or undefined. */
export function oppositeOf(code: string): string | undefined {
  return OPPOSITE[code];
}
