/**
 * The mapping rules: what a map file may say, and what a host is told when it
 * asks for something its input surface cannot deliver.
 */
import { describe, expect, it } from 'vitest';
import {
  describeCommand,
  describeIgnore,
  claimedCodes,
  isRemoteCode,
  isRemoteProfileId,
  parseRemoteMap,
  profileWarnings,
  REMOTE_MAP_STARTER,
  REMOTE_PROFILES,
  REMOTE_PROFILE_IDS,
  removeRemoteMapLine,
  remoteControls,
  renderRemoteMap,
  resolveRemoteProfile,
  writeRemoteMapLine,
  writeRemotePair,
} from '../src/profiles.js';
import { normalizeCode } from '../src/codes.js';
import type { RemoteCommand } from '../src/types.js';

const MODES = ['guide', 'read', 'find', 'person', 'social', 'hazard', 'ask'];
const TERMINAL = {
  release: false,
  mediaKeys: false,
  quit: true,
  speechPause: true,
  mic: false,
  spokenQuestion: false,
} as const;
const BROWSER = {
  release: true,
  mediaKeys: true,
  quit: true,
  speechPause: true,
  mic: true,
  spokenQuestion: true,
} as const;
const KEYS = REMOTE_PROFILES['r1-keys'];
const STICK = REMOTE_PROFILES['r1-stick'];

function errorsOf(text: string) {
  return parseRemoteMap(text, { modes: MODES }).errors;
}

/** A device written as a map instead of shipped as a profile, for the warning rules. */
function device(text: string) {
  const parsed = parseRemoteMap(text, { modes: MODES });
  expect(parsed.errors).toEqual([]);
  return {
    ...REMOTE_PROFILES.custom,
    directions: parsed.directions,
    keys: parsed.keys,
    pairs: parsed.pairs,
  };
}

describe('the shipped profiles', () => {
  it('are the two modes of one ring plus a map of your own, and every label is filled in', () => {
    expect(REMOTE_PROFILE_IDS).toEqual(['r1-keys', 'r1-stick', 'custom']);
    expect(isRemoteProfileId('r1-keys')).toBe(true);
    expect(isRemoteProfileId('r1')).toBe(false);
    expect(isRemoteProfileId('s22')).toBe(false);
    expect(isRemoteProfileId('shiny-new-ring')).toBe(false);
    for (const id of REMOTE_PROFILE_IDS) {
      expect(REMOTE_PROFILES[id].label.length).toBeGreaterThan(0);
      expect(REMOTE_PROFILES[id].summary.length).toBeGreaterThan(0);
    }
  });

  it('claims only the keyboard mode is confirmed, because only it has been read off a device', () => {
    expect(KEYS.status).toBe('confirmed');
    expect(STICK.status).toBe('assumed');
    expect(REMOTE_PROFILES.custom.status).toBe('assumed');
  });

  it('shows a person one line per button, paired buttons named by both letters', () => {
    const controls = remoteControls(KEYS);
    expect(controls).toHaveLength(10);
    expect(controls.every((control) => control.codes.length === 2)).toBe(true);
    const voice = controls.find((control) => control.codes.includes('KeyV'));
    expect(voice?.codes).toEqual(['KeyL', 'KeyV']);
    expect(voice?.code).toBe('KeyV');
    // The microphone is written on the second letter the device sends, and the panel
    // still names it by both, because a person reads the ring in letters.
    const mic = controls.find((control) => control.codes.includes('KeyG'));
    expect(mic?.codes).toEqual(['KeyO', 'KeyG']);
    expect(mic?.binding.single?.action).toBe('listen-or-send');
    // The stick profile has no paired buttons at all, so every control is one key.
    expect(remoteControls(STICK)).toHaveLength(5);
    expect(
      remoteControls(STICK).every((control) => control.codes.length === 1),
    ).toBe(true);
  });

  it('binds the joystick directions as directions, so a bump is never a command', () => {
    for (const code of STICK.directions) {
      expect(Object.hasOwn(STICK.keys, code)).toBe(true);
    }
    expect(STICK.directions).toContain('ArrowUp');
    // A keyboard mode has no stick to bump.
    expect(KEYS.directions).toEqual([]);
  });

  it('pairs each keyboard-mode button with the letter its release sends', () => {
    expect(KEYS.pairs.length).toBe(10);
    const seen = new Set<string>();
    for (const [first, second] of KEYS.pairs) {
      // One letter cannot be half of two buttons.
      expect(seen.has(first)).toBe(false);
      expect(seen.has(second)).toBe(false);
      expect(first).not.toBe(second);
      seen.add(first);
      seen.add(second);
      // A button is one control, so exactly one of its two letters carries the line.
      const written = [first, second].filter((code) =>
        Object.hasOwn(KEYS.keys, code),
      );
      expect(written).toHaveLength(1);
    }
    // Every half of every pair is the ring's, so a press cannot also run one of the
    // page's own letter shortcuts. `a` and `h` are both mode keys on the page.
    expect(isRemoteCode(KEYS, 'KeyA')).toBe(true);
    expect(isRemoteCode(KEYS, 'KeyH')).toBe(true);
    expect(isRemoteCode(KEYS, 'KeyG')).toBe(true);
    expect(isRemoteCode(KEYS, 'KeyP')).toBe(false);
    expect(isRemoteCode(STICK, 'ArrowUp')).toBe(true);
    expect(isRemoteCode(KEYS, '')).toBe(false);
    // The same answer as the list a host asks for at startup: twenty letters, and no
    // letter twice.
    expect(claimedCodes(KEYS).sort()).toEqual(
      [...new Set(KEYS.pairs.flat())].sort(),
    );
  });

  it('give a custom map its own identity, and call it confirmed once it has keys', () => {
    const empty = resolveRemoteProfile('custom');
    expect(empty.keys).toEqual({});
    expect(empty.status).toBe('assumed');

    const parsed = parseRemoteMap('Enter describe', { modes: MODES });
    const filled = resolveRemoteProfile('custom', parsed);
    expect(filled.status).toBe('confirmed');
    expect(Object.keys(filled.keys)).toEqual(['Enter']);
  });
});

describe('parseRemoteMap', () => {
  it('reads the starter map with no errors', () => {
    const map = parseRemoteMap(REMOTE_MAP_STARTER, { modes: MODES });
    expect(map.errors).toEqual([]);
    expect(map.keys['Enter']?.single).toEqual({ action: 'stop-or-describe' });
    expect(map.keys['ArrowUp']?.single).toEqual({ action: 'mode-next' });
    expect(map.directions.sort()).toEqual([
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
    ]);
  });

  it('ignores comments and blank lines', () => {
    const map = parseRemoteMap(
      '\n# comment\n\n   \nEnter describe # trailing\n',
      { modes: MODES },
    );
    expect(map.errors).toEqual([]);
    expect(Object.keys(map.keys)).toEqual(['Enter']);
  });

  it('binds a held press alongside a short one', () => {
    const map = parseRemoteMap('KeyC describe\nKeyC quit hold', {
      modes: MODES,
    });
    expect(map.errors).toEqual([]);
    expect(map.keys['KeyC']).toEqual({
      single: { action: 'describe' },
      long: { action: 'quit' },
    });
  });

  it('names a mode action with a mode that exists', () => {
    const map = parseRemoteMap('KeyP mode person', { modes: MODES });
    expect(map.errors).toEqual([]);
    expect(map.keys['KeyP']?.single).toEqual({
      action: 'mode',
      mode: 'person',
    });
  });

  it('refuses an unknown action, a missing action, and a line with too much on it', () => {
    expect(errorsOf('Enter teleport')[0]!.message).toContain(
      'unknown action "teleport"',
    );
    expect(errorsOf('Enter describe extra')[0]!.message).toContain(
      'takes no extra text',
    );
    expect(errorsOf('Enter mode person extra')[0]!.message).toContain(
      'too many parts',
    );
    expect(errorsOf('Enter')[0]!.message).toContain('has no action');
  });

  it('refuses a mode that is not an assist mode', () => {
    expect(errorsOf('KeyP mode cooking')[0]!.message).toContain(
      'no assist mode "cooking"',
    );
    expect(errorsOf('KeyP mode')[0]!.message).toContain(
      'mode needs a mode name',
    );
  });

  it('refuses a code that cannot be a key', () => {
    expect(errorsOf('+ describe')[0]!.message).toContain('not a key code');
    expect(errorsOf('# describe')[0]).toBeUndefined();
  });

  it('says where hold belongs', () => {
    expect(errorsOf('Enter hold')[0]!.message).toContain(
      'hold goes after the action',
    );
  });

  it('refuses to bind one key and intent twice, and names the line that got there first', () => {
    const errors = errorsOf('Enter describe\nEscape stop\nEnter stop');
    expect(errors).toHaveLength(1);
    expect(errors[0]!.line).toBe(3);
    expect(errors[0]!.message).toContain('already bound on line 1');
  });

  it('reports the line number an editor shows, not the index it counts from', () => {
    const errors = errorsOf('# header\n# header\n\nEnter no-such-action');
    expect(errors[0]!.line).toBe(4);
  });

  it('keeps a modifier as its own key', () => {
    const map = parseRemoteMap('Ctrl+KeyC quit', { modes: MODES });
    expect(map.errors).toEqual([]);
    expect(map.keys['Ctrl+KeyC']?.single).toEqual({ action: 'quit' });
  });
});

it('parses the pair lines a person writes for a device of their own', () => {
  const map = parseRemoteMap('pair Key1 Key2\nKey2  describe', {
    modes: MODES,
  });
  expect(map.errors).toEqual([]);
  expect(map.pairs).toEqual([['Key1', 'Key2']]);
  // One control, named by both halves, bound through the half that carries the line.
  expect(remoteControls(map).map((control) => control.codes)).toEqual([
    ['Key1', 'Key2'],
  ]);
});

it('refuses a pair line that cannot describe one button', () => {
  expect(errorsOf('pair Key1')[0]!.message).toContain('two keys');
  expect(errorsOf('pair Key1 Key2 Key3')[0]!.message).toContain('two keys');
  expect(errorsOf('pair Key1 Key1')[0]!.message).toContain('itself');
  // The message names the buttons as the logger shows them, not by their codes.
  expect(errorsOf('pair Key1 Key2\npair Key2 Key3')[0]!.message).toContain(
    '2 (Key2) is already paired with 1 (Key1)',
  );
  expect(errorsOf('pair Key1 Key2\npair Key1 Key2')[0]!.message).toContain(
    '1 (Key1) is already paired with 2 (Key2)',
  );
  // Refused means refused: nothing at all comes of a map with a bad line.
  expect(errorsOf('pair Key1 Key2\nKey2  describe').length).toBe(0);
});

describe('profileWarnings', () => {
  it('says nothing when the surface can deliver everything the profile asks for', () => {
    expect(profileWarnings(STICK, BROWSER)).toEqual([]);
  });

  it('says nothing about a paired button on a host with no key release', () => {
    // The pair times its own hold between the two halves of one press, so a terminal
    // that never sees a release can still honour it. The microphone is the one thing
    // the terminal cannot do, and it is named apart from the held presses.
    const warnings = profileWarnings(KEYS, { ...TERMINAL, mic: true });
    expect(warnings).toEqual([]);
  });

  it('names a microphone a terminal cannot open', () => {
    // The shipped map keeps the microphone button, and the terminal has no way to
    // record, so the person is told once at startup rather than pressing it in the dark.
    const warnings = profileWarnings(KEYS, TERMINAL);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.code).toBe('KeyG');
    expect(warnings[0]!.message).toContain('microphone');
    expect(profileWarnings(KEYS, BROWSER)).toEqual([]);
  });

  it('names a long press a terminal cannot see', () => {
    const warnings = profileWarnings(
      device('KeyC      describe\nKeyC      quit hold'),
      TERMINAL,
    );
    expect(warnings.map((w) => w.code)).toContain('KeyC');
    expect(warnings.find((w) => w.code === 'KeyC')!.message).toContain(
      'held press',
    );
  });

  it('says what a command does, in the words both hosts print', () => {
    expect(describeCommand({ action: 'stop' })).toBe('stop the voice');
    expect(describeCommand({ action: 'pause-or-resume' })).toBe(
      'hold the voice, or describe now',
    );
    expect(describeCommand({ action: 'start-or-pause' })).toBe(
      'start the camera, or pause it',
    );
    expect(describeCommand({ action: 'speech-pause' })).toBe(
      'hold the voice where it is',
    );
    expect(describeCommand({ action: 'mute' })).toBe('voice on or off');
    expect(describeCommand({ action: 'mode', mode: 'read' })).toBe('mode read');
    // The map names one button that means two things; the panel names the button.
    expect(describeCommand({ action: 'stop-or-describe' })).toBe(
      'stop the voice, or describe now',
    );
  });

  it('names the button that cannot quit on a surface that cannot close itself', () => {
    const page = {
      release: true,
      mediaKeys: true,
      quit: false,
      speechPause: true,
      mic: true,
      spokenQuestion: true,
    } as const;
    const button = device('KeyC      describe\nKeyC      quit hold');
    const warning = profileWarnings(button, page).find(
      (w) => w.code === 'KeyC',
    );
    expect(warning?.message).toContain('cannot be closed');
    // A terminal can end the run, so it says nothing about closing; what it says
    // about this key is that it cannot see a held press at all.
    const terminal = profileWarnings(button, TERMINAL).find(
      (w) => w.code === 'KeyC',
    );
    expect(terminal?.message).toContain('held press');
  });

  it('names the media keys a terminal emulator usually swallows', () => {
    const button = device('MediaPlayPause  stop-or-describe');
    const media = profileWarnings(button, TERMINAL).find(
      (w) => w.code === 'MediaPlayPause',
    );
    expect(media!.message).toContain('bytes');
    // A browser does see them, so it gets no warning about them.
    expect(profileWarnings(button, BROWSER).map((w) => w.code)).not.toContain(
      'MediaPlayPause',
    );
  });
});

describe('describeIgnore', () => {
  it('explains every reason a press was dropped in plain words', () => {
    for (const reason of [
      'no-binding',
      'nothing-pending',
      'repeat',
      'jitter',
      'diagonal',
      'pair-incomplete',
      'long-press-unavailable',
      'unsupported',
      'command-unavailable',
      'disabled',
    ] as const) {
      expect(describeIgnore(reason).length).toBeGreaterThan(3);
    }
    expect(describeIgnore('jitter')).toContain('bump');
    // A device key that is half of a control must not read like a broken button.
    expect(describeIgnore('pair-incomplete')).toContain('half a press');
  });
});

describe('writing one map line', () => {
  it('binds a key in an empty map, and the parser reads it back', () => {
    const map = writeRemoteMapLine('', 'c', { action: 'describe' });
    expect(map).toBe('KeyC         describe\n');
    const parsed = parseRemoteMap(map ?? '', { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.keys.KeyC).toEqual({ single: { action: 'describe' } });
  });

  it('names a mode the way a typed map does', () => {
    const map = writeRemoteMapLine('', 'c', { action: 'mode', mode: 'social' });
    const parsed = parseRemoteMap(map ?? '', { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.keys.KeyC).toEqual({
      single: { action: 'mode', mode: 'social' },
    });
  });

  it('binds a held press as its own line, beside the short one', () => {
    let map = writeRemoteMapLine('', 'f11', { action: 'run' });
    map = writeRemoteMapLine(map ?? '', 'F11', { action: 'stop' }, true);
    const parsed = parseRemoteMap(map ?? '', { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.keys.F11).toEqual({
      single: { action: 'run' },
      long: { action: 'stop' },
    });
  });

  it('keeps the name a browser gives a media key, so the same press answers it', () => {
    const map = writeRemoteMapLine('', 'Media Play', { action: 'stop' });
    const parsed = parseRemoteMap(map ?? '', { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(Object.keys(parsed.keys)).toEqual(['MediaPlayPause']);
  });

  it('registers a mapped direction as a direction, so a brush is not a command', () => {
    const map = writeRemoteMapLine('', 'up', { action: 'describe' });
    const parsed = parseRemoteMap(map ?? '', { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.directions).toEqual(['ArrowUp']);
  });

  it('replaces what was bound to that key and leaves the rest of the map alone', () => {
    const before = [
      '# my ring',
      'Enter  stop',
      'ArrowUp  mode-next',
      '',
      'KeyC  describe',
    ];
    const map = writeRemoteMapLine(before.join('\n'), 'enter', {
      action: 'mode',
      mode: 'hazard',
    });
    expect(map).toBe(
      '# my ring\nArrowUp  mode-next\n\nKeyC  describe\nEnter        mode hazard\n',
    );
    const parsed = parseRemoteMap(map ?? '', { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(Object.keys(parsed.keys).sort()).toEqual([
      'ArrowUp',
      'Enter',
      'KeyC',
    ]);
  });

  it('unbinds a key and leaves the map parseable', () => {
    const bound = writeRemoteMapLine('', 'f12', { action: 'mute' });
    expect(commandOf(bound, 'f12')?.action).toBe('mute');
    expect(removeRemoteMapLine(bound ?? '', 'F12')).toBe('');
  });

  it('drops one press of a key and keeps the other', () => {
    let map = writeRemoteMapLine('', 'f11', { action: 'run' });
    map = writeRemoteMapLine(map ?? '', 'f11', { action: 'stop' }, true);
    expect(
      commandOf(removeRemoteMapLine(map ?? '', 'F11', true), 'f11 hold'),
    ).toBeNull();
    expect(commandOf(map ?? '', 'f11')?.action).toBe('run');
  });

  it('refuses a code that names nothing, so the map is left alone', () => {
    for (const code of ['', ' ', '   ']) {
      expect(
        writeRemoteMapLine('KeyC  describe\n', code, { action: 'mute' }),
      ).toBeNull();
      expect(removeRemoteMapLine('KeyC  describe\n', code)).toBe(
        'KeyC  describe\n',
      );
    }
  });

  it('writes every action in a form the parser accepts', () => {
    const commands: RemoteCommand[] = [
      { action: 'stop-or-describe' },
      { action: 'describe' },
      { action: 'stop' },
      { action: 'repeat-last' },
      { action: 'mute' },
      { action: 'run' },
      { action: 'pause' },
      { action: 'mode-next' },
      { action: 'mode-previous' },
      { action: 'quit' },
      { action: 'mode', mode: 'person' },
    ];

    let map = '';
    commands.forEach((command, i) => {
      // One key each, so no line replaces another.
      map = writeRemoteMapLine(map, `Digit${i}`, command) ?? map;
    });
    const parsed = parseRemoteMap(map, { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(Object.keys(parsed.keys)).toHaveLength(commands.length);
  });

  it('writes into the starter map without breaking what it already had', () => {
    const map = writeRemoteMapLine(REMOTE_MAP_STARTER, 'BrowserSearch', {
      action: 'mute',
    });
    const parsed = parseRemoteMap(map ?? '', { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.keys.BrowserSearch).toEqual({ single: { action: 'mute' } });
    expect(parsed.keys.KeyV).toEqual({ single: { action: 'mute' } });
    expect(parsed.directions.sort()).toEqual([
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
    ]);
  });
});

describe('renderRemoteMap', () => {
  it('writes text that parses back to the same buttons for every shipped map', () => {
    for (const id of REMOTE_PROFILE_IDS) {
      const profile = REMOTE_PROFILES[id];
      const parsed = parseRemoteMap(renderRemoteMap(profile), { modes: MODES });
      expect(parsed.errors).toEqual([]);
      expect(parsed.keys).toEqual(profile.keys);
      expect(parsed.directions).toEqual(profile.directions);
      expect(parsed.pairs).toEqual(profile.pairs);
    }
  });

  it('gives a held press its own line, after the short press of the same key', () => {
    const text = renderRemoteMap({
      ...REMOTE_PROFILES.custom,
      keys: { KeyC: { single: { action: 'stop' }, long: { action: 'quit' } } },
      directions: [],
    });
    expect(text).toBe('KeyC         stop\nKeyC         quit hold\n');
  });

  it('comes back empty when the map binds nothing', () => {
    const none = { ...REMOTE_PROFILES.custom, keys: {}, directions: [] };
    expect(renderRemoteMap(none)).toBe('');
  });

  it('is text a button can be added to without losing the rest', () => {
    const text = renderRemoteMap(KEYS);
    const more = writeRemoteMapLine(text, 'BrowserSearch', { action: 'mute' });
    expect(more).not.toBeNull();
    const parsed = parseRemoteMap(more ?? '', { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.keys.BrowserSearch).toEqual({ single: { action: 'mute' } });
    expect(parsed.keys.KeyV).toEqual(KEYS.keys.KeyV);
  });

  it("keeps a button it has no action for, because the pairing is not the map's to forget", () => {
    // A map may bind nothing to one button on purpose. It has no action line, but its
    // pair line stays, or a rewrite would silently take the two letters apart and a
    // press of them would run the page's own shortcuts.
    const { keys, pairs } = parseRemoteMap(
      'KeyV  describe\npair KeyV KeyL\npair KeyO KeyG',
      {
        modes: MODES,
      },
    );
    const text = renderRemoteMap({
      ...REMOTE_PROFILES.custom,
      keys,
      pairs,
      directions: [],
    });
    expect(text).toContain('pair KeyV         KeyL');
    expect(text).toContain('pair KeyO         KeyG');
    expect(text).not.toMatch(/^KeyG/m);
    expect(text).toContain('KeyV');
  });
});

/** The short-press command a map binds to a code, or `null` when it binds nothing. */
function commandOf(map: string | null, code: string): RemoteCommand | null {
  const hold = code.trim().endsWith('hold');
  const key = normalizeCode(hold ? code.trim().slice(0, -4) : code);
  return (
    parseRemoteMap(map ?? '', { modes: MODES }).keys[key]?.[
      hold ? 'long' : 'single'
    ] ?? null
  );
}

describe('writeRemotePair', () => {
  it('adds the line to a map that has none, and reads back as one control', () => {
    const map = writeRemotePair('KeyE  describe', 'KeyE', 'KeyW');
    expect(map).not.toBeNull();
    const parsed = parseRemoteMap(map!, { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.pairs).toEqual([['KeyE', 'KeyW']]);
    expect(remoteControls(parsed).map((control) => control.codes)).toEqual([
      ['KeyE', 'KeyW'],
    ]);
  });

  it('replaces the line for the same two buttons instead of adding a second one', () => {
    const once = writeRemotePair(renderRemoteMap(KEYS), 'KeyO', 'KeyG')!;
    const twice = writeRemotePair(once, 'KeyO', 'KeyG')!;
    expect(twice.match(/pair KeyO/g)).toHaveLength(1);
    expect(parseRemoteMap(twice, { modes: MODES }).errors).toEqual([]);
    // Written in the other order, it is still the same button.
    expect(writeRemotePair(once, 'KeyG', 'KeyO')).toBeNull();
  });

  it('keeps every other line of the map it was handed', () => {
    const parsed = parseRemoteMap(
      writeRemotePair(renderRemoteMap(KEYS), 'Key1', 'Key2')!,
      {
        modes: MODES,
      },
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.pairs).toHaveLength(KEYS.pairs.length + 1);
    // The eleven buttons the ring already had are untouched: a new line is an addition.
    expect(remoteControls(parsed)).toEqual(remoteControls(KEYS));
  });

  it('refuses to put one half of a button in two pairs', () => {
    expect(writeRemotePair('pair KeyE KeyW', 'KeyE', 'KeyQ')).toBeNull();
    expect(writeRemotePair('pair KeyE KeyW', 'KeyW', 'KeyQ')).toBeNull();
    expect(writeRemotePair('KeyE  describe', 'KeyE', 'KeyE')).toBeNull();
    expect(writeRemotePair('KeyE  describe', 'KeyE', ' ')).toBeNull();
  });
});
