/**
 * The ring's buttons as a picture, so a label can be matched to a button a hand can
 * feel instead of to a place in a row.
 *
 * The arrangement is a fact about one device — the gear is four directions around a
 * centre, the top surface is four buttons two by two, the front is two buttons one
 * above the other — and only the pages draw it, so it lives here rather than in the
 * shared ring rules. Nothing else a cell shows comes from here: the words come from
 * core's mode table through the server, and the letters come from the map this
 * browser drives with.
 */
import type { AssistMode } from '@web3web4/privatic-core/types';
import {
  keyName,
  REMOTE_PROFILES,
  remoteControls,
  type RemoteCommand,
  type RemoteControl,
} from '@web3web4/privatic-remote';
import type { ModeDto } from '../shared/protocol';

/** What one button of the ring is to this app. */
export type RingCell =
  | { kind: 'mode'; mode: AssistMode }
  /** `J` `N`: the loop, so its meaning is the app's state, not a fixed action. */
  | { kind: 'run' }
  /** `L` `V`: the sentence that is being spoken right now. */
  | { kind: 'sentence' }
  /** `O` `G`: the microphone, so its meaning is whether a recording is open. */
  | { kind: 'mic' };

export interface RingKey {
  cell: RingCell;
  /** Where the button sits in its group, 1-based, counted as the diagram counts. */
  column: number;
  row: number;
  /** The two codes one press sends in keyboard mode, the pressed letter first. */
  codes: readonly [string, string];
}

export interface RingGroup {
  id: 'gear' | 'surface' | 'front';
  /** Names the group out loud: it is what a person reads before touching anything. */
  title: string;
  /** How the group feels under a finger, in one line. */
  note: string;
  columns: number;
  rows: number;
  keys: readonly RingKey[];
}

/**
 * The three groups, in the order the picker lists them: the front, then the gear, then
 * the top surface. The diagram in `docs/RING-MAP.md` follows the device instead and leads
 * with the gear, so this array is deliberately not that order — the positions *inside* a
 * group are the ring's, the order *between* groups is the page's.
 */
export const RING_GROUPS: readonly RingGroup[] = [
  {
    id: 'front',
    title: 'Front',
    note: 'Two buttons, one above the other.',
    columns: 1,
    rows: 2,
    keys: [
      { cell: { kind: 'mic' }, column: 1, row: 1, codes: ['KeyO', 'KeyG'] },
      {
        cell: { kind: 'sentence' },
        column: 1,
        row: 2,
        codes: ['KeyL', 'KeyV'],
      },
    ],
  },
  {
    id: 'gear',
    title: 'Gear',
    note: 'Forward at the top, then left and right, back at the bottom.',
    columns: 3,
    rows: 3,
    keys: [
      {
        cell: { kind: 'mode', mode: 'hazard' },
        column: 2,
        row: 1,
        codes: ['KeyW', 'KeyE'],
      },
      {
        cell: { kind: 'mode', mode: 'person' },
        column: 1,
        row: 2,
        codes: ['KeyA', 'KeyQ'],
      },
      {
        cell: { kind: 'mode', mode: 'find' },
        column: 3,
        row: 2,
        codes: ['KeyD', 'KeyC'],
      },
      {
        cell: { kind: 'mode', mode: 'guide' },
        column: 2,
        row: 3,
        codes: ['KeyX', 'KeyY'],
      },
    ],
  },
  {
    id: 'surface',
    title: 'Top surface',
    note: 'Four buttons, two by two, printed A B C D.',
    columns: 2,
    rows: 2,
    keys: [
      {
        cell: { kind: 'mode', mode: 'read' },
        column: 1,
        row: 1,
        codes: ['KeyU', 'KeyF'],
      },
      {
        cell: { kind: 'mode', mode: 'social' },
        column: 2,
        row: 1,
        codes: ['KeyH', 'KeyR'],
      },
      {
        cell: { kind: 'mode', mode: 'ask' },
        column: 1,
        row: 2,
        codes: ['KeyZ', 'KeyT'],
      },
      { cell: { kind: 'run' }, column: 2, row: 2, codes: ['KeyJ', 'KeyN'] },
    ],
  },
];

/** The buttons the shipped keyboard map binds, for a page where no ring is chosen. */
export const RING_KEY_CONTROLS: readonly RemoteControl[] = remoteControls(
  REMOTE_PROFILES['r1-keys'],
);

/**
 * The action words a button that is not a mode answers to, the closest first.
 *
 * The shipped map gives `J` `N`, `L` `V` and `O` `G` one composite each. A map written
 * on the Ring page may reach the same button with the plain actions, so the page looks
 * for the whole family rather than one word: what a cell stands for is the app's
 * action, not the word a map happens to use.
 */
const CELL_ACTIONS: Record<'run' | 'sentence' | 'mic', readonly string[]> = {
  run: ['start-or-pause', 'run', 'pause'],
  sentence: ['pause-or-resume', 'mute', 'speech-pause'],
  mic: ['listen-or-send', 'listen', 'send'],
};

function binds(command: RemoteCommand | undefined, cell: RingCell): boolean {
  if (!command) return false;
  if (cell.kind === 'mode') {
    // The spoken question button is the way into the `ask` mode.
    if (cell.mode === 'ask' && command.action === 'ask-aloud') return true;
    return command.action === 'mode' && command.mode === cell.mode;
  }
  return CELL_ACTIONS[cell.kind].includes(command.action);
}

/**
 * The letters to name one button with, in the order a press sends them.
 *
 * They come from the map in force, so a button a person bound themselves is named by
 * their own letters, and a button that map does not bind has none to show.
 */
export function ringLetters(
  key: RingKey,
  controls: readonly RemoteControl[],
): string {
  const control = controls.find(
    (candidate) =>
      binds(candidate.binding.single, key.cell) ||
      binds(candidate.binding.long, key.cell),
  );
  return (control?.codes ?? []).map(keyName).join(' then ');
}

/** The modes the arrangement gives a button, in the order a hand meets them. */
export const RING_MODES: readonly AssistMode[] = RING_GROUPS.flatMap((group) =>
  group.keys.flatMap((key) =>
    key.cell.kind === 'mode' ? [key.cell.mode] : [],
  ),
);

/**
 * Modes with no button on this ring, in the order the mode table has them.
 *
 * A mode added in the library has no button until someone reads one off the device,
 * and a page that showed only the ring would quietly stop offering it.
 */
export function modesWithoutAButton(modes: readonly ModeDto[]): ModeDto[] {
  return modes.filter((mode) => !RING_MODES.includes(mode.key));
}
