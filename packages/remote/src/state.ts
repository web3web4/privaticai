/**
 * The app state a press can depend on, and the commands that read it.
 *
 * Kept as data plus two functions so every state-dependent button is readable at
 * once, testable on its own, and extensible: a new state is a name in `types.ts`
 * and a case in {@link resolveCommand}, not a branch in each host.
 */
import type {
  RemoteAppState,
  RemoteCapabilities,
  RemoteCommand,
  RemoteCue,
  RemoteRunCommand,
} from './types.js';

/** What the app is doing when a host has told the controller nothing yet. */
export const INITIAL_APP_STATE: RemoteAppState = {
  speech: 'idle',
  running: false,
  recording: false,
};

/** Mid-sentence: the voice holds a sentence that has not finished. */
function midSentence(state: RemoteAppState): boolean {
  return state.speech !== 'idle';
}

/**
 * The state-dependent buttons, in one table.
 *
 * `pause-or-resume` and `stop-or-repeat` are one control each covering what would
 * otherwise be four buttons, because a worn ring cannot spare one per state. Both
 * mean "give me back my ears" while a sentence is playing, so a surface that cannot
 * hold a sentence stops it instead of refusing the press: `speechPause` decides
 * between the two, never a host.
 */
export function resolveCommand(
  command: RemoteCommand,
  state: RemoteAppState,
  capabilities: RemoteCapabilities,
): RemoteRunCommand {
  switch (command.action) {
    case 'stop-or-describe':
      return midSentence(state) ? { action: 'stop' } : { action: 'describe' };
    case 'stop-or-repeat':
      return midSentence(state)
        ? { action: 'stop' }
        : { action: 'repeat-last' };
    case 'pause-or-resume':
      if (!midSentence(state)) return { action: 'describe' };
      if (!capabilities.speechPause) return { action: 'stop' };
      return state.speech === 'paused'
        ? { action: 'speech-resume' }
        : { action: 'speech-pause' };
    case 'start-or-pause':
      return state.running ? { action: 'pause' } : { action: 'run' };
    case 'listen-or-send':
      // One button for a recording: the press that finds the microphone closed
      // opens it, the press that finds it open ends the sentence and sends it.
      return state.recording ? { action: 'send' } : { action: 'listen' };
    case 'ask-aloud':
      if (state.recording) return { action: 'send' };
      return capabilities.spokenQuestion
        ? { action: 'listen-question' }
        : { action: 'mode', mode: 'ask' };
    default:
      return command;
  }
}

/**
 * The confirmation a host plays for a command it carried out. Silencing has its
 * own cue because a person who just pressed "be quiet" must be able to tell the
 * press was heard from the speech actually ending, and from a voice that only
 * held its place.
 */
export function cueFor(command: RemoteRunCommand): RemoteCue {
  return command.action === 'stop' || command.action === 'speech-pause'
    ? 'stop'
    : 'accept';
}
