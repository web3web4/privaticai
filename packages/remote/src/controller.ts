/**
 * The press rules: what a code means, and when a press counts.
 *
 * Three failure modes decide the design, and all of them come from wearing the
 * thing on a finger:
 *
 * - **A bump is not a press.** A code counts only after it has stayed quiet for
 *   `settleMs`, so a burst of the same code — auto-repeat, a joystick bouncing,
 *   a brush against the knuckle — is one press or none, never five.
 * - **Two directions at once are not two intentions.** Opposite directions
 *   inside one window are one bump, and a perpendicular pair is a diagonal the
 *   user did not mean to aim at.
 * - **A host that cannot see release cannot honour a long press.** It says so
 *   instead of guessing from timings, because a long-press-bound button that
 *   fires by accident has no undo.
 * - **A device that sends two codes for one button has one control, not two.** The
 *   first half opens it and its partner closes it, so half a press decides nothing
 *   and the gap between the halves is the hold.
 *
 * The controller owns no timer and reads no clock: {@link feed} reports what it
 * is waiting for and {@link RemoteController.tick} is called by the host at that
 * moment. Every timing rule is therefore a plain function call in a test.
 *
 * Nothing here prints or plays anything. The results are the logger: a host that
 * shows keys prints what `feed` and `tick` hand back, together with the raw text
 * it received.
 */
import { areOpposite, normalizeCode } from './codes.js';
import { remoteControls } from './profiles.js';
import { cueFor, INITIAL_APP_STATE, resolveCommand } from './state.js';
import type {
  IgnoreReason,
  RemoteAppState,
  RemoteBinding,
  RemoteCapabilities,
  RemoteCommand,
  RemoteController,
  RemoteCue,
  RemoteDecision,
  RemoteInput,
  RemotePending,
  RemoteProfile,
  RemoteResult,
  RemoteRunCommand,
  RemoteTuning,
} from './types.js';

/**
 * `settleMs` is the quiet a code must hold to count as one press: long enough to
 * swallow OS auto-repeat (which restarts well under 120 ms) and a bouncing
 * contact, short enough that the wait is not felt. A code that keeps repeating
 * for five windows is a held key rather than a bump, and is owed its one command
 * instead of waiting forever.
 *
 * `pairMs` is how long a paired control stays open for the half that closes it, so it
 * is the longest held press the ring will time. It cannot be short: the second half
 * arrives when the finger comes up, so a press held two seconds is a two-second
 * window. And it cannot be unlimited, because nothing is decided when it runs out —
 * a code whose partner never arrives looks exactly like a press still being held, and
 * answering that gap would change modes on someone who never asked.
 */
export const DEFAULT_TUNING: RemoteTuning = {
  settleMs: 120,
  longPressMs: 600,
  pairMs: 4000,
};

export interface RemoteControllerOptions {
  profile: RemoteProfile;
  capabilities: RemoteCapabilities;
  tuning?: Partial<RemoteTuning>;
  /** What the app is doing. Hosts keep this current with {@link setState}. */
  state?: Partial<RemoteAppState>;
}

/** A press the controller is still deciding about. */
interface Wait {
  code: string;
  /** `burst` is a press on a host without release, `hold` one with it. */
  kind: 'burst' | 'hold' | 'direction' | 'pair';
  /** The first event of this burst. */
  first: number;
  /** When the controller decides, if nothing refreshes it first. */
  deadline: number;
  /** For a pair: the code that opened it, so its partner can be told from a repeat. */
  openedBy?: string;
}

/** The two codes of one button, from either one pointing at the bound one. */
interface Pair {
  /** The code the binding is written against. */
  control: string;
  partner: string;
}

/**
 * A controller for one input surface: one host feeds it, in order, on its own
 * clock.
 */
export function createRemoteController(
  options: RemoteControllerOptions,
): RemoteController {
  const tuning: RemoteTuning = { ...DEFAULT_TUNING, ...options.tuning };
  /** One wait per code: the second press of a code is part of the first. */
  const waits = new Map<string, Wait>();
  /** Decisions made by an interrupted press, owed to the logger on the next tick. */
  const notes: RemoteDecision[] = [];
  /** The last accepted press, for the rule "the first of a pair wins". */
  let lastFired: { code: string; at: number } | undefined;
  let state: RemoteAppState = { ...INITIAL_APP_STATE, ...options.state };

  const isDirection = (code: string): boolean =>
    options.profile.directions.includes(code);
  const bindingFor = (code: string): RemoteBinding | undefined =>
    options.profile.keys[code];
  const closeTogether = (a: number, b: number): boolean =>
    Math.abs(a - b) <= tuning.settleMs;
  /** A burst that never stops is a held key; this is where patience ends. */
  const holdCeiling = tuning.settleMs * 5;

  /**
   * Both halves of every paired control that has something bound, each pointing at the
   * code the map line is written against and at the half that closes the press. A pair
   * with nothing bound is left out on purpose: a button kept for a future feature would
   * otherwise hold every press of it open for `pairMs` and then report a half press,
   * when the truth is that nothing is bound. It is still the ring's key —
   * `isRemoteCode` claims both halves — so the press is ignored as unbound rather than
   * running a shortcut of the host's own.
   */
  const pairs = new Map<string, Pair>();
  for (const control of remoteControls(options.profile)) {
    if (control.codes.length !== 2) continue;
    const [first, second] = control.codes;
    if (!first || !second) continue;
    const partner = control.code === first ? second : first;
    for (const code of control.codes)
      pairs.set(code, { control: control.code, partner });
  }

  /**
   * One button that answers with two codes: the first to arrive opens the control,
   * its partner closes it, and the gap between them is the hold. Neither half alone
   * is a command, so a press cannot also fire whatever the other half happens to be
   * named after — the only way a device that sends one letter on press and a
   * different letter on release can be worn at all.
   *
   * It needs no key release, so a terminal, where keyup does not exist, tells a
   * short press from a held one exactly as a browser does.
   */
  function pressPair(pair: Pair, code: string, at: number): RemoteResult {
    const open = waits.get(pair.control);
    if (!open) {
      // A finger that changes its mind abandons the control it left open. The note is
      // what the logger prints about it, so a half press is not silently swallowed.
      for (const left of [...waits.values()]) {
        if (left.kind !== 'pair') continue;
        waits.delete(left.code);
        notes.push(ignore(pressedCode(left), at, 'pair-incomplete').decision);
      }
      return start(
        {
          code: pair.control,
          kind: 'pair',
          first: at,
          openedBy: code,
          deadline: at + tuning.pairMs,
        },
        at,
      );
    }
    // The same half again while the control is open is the keyboard repeating a held
    // key, not a second intention.
    if (code === open.openedBy) return ignore(code, at, 'repeat');

    waits.delete(pair.control);
    const binding = bindingFor(pair.control);
    const held = at - open.first >= tuning.longPressMs;
    // A control with nothing bound for its held press still means its short action:
    // someone holding a mode button means that mode, only slower.
    const command = (held ? binding?.long : undefined) ?? binding?.single;
    if (!command) return ignore(pair.control, at, 'no-binding');
    return decide(pair.control, command, open.first, at);
  }

  /** A press with nothing left to wait for: it was taken, or it was refused. */
  type Finished = Extract<RemoteResult, { decision: RemoteDecision }>;

  /**
   * The result of one chosen command.
   *
   * A command this surface cannot carry out is refused rather than accepted and
   * dropped: a person pressing a ring button is told the press was ignored, and
   * the logger says why. `quit` needs this because a terminal can end a run and a
   * browser page cannot close its own tab; the microphone buttons need it because a
   * terminal has no way to record a sentence, and a page only gains one when the
   * browser hands it out.
   */
  function decide(
    code: string,
    command: RemoteCommand,
    first: number,
    at: number,
  ): Finished {
    const runCommand = resolveCommand(command, state, options.capabilities);
    if (!available(runCommand)) return ignore(code, at, 'command-unavailable');
    const cue: RemoteCue = cueFor(runCommand);
    lastFired = { code, at };
    return {
      type: 'accepted',
      decision: {
        code,
        at,
        outcome: { accepted: true, command: runCommand, cue },
      },
      accepted: { command: runCommand, cue, waitMs: at - first },
    };
  }

  /** What this host cannot do, whatever the map binds. */
  function available(command: RemoteRunCommand): boolean {
    if (command.action === 'quit') return options.capabilities.quit;
    if (
      command.action === 'speech-pause' ||
      command.action === 'speech-resume'
    ) {
      return options.capabilities.speechPause;
    }
    if (command.action === 'listen') return options.capabilities.mic;
    if (command.action === 'listen-question')
      return options.capabilities.spokenQuestion;
    // `send` ends whichever recording is open.
    if (command.action === 'send') {
      return options.capabilities.mic || options.capabilities.spokenQuestion;
    }
    return true;
  }

  function ignore(
    code: string,
    at: number,
    reason: IgnoreReason,
  ): { type: 'ignored'; decision: RemoteDecision } {
    return {
      type: 'ignored',
      decision: { code, at, outcome: { accepted: false, reason } },
    };
  }

  function pending(wait: Wait, at: number): RemoteResult {
    return {
      type: 'pending',
      code: wait.code,
      retryInMs: Math.max(0, wait.deadline - at),
    };
  }

  function start(wait: Wait, at: number): RemoteResult {
    waits.set(wait.code, wait);
    return pending(wait, at);
  }

  /**
   * The key to name when a press is refused. A paired control is written against one
   * half, but a person pressed the other one, and "E ignored" over a button they call
   * W is a log line that cannot be acted on.
   */
  function pressedCode(wait: Wait): string {
    return wait.openedBy ?? wait.code;
  }

  /**
   * The same code again while it is still being decided about. The window moves
   * out, so continuous chatter delays the decision instead of firing it, up to
   * the ceiling — but a `hold` is one press and its deadline does not move.
   */
  function refresh(wait: Wait, at: number): RemoteResult {
    if (wait.kind !== 'hold') {
      wait.deadline = Math.min(wait.first + holdCeiling, at + tuning.settleMs);
    }
    return pending(wait, at);
  }

  /**
   * One bump looks like two directions, so the second one in a window is never a
   * second command: opposite directions cancel each other, and a perpendicular
   * pair keeps the direction that started first.
   */
  function resolveDirection(wait: Wait, at: number): RemoteDecision[] {
    const partner = [...waits.values()].find(
      (other) =>
        other.code !== wait.code &&
        isDirection(other.code) &&
        closeTogether(other.first, wait.first),
    );

    if (partner) {
      if (areOpposite(partner.code, wait.code)) {
        // Neither one is a command, and neither may be decided again later.
        waits.delete(partner.code);
        waits.delete(wait.code);
        return [
          ignore(wait.code, at, 'jitter').decision,
          ignore(partner.code, at, 'jitter').decision,
        ];
      }
      if (partner.first < wait.first) {
        waits.delete(wait.code);
        return [ignore(wait.code, at, 'diagonal').decision];
      }
    }

    waits.delete(wait.code);

    if (
      lastFired &&
      isDirection(lastFired.code) &&
      closeTogether(lastFired.at, wait.first)
    ) {
      const reason: IgnoreReason = areOpposite(lastFired.code, wait.code)
        ? 'jitter'
        : 'diagonal';
      return [ignore(wait.code, at, reason).decision];
    }

    const binding = bindingFor(wait.code);
    const command = binding?.single ?? binding?.long;
    if (!command) return [ignore(wait.code, at, 'no-binding').decision];
    return [decide(wait.code, command, wait.first, at).decision];
  }

  /** A held press whose release never arrived: the long intent is what was meant. */
  function resolveHold(wait: Wait, at: number): RemoteDecision[] {
    const binding = bindingFor(wait.code);
    waits.delete(wait.code);
    if (!binding?.long) return [ignore(wait.code, at, 'no-binding').decision];
    return [decide(wait.code, binding.long, wait.first, at).decision];
  }

  /**
   * A paired control whose partner never came. Nothing is decided: a control opens
   * on one half and closes on the other, and half a press is not an intention. A
   * press taken while the ring is in another mode, or one started and released too
   * fast to mean anything, arrives exactly like that.
   */
  function resolvePair(wait: Wait, at: number): RemoteDecision[] {
    waits.delete(wait.code);
    return [ignore(pressedCode(wait), at, 'pair-incomplete').decision];
  }

  function resolveBurst(wait: Wait, at: number): RemoteDecision[] {
    const binding = bindingFor(wait.code);
    waits.delete(wait.code);
    if (binding?.long && !binding.single) {
      return [ignore(wait.code, at, 'long-press-unavailable').decision];
    }
    if (!binding?.single) return [ignore(wait.code, at, 'no-binding').decision];
    return [decide(wait.code, binding.single, wait.first, at).decision];
  }

  function resolve(wait: Wait, at: number): RemoteDecision[] {
    if (wait.kind === 'direction') return resolveDirection(wait, at);
    if (wait.kind === 'hold') return resolveHold(wait, at);
    if (wait.kind === 'pair') return resolvePair(wait, at);
    return resolveBurst(wait, at);
  }

  /**
   * What a release means on a surface that reports them. Only a press this
   * controller is still measuring can be answered by one: whether it was short
   * or long depends on when the key came up. A direction is confirmed in motion,
   * never by coming up, and a plain press with nothing to hold has already been
   * decided — those releases are noted without a decision, or the key logger
   * would print a dropped line after every button on the ring.
   */
  function resolveRelease(code: string, wait: Wait, at: number): RemoteResult {
    if (wait.kind !== 'hold') return { type: 'none' };
    const binding = bindingFor(code);
    waits.delete(code);
    const command =
      at - wait.first >= tuning.longPressMs ? binding?.long : binding?.single;
    if (!command) return ignore(code, at, 'nothing-pending');
    return decide(code, command, wait.first, at);
  }

  return {
    feed(input: RemoteInput): RemoteResult {
      const code = normalizeCode(input.code);
      const at = input.at;
      if (code === '') return ignore('', at, 'unsupported');

      if (input.kind === 'release') {
        if (!options.capabilities.release)
          return ignore(code, at, 'unsupported');
        // The coming-up of either half of a paired button says nothing the pair does
        // not already know, and it is not a release of a control by itself.
        if (pairs.has(code)) return { type: 'none' };
        const wait = waits.get(code);
        if (!wait) return { type: 'none' };
        return resolveRelease(code, wait, at);
      }

      // A browser labels the events OS auto-repeat produces. Only the first press
      // of a burst may act; a byte host never labels anything, so it lands in the
      // burst rule below instead.
      if (input.kind === 'repeat' && options.capabilities.release) {
        return ignore(code, at, 'repeat');
      }

      const pair = pairs.get(code);
      if (pair) return pressPair(pair, code, at);

      const binding = bindingFor(code);
      if (!binding) return ignore(code, at, 'no-binding');

      const existing = waits.get(code);
      if (existing) return refresh(existing, at);

      if (isDirection(code)) {
        return start(
          {
            code,
            kind: 'direction',
            first: at,
            deadline: at + tuning.settleMs,
          },
          at,
        );
      }

      if (options.capabilities.release) {
        if (binding.long) {
          return start(
            {
              code,
              kind: 'hold',
              first: at,
              deadline: at + tuning.longPressMs,
            },
            at,
          );
        }
        if (!binding.single) return ignore(code, at, 'no-binding');
        return decide(code, binding.single, at, at);
      }

      // No release anywhere in sight: every press is the start of a burst, and a
      // burst has to hold still before it counts.
      if (binding.long && !binding.single) {
        return ignore(code, at, 'long-press-unavailable');
      }
      return start(
        { code, kind: 'burst', first: at, deadline: at + tuning.settleMs },
        at,
      );
    },

    tick(at: number): RemoteDecision[] {
      const decisions = notes.splice(0);
      const due = [...waits.values()]
        .filter((wait) => wait.deadline <= at)
        .sort((a, b) => a.first - b.first);
      for (const wait of due) {
        // A partner decision may have cancelled this one already.
        if (waits.has(wait.code)) decisions.push(...resolve(wait, at));
      }
      return decisions;
    },

    get pending(): RemotePending[] {
      return [...waits.values()].map((wait) => ({
        code: wait.code,
        at: wait.deadline,
      }));
    },

    get state(): RemoteAppState {
      return state;
    },

    setState(next: Partial<RemoteAppState>): void {
      state = { ...state, ...next };
    },
  };
}

export type { RemoteCapabilities, RemoteController, RemoteTuning };
