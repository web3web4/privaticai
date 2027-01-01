/**
 * Ready-made mappings, and the rules for writing your own.
 *
 * A profile is a claim about a device, and `status` says how well it is backed:
 * `confirmed` for codes someone read out of the device itself, `assumed` for the
 * codes a Bluetooth HID keyboard remote ordinarily sends, chosen so the common
 * words are useful if the device is ordinary and harmless if it is not. The key
 * logger exists to turn an assumption into something a person has seen.
 *
 * Two things describe one device here, and only one of them is a person's to
 * change: `keys` is the mapping, and `pairs` is what one button does to the
 * keyboard. A map line can name a key and an action; it cannot know that this
 * device answers a press with one letter and its release with another.
 *
 * The custom map is parsed here rather than typed in a config file because the
 * pairing loop is "press a button, read what came out, write it down, try it" —
 * and that loop needs an error that names the line.
 */
import { isMediaCode, keyLabel, normalizeCode } from './codes.js';
import type {
  IgnoreReason,
  RemoteBinding,
  RemoteCapabilities,
  RemoteCommand,
  RemoteProfile,
  RemoteProfileId,
  RemoteWarning,
} from './types.js';

/** The profiles a person can choose, in the order they are offered. */
export const REMOTE_PROFILE_IDS = ['r1-keys', 'r1-stick', 'custom'] as const;

export function isRemoteProfileId(value: unknown): value is RemoteProfileId {
  return (
    typeof value === 'string' &&
    (REMOTE_PROFILE_IDS as readonly string[]).includes(value)
  );
}

/** Every action a key can be bound to, except `mode`, which needs a mode name. */
const ACTIONS = {
  'stop-or-describe': { action: 'stop-or-describe' },
  'stop-or-repeat': { action: 'stop-or-repeat' },
  'pause-or-resume': { action: 'pause-or-resume' },
  'start-or-pause': { action: 'start-or-pause' },
  describe: { action: 'describe' },
  stop: { action: 'stop' },
  'repeat-last': { action: 'repeat-last' },
  'speech-pause': { action: 'speech-pause' },
  'speech-resume': { action: 'speech-resume' },
  'listen-or-send': { action: 'listen-or-send' },
  listen: { action: 'listen' },
  send: { action: 'send' },
  'ask-aloud': { action: 'ask-aloud' },
  'listen-question': { action: 'listen-question' },
  status: { action: 'status' },
  mute: { action: 'mute' },
  run: { action: 'run' },
  pause: { action: 'pause' },
  'mode-next': { action: 'mode-next' },
  'mode-previous': { action: 'mode-previous' },
  quit: { action: 'quit' },
} as const satisfies Record<string, RemoteCommand>;

/** Action words for a map file and for an error message. */
export const REMOTE_ACTION_WORDS: readonly string[] = [
  ...Object.keys(ACTIONS),
  'mode <name>',
];

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/**
 * The R1 with its stick switched off (`M`+`D`), where every button is a key: a
 * press sends one letter and letting go sends a different one, so a button is the
 * pair and not the letter. Each pair below is written press-letter first, because
 * that is the letter the binding is written against; either letter opens the
 * control and the other one closes it.
 *
 * `G`+`O` is the microphone: one press opens it, the next ends the sentence and sends
 * it. The held press of `N`+`J` says the status.
 *
 * The groups are what a wearer remembers: the gear is about moving around, the top
 * surface about information, the front about the voice. See `docs/RING-MAP.md`.
 */
const R1_KEYS: RemoteProfile = {
  id: 'r1-keys',
  label: 'Ring R1 — keyboard mode',
  summary:
    'The ten buttons with the stick switched off (M+D). A press is one letter, its release another.',
  status: 'confirmed',
  directions: [],
  // One line per button, written in the order the ten pairs were read off the device.
  // Which half of a button a press sends is the device's choice, so the half that
  // carries the map line below is the one this file names, not the first of the pair.
  pairs: [
    ['KeyW', 'KeyE'],
    ['KeyO', 'KeyG'],
    ['KeyA', 'KeyQ'],
    ['KeyD', 'KeyC'],
    ['KeyX', 'KeyY'],
    ['KeyU', 'KeyF'],
    ['KeyH', 'KeyR'],
    ['KeyZ', 'KeyT'],
    ['KeyL', 'KeyV'],
    ['KeyJ', 'KeyN'],
  ],
  keys: {
    KeyE: { single: { action: 'mode', mode: 'hazard' } },
    KeyQ: { single: { action: 'mode', mode: 'person' } },
    KeyC: { single: { action: 'mode', mode: 'find' } },
    KeyY: { single: { action: 'mode', mode: 'guide' } },
    KeyF: { single: { action: 'mode', mode: 'read' } },
    KeyR: { single: { action: 'mode', mode: 'social' } },
    KeyT: { single: { action: 'ask-aloud' } },
    KeyV: {
      single: { action: 'pause-or-resume' },
      long: { action: 'stop-or-repeat' },
    },
    KeyN: {
      single: { action: 'start-or-pause' },
      long: { action: 'status' },
    },
    KeyG: { single: { action: 'listen-or-send' } },
  },
};

/**
 * The same ring in its default mode, where the stick is a joystick: four steps and
 * the stick press. Nobody has read these codes off the device, which is what
 * `assumed` means.
 */
const R1_STICK: RemoteProfile = {
  id: 'r1-stick',
  label: 'Ring R1 — joystick mode',
  summary:
    'Four stick steps and the stick press. The assumed codes are arrows plus Enter.',
  status: 'assumed',
  directions: ARROWS,
  pairs: [],
  keys: {
    Enter: { single: { action: 'stop-or-describe' } },
    ArrowUp: { single: { action: 'mode-next' } },
    ArrowDown: { single: { action: 'mode-previous' } },
    ArrowLeft: { single: { action: 'pause' } },
    ArrowRight: { single: { action: 'run' } },
  },
};

/** An empty mapping to start from; the map text below is what a person edits. */
const CUSTOM: RemoteProfile = {
  id: 'custom',
  label: 'Your own mapping',
  summary: 'Codes you read out of the key logger, one action per line.',
  status: 'assumed',
  directions: [],
  pairs: [],
  keys: {},
};

/** Everything a host can be pointed at. */
export const REMOTE_PROFILES: Record<RemoteProfileId, RemoteProfile> = {
  'r1-keys': R1_KEYS,
  'r1-stick': R1_STICK,
  custom: CUSTOM,
};

/**
 * A starter map, offered in the editor. The codes are the ones both hosts can
 * always receive, so a person who changes nothing gets a working emergency
 * button in the terminal and in the browser.
 */
export const REMOTE_MAP_STARTER = `# One key per line: <code> <action>. Press a button with the key
# logger on, read the code it printed, write it here.
#
# <code> is what the logger shows: Enter, ArrowUp, MediaPlayPause, KeyV, F5.
# A bare letter means that key, so q is the Q key. arrow:up is the up
# direction: those codes are confirmed in motion, never on touch.
# Write "hold" after an action to bind the held press of that key instead.
#
# Some buttons answer with two codes: one when pressed, another when released.
# Write "pair <code> <code>" once for such a button. It is one control: the code
# that arrives first opens it, the other closes it, and the gap between them is
# how long it was held. Bind either half, never both.
#
# Actions: ${REMOTE_ACTION_WORDS.join(', ')}.

Enter        stop-or-describe
Escape       stop
Home         repeat-last
KeyV         mute
arrow:up     mode-next
arrow:down   mode-previous
arrow:left   pause
arrow:right  run
`;

/** What the logger prints for a line that cannot be understood. */
export interface RemoteMapError {
  /** 1-based, so it matches the editor. */
  line: number;
  message: string;
}

export interface RemoteMap {
  keys: Record<string, RemoteBinding>;
  directions: string[];
  /** One entry per button that answers with two codes, written `[pressed, released]`. */
  pairs: [string, string][];
}

export interface RemoteMapResult extends RemoteMap {
  /** Nothing was accepted when this is not empty. */
  errors: RemoteMapError[];
}

/**
 * Parse a mapping: one `<code> <action> [name] [hold]` per line, `#` comments, and a
 * `pair <code> <code>` line for each button that answers with two codes.
 *
 * Nothing is half-applied: a line with a typo is reported with its number and
 * the whole map is refused, because a mapping that quietly loses its emergency
 * button is worse than no mapping. `modes` is the list of valid assist mode
 * names, passed in by the host so this package does not have to know what an
 * assist mode is.
 */
export function parseRemoteMap(
  text: string,
  options: { modes: readonly string[] },
): RemoteMapResult {
  const keys: Record<string, RemoteBinding> = {};
  const directions = new Set<string>();
  const pairs: [string, string][] = [];
  /** Each half of a paired button, pointing at its partner, for the duplicate check. */
  const paired = new Map<string, string>();
  const errors: RemoteMapError[] = [];
  /** code+intent -> line, so a duplicate can name the earlier one. */
  const seen = new Map<string, number>();

  text.split(/\r?\n/).forEach((rawLine, index) => {
    const line = index + 1;
    const withoutComment = rawLine.replace(/#.*$/, '').trim();
    if (withoutComment === '') return;

    const [codeText, actionWord, ...args] = withoutComment.split(/\s+/);

    // A `pair` line says one button answers with two codes. It binds nothing: what the
    // button does comes from a `<code> <action>` line, on either half of it.
    if ((codeText ?? '').toLowerCase() === 'pair') {
      const pressed = normalizeCode(actionWord ?? '');
      const released = normalizeCode(args[0] ?? '');
      const half = paired.has(pressed) ? pressed : released;
      const partner = paired.get(half) ?? '';
      if (pressed === '' || released === '' || args.length > 1) {
        errors.push({
          line,
          message: 'pair takes two keys: pair <code> <code>',
        });
      } else if (pressed === released) {
        errors.push({
          line,
          message: `${keyLabel(pressed)} cannot be paired with itself`,
        });
      } else if (partner !== '') {
        errors.push({
          line,
          message: `${keyLabel(half)} is already paired with ${keyLabel(partner)}`,
        });
      } else {
        paired.set(pressed, released);
        paired.set(released, pressed);
        pairs.push([pressed, released]);
      }
      return;
    }

    if (!actionWord) {
      errors.push({
        line,
        message: `"${codeText}" has no action (try: describe)`,
      });
      return;
    }
    if (actionWord.toLowerCase() === 'hold') {
      errors.push({
        line,
        message: 'hold goes after the action: <code> <action> hold',
      });
      return;
    }
    // A trailing `hold` says this line is the held press of that key.
    const hold = args.at(-1) === 'hold';
    const rest = hold ? args.slice(0, -1) : args;
    if (rest.length > 1) {
      errors.push({
        line,
        message: `too many parts: "${withoutComment}" is <code> <action>, plus a mode name for mode`,
      });
      return;
    }

    const code = normalizeCode(codeText!);
    if (code === '') {
      errors.push({
        line,
        message: `"${codeText}" is not a key code the logger can print`,
      });
      return;
    }

    const slot = hold ? `${code} hold` : code;
    const earlier = seen.get(slot);
    if (earlier !== undefined) {
      errors.push({
        line,
        message: `${slot} is already bound on line ${earlier}`,
      });
      return;
    }

    const command = commandFor(actionWord, rest[0], options.modes);
    if (!command.ok) {
      errors.push({ line, message: command.message });
      return;
    }

    seen.set(slot, line);
    const binding = keys[code] ?? {};
    keys[code] = hold
      ? { ...binding, long: command.command }
      : { ...binding, single: command.command };
    if (code.startsWith('Arrow')) directions.add(code);
  });

  return { keys, directions: [...directions], pairs, errors };
}

function commandFor(
  word: string,
  extra: string | undefined,
  modes: readonly string[],
): { ok: true; command: RemoteCommand } | { ok: false; message: string } {
  const name = word.trim().toLowerCase();
  if (name === 'mode') {
    if (!extra) {
      return {
        ok: false,
        message: `mode needs a mode name: ${modes.join(', ')}`,
      };
    }
    const mode = extra.trim().toLowerCase();
    if (!modes.includes(mode)) {
      return {
        ok: false,
        message: `no assist mode "${mode}". Choose: ${modes.join(', ')}`,
      };
    }
    return { ok: true, command: { action: 'mode', mode } };
  }
  const action = ACTIONS[name as keyof typeof ACTIONS];
  if (!action) {
    return {
      ok: false,
      message: `unknown action "${word}". Choose: ${REMOTE_ACTION_WORDS.join(', ')}`,
    };
  }
  if (extra) {
    return {
      ok: false,
      message: `"${word}" takes no extra text (mode <name> is the only one)`,
    };
  }
  return { ok: true, command: action };
}

/**
 * What a profile promises that this input surface cannot deliver, named at
 * startup so a dead button is explained once instead of discovered in the dark.
 *
 * A paired control is not such a promise: its held press is timed between the two
 * halves of one press, so it needs no key release, and a host that never sees one
 * can still honour it.
 */
export function profileWarnings(
  profile: RemoteProfile,
  capabilities: RemoteCapabilities,
): RemoteWarning[] {
  const warnings: RemoteWarning[] = [];
  const controls = remoteControls(profile);
  for (const control of controls) {
    if (!control.binding.long) continue;
    // A paired button measures its own hold between the two halves of one press, so a
    // surface with no key release can still tell the two actions apart.
    if (capabilities.release || control.codes.length > 1) continue;
    warnings.push({
      code: control.code,
      message: control.binding.single
        ? `${controlNames(control)}: a held press cannot be told from a short one here, so this button only does its short action.`
        : `${controlNames(control)}: bound to a held press, which this surface cannot see. Nothing is bound to it here.`,
    });
  }
  if (!capabilities.quit) {
    const quits = controls.filter(
      (control) =>
        control.binding.single?.action === 'quit' ||
        control.binding.long?.action === 'quit',
    );
    if (quits.length > 0) {
      warnings.push({
        code: quits[0]!.code,
        message: `${quits.map(controlNames).join(', ')}: this app cannot be closed from a ring here, so this button does nothing.`,
      });
    }
  }
  const needs = (
    actions: readonly RemoteCommand['action'][],
    available: boolean,
  ): void => {
    if (available) return;
    const listens = controls.filter(
      (control) =>
        (control.binding.single &&
          actions.includes(control.binding.single.action)) ||
        (control.binding.long && actions.includes(control.binding.long.action)),
    );
    if (listens.length > 0) {
      warnings.push({
        code: listens[0]!.code,
        message: `${listens.map(controlNames).join(', ')}: this app cannot open a microphone here, so this button does nothing.`,
      });
    }
  };
  needs(['listen', 'listen-or-send'], capabilities.mic);
  needs(['listen-question'], capabilities.spokenQuestion);
  needs(['send'], capabilities.mic || capabilities.spokenQuestion);
  if (!capabilities.mediaKeys) {
    const media = controls.filter((control) => control.codes.some(isMediaCode));
    if (media.length > 0) {
      warnings.push({
        code: media[0]!.code,
        message: `${media.map(controlNames).join(', ')}: a terminal only sees the bytes its emulator forwards, and media keys are usually not among them. The key logger shows what arrives.`,
      });
    }
  }
  return warnings;
}

/**
 * The profile a host should use: the shipped one, or the custom one built from
 * a parsed map. An id that is not a profile falls back to `custom` with no keys,
 * which the host reports rather than acting on.
 */
export function resolveRemoteProfile(
  id: RemoteProfileId,
  custom?: RemoteMap | undefined,
): RemoteProfile {
  if (id !== 'custom') return REMOTE_PROFILES[id];
  return {
    ...CUSTOM,
    status:
      custom && Object.keys(custom.keys).length > 0 ? 'confirmed' : 'assumed',
    keys: custom?.keys ?? {},
    directions: custom?.directions ?? [],
    pairs: custom?.pairs ?? [],
  };
}

/** How {@link IgnoreReason} reads to a person using the logger. */
const REASON_TEXT: Record<IgnoreReason, string> = {
  'no-binding': 'nothing bound to this key',
  'nothing-pending': 'nothing waiting for this release',
  repeat: 'an auto-repeat of a press already taken',
  jitter: 'a bump: two directions at once',
  diagonal: 'a diagonal: the first direction of the pair counted',
  'pair-incomplete':
    'half a press: its other half never came, so nothing was meant',
  'long-press-unavailable': 'a held press, which this surface cannot see',
  unsupported: 'not a key event this surface can name',
  'command-unavailable': 'this app cannot do that action here',
  disabled: 'the remote is off',
};

/**
 * What a command does, as a person reads it.
 *
 * Keyed by what a map may name, not by what the controller ends up asking for:
 * `stop-or-describe` is one button that means two things depending on whether the
 * app is talking, and a panel that lists a button has to name the button, not the
 * case. These are the same words the key log prints, in either host.
 */
const ACTION_WORDS: Record<RemoteCommand['action'], string> = {
  'stop-or-describe': 'stop the voice, or describe now',
  'stop-or-repeat': 'stop the voice, or say the last one again',
  'pause-or-resume': 'hold the voice, or describe now',
  'start-or-pause': 'start the camera, or pause it',
  describe: 'describe now',
  stop: 'stop the voice',
  'repeat-last': 'say the last sentence again',
  'speech-pause': 'hold the voice where it is',
  'speech-resume': 'continue the held voice',
  'listen-or-send': 'record a sentence, or send what was heard',
  listen: 'record a sentence',
  send: 'send what was heard',
  'ask-aloud': 'ask a question',
  'listen-question': 'record a question',
  status: 'say the status',
  mute: 'voice on or off',
  run: 'start',
  pause: 'pause',
  'mode-next': 'next mode',
  'mode-previous': 'previous mode',
  mode: 'switch mode',
  quit: 'quit',
};

/** One command, in the words both hosts show: `stop the voice`, `mode read`. */
export function describeCommand(command: RemoteCommand): string {
  return command.action === 'mode'
    ? `mode ${command.mode}`
    : ACTION_WORDS[command.action];
}

export function describeIgnore(reason: IgnoreReason): string {
  return REASON_TEXT[reason];
}

/**
 * The text of one map line, or `null` when the code names nothing. The starter map
 * lines its actions up in a column, so a map the page wrote and a map a person
 * wrote are the same shape.
 */
/** The text of one `pair` line, aligned the way an action line is. */
function pairLine(first: string, second: string): string {
  return `pair ${first.padEnd(13)}${second}`;
}

function mapLine(
  code: string,
  command: RemoteCommand,
  hold: boolean,
): string | null {
  const key = normalizeCode(code);
  if (key === '') return null;
  const action =
    command.action === 'mode' ? `mode ${command.mode}` : command.action;
  const gap = key.length >= 13 ? '  ' : ' '.repeat(13 - key.length);
  return `${key}${gap}${action}${hold ? ' hold' : ''}`;
}

/**
 * Binds one key in a map and returns the whole map — the writer for a setup that
 * binds a button by pressing it instead of reading its name out of a log.
 *
 * A line that already binds that key and that press is replaced, whatever its
 * capitalisation, so pressing twice changes a binding instead of doubling it.
 * Every other line keeps its place, comments included: a map is also a note about
 * a device. A code that names a direction comes back as `ArrowUp …`, which the
 * parser also registers as a direction, so a mapped direction keeps the rules that
 * stop a brush of a ring from becoming a command.
 *
 * @returns the new map, or `null` when `code` names nothing at all — a caller that
 * heard no key leaves the map alone.
 */
export function writeRemoteMapLine(
  map: string,
  code: string,
  command: RemoteCommand,
  hold = false,
): string | null {
  const line = mapLine(code, command, hold);
  if (line === null) return null;
  return `${removeRemoteMapLine(map, code, hold)}${line}\n`;
}

/**
 * Unbinds one key — the short press, or the held one when `hold` is set — and
 * keeps every other line in order. A map left with no binding comes back as `''`,
 * which the parser reads as the built-in map: the same thing a person gets when
 * they clear the box themselves.
 */
/**
 * Add or replace the line that says two codes are one button.
 *
 * A map learned by pressing buttons needs this: the press answered with a second
 * letter, so the two halves have to stay one control. Re-pairing the same two codes
 * rewrites the same line instead of adding one, and a code already paired with a
 * third comes back as `null` — one half cannot belong to two buttons, and a caller
 * that hears `null` leaves the map alone instead of corrupting it.
 */
export function writeRemotePair(
  map: string,
  first: string,
  second: string,
): string | null {
  const a = normalizeCode(first);
  const b = normalizeCode(second);
  if (a === '' || b === '' || a === b) return null;
  const kept: string[] = [];
  for (const text of map.split(/\r?\n/)) {
    const parts = text.replace(/#.*$/, '').trim().split(/\s+/);
    if ((parts[0] ?? '').toLowerCase() !== 'pair') {
      kept.push(text);
      continue;
    }
    const [x, y] = [
      normalizeCode(parts[1] ?? ''),
      normalizeCode(parts[2] ?? ''),
    ];
    if (x === '' && y === '') continue;
    if ((x === a || x === b || y === a || y === b) && !(x === a && y === b))
      return null;
    if (x === a && y === b) continue;
    kept.push(text);
  }
  const body = trimMap(kept.join('\n'));
  return `${body}${body ? '\n' : ''}${pairLine(a, b)}\n`;
}

/**
 * Unbinds one key — the short press, or the held one when `hold` is set — and
 * keeps every other line in order. A map left with no binding comes back as `''`,
 * which the parser reads as the built-in map: the same thing a person gets when
 * they clear the box themselves.
 */
export function removeRemoteMapLine(
  map: string,
  code: string,
  hold = false,
): string {
  const key = normalizeCode(code);
  if (key === '') return trimMap(map);
  return trimMap(
    map
      .split(/\r?\n/)
      .filter((line) => {
        const parts = line.replace(/#.*$/, '').trim().split(/\s+/);
        if (parts.length < 2 || parts[0] === '') return true;
        return (
          normalizeCode(parts[0]!) !== key || (parts.at(-1) === 'hold') !== hold
        );
      })
      .join('\n'),
  );
}

/**
 * Whether a code belongs to the ring rather than to the host's own shortcuts.
 *
 * Three kinds: a bound button, a direction, and either half of a paired button.
 * The third is what makes this a package rule instead of a host one — the release
 * half of one control is often a letter the page or the terminal also uses as a
 * shortcut, so the ring has to own the letter for the whole moment it is a ring
 * button, and a host that guessed from `keys` alone would run its own shortcut and
 * the ring's action off one press.
 */
/**
 * Every code this profile takes from the host: the ones with something bound, the
 * joystick directions, and both halves of every paired button.
 *
 * A pair is claimed whole, including a button nothing is bound to: its letters are
 * the ring's either way, and a page that kept them would run one of its own
 * shortcuts under a press meant for the ring.
 */
export function claimedCodes(profile: RemoteProfile): string[] {
  const codes = new Set<string>();
  for (const code of Object.keys(profile.keys)) codes.add(code);
  for (const code of profile.directions) codes.add(code);
  for (const [first, second] of profile.pairs) {
    if (first) codes.add(first);
    if (second) codes.add(second);
  }
  return [...codes];
}

export function isRemoteCode(profile: RemoteProfile, code: string): boolean {
  return claimedCodes(profile).includes(normalizeCode(code));
}

/** How one control is written in a sentence: `V + L`, or `Enter`. */
function controlNames(control: RemoteControl): string {
  return control.codes.map(keyLabel).join(' + ');
}

/** A mapping in any of its forms: shipped profile, parsed map, or hand-made object. */
export type RemoteMapLike = Pick<RemoteProfile, 'keys' | 'pairs'>;

/** One thing a press does, named by the codes that make it. */
export interface RemoteControl {
  /** The code the map line is written against. */
  code: string;
  /** Every code of one press: one for an ordinary button, two for a paired one. */
  codes: string[];
  binding: RemoteBinding;
}

/**
 * What a map means, one entry per control, a paired button appearing once with both
 * of its letters. A pair with nothing bound is not a control: the letters are still
 * the ring's, but a press of them does nothing.
 *
 * This is what a host shows a person, and it is why a map line may sit on either half
 * of a paired button: the device sends the two letters in an order nobody outside the
 * device knows, so requiring one of them would silently break a map that reads fine.
 */
export function remoteControls(map: RemoteMapLike): RemoteControl[] {
  const controls: RemoteControl[] = [];
  const paired = new Set<string>();
  for (const [first, second] of map.pairs) {
    const a = normalizeCode(first);
    const b = normalizeCode(second);
    if (a === '' || b === '' || a === b || paired.has(a) || paired.has(b))
      continue;
    const binding = map.keys[a] ?? map.keys[b];
    if (!binding) continue;
    paired.add(a);
    paired.add(b);
    controls.push({ code: map.keys[a] ? a : b, codes: [a, b], binding });
  }
  for (const [code, binding] of Object.entries(map.keys)) {
    if (paired.has(code)) continue;
    controls.push({ code, codes: [code], binding });
  }
  return controls;
}

/**
 * The map text that would build this profile: one line per button, a held press on
 * its own line after the short one.
 *
 * A mapping can only be changed by someone who can see it as text, and the maps that
 * ship in this package are not text anywhere a page can read. Without this, a page
 * holding a shipped map has nothing to add a button to, and naming one button would
 * quietly drop the ones that were not named again. Parsing the result back gives the
 * same buttons, which is what makes it safe to write into.
 */
export function renderRemoteMap(profile: RemoteProfile): string {
  const lines: string[] = [];
  for (const [first, second] of profile.pairs) {
    const pressed = normalizeCode(first);
    const released = normalizeCode(second);
    if (pressed === '' || released === '' || pressed === released) continue;
    lines.push(pairLine(pressed, released));
  }
  for (const [raw, binding] of Object.entries(profile.keys)) {
    const held = binding.long ? mapLine(raw, binding.long, true) : null;
    const single = binding.single ? mapLine(raw, binding.single, false) : null;
    if (single) lines.push(single);
    if (held) lines.push(held);
  }
  return trimMap(lines.join('\n'));
}

/** A map with no blank line at either end, ending in exactly one newline. */
function trimMap(map: string): string {
  if (map === '') return '';
  const lines = map.split(/\r?\n/).map((line) => line.replace(/\s+$/, ''));
  while (lines.length > 0 && (lines[lines.length - 1] ?? '') === '')
    lines.pop();
  while (lines.length > 0 && (lines[0] ?? '') === '') lines.shift();
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}
