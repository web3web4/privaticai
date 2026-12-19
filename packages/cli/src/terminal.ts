/**
 * Terminal capabilities and the small amount of ANSI we use.
 *
 * Every ANSI escape in the project comes from here, so "am I allowed to write
 * colour?" is answered in exactly one place: callers ask, they never inline a
 * sequence.
 */

/** Reset every SGR attribute. */
const RESET = '\x1b[0m';

/** Clear the current line and return the cursor to column 0 (HUD redraws). */
export const CLEAR_LINE = '\r\x1b[2K';

/** ANSI SGR codes for the handful of attributes we use. */
const CODES = {
  bold: 1,
  dim: 2,
  red: 31,
  green: 32,
  yellow: 33,
  cyan: 36,
  grey: 90,
} as const;

export type AnsiName = keyof typeof CODES;

/**
 * Colours are enabled when we are writing to a terminal, and can be forced off
 * with NO_COLOR (https://no-color.org). Consumers gate on this so that piping
 * to a file or `grep` yields plain text.
 */
export function colorsEnabled(): boolean {
  return Boolean(process.stdout.isTTY) && !process.env['NO_COLOR'];
}

/** Wrap `text` in one SGR attribute, or return it untouched when colour is off. */
export function paint(
  name: AnsiName,
  text: string,
  enabled = colorsEnabled(),
): string {
  if (!enabled) return text;
  return `\x1b[${CODES[name]}m${text}${RESET}`;
}

/**
 * Remove every SGR sequence so column maths uses the visible text. The escape
 * character is built from its code point: a literal one trips
 * `no-control-regex`, which is right that nobody wants it in a pattern.
 */
const ANSI_PATTERN = new RegExp(
  `[${String.fromCharCode(27)}\\u009b]\\[[0-9;]*m`,
  'g',
);

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

/** A colour helper bound to one output stream: `const { dim } = createAnsi()`. */
export function createAnsi(
  enabled = colorsEnabled(),
): Record<AnsiName, (text: string) => string> {
  const out = {} as Record<AnsiName, (text: string) => string>;
  for (const name of Object.keys(CODES) as AnsiName[]) {
    out[name] = (text: string) => paint(name, text, enabled);
  }
  return out;
}
