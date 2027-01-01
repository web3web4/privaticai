/**
 * Naming the buttons of a ring by pressing them.
 *
 * Someone wearing a ring cannot read a key code out of a log and type it into a
 * box. What works is the other question: "what should this button do?", answered by
 * pressing the button and choosing words. This module is that conversation as a
 * state machine — no DOM, no timers, no storage — so every branch is a function call
 * in a test, and the words it produces are the words both a screen reader and a
 * synthetic voice say.
 *
 * The map is not held here in a second form. Each binding is written into the same
 * text the Advanced box shows, through the package's own writer, so what a person
 * pressed and what the page saves cannot drift apart.
 */
import { MODES, MODE_ORDER } from '@web3web4/privatic-core/modes';
import type { AssistMode } from '@web3web4/privatic-core/types';
import {
  describeCommand,
  keyName,
  normalizeCode,
  REMOTE_MAP_STARTER,
  REMOTE_PROFILES,
  renderRemoteMap,
  writeRemoteMapLine,
  writeRemotePair,
  type RemoteCommand,
  type RemoteProfileId,
} from '@web3web4/privatic-remote';

/** One answer a person can choose, in the words they hear. */
export interface LearnChoice {
  value: string;
  label: string;
}

export type LearnStep =
  /** Nothing is being named; the wizard offers its first button. */
  | { kind: 'arm' }
  /**
   * Waiting for a press. `note` is anything the person should hear before they
   * press, such as the fact that an example map is about to become theirs.
   */
  | { kind: 'waiting'; note: string | null }
  /** A key was named and cannot be: with the reason. */
  | { kind: 'problem'; code: string; reason: string }
  /**
   * The key is known; what should it do?
   *
   * `partner` is the second letter of the same press, when one arrived: some rings
   * answer a press with one code and the release with another, and those two letters
   * are one button. `at` is when the first letter arrived, which is how the second is
   * recognised as belonging to it rather than as the next button.
   */
  | { kind: 'action'; code: string; partner: string | null; at: number }
  /** The chosen action needs a mode. */
  | { kind: 'mode'; code: string; partner: string | null }
  /** Short press or held? */
  | {
      kind: 'press';
      code: string;
      partner: string | null;
      command: RemoteCommand;
    }
  /** Bound, and already saved. */
  | {
      kind: 'bound';
      code: string;
      partner: string | null;
      command: RemoteCommand;
      hold: boolean;
    };

export interface LearnState {
  step: LearnStep;
  /** The map as it stands after every binding made in this session. */
  map: string;
}

/** What a person is asked while the page listens for one key. */
const ASK_FOR_KEY = 'Press the button you want to name. Press Escape to stop.';

const STARTED_FROM_EXAMPLE =
  'You had no map of your own, so this starts from the example map: the buttons that work in a browser.';

/** Bound by a key that arrived without a name. */
const NO_NAME =
  'This browser could not name that key, so nothing can be bound to it.';

/** Bound by a key that is only ever pressed with another one. */
const MODIFIER =
  'That is a modifier key — Shift, Control, Alt or Command. A ring button has to send a key of its own, so this one cannot be named here.';

/**
 * How long after one letter a second letter counts as the same press.
 *
 * The two letters of one button arrive a few milliseconds apart — the firmware sends
 * both in one report. Two separate presses are tens of milliseconds further apart than
 * that, so the window only has to be wider than one USB report and narrower than a
 * person pressing twice.
 */
const PARTNER_WINDOW_MS = 150;

/** Said once, when a press turns out to answer with two letters. */
function partnerNote(codes: string): string {
  return `That is one button answering with two letters: ${codes}. They stay together.`;
}

/**
 * What a button can be told to do on this page, in the order a person hears it:
 * the keys that matter in an emergency first.
 *
 * `quit` is left out on purpose. A browser page cannot close its own tab, so the
 * shared rules would refuse a button the wizard just promised; the typed map still
 * accepts it, because a terminal can end a run.
 */
const ACTIONS: readonly RemoteCommand[] = [
  { action: 'stop-or-describe' },
  { action: 'stop' },
  { action: 'describe' },
  { action: 'repeat-last' },
  { action: 'mute' },
  { action: 'ask-aloud' },
  { action: 'status' },
  { action: 'mode-next' },
  { action: 'mode-previous' },
  { action: 'run' },
  { action: 'pause' },
];

/** The word a map uses for an action, which is also the value of its choice. */
function actionValue(command: RemoteCommand): string {
  return command.action;
}

const COMMAND_BY_ACTION: Record<string, RemoteCommand> = Object.fromEntries(
  ACTIONS.map((command) => [actionValue(command), command]),
);

/** The choice that leads to the mode list rather than straight to a binding. */
const MODE_CHOICE = 'mode';

/**
 * The wizard's own answers, as opposed to an action a map can hold.
 *
 * The `@` is what keeps them apart: `stop` is the word a map uses for stop-the-voice,
 * so an answer that means "I am finished" cannot be spelled the same way. A collision
 * here is silent — the binding is never written — which is why the values come from
 * this table instead of a literal at each use.
 */
export const LEARN_NAV = {
  another: '@another',
  finish: '@finish',
  short: '@short',
  held: '@held',
} as const;

/** A wizard that is open and asking for nothing. */
export function restingRemote(map = ''): LearnState {
  return { step: { kind: 'arm' }, map };
}

/**
 * The text a named button is added to: the map this browser drives the page with now.
 *
 * A shipped map is not text anywhere a page can read it, so it is rendered back
 * first. Otherwise naming one button would replace the eight buttons in use with the
 * one that was just named. With no map at all the example comes along, so the box a
 * person ends up in Advanced is one they can read.
 */
export function workingMap(
  chosen: 'off' | RemoteProfileId,
  map: string,
): string {
  const shipped = chosen !== 'off' && chosen !== 'custom';
  const text = shipped ? renderRemoteMap(REMOTE_PROFILES[chosen]) : map;
  return text.trim() === '' ? REMOTE_MAP_STARTER : text;
}

/**
 * Start asking. A person with no map of their own is not left binding one key on an
 * empty page: the example map comes along first, so the ring does something from the
 * second press on.
 */
export function startLearning(state: LearnState): LearnState {
  const empty = state.map.trim() === '';
  return {
    map: empty ? REMOTE_MAP_STARTER : state.map,
    step: { kind: 'waiting', note: empty ? STARTED_FROM_EXAMPLE : null },
  };
}

/**
 * Nothing arrived in time, so the question is worth saying again.
 *
 * The state comes back as a new object on purpose: the step is unchanged, and a page
 * that speaks each new state is what says it a second time.
 */
export function reask(state: LearnState): LearnState {
  if (state.step.kind !== 'waiting' && state.step.kind !== 'problem')
    return state;
  return { ...state, step: { ...state.step } };
}

/**
 * One key arrived. Anything the browser could name goes on to be bound; a modifier
 * and an unnamed key are explained where they stand, and the listener stays open so
 * the next press of a ring button is the answer.
 *
 * A second letter just after the first is the same button, not a second question: it
 * is remembered so the binding and the pairing are both written at the end. Without
 * `at` there is nothing to compare, and a late key is a new press — a person who
 * pressed twice asked twice.
 */
export function pressButton(
  state: LearnState,
  code: string,
  at?: number,
): LearnState {
  const { step } = state;
  if (step.kind === 'action') {
    const arrived = normalizeCode(code);
    if (
      at === undefined ||
      step.partner !== null ||
      arrived === '' ||
      arrived === step.code ||
      Math.abs(at - step.at) > PARTNER_WINDOW_MS
    ) {
      return state;
    }
    return { ...state, step: { ...step, partner: arrived } };
  }
  if (step.kind !== 'waiting' && step.kind !== 'problem') return state;
  const key = normalizeCode(code);
  if (key === '' || key === 'Unidentified') {
    return { ...state, step: { kind: 'problem', code, reason: NO_NAME } };
  }
  if (isModifier(key)) {
    return { ...state, step: { kind: 'problem', code: key, reason: MODIFIER } };
  }
  return {
    ...state,
    step: { kind: 'action', code: key, partner: null, at: at ?? 0 },
  };
}

/**
 * What this button should do. An unknown value changes nothing: a choice the wizard
 * never offered is not a reason to bind something.
 */
export function chooseAction(state: LearnState, value: string): LearnState {
  if (state.step.kind !== 'action') return state;
  const { code, partner } = state.step;
  if (value === MODE_CHOICE)
    return { ...state, step: { kind: 'mode', code, partner } };
  const command = COMMAND_BY_ACTION[value];
  if (!command) return state;
  return { ...state, step: { kind: 'press', code, partner, command } };
}

/** Which mode, for the one action that needs one. */
export function chooseMode(state: LearnState, mode: string): LearnState {
  if (state.step.kind !== 'mode') return state;
  if (!MODE_ORDER.includes(mode as AssistMode)) return state;
  return {
    ...state,
    step: {
      kind: 'press',
      code: state.step.code,
      partner: state.step.partner,
      command: { action: 'mode', mode },
    },
  };
}

/**
 * Whether this button means a short press or a held one, and the binding itself:
 * the line goes into the map here, and the caller saves what comes back.
 */
export function choosePressKind(state: LearnState, hold: boolean): LearnState {
  if (state.step.kind !== 'press') return state;
  const { code, partner, command } = state.step;
  const mapped = writeRemoteMapLine(state.map, code, command, hold);
  if (mapped === null)
    return { ...state, step: { kind: 'problem', code, reason: NO_NAME } };
  // Both halves are one button: without the pairing the second letter would go back to
  // being an ordinary key, and the page would run its own shortcut for it.
  const map = partner
    ? (writeRemotePair(mapped, code, partner) ?? mapped)
    : mapped;
  return { map, step: { kind: 'bound', code, partner, command, hold } };
}

/** On to the next button, with the binding already in the map. */
export function nameAnother(state: LearnState): LearnState {
  return { ...state, step: { kind: 'waiting', note: null } };
}

/** Stop naming buttons. The bindings made so far stay made. */
export function stopLearning(state: LearnState): LearnState {
  return { ...state, step: { kind: 'arm' } };
}

/** One step further, for the value a choice carries. */
export function choose(state: LearnState, value: string): LearnState {
  if (value === LEARN_NAV.finish) return stopLearning(state);
  if (value === LEARN_NAV.another) return nameAnother(state);
  if (value === LEARN_NAV.short) return choosePressKind(state, false);
  if (value === LEARN_NAV.held) return choosePressKind(state, true);
  switch (state.step.kind) {
    case 'action':
      return chooseAction(state, value);
    case 'mode':
      return chooseMode(state, value);
    default:
      return state;
  }
}

/** The answers this step offers, in the order they are read out. */
export function choicesFor(state: LearnState): LearnChoice[] {
  switch (state.step.kind) {
    case 'action':
      return [
        ...ACTIONS.map((command) => ({
          value: actionValue(command),
          label: describeCommand(command),
        })),
        {
          value: MODE_CHOICE,
          label: 'Ask about one of the modes — it asks which one',
        },
      ];
    case 'mode':
      return MODE_ORDER.map((mode) => ({
        value: mode,
        label: MODES[mode].label,
      }));
    case 'press':
      return [
        { value: LEARN_NAV.short, label: 'A short press' },
        { value: LEARN_NAV.held, label: 'Held down' },
      ];
    case 'bound':
      return [
        { value: LEARN_NAV.another, label: 'Name another button' },
        { value: LEARN_NAV.finish, label: 'That is everything' },
      ];
    case 'problem':
      return [{ value: LEARN_NAV.another, label: 'Press another button' }];
    default:
      return [];
  }
}

/**
 * The one sentence this step says out loud. Empty for `arm`: a page that talks the
 * moment it opens is not a page anyone asked to be talked to.
 */
export function speakFor(state: LearnState): string {
  const { step } = state;
  switch (step.kind) {
    case 'waiting':
      return step.note ? `${step.note} ${ASK_FOR_KEY}` : ASK_FOR_KEY;
    case 'problem':
      return `${step.reason} Press another button, or Escape to stop.`;
    case 'action':
      return step.partner
        ? `${partnerNote(buttonName(step.code, step.partner))} What should it do?`
        : `You pressed ${keyName(step.code)}. What should it do?`;
    case 'mode':
      return 'Which mode? The choices are listed below.';
    case 'press':
      return 'Was that a short press, or did you hold the button down?';
    case 'bound':
      return `${buttonName(step.code, step.partner)} now ${describeCommand(step.command)}${
        step.hold ? ' when you hold it down' : ''
      }.`;
    case 'arm':
      return '';
  }
}

/** The buttons of a step a person can stop, so Escape always has somewhere to go. */
export function canStop(state: LearnState): boolean {
  return state.step.kind !== 'arm';
}

/** How one button is named when it answers with two letters. */
function buttonName(code: string, partner: string | null): string {
  return partner ? `${keyName(code)} and ${keyName(partner)}` : keyName(code);
}

/** A key that only ever means something next to another key. */
function isModifier(code: string): boolean {
  return /^(Shift|Control|Alt|AltGraph|Meta|OS)(Left|Right)?$/.test(code);
}
