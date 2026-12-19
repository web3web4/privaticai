/**
 * Naming a ring button by pressing it: the steps, the words, and the map that comes
 * out of it.
 *
 * The press rules are tested in `packages/remote` and the key-ownership order in
 * `remote.test.ts`. What is tested here is the conversation: that a press is always
 * answered with a step a person can hear, that nothing is bound that was never
 * offered, and that every binding lands in the same text the Advanced box shows —
 * because a second copy of a mapping is a second way to be wrong.
 */
import { describe, expect, it } from 'vitest';
import { REMOTE_PROFILES } from '@web3web4/privatic-remote';
import { MODE_ORDER } from '@web3web4/privatic-core/modes';
import {
  describeCommand,
  keyName,
  parseRemoteMap,
  REMOTE_MAP_STARTER,
} from '@web3web4/privatic-remote';
import {
  canStop,
  choose,
  choosePressKind,
  choicesFor,
  LEARN_NAV,
  nameAnother,
  pressButton,
  reask,
  restingRemote,
  speakFor,
  startLearning,
  workingMap,
  type LearnState,
} from '../src/components/remote-learn';
import {
  captureMediaButton,
  keyCaptureHeld,
} from '../src/components/use-key-capture';

/** The map parser needs the modes a line may name; the page passes core's own list. */
const MODES = [...MODE_ORDER];

/** Waiting for one press. */
function waiting(map = ''): LearnState {
  return startLearning(restingRemote(map));
}

/** Waiting, then a press. */
function pressed(
  code: string,
  map = 'Enter        stop-or-describe\n',
): LearnState {
  return pressButton(waiting(map), code);
}

/** How far a key has been named: what it does, but not yet how it is pressed. */
function actionFor(code: string, action: string, map?: string): LearnState {
  return choose(pressed(code, map), action);
}

/** A button that has been pressed, answered, and bound. */
function bound(
  code: string,
  action: string,
  hold = false,
  map?: string,
): LearnState {
  return choosePressKind(actionFor(code, action, map), hold);
}

/** On to the next button, the only way out of a finished binding. */
function next(state: LearnState): LearnState {
  return nameAnother(state);
}

describe('the map a named button is added to', () => {
  it('renders a shipped map back as text, so naming one button keeps the rest', () => {
    const text = workingMap('r1-keys', '');
    expect(text).toContain('KeyV');
    // The ten buttons that answer with two letters stay paired in the text, or naming
    // one button would take the ring apart one letter at a time.
    expect(text.match(/^pair /gm)).toHaveLength(
      REMOTE_PROFILES['r1-keys'].pairs.length,
    );
    expect(parseRemoteMap(text, { modes: MODES }).errors).toEqual([]);
  });

  it('uses the map this browser wrote once it has one', () => {
    expect(workingMap('custom', 'KeyZ         mute\n')).toBe(
      'KeyZ         mute\n',
    );
  });

  it('starts from the example with nothing to go on', () => {
    expect(workingMap('off', '   ')).toBe(REMOTE_MAP_STARTER);
    expect(workingMap('custom', '')).toBe(REMOTE_MAP_STARTER);
  });
});

describe('what each step says', () => {
  it('says nothing until someone asks to name a button', () => {
    expect(speakFor(restingRemote())).toBe('');
    expect(choicesFor(restingRemote())).toEqual([]);
    expect(canStop(restingRemote())).toBe(false);
  });

  it('tells a person with no map what is about to happen', () => {
    expect(speakFor(waiting(''))).toContain('example map');
  });

  it('asks for one press and names the way out', () => {
    const said = speakFor(waiting('KeyZ mute'));
    expect(said).toContain('Press the button');
    expect(said).toContain('Escape');
    expect(said).not.toContain('example map');
  });

  it('asks the next question in the order a person can answer it', () => {
    const state = pressed('KeyZ');
    expect(speakFor(state)).toContain(keyName('KeyZ'));
    expect(speakFor(choose(state, 'mute'))).toContain('short press');
    expect(speakFor(choose(state, 'mode'))).toContain('Which mode');
    expect(speakFor(choose(choose(state, 'mute'), LEARN_NAV.short))).toContain(
      describeCommand({ action: 'mute' }),
    );
  });
});

describe('naming a button', () => {
  it('takes the key the browser reported, and a direction whatever way it is spelled', () => {
    expect(pressed('KeyZ').step).toEqual({
      kind: 'action',
      code: 'KeyZ',
      partner: null,
      at: 0,
    });
    expect(pressed('arrow:up').step).toMatchObject({
      kind: 'action',
      code: 'ArrowUp',
    });
    expect(pressed('ArrowUp').step).toMatchObject({
      kind: 'action',
      code: 'ArrowUp',
    });
  });

  it('explains a modifier and stays open for the next press', () => {
    const state = pressed('ShiftLeft');
    expect(state.step.kind).toBe('problem');
    expect(speakFor(state)).toContain('modifier');
    // The listener is still up, so the next press of a ring button is the answer.
    expect(pressButton(state, 'KeyZ').step).toEqual({
      kind: 'action',
      code: 'KeyZ',
      partner: null,
      at: 0,
    });
  });

  it('explains a key the browser could not name', () => {
    expect(pressed('').step.kind).toBe('problem');
    expect(speakFor(pressed(''))).toContain('could not name');
  });

  it('offers what a button can do in words, and never an action this page refuses', () => {
    const choices = choicesFor(pressed('KeyZ'));
    expect(choices[0]?.label).toBe(
      describeCommand({ action: 'stop-or-describe' }),
    );
    expect(choices.some((choice) => choice.value === 'quit')).toBe(false);
    expect(choices.some((choice) => choice.value === 'mode')).toBe(true);
    expect(
      choices.every((choice) => choice.label === choice.label.trim()),
    ).toBe(true);
  });

  it('lists every mode when the answer is a mode', () => {
    const state = choose(pressed('KeyZ'), 'mode');
    expect(state.step.kind).toBe('mode');
    expect(choicesFor(state).map((choice) => choice.value)).toEqual([
      ...MODE_ORDER,
    ]);
  });

  it('refuses an answer it never offered', () => {
    const state = pressed('KeyZ');
    expect(choose(state, 'quit')).toBe(state);
    expect(choose(state, 'nonsense')).toBe(state);
    expect(choose(choose(state, 'mode'), 'no-such-mode')).toEqual(
      choose(state, 'mode'),
    );
  });

  it('changes nothing while it is not asking', () => {
    const resting = restingRemote('KeyZ mute');
    expect(pressButton(resting, 'KeyZ')).toBe(resting);
    expect(choose(resting, 'mute')).toBe(resting);
    expect(reask(resting)).toBe(resting);
    // A finished binding holds still until the person asks for another button, so
    // a stray press cannot bind something they have already left behind.
    const finished = bound('KeyZ', 'mute');
    expect(pressButton(finished, 'KeyV')).toBe(finished);
  });
});

describe('the binding itself', () => {
  it('writes one line, in the text the map box shows', () => {
    const state = bound('KeyZ', 'mute');
    expect(state.step.kind).toBe('bound');
    const parsed = parseRemoteMap(state.map, { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.keys.KeyZ).toEqual({ single: { action: 'mute' } });
    expect(parsed.keys.Enter).toEqual({
      single: { action: 'stop-or-describe' },
    });
  });

  it('keeps the short press when the held one is named after it', () => {
    let state = bound('KeyZ', 'mute');
    state = choosePressKind(choose(pressed('KeyZ', state.map), 'stop'), true);
    const parsed = parseRemoteMap(state.map, { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.keys.KeyZ).toEqual({
      single: { action: 'mute' },
      long: { action: 'stop' },
    });
    expect(
      state.map.split('\n').filter((line) => line.startsWith('KeyZ')),
    ).toHaveLength(2);
  });

  it('replaces a binding instead of doubling it', () => {
    let state = bound('KeyZ', 'mute');
    state = bound('KeyZ', 'stop', false, next(state).map);
    expect(
      state.map.split('\n').filter((line) => line.startsWith('KeyZ')),
    ).toHaveLength(1);
    expect(parseRemoteMap(state.map, { modes: MODES }).keys.KeyZ).toEqual({
      single: { action: 'stop' },
    });
  });

  it('binds a mode, named in words and spelled the way a map spells it', () => {
    let state = choose(pressed('KeyZ'), 'mode');
    state = choose(state, 'hazard');
    expect(state.step).toEqual({
      kind: 'press',
      code: 'KeyZ',
      partner: null,
      command: { action: 'mode', mode: 'hazard' },
    });
    state = choosePressKind(state, false);
    expect(parseRemoteMap(state.map, { modes: MODES }).keys.KeyZ).toEqual({
      single: { action: 'mode', mode: 'hazard' },
    });
  });

  it('keeps the rules that come with a direction', () => {
    // A button bound to a direction has to keep the anti-brush rules, which the
    // parser gives to any `Arrow…` code it reads.
    const state = bound('ArrowUp', 'run');
    expect(parseRemoteMap(state.map, { modes: MODES }).directions).toContain(
      'ArrowUp',
    );
  });

  it('keeps notes and the rest of the map in place', () => {
    const original =
      '# my ring\nEnter        stop-or-describe\nKeyV         mute\n';
    expect(bound('KeyZ', 'mute', false, original).map).toBe(
      '# my ring\nEnter        stop-or-describe\nKeyV         mute\nKeyZ         mute\n',
    );
  });

  it('binds nothing for a key with no name, and leaves the map alone', () => {
    const map = 'Enter        stop-or-describe\n';
    const state = choosePressKind(
      {
        map,
        step: {
          kind: 'press',
          code: '',
          partner: null,
          command: { action: 'stop' },
        },
      },
      false,
    );
    expect(state.map).toBe(map);
    expect(state.step.kind).toBe('problem');
  });

  it('keeps what is bound when the person stops', () => {
    const state = bound('KeyZ', 'mute');
    const stopped = choose(state, LEARN_NAV.finish);
    expect(stopped.step.kind).toBe('arm');
    expect(stopped.map).toContain('KeyZ');
    expect(canStop(state)).toBe(true);
  });

  it('binds the action called `stop`, which is not the same answer as "I am done"', () => {
    // A map word and a wizard word once shared a spelling, and choosing to stop the
    // voice closed the wizard instead of binding anything.
    const state = bound('KeyZ', 'stop');
    expect(state.step.kind).toBe('bound');
    expect(parseRemoteMap(state.map, { modes: MODES }).keys.KeyZ).toEqual({
      single: { action: 'stop' },
    });
  });

  it('says what it just did, in the words it asked with', () => {
    const said = speakFor(bound('KeyZ', 'mute'));
    expect(said).toContain(keyName('KeyZ'));
    expect(said).toContain(describeCommand({ action: 'mute' }));
    expect(speakFor(bound('KeyZ', 'mute', true))).toContain('hold it down');
  });
});

describe('waiting', () => {
  it('says the same question again when nothing arrives', () => {
    const state = waiting('KeyZ mute');
    const again = reask(state);
    expect(again).not.toBe(state);
    expect(speakFor(again)).toBe(speakFor(state));
    expect(again.map).toBe(state.map);
  });

  it('keeps a problem open, and says it again too', () => {
    const problem = pressed('ShiftLeft');
    expect(reask(problem).step).toEqual(problem.step);
    expect(speakFor(reask(problem))).toBe(speakFor(problem));
  });

  it('offers one answer while it listens, and none of its own', () => {
    expect(choicesFor(waiting('KeyZ mute'))).toEqual([]);
    expect(
      choicesFor(pressed('ShiftLeft')).map((choice) => choice.value),
    ).toEqual([LEARN_NAV.another]);
  });

  it('keeps its own answers out of the words a map is written in', () => {
    // `@` can never be an action or a mode, so a wizard answer cannot be mistaken for
    // one — which is how `stop` once came to close the wizard instead of binding.
    const actions = choicesFor(pressed('KeyZ')).map((choice) => choice.value);
    const modes = choicesFor(choose(pressed('KeyZ'), 'mode')).map(
      (choice) => choice.value,
    );
    const navigation = choicesFor(bound('KeyZ', 'mute')).map(
      (choice) => choice.value,
    );
    expect(actions.filter((value) => value.startsWith('@'))).toEqual([]);
    expect(modes.filter((value) => value.startsWith('@'))).toEqual([]);
    expect(navigation).toEqual([LEARN_NAV.another, LEARN_NAV.finish]);
  });
});

describe('the media buttons', () => {
  it('are not held while no question is waiting', () => {
    // The page keeps its own claim on them, and a press that is not an answer to
    // anything stays a command.
    expect(keyCaptureHeld()).toBe(false);
    expect(captureMediaButton('MediaPlayPause')).toBe(false);
  });
});

describe('a button that answers with two letters', () => {
  /** One press of a paired button: the second letter a few milliseconds behind the first. */
  function pressedPair(first = 'KeyV', second = 'KeyL', map = ''): LearnState {
    return pressButton(pressButton(waiting(map), first, 1_000), second, 1_004);
  }

  it('asks one question, and says the button sends two letters', () => {
    const state = pressedPair();
    expect(state.step).toEqual({
      kind: 'action',
      code: 'KeyV',
      partner: 'KeyL',
      at: 1_000,
    });
    expect(speakFor(state)).toContain('two letters');
    // One button, so one answer: the second letter must not have opened a second step.
    expect(choicesFor(state).some((choice) => choice.value === 'mute')).toBe(
      true,
    );
  });

  it('binds the button once and writes the pairing, so both letters stay the ring', () => {
    const state = choosePressKind(choose(pressedPair(), 'mute'), false);
    const parsed = parseRemoteMap(state.map, { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.keys.KeyV).toEqual({ single: { action: 'mute' } });
    expect(parsed.pairs).toEqual([['KeyV', 'KeyL']]);
    expect(speakFor(state)).toContain('V and L');
  });

  it('takes a letter that comes much later as the next button', () => {
    // Two presses are tens of milliseconds apart at most, and a person pressing twice
    // asked for two answers. Only a letter in the same report is the same button.
    const state = pressButton(
      pressButton(waiting(), 'KeyV', 1_000),
      'KeyL',
      3_000,
    );
    expect(state.step).toMatchObject({
      kind: 'action',
      code: 'KeyV',
      partner: null,
    });
  });

  it('keeps a pairing the map already has, when the same button is named again', () => {
    const map = 'pair KeyL         KeyV\nKeyV         mute\n';
    const state = choosePressKind(
      choose(pressedPair('KeyL', 'KeyV', map), 'repeat-last'),
      false,
    );
    const parsed = parseRemoteMap(state.map, { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.pairs).toEqual([['KeyL', 'KeyV']]);
    expect(parsed.keys.KeyL).toEqual({ single: { action: 'repeat-last' } });
  });

  it('names both letters of a button on a shipped map, and keeps every other button', () => {
    const shipped = workingMap('r1-keys', '');
    // Naming the voice button again rewrites its line; the ten pairings survive it.
    const state = choosePressKind(
      choose(
        pressButton(pressButton(waiting(shipped), 'KeyV', 10), 'KeyL', 14),
        'mute',
      ),
      false,
    );
    const parsed = parseRemoteMap(state.map, { modes: MODES });
    expect(parsed.errors).toEqual([]);
    expect(parsed.pairs).toEqual(REMOTE_PROFILES['r1-keys'].pairs);
    expect(parsed.keys.KeyV!.single).toEqual({ action: 'mute' });
    // The held line the map already had is left alone: this wizard names one press,
    // and a button the person never asked about keeps doing what it did.
    expect(parsed.keys.KeyV!.long).toEqual({ action: 'stop-or-repeat' });
  });
});
