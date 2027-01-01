/**
 * Who answers a key: the focused control, the browser, the ring, or the page.
 *
 * The page has keyboard shortcuts and the ring has button presses, and both
 * arrive as `keydown` on the same window. A keyboard user must still be able to
 * leave a focused button with `Tab`, press it with `Space`, and drive a `<select>`
 * with the arrows; a person wearing a ring must be able to stop the voice from
 * anywhere, including with the cursor in the question box.
 *
 * This module holds that one decision so the page handler and the ring handler
 * cannot disagree. It is deliberately free of DOM types: it takes the facts out
 * of an event, which keeps the rules testable without a browser.
 */
import type { RemoteInput } from '@web3web4/privatic-remote';

/** The part of an element the decision needs, so a test can pass an object. */
export interface ElementFacts {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
}

/** Everything about one key event that changes the answer. */
export interface KeyFacts {
  /** Normalised code the profile is written against: `Enter`, `ArrowUp`, `KeyV`. */
  code: string;
  /** What the browser called the key: `Enter`, `a`, ` `. Printed by the logger. */
  key: string;
  /** A held key repeating because the OS says so, not because it was pressed. */
  repeat: boolean;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** Focus sits somewhere the user is typing. */
  inTextField: boolean;
  /** Focus sits on a control a keyboard user navigates to and activates. */
  onControl: boolean;
}

/** The four answers to "who gets this key". */
export type KeyOwner =
  /** A focused field or control needs it: typing, tabbing, activating, scrolling. */
  'control' | 'browser' | 'remote' | 'page';

/** A keyboard event, narrowed to the shape this module reads. */
export interface KeyboardLike {
  code: string;
  key: string;
  repeat: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /**
   * The focused element, read for the three facts in {@link ElementFacts}. Typed
   * loosely so a real `KeyboardEvent` can be handed in as it is; a test can hand
   * in a plain object.
   */
  target: unknown;
}

/** `event.code` is empty for keys a browser reports by name only. */
const CODE_BY_KEY: Record<string, string> = {
  ' ': 'Space',
  Spacebar: 'Space',
  Esc: 'Escape',
  Del: 'Delete',
  Cr: 'Enter',
  MediaPlayPause: 'MediaPlayPause',
  MediaTrackNext: 'MediaTrackNext',
  MediaTrackPrevious: 'MediaTrackPrevious',
  AudioVolumeMute: 'VolumeMute',
  VolumeMute: 'VolumeMute',
  BrowserHome: 'Home',
};

/** The arrow keys, which `event.code` spells `Up`, `Down`, `Left`, `Right`. */
const ARROW_CODE_BY_KEY: Record<string, string> = {
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
};

/**
 * Keys a keyboard user needs on a focused control: to leave it, activate it, or
 * move inside it. Never claimed by the ring while something is focused.
 */
const CONTROL_KEYS: readonly string[] = [
  'Tab',
  'Space',
  'Enter',
  'ArrowUp',
  'ArrowDown',
];

/** Inputs the user types into. The rest (checkbox, range, button) are controls. */
const TEXT_INPUT_TYPES: readonly string[] = [
  '',
  'text',
  'search',
  'tel',
  'url',
  'email',
  'password',
  'number',
  'date',
  'time',
  'week',
  'month',
  'datetime-local',
];

const CONTROL_TAG_NAMES: readonly string[] = [
  'BUTTON',
  'SUMMARY',
  'SELECT',
  'INPUT',
  'TEXTAREA',
  'A',
  'OPTION',
];

/** The code a key event carries, in the spelling a button map uses. */
export function keyCode(event: KeyboardLike): string {
  // A map names a letter by what is typed, as a terminal reads it. `event.code`
  // names the key's position, so a German layout would swap `y` and `z`.
  if (/^[a-z]$/i.test(event.key)) return `Key${event.key.toUpperCase()}`;
  const code = event.code.trim();
  if (code && code !== 'Unidentified') {
    const arrow = ARROW_CODE_BY_KEY[event.key];
    if (arrow) return arrow;
    if (code === 'Space') return 'Space';
    return code;
  }
  const named = CODE_BY_KEY[event.key];
  if (named) return named;
  const arrow = ARROW_CODE_BY_KEY[event.key];
  if (arrow) return arrow;
  const one = [...event.key];
  if (one.length === 1) {
    const ch = one[0] ?? '';
    if (/^[a-z]$/i.test(ch)) return `Key${ch.toUpperCase()}`;
    if (/^[0-9]$/.test(ch)) return `Digit${ch}`;
    return ch;
  }
  return event.key;
}

/** Whether focus sits in something the user types into. */
export function isInTextField(target: ElementFacts | null): boolean {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT')
    return TEXT_INPUT_TYPES.includes((target.type ?? 'text').toLowerCase());
  return false;
}

/** Whether focus sits on a control that keyboard users tab between. */
export function isOnControl(target: ElementFacts | null): boolean {
  if (!target) return false;
  return CONTROL_TAG_NAMES.includes((target.tagName ?? '').toUpperCase());
}

/**
 * The element behind an event's target, shaped for the rules above.
 *
 * A browser reports `EventTarget`, which knows nothing about tags; what is ever
 * needed is the three facts, and reading them off whatever object is there is
 * both what a DOM event gives and what a test hands in.
 */
function elementFacts(target: unknown): ElementFacts | null {
  if (!target || typeof target !== 'object') return null;
  return target as ElementFacts;
}

/** The facts the ownership rules read, taken from a keyboard event. */
export function keyFacts(event: KeyboardLike): KeyFacts {
  const target = elementFacts(event.target);
  return {
    code: keyCode(event),
    key: event.key,
    repeat: event.repeat,
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    inTextField: isInTextField(target),
    onControl: isOnControl(target),
  };
}

/**
 * Who answers one key.
 *
 * `bound` is the set of codes the ring's profile maps; empty when no ring is in
 * use, which leaves every key to the page and the browser exactly as before.
 *
 * The order is the policy, so it is written in one place:
 *
 * 1. A key with Cmd, Ctrl or Alt belongs to the browser. A ring that could
 *    reach those would take the user's own shortcuts.
 * 2. `Escape` stops the voice from anywhere, including from inside the question
 *    box, because it is the key pressed when something has gone wrong.
 * 3. A field the user types in keeps every key: letters, `Space`, and `Enter`
 *    to submit.
 * 4. On a focused control, `Tab`, `Space`, `Enter` and the arrows belong to that
 *    control, so a keyboard user can still use this page without a ring.
 * 5. A code the ring maps goes to the ring.
 * 6. Everything else stays with the page's shortcuts.
 */
export function keyOwner(facts: KeyFacts, bound: readonly string[]): KeyOwner {
  if (facts.meta || facts.ctrl || facts.alt) return 'browser';
  if (facts.code === 'Escape' && bound.includes('Escape')) return 'remote';
  if (facts.inTextField) return 'control';
  if (belongsToControl(facts)) return 'control';
  if (bound.includes(facts.code)) return 'remote';
  return 'page';
}

/**
 * Whether the focused control owns this key: `Tab` to leave it, `Space`, `Enter`
 * and the arrows to work it.
 *
 * The ring asks this (rule 4 above) and so must the page's own shortcuts, or a
 * keyboard user reaches a button and finds `Space` does something else.
 */
export function belongsToControl(facts: KeyFacts): boolean {
  return facts.onControl && CONTROL_KEYS.includes(facts.code);
}

/**
 * A key event for the controller. A held key repeating because the operating
 * system says so is labelled as such: on a host that also sees release, that
 * label is what keeps one long hold from becoming ten presses.
 */
export function toRemoteInput(facts: KeyFacts, at: number): RemoteInput {
  return {
    code: facts.code,
    kind: facts.repeat ? 'repeat' : 'press',
    at,
    raw: facts.key,
  };
}

/** The release of a press the page already fed. */
export function toRemoteRelease(facts: KeyFacts, at: number): RemoteInput {
  return { code: facts.code, kind: 'release', at, raw: facts.key };
}

/**
 * Letters the page uses to switch mode that a ring map also binds. Printed at
 * startup: pressing that ring button will shadow that keyboard key, and a person
 * who did not mean that should be told rather than left to notice.
 */
export function shadowedKeys(
  keys: Readonly<Record<string, string>>,
  modeLetters: Readonly<Record<string, string>>,
): string[] {
  const byCode = new Map(
    Object.entries(keys).map(([code, action]) => [code, action]),
  );
  const found: string[] = [];
  for (const [letter, mode] of Object.entries(modeLetters)) {
    const code = keyCode({
      code: '',
      key: letter,
      repeat: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      target: null,
    });
    const action = byCode.get(code);
    if (action) found.push(`${code} (${action}) shadows ${letter} — ${mode}`);
  }
  return found;
}
