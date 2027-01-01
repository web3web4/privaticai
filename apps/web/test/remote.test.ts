/**
 * The browser half of the ring remote: who owns a key, what a map means here, and
 * what a press is answered with.
 *
 * The press rules themselves are tested in `packages/remote`; what is tested here
 * is the browser's part — the ownership order that keeps a focused input typing,
 * the profile resolution including a half-written custom map, and a cue player
 * that must survive a browser with no audio and no vibration.
 */
import { describe, expect, it } from 'vitest';
import {
  belongsToControl,
  isOnControl,
  isInTextField,
  keyFacts,
  keyOwner,
  shadowedKeys,
  toRemoteInput,
  toRemoteRelease,
  type KeyboardLike,
} from '../src/components/remote-keys';
import {
  describeDecision,
  describeMapping,
  resolveProfile,
} from '../src/components/use-remote';
import { createCuePlayer, type CueHost } from '../src/components/cue';
import type { RemoteDecision } from '@web3web4/privatic-remote';

const RING = [
  'Enter',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyV',
];

/** A key event with nothing notable about it, unless a test says otherwise. */
function key(over: Partial<KeyboardLike> = {}): KeyboardLike {
  return {
    code: 'Enter',
    key: 'Enter',
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target: null,
    ...over,
  };
}

describe('who owns a key', () => {
  it('leaves every key to the page while no ring is set up', () => {
    expect(keyOwner(keyFacts(key()), [])).toBe('page');
  });

  it('takes a bound key pressed on the page', () => {
    expect(keyOwner(keyFacts(key()), RING)).toBe('remote');
  });

  it('lets a text field keep the keys it needs to be typed into', () => {
    const inBox = key({
      code: 'KeyV',
      key: 'v',
      target: { tagName: 'INPUT', type: 'text' },
    });
    expect(keyOwner(keyFacts(inBox), RING)).toBe('control');
    // Including a letter the ring has bound: the question box must be usable.
    expect(keyOwner(keyFacts(inBox), ['KeyV'])).toBe('control');
  });

  it('takes the emergency button even while the cursor is in the question box', () => {
    // The rules are the other way round for the keys a keyboard user needs on a
    // control — Tab to leave it, Space to press it — so both directions are locked.
    const onButton = key({
      code: 'Tab',
      key: 'Tab',
      target: { tagName: 'BUTTON' },
    });
    expect(keyOwner(keyFacts(onButton), RING)).toBe('control');
    const typingEscape = key({
      code: 'Escape',
      key: 'Escape',
      target: { tagName: 'TEXTAREA', type: 'textarea' },
    });
    expect(keyOwner(keyFacts(typingEscape), ['Escape'])).toBe('remote');
  });

  it('stays out of the browser way when a modifier is held', () => {
    expect(
      keyOwner(keyFacts(key({ code: 'KeyR', key: 'r', metaKey: true })), [
        'KeyR',
      ]),
    ).toBe('browser');
    expect(
      keyOwner(keyFacts(key({ code: 'Tab', key: 'Tab', ctrlKey: true })), [
        'Tab',
      ]),
    ).toBe('browser');
  });

  it('names a key the ring has no map for as the page own', () => {
    expect(keyOwner(keyFacts(key({ code: 'KeyZ', key: 'z' })), RING)).toBe(
      'page',
    );
  });

  it('works from a browser event whose target is not an element', () => {
    // `document` and `window` can be an event target, and neither has a tagName.
    expect(keyOwner(keyFacts(key({ target: {} })), RING)).toBe('remote');
  });
});

describe('the keys a focused control keeps', () => {
  // The page's own shortcuts stop below these, so `Tab` still moves focus and
  // `Space` still presses the button the user is on.
  it('leaves the navigation keys to the control under focus', () => {
    const onButton = key({
      code: 'Tab',
      key: 'Tab',
      target: { tagName: 'BUTTON' },
    });
    expect(belongsToControl(keyFacts(onButton))).toBe(true);
    const onLink = key({ code: 'Space', key: ' ', target: { tagName: 'A' } });
    expect(belongsToControl(keyFacts(onLink))).toBe(true);
    const onSelect = key({
      code: 'ArrowDown',
      key: 'ArrowDown',
      target: { tagName: 'SELECT' },
    });
    expect(belongsToControl(keyFacts(onSelect))).toBe(true);
  });

  it('keeps letters and page-wide keys for the page', () => {
    const letter = key({
      code: 'KeyM',
      key: 'm',
      target: { tagName: 'BUTTON' },
    });
    expect(belongsToControl(keyFacts(letter))).toBe(false);
    expect(belongsToControl(keyFacts(key({ code: 'Tab', key: 'Tab' })))).toBe(
      false,
    );
    const onBody = key({
      code: 'Space',
      key: ' ',
      target: { tagName: 'BODY' },
    });
    expect(belongsToControl(keyFacts(onBody))).toBe(false);
  });
});

describe('what an element is', () => {
  it('counts a contenteditable region as typing', () => {
    expect(isInTextField({ tagName: 'DIV', isContentEditable: true })).toBe(
      true,
    );
    expect(isInTextField({ tagName: 'DIV' })).toBe(false);
  });

  it('does not treat a range or a checkbox as typing', () => {
    // A ring button bound to a letter must still work when focus sits on a
    // slider: the arrow keys there belong to the control, letters do not.
    expect(isInTextField({ tagName: 'INPUT', type: 'range' })).toBe(false);
    expect(isInTextField({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isInTextField({ tagName: 'INPUT', type: 'search' })).toBe(true);
  });

  it('names the controls a keyboard user navigates', () => {
    expect(isOnControl({ tagName: 'SELECT' })).toBe(true);
    expect(isOnControl({ tagName: 'SUMMARY' })).toBe(true);
    expect(isOnControl({ tagName: 'P' })).toBe(false);
  });
});

describe('the facts taken from an event', () => {
  it('labels an auto-repeat so a hold is not ten presses', () => {
    expect(toRemoteInput(keyFacts(key({ repeat: true })), 500)).toEqual({
      code: 'Enter',
      kind: 'repeat',
      at: 500,
      raw: 'Enter',
    });
  });

  it('uses the browser code when it has one, and the key name when it does not', () => {
    expect(keyFacts(key({ code: '', key: ' ' })).code).toBe('Space');
    expect(keyFacts(key({ code: '', key: 'MediaPlayPause' })).code).toBe(
      'MediaPlayPause',
    );
    expect(keyFacts(key({ code: 'Space', key: ' ' })).code).toBe('Space');
  });

  it('names a letter by what the layout types, not by where the key sits', () => {
    // German layout: the key in the US `Z` position types `y`, and the reverse.
    expect(keyFacts(key({ code: 'KeyZ', key: 'y' })).code).toBe('KeyY');
    expect(keyFacts(key({ code: 'KeyY', key: 'Z' })).code).toBe('KeyZ');
    // A layout with no Latin letter on the key falls back to the position.
    expect(keyFacts(key({ code: 'KeyX', key: 'ء' })).code).toBe('KeyX');
  });

  it('names a release for the code the press was fed under', () => {
    expect(toRemoteRelease(keyFacts(key()), 900)).toEqual({
      code: 'Enter',
      kind: 'release',
      at: 900,
      raw: 'Enter',
    });
  });
});

describe('a map that overlaps the page', () => {
  it('says which mode letters the ring has taken', () => {
    const shadowed = shadowedKeys(
      { KeyV: 'mute', KeyG: 'describe', ArrowUp: 'describe' },
      { g: 'guide', r: 'read', v: 'voice' },
    );
    expect(shadowed.join('\n')).toMatch(/KeyG .*shadows g/);
    expect(shadowed.join('\n')).toMatch(/KeyV .*shadows v/);
    expect(shadowed).toHaveLength(2);
  });
});

describe('the profile this browser drives with', () => {
  it('has no profile, and nothing to say, while the ring is off', () => {
    expect(resolveProfile('off', '')).toEqual({ profile: null, notices: [] });
  });

  it('uses a built-in map as it is', () => {
    expect(resolveProfile('r1-keys', '').profile?.id).toBe('r1-keys');
    expect(resolveProfile('r1-stick', '').profile?.id).toBe('r1-stick');
  });

  it('refuses a custom map that is still empty, and says why', () => {
    const { profile, notices } = resolveProfile('custom', '   ');
    expect(profile).toBeNull();
    expect(notices.join(' ')).toMatch(/No button/);
  });

  it('keeps the buttons that parse from a half-written custom map', () => {
    const { profile, notices } = resolveProfile(
      'custom',
      'Enter  describe\nKeyZ  frobnicate',
    );
    expect(profile).not.toBeNull();
    expect(Object.keys(profile?.keys ?? {})).toContain('Enter');
    expect(notices.join(' ')).toMatch(/frobnicate/);
  });

  it('names the buttons in the words a person would read', () => {
    const lines = describeMapping(resolveProfile('r1-keys', '').profile);
    // One line per button, and a button that answers with two letters is named by both.
    expect(lines.some((line) => line.startsWith('W + E —'))).toBe(true);
    expect(lines).toHaveLength(10);
    expect(describeMapping(null)).toEqual([]);
  });
});

describe('what a finished decision reads as', () => {
  it('prints the command a press earned', () => {
    const decision = {
      code: 'Enter',
      at: 0,
      outcome: {
        accepted: true,
        command: { action: 'describe' },
        cue: 'accept',
      },
    } as unknown as RemoteDecision;
    expect(describeDecision(decision)).toBe('Enter → describe now');
  });

  it('prints the mode a mode button chose', () => {
    const decision = {
      code: 'ArrowUp',
      at: 0,
      outcome: {
        accepted: true,
        command: { action: 'mode', mode: 'read' },
        cue: 'accept',
      },
    } as unknown as RemoteDecision;
    expect(describeDecision(decision)).toBe('Up → mode read');
  });

  it('prints the reason a press was refused', () => {
    const decision = {
      code: 'ArrowLeft',
      at: 0,
      outcome: { accepted: false, reason: 'jitter' },
    } as unknown as RemoteDecision;
    expect(describeDecision(decision)).toMatch(/ignored/);
  });
});

/** A host that is whatever a test needs it to be. */
function fakeHost(
  over: Partial<CueHost> = {},
): CueHost & { tones: number[]; buzzes: number[][] } {
  const tones: number[] = [];
  const buzzes: number[][] = [];
  return {
    tones,
    buzzes,
    audio: () => null,
    vibrate: (pattern) => void buzzes.push(pattern),
    isMuted: () => false,
    ...over,
  };
}

describe('confirming a press without a working browser', () => {
  it('buzzes when there is no audio context, and never throws', () => {
    const host = fakeHost();
    const player = createCuePlayer({ isMuted: () => false, host });
    expect(() => player.play('accept')).not.toThrow();
    expect(host.buzzes).toHaveLength(1);
  });

  it('says nothing on a muted page', () => {
    const host = fakeHost({ isMuted: () => true });
    const player = createCuePlayer({ isMuted: () => true, host });
    player.play('stop');
    expect(host.buzzes).toEqual([]);
  });

  it('stops after close, and describes itself as off', () => {
    const host = fakeHost();
    const player = createCuePlayer({ isMuted: () => false, host });
    player.close();
    player.play('accept');
    expect(host.buzzes).toEqual([]);
    expect(player.description).toBe('off');
  });

  it('survives a browser whose audio context throws', () => {
    const host = fakeHost({
      audio: () => {
        throw new Error('blocked by policy');
      },
    });
    const player = createCuePlayer({ isMuted: () => false, host });
    expect(() => player.play('accept')).not.toThrow();
    expect(host.buzzes).toHaveLength(1);
  });
});
