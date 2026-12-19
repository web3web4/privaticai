/**
 * The mode picker as the ring it is driven with.
 *
 * The seven modes are one row in the mode table and three groups on a finger, and a
 * person wearing the ring has to match one to the other. Drawing the picker in the
 * ring's own positions — the gear's four directions, the four buttons of the two-by-two
 * top surface, the two on the front — turns that match into a glance. The diagram in
 * `docs/RING-MAP.md` is the same arrangement in the same words.
 *
 * A cell shows what a mode is called and nothing else. The two letters a press sends
 * belong to the ring, so they go in the tooltip and in the accessible name: a person
 * wearing the ring hears them, a person at the keyboard is not shown keys that are not
 * theirs. The buttons that are not modes sit where they sit and call the page's own
 * actions, so one screen cannot offer two versions of the same thing.
 *
 * `showHint` is the page asking for the roomier look: the words a button answers to
 * under its label, and the note that says how a group feels under a finger. The letters
 * stay in the name and the tooltip either way, because on the page you work from this
 * has to stay a picture of a ring.
 */
'use client';

import type { AssistMode } from '@web3web4/privatic-core/types';
import type { RemoteControl } from '@web3web4/privatic-remote';
import type { ModeDto } from '../shared/protocol';
import {
  modesWithoutAButton,
  RING_GROUPS,
  RING_KEY_CONTROLS,
  ringLetters,
  type RingKey,
} from './ring-layout';

interface Props {
  modes: ModeDto[];
  current: AssistMode | undefined;
  disabled: boolean;
  /** The map this browser drives the ring with; empty when it drives no ring. */
  controls: readonly RemoteControl[];
  running: boolean;
  voiceOn: boolean;
  /** Whether a sentence can be recorded from this page right now. */
  canListen: boolean;
  /** Whether the microphone is open and recording. */
  listening: boolean;
  /** The page of modes has room to say what a mode looks for; the picker under the picture does not. */
  showHint?: boolean;
  onSelect: (mode: AssistMode) => void;
  onToggleRun: () => void;
  onToggleVoice: () => void;
  onMic: () => void;
}

/** What one button of the ring is right now, decided once so both looks agree. */
interface CellView {
  text: string;
  /** The whole button in words, because the visible text is only half of it. */
  name: string;
  /** The tooltip: the ring's letters, and what the button does. */
  tip: string;
  /** The line a card shows under its label; a bar cell has no room for one. */
  sub?: string;
  active: boolean;
  /** Whether this cell is a choice out of a set, which is what `now` is for. */
  badge?: boolean;
  /** Whether this button is a switch or a choice with a state, which is not every cell. */
  pressed?: boolean;
  disabled: boolean;
  onSelect: () => void;
}

interface CellState {
  modes: ReadonlyMap<AssistMode, ModeDto>;
  current: AssistMode | undefined;
  disabled: boolean;
  controls: readonly RemoteControl[];
  running: boolean;
  voiceOn: boolean;
  canListen: boolean;
  listening: boolean;
  onSelect: (mode: AssistMode) => void;
  onToggleRun: () => void;
  onToggleVoice: () => void;
  onMic: () => void;
}

export function RingPad({
  modes,
  current,
  disabled,
  controls,
  running,
  voiceOn,
  canListen,
  listening,
  showHint = false,
  onSelect,
  onToggleRun,
  onToggleVoice,
  onMic,
}: Props) {
  const state: CellState = {
    modes: new Map(modes.map((mode) => [mode.key, mode])),
    current,
    disabled,
    // With no ring chosen the picture is still the ring's, so the shipped keyboard map
    // names the buttons. A ring that is chosen and binds nothing shows no letters: the
    // person's own map is the only answer there.
    controls: controls.length > 0 ? controls : RING_KEY_CONTROLS,
    running,
    voiceOn,
    canListen,
    listening,
    onSelect,
    onToggleRun,
    onToggleVoice,
    onMic,
  };
  const withoutAButton = modesWithoutAButton(modes);
  // Bounded columns, because a group is only as wide as its cells: `1fr` alone is
  // `minmax(auto, 1fr)`, so one wide label would widen its own group and the three would
  // stop lining up. The minimum is what the gear's three columns shrink to when the page
  // itself is narrow, so the diamond keeps its shape and only the cells narrow.
  const cell = showHint ? 'minmax(150px, 210px)' : 'minmax(92px, 140px)';
  const columns = (count: number) => `repeat(${count}, ${cell})`;

  return (
    <div
      className="flex flex-col items-start gap-4"
      role="group"
      aria-label="Assist mode"
    >
      {RING_GROUPS.map((group) => (
        <div
          key={group.id}
          className="flex flex-col gap-2"
          role="group"
          aria-label={group.title}
        >
          <p className="m-0 text-[0.78rem] font-[650] text-muted uppercase">
            {group.title}
          </p>
          <div
            className="grid gap-2"
            style={{
              gridTemplateColumns: columns(group.columns),
              gridTemplateRows: `repeat(${group.rows}, 1fr)`,
            }}
          >
            {group.keys.map((key) => (
              <div
                key={key.codes.join('+')}
                style={{ gridColumnStart: key.column, gridRowStart: key.row }}
              >
                <Cell
                  view={viewFor(key, state)}
                  showHint={showHint}
                />
              </div>
            ))}
          </div>
          {showHint && (
            <p className="m-0 max-w-[24ch] text-[0.74rem] leading-[1.4] text-muted">
              {group.note}
            </p>
          )}
        </div>
      ))}

      {withoutAButton.length > 0 && (
        <div
          className="flex flex-col gap-2"
          role="group"
          aria-label="No button on the ring"
        >
          <p className="m-0 text-[0.78rem] font-[650] text-muted uppercase">
            No button on the ring
          </p>
          <div
            className="grid gap-2"
            style={{
              gridTemplateColumns: columns(2),
              gridAutoRows: '1fr',
            }}
          >
            {withoutAButton.map((mode) => (
              <Cell
                key={mode.key}
                view={{
                  text: mode.label,
                  name: `${mode.label}, keyboard key ${mode.keyHint}`,
                  tip: `Key ${mode.keyHint}`,
                  sub: mode.hint,
                  active: mode.key === current,
                  badge: true,
                  pressed: mode.key === current,
                  disabled,
                  onSelect: () => onSelect(mode.key),
                }}
                showHint={showHint}
              />
            ))}
          </div>
        </div>
      )}

      {showHint && (
        <p className="m-0 w-full text-[0.74rem] leading-[1.4] text-muted">
          Inside each group the buttons are where the ring has them. A button’s
          tooltip names the letters one press of it sends, in the order they
          arrive.
        </p>
      )}
    </div>
  );
}

/**
 * The letters a press sends come from the map in force, so a button someone bound
 * themselves is named by their own letters and a button that map does not bind has none
 * to show. `ringLetters()` answers `''` for that, and a name ending in a comma is not a
 * name, so every phrase below is built from the parts that exist.
 */
function viewFor(key: RingKey, state: CellState): CellView {
  const letters = ringLetters(key, state.controls);
  const ring = letters ? `ring ${letters}` : '';
  const named = (...parts: (string | false)[]): string =>
    parts.filter(Boolean).join(', ');
  const tipped = (...parts: (string | false)[]): string =>
    parts.filter(Boolean).join(' · ');
  const upper = letters ? `Ring ${letters}` : '';

  if (key.cell.kind === 'mode') {
    const mode = state.modes.get(key.cell.mode);
    const keyHint = mode ? `key ${mode.keyHint}` : '';
    return {
      text: mode?.label ?? key.cell.mode,
      name: named(mode?.label ?? key.cell.mode, ring, keyHint),
      tip: tipped(upper, keyHint),
      sub: mode?.hint,
      active: mode?.key === state.current,
      badge: true,
      pressed: mode?.key === state.current,
      // A mode the library no longer has keeps its button and does nothing: the ring
      // still sends those letters, and a press must not run a page shortcut instead.
      disabled: state.disabled || !mode,
      onSelect: () => {
        if (mode) state.onSelect(mode.key);
      },
    };
  }

  if (key.cell.kind === 'run') {
    const what = 'Start the app, or pause it';
    return {
      text: state.running ? 'Stop' : 'Start',
      name: named(what, ring),
      tip: tipped(upper, what),
      sub: what,
      active: false,
      disabled: state.disabled,
      onSelect: state.onToggleRun,
    };
  }

  if (key.cell.kind === 'sentence') {
    const what = "This tab's voice on or off";
    return {
      text: state.voiceOn ? 'Voice on' : 'Voice off',
      name: named(what, ring),
      tip: tipped(
        upper,
        what,
        'On the ring, a short press pauses the sentence and a held press ends it',
      ),
      sub: what,
      active: state.voiceOn,
      pressed: state.voiceOn,
      disabled: state.disabled,
      onSelect: state.onToggleVoice,
    };
  }

  const what = state.listening ? 'Send what you said' : 'Speak a sentence';
  return {
    text: state.listening ? 'Send' : 'Speak',
    name: named(what, ring),
    tip: tipped(
      upper,
      'Speak into the microphone, then hear it in both languages',
      state.canListen ? '' : 'Switch the conversation on to use it',
    ),
    sub: what,
    active: state.listening,
    pressed: state.listening,
    disabled: state.disabled || !state.canListen,
    onSelect: state.onMic,
  };
}

function Cell({ view, showHint }: { view: CellView; showHint: boolean }) {
  // Every button of the ring is the same size, so a cell is never shorter than a full one:
  // a grid row only grows to the tallest cell of its own group, and without this floor the
  // front pair renders visibly smaller than the groups beside it. Both floors clear the
  // 44px target (D40).
  return (
    <button
      type="button"
      className={
        (showHint
          ? 'flex h-full min-h-[132px] w-full flex-col items-start gap-1 px-[0.9rem] py-3 text-left'
          : 'flex h-full min-h-[84px] w-full items-center justify-center px-[0.5rem] text-center') +
        (view.active
          ? ' border-accent bg-[rgba(77,163,255,0.16)] font-[650]'
          : '')
      }
      aria-label={view.name}
      aria-pressed={view.pressed}
      disabled={view.disabled}
      title={view.tip || undefined}
      onClick={view.onSelect}
    >
      <span className="flex items-center gap-[0.4em]">
        {view.text}
        {showHint && view.badge && view.active && (
          <span className="text-[0.78rem] font-bold text-accent uppercase">
            now
          </span>
        )}
      </span>
      {showHint && view.sub && (
        <span className="text-[0.78rem] leading-[1.4] text-muted">
          {view.sub}
        </span>
      )}
    </button>
  );
}
