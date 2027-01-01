/**
 * The physical remote in the terminal host.
 *
 * A ring pairs as a keyboard, so in a terminal it is bytes on stdin: this file
 * turns the named keys the decoder produced into engine and speech calls, and
 * nothing else. The rules about whether a press counts are in
 * `@web3web4/privatic-remote`; what a press does and how it is confirmed is
 * here, because that is a host's job.
 *
 * The layer is also the key logger. Until somebody reads the codes off a real
 * ring, every shipped mapping is a guess, so `--remote-log` prints what actually
 * arrives — including bytes that name no key — and the map file is written from
 * that output.
 */
import { readFileSync } from 'node:fs';
import {
  MODE_BY_KEY,
  MODE_ORDER,
  type AnalysisRecord,
  type AssistMode,
  type Description,
  type Engine,
  type Speech,
} from '@web3web4/privatic-core';
import { spokenModeName, statusSentence } from '@web3web4/privatic-core/modes';
import {
  charToCode,
  createRemoteController,
  describeCommand,
  describeIgnore,
  describeKeyEvent,
  isRemoteCode,
  keyName,
  parseRemoteMap,
  profileWarnings,
  REMOTE_MAP_STARTER,
  resolveRemoteProfile,
  type RemoteAppState,
  type RemoteCapabilities,
  type RemoteController,
  type RemoteDecision,
  type RemoteMap,
  type RemoteProfile,
  type RemoteRunCommand,
} from '@web3web4/privatic-remote';
import type { Config, RemoteLogLevel } from './config.js';
import type { CuePlayer } from './cue.js';
import type { TerminalKey } from './terminal-keys.js';

/**
 * What a terminal can tell about a key: bytes, and nothing else. Quitting is the
 * one thing a terminal can do that a browser page cannot — this process owns its
 * own exit — so a `quit` button means something here and nothing there.
 */
export const TERMINAL_CAPABILITIES: RemoteCapabilities = {
  release: false,
  // A terminal only sees the bytes its emulator forwards, and media keys are
  // usually consumed by the OS before the emulator ever sees them.
  mediaKeys: false,
  quit: true,
  // The voice is one child process of this one, and every platform but Windows can
  // be told to hold a process where it is — which is what a voice button needs.
  speechPause: process.platform !== 'win32',
  // Recording a sentence needs a browser: this reads the microphone through the
  // page, so the microphone button is refused here and honoured there.
  mic: false,
  spokenQuestion: false,
};

/**
 * The map to drive with, plus what to say about it at startup. Split out from
 * {@link createRemoteLayer} so a bad map file is a startup error (exit 2) rather
 * than a run that answers every press with "no binding".
 */
export interface RemoteSetup {
  /** null when the remote is off; a profile when `--remote` named one. */
  profile: RemoteProfile | null;
  /** Fatal: refuse to start and exit 2 with these lines. */
  problems: string[];
  /** Not fatal: print once, because a dead button needs explaining up front. */
  notes: string[];
}

/**
 * The keys this terminal answers with, and what they do here. A ring owns a letter the
 * moment its map binds it, so a run has to say which of these it has just lost.
 */
function terminalKeyMeaning(): Record<string, string> {
  const keys: Record<string, string> = {
    KeyQ: 'quit',
    KeyM: 'mute',
    Space: 'describe now',
    Tab: 'the next mode',
  };
  for (const [letter, mode] of Object.entries(MODE_BY_KEY)) {
    const code = charToCode(letter);
    if (code) keys[code] ??= `the ${mode} mode`;
  }
  return keys;
}

export function prepareRemote(
  cfg: Config,
  capabilities: RemoteCapabilities = TERMINAL_CAPABILITIES,
): RemoteSetup {
  if (cfg.remote === 'off') return { profile: null, problems: [], notes: [] };

  let custom: RemoteMap | undefined;
  if (cfg.remote === 'custom') {
    const read = readMapFile(cfg.remoteMap);
    if (!read.ok) return { profile: null, problems: [read.problem], notes: [] };
    if (Object.keys(read.keys).length === 0) {
      return {
        profile: null,
        problems: [
          `No key found in ${cfg.remoteMap}. One line per button:\n\n${REMOTE_MAP_STARTER}`,
        ],
        notes: [],
      };
    }
    custom = read;
  }

  const profile = resolveRemoteProfile(cfg.remote, custom);
  const meaning = terminalKeyMeaning();
  const taken = Object.keys(meaning).filter((code) =>
    isRemoteCode(profile, code),
  );
  return {
    profile,
    problems: [],
    notes: [
      `${profile.label} — ${profile.summary}`,
      ...(profile.status === 'assumed'
        ? [
            '  this map has not been read off the device: press every button with' +
              ' --remote-log press and check the codes',
          ]
        : []),
      ...(taken.length === 0
        ? []
        : [
            `  the ring takes ${taken.map(keyName).join(', ')} — this terminal no longer` +
              ` answers them${taken.includes('KeyQ') ? ' (Ctrl+C ends the run)' : ''}`,
          ]),
      ...profileWarnings(profile, capabilities).map((w) => `  ${w.message}`),
    ],
  };
}

type MapFile = (RemoteMap & { ok: true }) | { ok: false; problem: string };

/** Read and parse a mapping file, turning every failure into one clear line. */
function readMapFile(path: string): MapFile {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return {
      ok: false,
      problem:
        code === 'ENOENT'
          ? `--remote-map: no such file: ${path}\n  Run with --remote-log press instead, press every button, then write those codes here (see --help).`
          : `--remote-map: cannot read ${path}: ${(e as Error).message}`,
    };
  }
  const parsed = parseRemoteMap(text, { modes: MODE_ORDER });
  if (parsed.errors.length > 0) {
    return {
      ok: false,
      problem: [
        `--remote-map: ${path} has ${parsed.errors.length} bad line${parsed.errors.length === 1 ? '' : 's'}:`,
        ...parsed.errors.map((e) => `  line ${e.line}: ${e.message}`),
        '',
        `  One line per button:\n\n${REMOTE_MAP_STARTER}`,
      ].join('\n'),
    };
  }
  return {
    ok: true,
    keys: parsed.keys,
    directions: parsed.directions,
    pairs: parsed.pairs,
  };
}

export interface RemoteLayerOptions {
  /** The chosen profile, or null when only the key logger is on. */
  profile: RemoteProfile | null;
  logLevel: RemoteLogLevel;
  engine: Engine;
  speech: Speech;
  cue: CuePlayer;
  /** Where a line goes so a live HUD still shows it: `hud.info`. */
  print: (msg: string) => void;
  quit: () => void;
  /** What this surface can do. Defaults to {@link TERMINAL_CAPABILITIES}. */
  capabilities?: RemoteCapabilities;
}

export interface RemoteLayer {
  /** Whether to hand a key to {@link claim} at all. */
  readonly listening: boolean;
  /** Take one key. True = the remote owns it, the terminal keyboard must not act. */
  claim(key: TerminalKey): boolean;
  /** Run the decisions that came due. The host calls this from its timer. */
  poll(): void;
  /** The sentence a `repeat-last` press should say again. */
  remember(d: Description): void;
  /** How the latest analysis ended, so a `status` press can name a fault. */
  analyzed(outcome: AnalysisRecord['outcome']): void;
  close(): void;
}

/**
 * One controller, one timer. The timer is armed only while something is being
 * decided, so a run with no remote press starts no interval at all.
 */
export function createRemoteLayer(options: RemoteLayerOptions): RemoteLayer {
  const { profile, engine, speech, cue, print } = options;
  const capabilities = options.capabilities ?? TERMINAL_CAPABILITIES;
  const controller: RemoteController | null = profile
    ? createRemoteController({ profile, capabilities })
    : null;
  /** The controller and the decoder both need a wake-up; one timer covers both. */
  let timer: NodeJS.Timeout | null = null;
  let last: Description | null = null;
  let modelFault = false;
  let closed = false;

  const owns = (code: string): boolean =>
    profile !== null && isRemoteCode(profile, code);

  /**
   * What the app is doing, read as late as possible: a button whose meaning changes
   * with it is decided when the press is carried out, not when it arrived.
   */
  function appState(): RemoteAppState {
    return {
      speech: speech.isPaused
        ? 'paused'
        : speech.speaking
          ? 'speaking'
          : 'idle',
      running: engine.running,
      // Nothing here records, so no recording is ever open.
      recording: false,
    };
  }

  function arm(afterMs: number): void {
    if (timer || closed) return;
    timer = setTimeout(
      () => {
        timer = null;
        layer.poll();
      },
      Math.max(1, afterMs),
    );
    timer.unref();
  }

  function line(text: string): void {
    print(`remote  ${text}`);
  }

  /** What to do about one finished decision. */
  function act(decision: RemoteDecision, cueIt: boolean): void {
    const { outcome } = decision;
    if (!outcome.accepted) {
      // A key the remote does not own is not the wearer's mistake: say nothing
      // and make no sound, or the terminal keyboard starts sounding wrong.
      if (!cueIt) return;
      if (options.logLevel !== 'off')
        line(
          `${keyName(decision.code)} ignored: ${describeIgnore(outcome.reason)}`,
        );
      cue.play('ignore');
      return;
    }
    if (options.logLevel !== 'off') {
      line(`${keyName(decision.code)} → ${describeCommand(outcome.command)}`);
    }
    cue.play(outcome.cue);
    run(outcome.command);
  }

  function run(command: RemoteRunCommand): void {
    switch (command.action) {
      case 'stop':
        speech.stop();
        break;
      case 'describe':
        void engine.describeNow();
        break;
      case 'repeat-last':
        if (last) speech.say(last.text, last.priority);
        break;
      case 'speech-pause':
        // Only a voice that is switched off refuses to be held, which is a custom map
        // asking a platform that cannot do it: say so rather than answer in silence.
        if (!speech.pause()) line('this voice cannot be held where it is');
        break;
      case 'speech-resume':
        if (!speech.resume()) line('nothing is being held');
        break;
      case 'mute':
        speech.setMuted(!speech.isMuted);
        break;
      case 'run':
        engine.start();
        break;
      case 'pause':
        engine.stop();
        break;
      case 'mode': {
        const mode = command.mode as AssistMode;
        if (MODE_ORDER.includes(mode)) select(mode);
        break;
      }
      case 'mode-next':
      case 'mode-previous': {
        const step = command.action === 'mode-next' ? 1 : -1;
        const at = MODE_ORDER.indexOf(engine.mode);
        const next =
          MODE_ORDER[(at + step + MODE_ORDER.length) % MODE_ORDER.length];
        select(next ?? 'guide');
        break;
      }
      case 'status':
        speech.say(
          statusSentence(
            {
              mode: engine.mode,
              running: engine.running,
              fault: modelFault ? 'model' : null,
            },
            engine.language,
          ),
          'high',
        );
        break;
      case 'quit':
        options.quit();
        break;
    }
  }

  /** A wearer cannot see the mode change, so it is named and answered at once. */
  function select(mode: AssistMode): void {
    engine.setMode(mode);
    speech.say(spokenModeName(mode, engine.language), 'high');
    void engine.describeNow();
  }

  const layer: RemoteLayer = {
    get listening(): boolean {
      return !closed && (controller !== null || options.logLevel !== 'off');
    },

    claim(key: TerminalKey): boolean {
      if (closed) return false;
      const at = Date.now();
      // A modified key arrives as `Ctrl+KeyC`, a code no ring map can name, so the
      // terminal's own ways out are never the ring's to take.
      const taken = key.code !== '' && owns(key.code);
      const showArrival =
        options.logLevel === 'all' ||
        (options.logLevel === 'press' && key.kind === 'press' && !taken);
      if (showArrival)
        line(
          describeKeyEvent({ code: key.code, kind: key.kind, raw: key.raw }),
        );
      if (!controller || !taken) return false;

      // The emergency button means different things while the app talks, so the
      // state is read as late as possible: here, and again in poll().
      controller.setState(appState());
      const result = controller.feed({
        code: key.code,
        kind: key.kind,
        at,
        raw: key.raw,
      });
      if (result.type === 'pending') {
        arm(result.retryInMs);
        return true;
      }
      // The key came from the ring and says nothing: its release, after a press
      // that was already answered. Taken either way, or the terminal's own key
      // handling would act on the coming-up of a button it never saw pressed.
      if (result.type === 'none') return true;
      act(result.decision, true);
      return true;
    },

    poll(): void {
      if (!controller || closed) return;
      controller.setState(appState());
      const now = Date.now();
      for (const decision of controller.tick(now)) {
        act(decision, owns(decision.code));
      }
      const waiting = controller.pending;
      if (waiting.length > 0) {
        arm(Math.max(1, Math.min(...waiting.map((w) => w.at)) - now));
      }
    },

    remember(d: Description): void {
      last = d;
    },

    analyzed(outcome): void {
      modelFault = outcome === 'error';
    },

    close(): void {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
  return layer;
}
