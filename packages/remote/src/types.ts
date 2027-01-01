/**
 * The shared vocabulary between a host's key events and the app's actions.
 *
 * Nothing here mentions a keyboard API, a terminal, the engine or speech: a
 * browser and a raw stdin reader must produce the same `RemoteInput` and
 * receive the same `RemoteDecision`, because a person wearing a ring must not
 * get two different sets of rules depending on which host is open.
 */

/** What happened to one key. `repeat` only exists where the host can tell. */
export type RemoteInputKind = 'press' | 'repeat' | 'release';

/** One key event, already named in the one canonical spelling. */
export interface RemoteInput {
  /** Canonical code, e.g. `ArrowUp`, `Enter`, `MediaPlayPause`. */
  code: string;
  kind: RemoteInputKind;
  /** Milliseconds from the host's clock. Only differences are used. */
  at: number;
  /** What the host actually received, for the key logger (defaults to `code`). */
  raw?: string;
}

/**
 * A command whose meaning depends on what the app is doing. {@link resolveCommand}
 * turns each one into a leaf before a host sees it, so no host handles both cases
 * of a button. `stop-or-describe` is the emergency button; the others are the
 * buttons a single worn control has to cover — one for the voice, one for the
 * camera, one for the microphone — because a ring cannot spare a key for each state.
 */
export type RemoteComposite =
  | { action: 'stop-or-describe' }
  | { action: 'stop-or-repeat' }
  | { action: 'pause-or-resume' }
  | { action: 'start-or-pause' }
  | { action: 'listen-or-send' }
  | { action: 'ask-aloud' };

/** What the app does. */
export type RemoteCommand =
  | RemoteComposite
  | { action: 'describe' }
  | { action: 'stop' }
  | { action: 'repeat-last' }
  /** Holds the sentence that is speaking where it is, with nothing lost. */
  | { action: 'speech-pause' }
  /** Continues a sentence that `speech-pause` held. */
  | { action: 'speech-resume' }
  /** Opens the microphone and records one sentence. */
  | { action: 'listen' }
  /** Ends the recording that `listen` opened and sends what it heard. */
  | { action: 'send' }
  /** Records a spoken question about the view. */
  | { action: 'listen-question' }
  /** Says the mode, whether the app runs, and any fault. */
  | { action: 'status' }
  | { action: 'mute' }
  | { action: 'run' }
  | { action: 'pause' }
  | { action: 'mode-next' }
  | { action: 'mode-previous' }
  | { action: 'mode'; mode: string }
  | { action: 'quit' };

/** A command after the state has been applied: everything a host can carry out. */
export type RemoteRunCommand = Exclude<RemoteCommand, RemoteComposite>;

/** What a host does about it: `stop` is louder than `accept`, `ignore` is softer. */
export type RemoteCue = 'accept' | 'stop' | 'ignore';

/** Why a press did nothing. Shown by the logger; a silent dead button is a bug. */
export type IgnoreReason =
  | 'no-binding'
  | 'nothing-pending'
  | 'repeat'
  | 'jitter'
  | 'diagonal'
  /** One half of a paired button with no partner: a device key, not a press. */
  | 'pair-incomplete'
  | 'long-press-unavailable'
  | 'unsupported'
  /** The key arrived and was named; what it asks for is not available here. */
  | 'command-unavailable'
  | 'disabled';

export type RemoteOutcome =
  | { accepted: true; command: RemoteRunCommand; cue: RemoteCue }
  | { accepted: false; reason: IgnoreReason };

/** One finished decision about one code. This is what the logger prints. */
export interface RemoteDecision {
  code: string;
  at: number;
  outcome: RemoteOutcome;
}

/** An accepted press: what to do, how to confirm it, and what it cost. */
export interface RemoteAccepted {
  command: RemoteRunCommand;
  cue: RemoteCue;
  /** Milliseconds between the first press and this decision. */
  waitMs: number;
}

/** The result of {@link RemoteController.feed}. */
export type RemoteResult =
  | { type: 'accepted'; decision: RemoteDecision; accepted: RemoteAccepted }
  | { type: 'ignored'; decision: RemoteDecision }
  /** Nothing decided yet: call {@link RemoteController.tick} after `retryInMs`. */
  | { type: 'pending'; code: string; retryInMs: number }
  /**
   * Noted, and nothing to report: the event carries no information about what
   * was meant, so there is no command, no reason to explain, and nothing to wait
   * for. A host keeps the key away from its own shortcuts and prints nothing.
   */
  | { type: 'none' };

/** What the host's input surface can tell the controller about a key. */
export interface RemoteCapabilities {
  /** The host sees key release, so a long press is a real distinction. */
  release: boolean;
  /**
   * Media keys reach this surface at all. A terminal emulator usually swallows them
   * before stdin, and a browser page only receives play, pause, stop, next and
   * previous — as media-session actions, at the tab the browser picks. A volume or
   * mute key reaches nothing: the operating system answers it and the press ends.
   * Both hosts say false, so a profile can warn about keys that never fire there.
   */
  mediaKeys: boolean;
  /**
   * The host can end the app. A terminal can, a browser page cannot close its
   * own tab, so `quit` is refused there instead of accepted and dropped.
   */
  quit: boolean;
  /**
   * The host can hold a sentence where it is and continue it. Where it cannot,
   * `pause-or-resume` stops the voice instead: the press still means "be quiet",
   * and no button is left dead.
   */
  speechPause: boolean;
  /**
   * The host can hear a spoken sentence right now: it has a microphone this page
   * may record, and a conversation to send it to. Where it cannot, the microphone
   * button is refused with a reason — a press that starts no recording is worse
   * than a press that says it cannot.
   */
  mic: boolean;
  /**
   * The host can record a question about the view. It needs a microphone and no
   * conversation. Where it cannot, `ask-aloud` selects the typed question.
   */
  spokenQuestion: boolean;
}

/** How far the spoken sentence has got, as far as a press can depend on it. */
export type RemoteSpeechState = 'idle' | 'speaking' | 'paused';

/**
 * What the app is doing, on the three axes a press can depend on: the voice,
 * whether frames are being analysed, and whether a recording is open. A new state
 * is a name here and a case in {@link resolveCommand}, and nowhere else.
 */
export interface RemoteAppState {
  speech: RemoteSpeechState;
  running: boolean;
  /** A recording the person is speaking into right now. */
  recording: boolean;
}

/** What one press and one held press of a single code do. */
export interface RemoteBinding {
  single?: RemoteCommand;
  long?: RemoteCommand;
}

/** How the app can be driven from a physical remote. */
export type RemoteProfileId = 'r1-keys' | 'r1-stick' | 'custom';

/**
 * `assumed` means the codes were written down without the device in hand. It is
 * part of the profile because a mapping the user trusts for the wrong reason is
 * worse than no mapping. `confirmed` means someone read those codes off the key
 * logger while pressing the buttons on that device.
 */
export type RemoteProfileStatus = 'assumed' | 'confirmed';

/** A named code-to-action mapping for one device. */
export interface RemoteProfile {
  id: RemoteProfileId;
  label: string;
  /** One sentence, shown wherever the profile is chosen. */
  summary: string;
  status: RemoteProfileStatus;
  /** Canonical code -> intents. Unknown codes are simply never looked up. */
  keys: Record<string, RemoteBinding>;
  /** Codes that come from a joystick or hat: confirmed in motion, never on touch. */
  directions: string[];
  /**
   * Two codes for one button, for a device that answers a press with one code and
   * its release with another. The pair is unordered: whichever arrives first opens
   * the control and its partner closes it, so the gap between the two is the hold.
   * A code that opens a pair decides nothing on its own.
   *
   * This is a fact about the device's firmware, not a mapping a person writes, so
   * the binding for a paired control is written against the pair's first code.
   */
  pairs: [string, string][];
}

/** A press the controller is still waiting on, and when it decides. */
export interface RemotePending {
  code: string;
  /** The deadline the controller will decide at, in the host's clock. */
  at: number;
}

/** Something the profile and the host cannot both deliver, named at startup. */
export interface RemoteWarning {
  code: string;
  message: string;
}

/** How long a press must stay quiet to be one press, and what counts as held. */
export interface RemoteTuning {
  settleMs: number;
  longPressMs: number;
  /** How long to wait for the second half of a paired press before giving up. */
  pairMs: number;
}

/**
 * How much the key logger prints: nothing, one line per press that counts or was
 * dropped, or every key event the surface reported, named or not. `all` is what
 * a person reads codes off when writing a map for a device nobody has mapped.
 */
export type RemoteLogLevel = 'off' | 'press' | 'all';

/**
 * One controller per input surface. `feed` takes every key event and reports
 * what it decided or is still waiting for; the host calls `tick` at the deadline
 * `feed` returned, and gets the decisions that came due. `setState` keeps a
 * press honest about what the app is doing, and takes only what the host just
 * learned.
 */
export interface RemoteController {
  feed(input: RemoteInput): RemoteResult;
  tick(at: number): RemoteDecision[];
  readonly pending: RemotePending[];
  readonly state: RemoteAppState;
  setState(state: Partial<RemoteAppState>): void;
}
