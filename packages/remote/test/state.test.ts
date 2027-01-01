/**
 * The buttons whose meaning depends on what the app is doing, tested as the table
 * it is: every state on every axis, against a surface that can hold a voice and one
 * that cannot. A host never sees a composite, so what is settled here is the whole
 * rule.
 */
import { describe, expect, it } from 'vitest';
import { cueFor, INITIAL_APP_STATE, resolveCommand } from '../src/state.js';
import type {
  RemoteAppState,
  RemoteCapabilities,
  RemoteCommand,
} from '../src/types.js';

const PAUSABLE = {
  release: true,
  mediaKeys: true,
  quit: true,
  speechPause: true,
  mic: true,
  spokenQuestion: true,
} as const;
const PLAIN = {
  release: true,
  mediaKeys: true,
  quit: true,
  speechPause: false,
  mic: false,
  spokenQuestion: false,
} as const;

function speaking(state: Partial<RemoteAppState> = {}): RemoteAppState {
  return { ...INITIAL_APP_STATE, speech: 'speaking', ...state };
}

function action(
  command: RemoteCommand,
  state: RemoteAppState,
  caps: RemoteCapabilities,
): string {
  return resolveCommand(command, state, caps).action;
}

describe('the voice button', () => {
  const pause = { action: 'pause-or-resume' } as const;

  it('holds a sentence, and gives it back from where it stopped', () => {
    expect(action(pause, speaking(), PAUSABLE)).toBe('speech-pause');
    expect(
      action(pause, { ...INITIAL_APP_STATE, speech: 'paused' }, PAUSABLE),
    ).toBe('speech-resume');
  });

  it('stops the voice on a surface that can only stop it, and paused counts as mid-sentence', () => {
    expect(action(pause, speaking(), PLAIN)).toBe('stop');
    expect(
      action(pause, { ...INITIAL_APP_STATE, speech: 'paused' }, PLAIN),
    ).toBe('stop');
  });

  it('describes when the app is quiet, so no button is wasted', () => {
    expect(action(pause, INITIAL_APP_STATE, PAUSABLE)).toBe('describe');
  });

  const repeat = { action: 'stop-or-repeat' } as const;

  it('means be quiet while a sentence plays, held or not, and says it again when quiet', () => {
    expect(action(repeat, speaking(), PAUSABLE)).toBe('stop');
    expect(
      action(repeat, { ...INITIAL_APP_STATE, speech: 'paused' }, PAUSABLE),
    ).toBe('stop');
    expect(action(repeat, INITIAL_APP_STATE, PAUSABLE)).toBe('repeat-last');
  });

  it('still stops for the emergency button while a sentence is held', () => {
    const held = { ...INITIAL_APP_STATE, speech: 'paused' } as const;
    expect(action({ action: 'stop-or-describe' }, held, PAUSABLE)).toBe('stop');
  });
});

describe('the camera button', () => {
  const start = { action: 'start-or-pause' } as const;

  it('reads the camera, not the voice', () => {
    expect(action(start, INITIAL_APP_STATE, PAUSABLE)).toBe('run');
    expect(
      action(start, { ...INITIAL_APP_STATE, running: true }, PAUSABLE),
    ).toBe('pause');
    // A held sentence does not change what the camera control does.
    expect(action(start, speaking({ running: true }), PAUSABLE)).toBe('pause');
  });
});

describe('the microphone button', () => {
  const mic = { action: 'listen-or-send' } as const;

  it('opens a recording, and the next press ends it and sends it', () => {
    expect(action(mic, INITIAL_APP_STATE, PAUSABLE)).toBe('listen');
    expect(
      action(mic, { ...INITIAL_APP_STATE, recording: true }, PAUSABLE),
    ).toBe('send');
    // Neither the voice nor the camera changes which half of the press this is.
    expect(
      action(mic, speaking({ running: true, recording: true }), PAUSABLE),
    ).toBe('send');
  });
});

describe('the question button', () => {
  const ask = { action: 'ask-aloud' } as const;

  it('records a question where it can, and falls back to the ask mode where it cannot', () => {
    expect(resolveCommand(ask, INITIAL_APP_STATE, PAUSABLE).action).toBe(
      'listen-question',
    );
    expect(
      action(ask, { ...INITIAL_APP_STATE, recording: true }, PAUSABLE),
    ).toBe('send');
    expect(resolveCommand(ask, INITIAL_APP_STATE, PLAIN)).toEqual({
      action: 'mode',
      mode: 'ask',
    });
  });
});

describe('every other button', () => {
  it('means the same thing in every state', () => {
    const commands: RemoteCommand[] = [
      { action: 'describe' },
      { action: 'stop' },
      { action: 'repeat-last' },
      { action: 'speech-pause' },
      { action: 'speech-resume' },
      { action: 'listen' },
      { action: 'send' },
      { action: 'mute' },
      { action: 'run' },
      { action: 'pause' },
      { action: 'mode-next' },
      { action: 'mode-previous' },
      { action: 'mode', mode: 'read' },
      { action: 'quit' },
    ];
    const states: RemoteAppState[] = [
      INITIAL_APP_STATE,
      speaking(),
      { speech: 'paused', running: true, recording: false },
      { speech: 'idle', running: false, recording: true },
    ];
    for (const command of commands) {
      for (const state of states) {
        expect(resolveCommand(command, state, PAUSABLE)).toEqual(command);
      }
    }
  });

  it('says a held sentence is worth a stop cue and a resumed one is not', () => {
    expect(cueFor({ action: 'stop' })).toBe('stop');
    expect(cueFor({ action: 'speech-pause' })).toBe('stop');
    expect(cueFor({ action: 'speech-resume' })).toBe('accept');
    expect(cueFor({ action: 'describe' })).toBe('accept');
  });
});
