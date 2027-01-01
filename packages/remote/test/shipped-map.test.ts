/**
 * The ring as it ships, driven the way a browser receives it.
 *
 * The unit tests use small maps written for the rule they check. This file uses the
 * map that actually goes out, in the order the keys really arrive — a keydown for one
 * letter, a keydown for its partner, then both releases — because the shipped map is
 * where a rule that works in isolation can still add up to a ring that does nothing:
 * a binding on the wrong half, a letter the page also uses as a shortcut, a pair line
 * that lost its partner.
 */
import { describe, expect, it } from 'vitest';
import { createRemoteController } from '../src/controller.js';
import { claimedCodes, REMOTE_PROFILES } from '../src/profiles.js';
import type { RemoteCommand, RemoteResult } from '../src/types.js';

const KEYS = REMOTE_PROFILES['r1-keys'];
const BROWSER = {
  release: true,
  mediaKeys: true,
  quit: false,
  speechPause: true,
  mic: true,
  spokenQuestion: true,
} as const;
const TERMINAL = {
  release: false,
  mediaKeys: false,
  quit: true,
  speechPause: true,
  mic: false,
  spokenQuestion: false,
} as const;

type Controller = ReturnType<typeof createRemoteController>;

/** One press, as a page sees it: two letters a millisecond apart, then both let go. */
function press(
  c: Controller,
  at: number,
  codes: readonly string[],
  release = true,
): RemoteResult {
  let last: RemoteResult = { type: 'none' };
  for (const [i, code] of codes.entries()) {
    last = c.feed({ code, kind: 'press', at: at + i });
  }
  if (release) {
    for (const code of codes) c.feed({ code, kind: 'release', at: at + 90 });
  }
  return last;
}

function outcome(result: RemoteResult): RemoteCommand | string {
  if (result.type !== 'accepted') {
    const decided =
      result.type === 'ignored' ? result.decision.outcome : undefined;
    return decided && !decided.accepted ? decided.reason : result.type;
  }
  const { command } = result.accepted;
  return command.action === 'mode'
    ? { action: 'mode', mode: command.mode }
    : command;
}

describe('every button of the shipped keyboard map', () => {
  it('answers in either order, because the firmware decides which letter a press sends', () => {
    const expected: Record<string, RemoteCommand> = {
      KeyW: { action: 'mode', mode: 'hazard' },
      KeyA: { action: 'mode', mode: 'person' },
      KeyD: { action: 'mode', mode: 'find' },
      KeyX: { action: 'mode', mode: 'guide' },
      KeyU: { action: 'mode', mode: 'read' },
      KeyH: { action: 'mode', mode: 'social' },
      KeyZ: { action: 'listen-question' },
    };
    for (const [first, second] of KEYS.pairs) {
      const want = expected[first];
      if (!want) continue;
      for (const [at, codes] of [
        [1_000, [first, second]],
        [5_000, [second, first]],
      ] as const) {
        const controller = createRemoteController({
          profile: KEYS,
          capabilities: BROWSER,
        });
        expect(outcome(press(controller, at, codes))).toEqual(want);
        // One press is one decision: the releases and the wait after it owe nothing.
        expect(controller.tick(at + 9_000)).toEqual([]);
      }
    }
  });

  it('claims both halves of every button, because the page has shortcuts of its own', () => {
    expect(claimedCodes(KEYS)).toHaveLength(20);
    // A partner letter that is also a page shortcut is the whole reason both halves
    // are claimed: `a` and `h` would otherwise switch the page's mode on their own.
    expect(claimedCodes(KEYS)).toContain('KeyA');
    expect(claimedCodes(KEYS)).toContain('KeyH');
  });

  it('opens the microphone from either letter order, and refuses it where nothing can record', () => {
    const page = createRemoteController({
      profile: KEYS,
      capabilities: BROWSER,
    });
    expect(outcome(press(page, 0, ['KeyO', 'KeyG']))).toEqual({
      action: 'listen',
    });
    // The same button in the other order, because the firmware decides which letter a
    // press sends and nobody outside the device knows that order.
    const other = createRemoteController({
      profile: KEYS,
      capabilities: BROWSER,
    });
    expect(outcome(press(other, 0, ['KeyG', 'KeyO']))).toEqual({
      action: 'listen',
    });
    // The terminal reads a sentence through the page, so the button is refused with a
    // reason there rather than doing nothing at all.
    const terminal = createRemoteController({
      profile: KEYS,
      capabilities: TERMINAL,
    });
    expect(outcome(press(terminal, 0, ['KeyO', 'KeyG']))).toBe(
      'command-unavailable',
    );
  });

  it('takes a half press as a half press, rather than running a page shortcut', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: BROWSER,
    });
    // W is the letter a person presses first; the map line names the button by its
    // partner, E.
    expect(press(controller, 0, ['KeyW'], false).type).toBe('pending');
    // The partner never arrives: the wait ends with a reason, not a command.
    const decisions = controller.tick(10_000);
    expect(decisions.map((decision) => decision.outcome)).toEqual([
      { accepted: false, reason: 'pair-incomplete' },
    ]);
    // Named for the letter that was pressed. A log that said "E ignored" over a button
    // its owner calls W is a line nobody can act on.
    expect(decisions.map((decision) => decision.code)).toEqual(['KeyW']);
  });
});

describe('the two buttons whose meaning follows the app', () => {
  it('holds a sentence on one press and gives it back on the next', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: BROWSER,
    });
    controller.setState({ speech: 'idle', running: true });
    expect(outcome(press(controller, 0, ['KeyV', 'KeyL']))).toEqual({
      action: 'describe',
    });

    controller.setState({ speech: 'speaking' });
    expect(outcome(press(controller, 4_000, ['KeyL', 'KeyV']))).toEqual({
      action: 'speech-pause',
    });

    controller.setState({ speech: 'paused' });
    expect(outcome(press(controller, 8_000, ['KeyV', 'KeyL']))).toEqual({
      action: 'speech-resume',
    });
  });

  it('says the last sentence again when that button is held', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: BROWSER,
    });
    controller.setState({ speech: 'idle', running: true });
    controller.feed({ code: 'KeyV', kind: 'press', at: 0 });
    expect(
      outcome(controller.feed({ code: 'KeyL', kind: 'press', at: 1_000 })),
    ).toEqual({
      action: 'repeat-last',
    });
    controller.feed({ code: 'KeyL', kind: 'release', at: 1_400 });
    expect(controller.tick(20_000)).toEqual([]);
  });

  it('starts a stopped app and holds a running one', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: BROWSER,
    });
    controller.setState({ speech: 'idle', running: false });
    expect(outcome(press(controller, 0, ['KeyJ', 'KeyN']))).toEqual({
      action: 'run',
    });

    controller.setState({ running: true });
    expect(outcome(press(controller, 4_000, ['KeyN', 'KeyJ']))).toEqual({
      action: 'pause',
    });
  });

  it('says the status when top D is held, and asks by typing in a terminal', () => {
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: TERMINAL,
    });
    controller.setState({ speech: 'idle', running: true });
    controller.feed({ code: 'KeyJ', kind: 'press', at: 0 });
    expect(
      outcome(controller.feed({ code: 'KeyN', kind: 'press', at: 1_000 })),
    ).toEqual({ action: 'status' });
    expect(outcome(press(controller, 5_000, ['KeyZ', 'KeyT'], false))).toEqual({
      action: 'mode',
      mode: 'ask',
    });
  });

  it('gives a terminal the same answers as a page, with no release to help', () => {
    // A terminal never sees a letter let go, so a held press would be out of reach —
    // except that a paired button measures its own hold between its two letters.
    const controller = createRemoteController({
      profile: KEYS,
      capabilities: TERMINAL,
    });
    controller.setState({ speech: 'idle', running: true });
    expect(outcome(press(controller, 0, ['KeyE', 'KeyW'], false))).toEqual({
      action: 'mode',
      mode: 'hazard',
    });
    expect(outcome(press(controller, 5_000, ['KeyN', 'KeyJ'], false))).toEqual({
      action: 'pause',
    });

    controller.setState({ speech: 'idle' });
    controller.feed({ code: 'KeyL', kind: 'press', at: 10_000 });
    expect(
      outcome(controller.feed({ code: 'KeyV', kind: 'press', at: 11_000 })),
    ).toEqual({
      action: 'repeat-last',
    });
    // The same held press while a sentence is in the air is the emergency end of it.
    controller.setState({ speech: 'speaking' });
    controller.feed({ code: 'KeyL', kind: 'press', at: 20_000 });
    expect(
      outcome(controller.feed({ code: 'KeyV', kind: 'press', at: 21_000 })),
    ).toEqual({
      action: 'stop',
    });
    expect(controller.tick(30_000)).toEqual([]);
  });
});
