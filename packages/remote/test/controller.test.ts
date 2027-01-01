/**
 * The press rules, tested as the hand creates them: a burst that is really one
 * press, a bump that looks like two directions, and a long press on a surface
 * that cannot see release.
 */
import { describe, expect, it } from 'vitest';
import { createRemoteController } from '../src/controller.js';
import { REMOTE_PROFILES, parseRemoteMap } from '../src/profiles.js';
import type {
  RemoteAppState,
  RemoteInput,
  RemoteProfile,
} from '../src/types.js';

const MODES = ['guide', 'read', 'find', 'person', 'social', 'hazard', 'ask'];
const R1 = {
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
const STICK = REMOTE_PROFILES['r1-stick'];

/**
 * A media-key remote. No profile ships those codes — a device that sends them as
 * Bluetooth Consumer Control reaches no application — but a map may still name one,
 * which is what these rules are tested against.
 */
function mediaRemote(): RemoteProfile {
  const parsed = parseRemoteMap(
    [
      'MediaPlayPause  stop-or-describe',
      'Enter           describe',
      'Home            repeat-last',
      'KeyV            mute',
      'arrow:up        mode-next',
      'arrow:down      mode-previous',
      'arrow:left      pause',
      'arrow:right     run',
    ].join('\n'),
    { modes: MODES },
  );
  expect(parsed.errors).toEqual([]);
  return {
    ...REMOTE_PROFILES.custom,
    directions: parsed.directions,
    keys: parsed.keys,
  };
}
const MEDIA = mediaRemote();

/** A profile with a key bound to a held press, and one bound to both. */
function holdProfiles(): { longOnly: RemoteProfile; both: RemoteProfile } {
  const longOnly = parseRemoteMap('Enter       quit hold', { modes: MODES });
  const both = parseRemoteMap('Enter     describe\nEnter     quit hold', {
    modes: MODES,
  });
  expect(longOnly.errors).toEqual([]);
  expect(both.errors).toEqual([]);
  return {
    longOnly: { ...REMOTE_PROFILES.custom, keys: longOnly.keys },
    both: { ...REMOTE_PROFILES.custom, keys: both.keys },
  };
}

function accepted(result: {
  type: string;
  accepted?: { command: { action: string } };
}) {
  expect(result.type).toBe('accepted');
  return result.accepted!.command.action;
}

describe('a burst is one press', () => {
  it('waits for the code to hold still before it counts', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    const press: RemoteInput = { code: 'ArrowUp', kind: 'press', at: 1000 };

    const first = controller.feed(press);
    expect(first.type).toBe('pending');
    expect(first.type === 'pending' ? first.retryInMs : 0).toBe(120);

    expect(controller.tick(1119)).toEqual([]);
    const decisions = controller.tick(1120);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.outcome).toEqual({
      accepted: true,
      command: { action: 'mode-next' },
      cue: 'accept',
    });
    expect(controller.tick(2000)).toEqual([]);
  });

  it('turns an auto-repeat burst into one command, not five', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    controller.feed({ code: 'ArrowUp', kind: 'press', at: 0 });
    for (const at of [20, 40, 55, 80, 100]) {
      const result = controller.feed({ code: 'ArrowUp', kind: 'press', at });
      expect(result.type).toBe('pending');
    }
    const decisions = controller.tick(220);
    expect(decisions.filter((d) => d.outcome.accepted)).toHaveLength(1);
  });

  it('still fires when a code never stops repeating: a held key is owed its command', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    for (let at = 0; at <= 700; at += 30) {
      controller.feed({ code: 'ArrowUp', kind: 'press', at });
    }
    // The window stops moving at five settle windows, so the press cannot be delayed forever.
    const decisions = controller.tick(600);
    expect(decisions.filter((d) => d.outcome.accepted)).toHaveLength(1);
  });

  it('reports what it is waiting for and when it will decide', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    controller.feed({ code: 'ArrowRight', kind: 'press', at: 0 });
    expect(controller.pending).toEqual([{ code: 'ArrowRight', at: 120 }]);
    controller.tick(120);
    expect(controller.pending).toEqual([]);
  });

  it('says a code nothing is bound to does nothing, at once', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    const result = controller.feed({ code: 'KeyZ', kind: 'press', at: 0 });
    expect(result.type).toBe('ignored');
    expect(result.type === 'ignored' ? result.decision.outcome : null).toEqual({
      accepted: false,
      reason: 'no-binding',
    });
  });

  it('accepts the spellings a map and a logger each use', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    controller.feed({ code: 'arrow:up', kind: 'press', at: 0 });
    const decisions = controller.tick(120);
    expect(decisions[0]!.code).toBe('ArrowUp');
    expect(decisions[0]!.outcome.accepted).toBe(true);
  });
});

/** A profile whose only button ends the app, for the host that cannot. */
function quits(): RemoteProfile {
  const parsed = parseRemoteMap('Enter    quit\nArrowUp  mode-next', {
    modes: MODES,
  });
  expect(parsed.errors).toEqual([]);
  return { ...REMOTE_PROFILES.custom, directions: [], keys: parsed.keys };
}

describe('a command the host cannot carry out', () => {
  const NO_QUIT = {
    release: false,
    mediaKeys: false,
    quit: false,
    speechPause: true,
    mic: false,
    spokenQuestion: false,
  } as const;

  it('refuses quit where the host cannot close its own window', () => {
    const controller = createRemoteController({
      profile: quits(),
      capabilities: NO_QUIT,
    });
    controller.feed({ code: 'Enter', kind: 'press', at: 0 });
    const [decision] = controller.tick(400);
    expect(decision?.outcome).toEqual({
      accepted: false,
      reason: 'command-unavailable',
    });
    // Refusing is also the end of it: nothing is left waiting to fire later.
    expect(controller.pending).toEqual([]);
  });

  it('takes quit where the host owns its own exit', () => {
    const controller = createRemoteController({
      profile: quits(),
      capabilities: R1,
    });
    controller.feed({ code: 'Enter', kind: 'press', at: 0 });
    const [decision] = controller.tick(400);
    expect(decision?.outcome.accepted).toBe(true);
  });

  it('leaves every other button alone on a host that cannot quit', () => {
    const controller = createRemoteController({
      profile: quits(),
      capabilities: NO_QUIT,
    });
    controller.feed({ code: 'ArrowUp', kind: 'press', at: 0 });
    const [decision] = controller.tick(400);
    expect(decision?.outcome.accepted && decision.outcome.command.action).toBe(
      'mode-next',
    );
  });

  it('refuses a held quit too, not only the short press beside it', () => {
    const parsed = parseRemoteMap('Enter     describe\nEnter     quit hold', {
      modes: MODES,
    });
    const controller = createRemoteController({
      profile: { ...REMOTE_PROFILES.custom, directions: [], keys: parsed.keys },
      capabilities: {
        release: true,
        mediaKeys: false,
        quit: false,
        speechPause: true,
        mic: true,
        spokenQuestion: true,
      },
    });
    controller.feed({ code: 'Enter', kind: 'press', at: 0 });
    const [decision] = controller.tick(1_200);
    expect(decision?.outcome).toEqual({
      accepted: false,
      reason: 'command-unavailable',
    });
  });
});

describe('a bump is not two presses', () => {
  it('cancels opposite directions that arrive in one window', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    controller.feed({ code: 'ArrowUp', kind: 'press', at: 0 });
    controller.feed({ code: 'ArrowDown', kind: 'press', at: 60 });

    const decisions = controller.tick(120);
    expect(decisions).toHaveLength(2);
    for (const decision of decisions) {
      expect(decision.outcome).toEqual({ accepted: false, reason: 'jitter' });
    }
    // Both were dropped, so nothing is left to fire later either.
    expect(controller.tick(500)).toEqual([]);
  });

  it('keeps the first of two perpendicular directions and ignores the second', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    controller.feed({ code: 'ArrowUp', kind: 'press', at: 0 });
    controller.feed({ code: 'ArrowRight', kind: 'press', at: 50 });

    const first = controller.tick(120);
    expect(first).toHaveLength(1);
    expect(first[0]!.outcome.accepted).toBe(true);

    const second = controller.tick(170);
    expect(second).toHaveLength(1);
    expect(second[0]!.code).toBe('ArrowRight');
    expect(second[0]!.outcome).toEqual({ accepted: false, reason: 'diagonal' });
  });

  it('treats two opposite directions far apart as two intentions', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    controller.feed({ code: 'ArrowUp', kind: 'press', at: 0 });
    controller.tick(120);
    controller.feed({ code: 'ArrowDown', kind: 'press', at: 5000 });
    const decisions = controller.tick(5120);
    expect(decisions[0]!.outcome.accepted).toBe(true);
    expect(
      decisions[0]!.outcome.accepted && decisions[0]!.outcome.command.action,
    ).toBe('mode-previous');
  });
});

describe('short and long are different intents', () => {
  it('uses release on a surface that has it, and nothing on a bump too short to confirm', () => {
    const controller = createRemoteController({
      profile: holdProfiles().both,
      capabilities: BROWSER,
    });
    controller.feed({ code: 'Enter', kind: 'press', at: 0 });
    const short = controller.feed({ code: 'Enter', kind: 'release', at: 200 });
    expect(accepted(short)).toBe('describe');

    controller.feed({ code: 'Enter', kind: 'press', at: 1000 });
    const long = controller.feed({ code: 'Enter', kind: 'release', at: 1700 });
    expect(accepted(long)).toBe('quit');
  });

  it('does not invent a long press on a surface that cannot see release', () => {
    const controller = createRemoteController({
      profile: holdProfiles().longOnly,
      capabilities: R1,
    });
    const result = controller.feed({ code: 'Enter', kind: 'press', at: 0 });
    expect(result.type).toBe('ignored');
    expect(result.type === 'ignored' ? result.decision.outcome : null).toEqual({
      accepted: false,
      reason: 'long-press-unavailable',
    });
  });

  it('falls back to the short action when a byte host meets a key bound both ways', () => {
    const controller = createRemoteController({
      profile: holdProfiles().both,
      capabilities: R1,
    });
    controller.feed({ code: 'Enter', kind: 'press', at: 0 });
    const decisions = controller.tick(120);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.outcome.accepted).toBe(true);
  });

  it('acts at once when there is no long press to wait for', () => {
    const controller = createRemoteController({
      profile: MEDIA,
      capabilities: BROWSER,
    });
    const result = controller.feed({
      code: 'MediaPlayPause',
      kind: 'press',
      at: 0,
    });
    expect(accepted(result)).toBe('describe');
  });

  it('drops the auto-repeat events a browser labels, keeping the first press', () => {
    const controller = createRemoteController({
      profile: MEDIA,
      capabilities: BROWSER,
    });
    expect(
      accepted(
        controller.feed({ code: 'MediaPlayPause', kind: 'press', at: 0 }),
      ),
    ).toBe('describe');
    const repeat = controller.feed({
      code: 'MediaPlayPause',
      kind: 'repeat',
      at: 40,
    });
    expect(repeat.type).toBe('ignored');
    expect(repeat.type === 'ignored' ? repeat.decision.outcome : null).toEqual({
      accepted: false,
      reason: 'repeat',
    });
  });

  it('says nothing about a release with no press behind it', () => {
    const controller = createRemoteController({
      profile: MEDIA,
      capabilities: BROWSER,
    });
    expect(controller.feed({ code: 'Enter', kind: 'release', at: 0 })).toEqual({
      type: 'none',
    });
  });

  it('answers a plain button as it is pressed, and stays quiet when it comes up', () => {
    // Every browser reports the release of every button, so a button with nothing
    // to hold has to be answered at the press: waiting for the release would make
    // the wearer hold every button down. The release that follows is the ring's
    // own business, not a dropped press, and the logger must not say otherwise.
    const controller = createRemoteController({
      profile: MEDIA,
      capabilities: BROWSER,
    });
    expect(
      accepted(
        controller.feed({ code: 'MediaPlayPause', kind: 'press', at: 0 }),
      ),
    ).toBe('describe');
    expect(
      controller.feed({ code: 'MediaPlayPause', kind: 'release', at: 60 }),
    ).toEqual({
      type: 'none',
    });
    expect(controller.pending).toEqual([]);
  });

  it('never lets a release confirm a joystick direction, because a hat has no release', () => {
    const controller = createRemoteController({
      profile: MEDIA,
      capabilities: BROWSER,
    });
    controller.feed({ code: 'ArrowUp', kind: 'press', at: 0 });
    const early = controller.feed({ code: 'ArrowUp', kind: 'release', at: 30 });
    expect(early).toEqual({ type: 'none' });
    // The direction is still decided the honest way, in motion.
    expect(controller.pending.map((p) => p.code)).toEqual(['ArrowUp']);
  });
});

describe('the state decides the emergency button', () => {
  it('stops the voice while it is talking and describes while it is quiet', () => {
    const controller = createRemoteController({
      profile: MEDIA,
      capabilities: BROWSER,
      state: { speech: 'idle' },
    });
    const quiet = controller.feed({
      code: 'MediaPlayPause',
      kind: 'press',
      at: 0,
    });
    expect(accepted(quiet)).toBe('describe');
    expect(quiet.type === 'accepted' ? quiet.accepted.cue : '').toBe('accept');

    controller.setState({ speech: 'speaking' });
    expect(controller.state.speech).toBe('speaking');
    const talking = controller.feed({
      code: 'MediaPlayPause',
      kind: 'press',
      at: 1000,
    });
    expect(accepted(talking)).toBe('stop');
    expect(talking.type === 'accepted' ? talking.accepted.cue : '').toBe(
      'stop',
    );
  });

  it('leaves every other command alone in both states', () => {
    for (const state of [{ speech: 'idle' }, { speech: 'speaking' }] as const) {
      const controller = createRemoteController({
        profile: MEDIA,
        capabilities: BROWSER,
        state,
      });
      const result = controller.feed({ code: 'KeyV', kind: 'press', at: 0 });
      expect(accepted(result)).toBe('mute');
    }
  });

  it('resolves the state at the moment the press counts, not when it started', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
    });
    // Enter is the emergency button, and on a byte host it is confirmed after the window.
    controller.feed({ code: 'Enter', kind: 'press', at: 0 });
    controller.setState({ speech: 'speaking' });
    const decisions = controller.tick(120);
    expect(decisions[0]!.outcome).toEqual({
      accepted: true,
      command: { action: 'stop' },
      cue: 'stop',
    });
  });
});

/**
 * One button that answers a press with one letter and its release with another, so
 * the button is the pair and not the letter — the R1 with its stick switched off.
 */
const KEYS = REMOTE_PROFILES['r1-keys'];

describe('one button, two codes', () => {
  it('takes the pair as one press and neither half as a command', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: R1,
    });

    const opened = controller.feed({ code: 'KeyE', kind: 'press', at: 1_000 });
    expect(opened.type).toBe('pending');
    // Nothing has been decided, and nothing will be by waiting: the wait is only
    // patience for the half that closes the press.
    expect(controller.tick(4_000)).toEqual([]);

    const closed = controller.feed({ code: 'KeyW', kind: 'press', at: 1_080 });
    expect(accepted(closed)).toBe('mode');
    expect(closed.type === 'accepted' ? closed.accepted.waitMs : 0).toBe(80);
    expect(controller.tick(9_000)).toEqual([]);
  });

  it('reads the halves in either order', () => {
    // Which letter the firmware sends on press and which on release is the device's
    // business, and getting it wrong must cost nothing.
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: R1,
    });
    controller.feed({ code: 'KeyW', kind: 'press', at: 0 });
    expect(
      accepted(controller.feed({ code: 'KeyE', kind: 'press', at: 60 })),
    ).toBe('mode');
  });

  it('decides nothing about a half press, which is how a device key stays a device key', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: R1,
    });
    // The ring's own mode switch is `M`+`D`, and `D` is one half of the social button.
    controller.feed({ code: 'KeyD', kind: 'press', at: 0 });
    const decisions = controller.tick(4_000);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.outcome).toEqual({
      accepted: false,
      reason: 'pair-incomplete',
    });
    expect(controller.tick(60_000)).toEqual([]);
  });

  it('measures the hold between the two halves, on a host that has no key release', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: R1,
    });
    controller.feed({ code: 'KeyV', kind: 'press', at: 0 });
    const held = controller.feed({ code: 'KeyL', kind: 'press', at: 900 });
    // The held half is `stop-or-repeat`, and quiet app means say it again.
    expect(accepted(held)).toBe('repeat-last');
  });

  it('absorbs the auto-repeat of a held key instead of counting a burst', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: R1,
    });
    controller.feed({ code: 'KeyE', kind: 'press', at: 0 });
    for (const at of [30, 60, 90]) {
      const repeat = controller.feed({ code: 'KeyE', kind: 'press', at });
      expect(repeat.type).toBe('ignored');
      expect(
        repeat.type === 'ignored' ? repeat.decision.outcome : null,
      ).toEqual({
        accepted: false,
        reason: 'repeat',
      });
    }
    expect(
      accepted(controller.feed({ code: 'KeyW', kind: 'press', at: 120 })),
    ).toBe('mode');
    expect(controller.tick(9_000)).toEqual([]);
  });

  it('means the short action when a button is held that has nothing bound to its hold', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: R1,
    });
    controller.feed({ code: 'KeyE', kind: 'press', at: 0 });
    // Someone holding the find button means find, only slower.
    expect(
      accepted(controller.feed({ code: 'KeyW', kind: 'press', at: 2_000 })),
    ).toBe('mode');
  });

  it('abandons an open control when another one is pressed, and says so', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: R1,
    });
    controller.feed({ code: 'KeyW', kind: 'press', at: 0 });
    controller.feed({ code: 'KeyC', kind: 'press', at: 200 });
    expect(
      accepted(controller.feed({ code: 'KeyD', kind: 'press', at: 260 })),
    ).toBe('mode');

    const decisions = controller.tick(5_000);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.outcome).toEqual({
      accepted: false,
      reason: 'pair-incomplete',
    });
    // The note names the letter that was left hanging, W, and not the letter the map
    // line happens to be written against.
    expect(decisions[0]!.code).toBe('KeyW');
  });

  it('ignores the key release of either half, because the pair already knows', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: BROWSER,
    });
    controller.feed({ code: 'KeyE', kind: 'press', at: 0 });
    expect(controller.feed({ code: 'KeyE', kind: 'release', at: 40 })).toEqual({
      type: 'none',
    });
    expect(
      accepted(controller.feed({ code: 'KeyW', kind: 'press', at: 45 })),
    ).toBe('mode');
    expect(controller.feed({ code: 'KeyW', kind: 'release', at: 90 })).toEqual({
      type: 'none',
    });
  });

  it('decides the same thing in the terminal and in the page', () => {
    // The one claim of this package: a worn ring must not mean two things.
    const byte = createRemoteController({ profile: KEYS, capabilities: R1 });
    const browser = createRemoteController({
      profile: KEYS,
      capabilities: BROWSER,
    });
    const press = (code: string, at: number): RemoteInput => ({
      code,
      kind: 'press',
      at,
    });

    byte.feed(press('KeyV', 0));
    browser.feed(press('KeyV', 0));
    browser.feed({ code: 'KeyV', kind: 'release', at: 700 });
    const inTerminal = accepted(byte.feed(press('KeyL', 700)));
    const inPage = accepted(browser.feed(press('KeyL', 700)));
    expect(inPage).toBe(inTerminal);
  });

  it('keeps a button it has no action for out of the way, rather than holding it open', () => {
    // A pair with nothing bound is still the ring's: the letters are claimed, and a
    // press says nothing is bound rather than waiting for a partner and then reporting
    // a half press for a button nobody has bound.
    const parsed = parseRemoteMap(
      'KeyV  describe\npair KeyV KeyL\npair KeyO KeyG',
      {
        modes: MODES,
      },
    );
    expect(parsed.errors).toEqual([]);
    const controller = createRemoteController({
      profile: {
        ...REMOTE_PROFILES.custom,
        status: 'confirmed',
        keys: parsed.keys,
        pairs: parsed.pairs,
        directions: parsed.directions,
      },
      capabilities: R1,
    });
    controller.feed({ code: 'KeyG', kind: 'press', at: 0 });
    const result = controller.feed({ code: 'KeyO', kind: 'press', at: 90 });
    expect(result.type).toBe('ignored');
    expect(result.type === 'ignored' ? result.decision.outcome : null).toEqual({
      accepted: false,
      reason: 'no-binding',
    });
  });
});

describe('a button whose meaning depends on what the app is doing', () => {
  /** `V`+`L` is the voice control: both composites, on one button. */
  function voice(state: Partial<RemoteAppState>, speechPause = true) {
    return createRemoteController({
      profile: KEYS,
      capabilities: { ...BROWSER, speechPause },
      state,
    });
  }

  it('holds the sentence where it is, and continues it from there', () => {
    const controller = voice({ speech: 'speaking' });
    controller.feed({ code: 'KeyV', kind: 'press', at: 0 });
    expect(
      accepted(controller.feed({ code: 'KeyL', kind: 'press', at: 50 })),
    ).toBe('speech-pause');

    controller.setState({ speech: 'paused' });
    controller.feed({ code: 'KeyV', kind: 'press', at: 5_000 });
    expect(
      accepted(controller.feed({ code: 'KeyL', kind: 'press', at: 5_050 })),
    ).toBe('speech-resume');
  });

  it('stops the voice on a surface that can only stop it', () => {
    // The press still means "give me back my ears". A dead button is the alternative.
    const controller = voice({ speech: 'speaking' }, false);
    controller.feed({ code: 'KeyV', kind: 'press', at: 0 });
    expect(
      accepted(controller.feed({ code: 'KeyL', kind: 'press', at: 50 })),
    ).toBe('stop');
  });

  it('describes when the app is quiet and the button has nothing to hold', () => {
    const controller = voice({ speech: 'idle' });
    controller.feed({ code: 'KeyV', kind: 'press', at: 0 });
    expect(
      accepted(controller.feed({ code: 'KeyL', kind: 'press', at: 50 })),
    ).toBe('describe');
  });

  it('refuses a bare pause on a surface that cannot pause', () => {
    const parsed = parseRemoteMap('Enter       speech-pause', { modes: MODES });
    expect(parsed.errors).toEqual([]);
    const controller = createRemoteController({
      profile: { ...REMOTE_PROFILES.custom, keys: parsed.keys },
      capabilities: { ...BROWSER, speechPause: false },
    });
    const result = controller.feed({ code: 'Enter', kind: 'press', at: 0 });
    expect(result.type === 'ignored' ? result.decision.outcome : null).toEqual({
      accepted: false,
      reason: 'command-unavailable',
    });
  });

  it('starts and stops the camera with one button, from what the camera is doing', () => {
    const stopped = createRemoteController({ profile: KEYS, capabilities: R1 });
    stopped.feed({ code: 'KeyN', kind: 'press', at: 0 });
    expect(
      accepted(stopped.feed({ code: 'KeyJ', kind: 'press', at: 50 })),
    ).toBe('run');

    const running = createRemoteController({
      profile: KEYS,
      capabilities: R1,
      state: { running: true },
    });
    running.feed({ code: 'KeyN', kind: 'press', at: 0 });
    expect(
      accepted(running.feed({ code: 'KeyJ', kind: 'press', at: 50 })),
    ).toBe('pause');
  });
});

describe('tuning', () => {
  it('lets a host trade speed against accidental presses', () => {
    const controller = createRemoteController({
      profile: STICK,
      capabilities: R1,
      tuning: { settleMs: 40 },
    });
    controller.feed({ code: 'ArrowUp', kind: 'press', at: 0 });
    expect(controller.tick(39)).toEqual([]);
    expect(controller.tick(40)).toHaveLength(1);
  });
});
