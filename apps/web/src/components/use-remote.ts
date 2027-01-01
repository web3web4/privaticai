/**
 * The ring remote in the browser.
 *
 * One hook holds the button rules, the key listeners and the confirmation tone,
 * and turns a finished decision into a call on the HUD's existing callbacks. The
 * page's own keyboard shortcuts stay where they were: this takes only the keys a
 * profile binds, and it asks first (see `remote-keys.ts`).
 *
 * The press rules themselves live in `@web3web4/privatic-remote`, shared with the
 * terminal, so the same ring behaves the same in both hosts.
 */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MODE_ORDER } from '@web3web4/privatic-core/modes';
import {
  claimedCodes,
  createRemoteController,
  INITIAL_APP_STATE,
  describeCommand,
  describeIgnore,
  describeKeyEvent,
  isMediaCode,
  keyName,
  parseRemoteMap,
  profileWarnings,
  remoteControls,
  REMOTE_PROFILES,
  resolveRemoteProfile,
  type RemoteAppState,
  type RemoteControl,
  type RemoteController,
  type RemoteDecision,
  type RemoteInput,
  type RemoteCapabilities,
  type RemoteProfile,
  type RemoteRunCommand,
} from '@web3web4/privatic-remote';
import {
  keyFacts,
  keyOwner,
  toRemoteInput,
  toRemoteRelease,
} from './remote-keys';
import {
  MEDIA_SESSION_ACTIONS,
  captureMediaButton,
  keyCaptureHeld,
  useKeyCaptureHeld,
} from './use-key-capture';
import {
  clearRemoteSettings,
  DEFAULT_REMOTE,
  loadRemoteSettings,
  onRemoteSettingsChanged,
  saveRemoteSettings,
  type RemoteSettings,
} from './remote-settings';
import { createCuePlayer } from './cue';
import { speechSupported } from './speech';

/**
 * What a browser here can be told about a key. Exported because the Ring page
 * explains what a map cannot do on this machine, and that answer must be the same
 * one the page uses to decide which buttons to refuse.
 *
 * Media buttons are the difference worth asking about rather than assuming: a
 * page only receives play, pause and stop after it claims the media session, so
 * the honest answer is whatever `navigator.mediaSession` says on this machine.
 * `quit` is the other way round — a page cannot close its own tab — so a button
 * bound to it is refused here and honoured in the terminal.
 */
export function webRemoteCapabilities(
  canListen: boolean,
  spokenQuestion = false,
): RemoteCapabilities {
  return {
    release: true,
    mediaKeys: hasMediaSession(),
    quit: false,
    // Every browser that speaks at all can hold a sentence and give it back.
    speechPause: speechSupported(),
    mic: canListen,
    spokenQuestion,
  };
}

function hasMediaSession(): boolean {
  return (
    typeof navigator !== 'undefined' && navigator.mediaSession !== undefined
  );
}

/** How many logged keys stay on screen. The logger is read while pairing, not audited. */
const MAX_LOG = 12;

/** One line of the key logger. */
export interface RemoteLogLine {
  id: number;
  /** When the key arrived, for "just now" ordering in the panel. */
  at: number;
  /** Already readable: `Enter → stop the voice`, `F13 press raw ESC[27;...`. */
  text: string;
}

export interface RemoteBridge {
  /** What this browser chose, once storage has been read. */
  settings: RemoteSettings;
  /** Change one field and remember it for this browser. */
  update(patch: Partial<RemoteSettings>): void;
  /** Back to no ring, and forget any map written on this machine. */
  clear(): void;
  /** The mapping in force, one readable line per button. */
  mapping: string[];
  /**
   * Every button the map in force binds, with all the codes one press of it sends.
   *
   * Empty when this browser drives the page with no ring. A page that draws the ring
   * reads its letters here rather than reciting a shipped map, so the letters are the
   * ones this map really sends — including a map written on the Ring page.
   */
  controls: RemoteControl[];
  /** Anything that stops a button doing what its map says, newest reasons first. */
  notices: string[];
  /** The keys that arrived, newest last. Empty unless the logger is on. */
  log: RemoteLogLine[];
  /** How a press will be confirmed on this machine. */
  cueDescription: string;
  /** Whether a ring drives the page at all. */
  active: boolean;
  /**
   * Whether the setup on the Ring page is holding every key to ask for one press.
   *
   * A press there answers its question instead of a command, so the panel says so
   * rather than looking like a ring that stopped working.
   */
  capturing: boolean;
  /**
   * Whether the ring would take this key.
   *
   * The page has its own shortcuts and the ring has its map, both on `window`, so
   * the two handlers would each act on the same press — a ring button bound to
   * `m` would toggle the voice twice and leave it where it started. Asking the
   * same rules the listener uses is what keeps one press to one action.
   */
  owns(event: KeyboardEvent): boolean;
}

export interface RemoteOptions {
  /**
   * Where the page is: whether the voice is mid-sentence or held, whether frames
   * are being asked for, and whether a recording is open. Several buttons mean the
   * opposite on the other side of those.
   */
  appState: () => RemoteAppState;
  /** The page's voice switch: a muted page makes no confirmation tone either. */
  isMuted: () => boolean;
  /**
   * Whether this page can record a sentence right now — a microphone the browser
   * may open, and a conversation to send it to. A microphone button is refused with
   * a reason where it cannot, because a press that starts no recording is worse than
   * a press that says it cannot.
   */
  mic: boolean;
  /** Whether this page can record a question about the picture right now. */
  spokenQuestion: boolean;
  /** Carry out one accepted command. */
  run: (command: RemoteRunCommand) => void;
}

/**
 * The profile to drive with, and what is wrong with it.
 *
 * A custom map that partly fails to parse keeps the buttons that do work: someone
 * mid-way through writing a map is better served by the keys that already answer
 * than by a remote that refuses to start.
 */
export function resolveProfile(
  name: RemoteSettings['profile'],
  map: string,
): { profile: RemoteProfile | null; notices: string[] } {
  if (name === 'off') return { profile: null, notices: [] };
  if (name !== 'custom') return { profile: REMOTE_PROFILES[name], notices: [] };
  if (!map.trim()) {
    return {
      profile: null,
      notices: ['No button has been written in the custom map yet.'],
    };
  }
  const parsed = parseRemoteMap(map, { modes: MODE_ORDER });
  const notices = parsed.errors.map(
    (error) => `Line ${error.line}: ${error.message}`,
  );
  if (Object.keys(parsed.keys).length === 0) return { profile: null, notices };
  return { profile: resolveRemoteProfile('custom', parsed), notices };
}

/** What one finished decision reads as in the log. */
export function describeDecision(decision: RemoteDecision): string {
  const name = keyName(decision.code) || '(unnamed)';
  const { outcome } = decision;
  if (!outcome.accepted)
    return `${name} ignored: ${describeIgnore(outcome.reason)}`;
  return `${name} → ${describeCommand(outcome.command)}`;
}

/** Whether this map binds a button that only arrives through the media session. */
function usesMediaButton(profile: RemoteProfile): boolean {
  return Object.keys(profile.keys).some(isMediaCode);
}

/** One line per button, e.g. `Enter — stop the voice or describe now`. */
export function describeMapping(profile: RemoteProfile | null): string[] {
  if (!profile) return [];
  const lines: string[] = [];
  for (const control of remoteControls(profile)) {
    const actions = [
      control.binding.single
        ? describeCommand(control.binding.single)
        : undefined,
      control.binding.long
        ? `held: ${describeCommand(control.binding.long)}`
        : undefined,
    ].filter((word): word is string => Boolean(word));
    if (actions.length === 0) continue;
    // A button that answers with two letters is named by both: they are one control,
    // and a page that printed one of them would look like a map that had lost a key.
    lines.push(
      `${control.codes.map(keyName).join(' + ')} — ${actions.join(', ')}`,
    );
  }
  return lines;
}

export function useRemote(options: RemoteOptions): RemoteBridge {
  const { appState, isMuted, mic, spokenQuestion, run } = options;

  /**
   * Read after mount, never during render: storage does not exist on the server,
   * and answering that during render makes the server HTML disagree with the
   * first client render.
   */
  const [settings, setSettings] = useState<RemoteSettings>(DEFAULT_REMOTE);
  const [log, setLog] = useState<RemoteLogLine[]>([]);
  const [loaded, setLoaded] = useState(false);

  // The listener is registered once, so everything it needs is read through a
  // ref rather than closing over the render that installed it.
  const appStateRef = useRef(appState);
  appStateRef.current = appState;
  const runRef = useRef(run);
  runRef.current = run;
  const mutedRef = useRef(isMuted);
  mutedRef.current = isMuted;

  const cueRef = useRef<ReturnType<typeof createCuePlayer> | null>(null);
  if (cueRef.current === null) {
    cueRef.current = createCuePlayer({ isMuted: () => mutedRef.current() });
  }

  const capabilities = useMemo(
    () => webRemoteCapabilities(mic, spokenQuestion),
    [mic, spokenQuestion],
  );
  /** Whether the setup on the Ring page is asking for one press right now. */
  const captureHeld = useKeyCaptureHeld();
  /** The media handlers are installed once and must still feed the current controller. */
  const feedRef = useRef<(input: RemoteInput) => void>(() => {});
  const profileName = settings.profile;
  const mapText = settings.map;
  const logLevel = settings.log;

  const resolved = useMemo(
    () => resolveProfile(profileName, mapText),
    [profileName, mapText],
  );
  const profile = resolved.profile;

  /** Every code the ring takes, including the half of a paired button nothing is bound to. */
  const bound = useMemo(
    () => (profile ? claimedCodes(profile) : []),
    [profile],
  );
  /** Every button the map binds, with the letters one press of it sends. */
  const controls = useMemo(
    () => (profile ? remoteControls(profile) : []),
    [profile],
  );
  const boundRef = useRef(bound);
  boundRef.current = bound;
  const levelRef = useRef(logLevel);
  levelRef.current = logLevel;

  const controllerRef = useRef<RemoteController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Buttons the page fed a press for, so `keyup` is only sent for those. */
  const pressedRef = useRef(new Set<string>());
  /** React keys for the log, since two keys can arrive in the same millisecond. */
  const sequence = useRef(0);

  const record = useCallback((at: number, text: string): void => {
    sequence.current += 1;
    const entry = { id: sequence.current, at, text };
    setLog((prev) => [...prev, entry].slice(-MAX_LOG));
  }, []);

  const disarm = useCallback((): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  /** The decisions that came due, then the next deadline to wake up for. */
  const poll = useCallback((): void => {
    timerRef.current = null;
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setState(appStateRef.current());
    const now = Date.now();
    for (const decision of controller.tick(now)) {
      if (levelRef.current !== 'off') record(now, describeDecision(decision));
      const { outcome } = decision;
      if (!outcome.accepted) continue;
      cueRef.current?.play(outcome.cue);
      runRef.current(outcome.command);
    }
    const waiting = controller.pending;
    if (waiting.length > 0) {
      const due = Math.min(...waiting.map((w) => w.at));
      timerRef.current = setTimeout(poll, Math.max(1, due - Date.now()));
    }
  }, [record]);

  const feed = useCallback(
    (input: RemoteInput): void => {
      const controller = controllerRef.current;
      if (!controller) return;
      // The state is read as late as possible: a press that arrives while a
      // sentence is still being spoken means something else than one that
      // arrives in the quiet.
      controller.setState(appStateRef.current());
      const result = controller.feed(input);
      if (result.type === 'pending') {
        if (timerRef.current === null) {
          timerRef.current = setTimeout(poll, Math.max(1, result.retryInMs));
        }
        return;
      }
      // A key-up after a press that has already been answered. Printing it would
      // put a dropped line under every button a person presses while pairing.
      if (result.type === 'none') return;
      const decision = result.decision;
      if (levelRef.current !== 'off')
        record(decision.at, describeDecision(decision));
      const { outcome } = decision;
      if (!outcome.accepted) return;
      cueRef.current?.play(outcome.cue);
      runRef.current(outcome.command);
    },
    [poll, record],
  );

  feedRef.current = feed;

  useEffect(() => {
    setSettings(loadRemoteSettings());
    setLoaded(true);
    return onRemoteSettingsChanged(() => setSettings(loadRemoteSettings()));
  }, []);

  // A new profile or a new map is a new controller, and the pairing log of the
  // old one describes buttons that no longer exist.
  useEffect(() => {
    controllerRef.current = profile
      ? createRemoteController({
          profile,
          capabilities,
          state: INITIAL_APP_STATE,
        })
      : null;
    pressedRef.current.clear();
    disarm();
    setLog([]);
    return disarm;
  }, [profile, capabilities, disarm]);

  useEffect(() => {
    if (logLevel === 'off') setLog([]);
  }, [logLevel]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // While the setup is naming a button it owns every key: a press there answers
      // its question, it is not a command, and logging it would put a line under the
      // buttons the person is trying to work out.
      if (keyCaptureHeld()) return;
      const facts = keyFacts(event);
      const owner = keyOwner(facts, boundRef.current);
      if (owner !== 'remote') {
        // The logger runs with no map at all — that is how a map gets written —
        // so a key the ring does not own is still printed when it is on.
        if (levelRef.current !== 'off' && !facts.repeat) {
          record(
            Date.now(),
            `${describeKeyEvent({ code: facts.code, kind: 'press', raw: facts.key })} — the page's key`,
          );
        }
        return;
      }
      // Only a key the ring took is swallowed. Everything else keeps the
      // behaviour the browser gave it, including `Cmd+R` and `Tab` on a control.
      event.preventDefault();
      pressedRef.current.add(facts.code);
      feed(toRemoteInput(facts, Date.now()));
    };

    const onKeyUp = (event: KeyboardEvent): void => {
      const facts = keyFacts(event);
      if (!pressedRef.current.delete(facts.code)) return;
      const controller = controllerRef.current;
      // A release matters only while something waits for it. A button that
      // already acted on press has nothing left to decide, and logging its
      // release as "ignored" would put a false line in the log.
      if (!controller || !controller.pending.some((w) => w.code === facts.code))
        return;
      feed(toRemoteRelease(facts, Date.now()));
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [feed, record]);

  /**
   * The media buttons, taken from the browser.
   *
   * A page only receives play, pause and stop after it asks for them, and only
   * some browsers let a page with nothing playing hold that claim. Where the ask
   * fails the buttons do nothing, and the notice beside the mapping says so.
   *
   * This is the page's one claim on those buttons. While the setup is naming a
   * button, the press belongs to its question rather than to a command, which is
   * why the handler asks there first.
   */
  useEffect(() => {
    const session =
      typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!session || !profile || !usesMediaButton(profile)) return;
    let claimed = false;
    for (const [action, code] of MEDIA_SESSION_ACTIONS) {
      try {
        session.setActionHandler(action, () => {
          if (captureMediaButton(code)) return;
          feedRef.current({ code, kind: 'press', at: Date.now() });
        });
        claimed = true;
      } catch {
        // This browser has no such action to hand out.
      }
    }
    if (!claimed) return;
    return () => {
      for (const [action] of MEDIA_SESSION_ACTIONS) {
        try {
          session.setActionHandler(action, null);
        } catch {
          /* nothing to give back */
        }
      }
    };
  }, [profile]);

  useEffect(() => {
    const cue = cueRef.current;
    return () => {
      cue?.close();
      cueRef.current = null;
      disarm();
    };
  }, [disarm]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const update = useCallback((patch: Partial<RemoteSettings>): void => {
    // The store is written outside the state updater: an updater runs during
    // render, and writing here tells every other reader to update while this
    // component is rendering.
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    saveRemoteSettings(next);
    setSettings(next);
  }, []);

  const clear = useCallback((): void => {
    clearRemoteSettings();
    setSettings(DEFAULT_REMOTE);
  }, []);

  const notices = useMemo(() => {
    // Nothing to explain until this browser's own choice has been read: the
    // defaults would only flash warnings that do not apply.
    if (!loaded) return [];
    if (resolved.notices.length > 0) return resolved.notices;
    if (!profile) return [];
    const reasons: string[] = [];
    if (profile.status === 'assumed') {
      reasons.push(
        `${profile.label}: this map was written down without the device in hand. Turn on the key logger, press every button, and check the codes.`,
      );
    }
    return [
      ...reasons,
      ...profileWarnings(profile, capabilities).map(
        (warning) => warning.message,
      ),
    ];
  }, [capabilities, loaded, profile, resolved.notices]);

  return {
    settings,
    update,
    clear,
    mapping: describeMapping(profile),
    controls,
    notices,
    log,
    cueDescription: cueRef.current?.description ?? 'off',
    active: profile !== null,
    capturing: captureHeld,
    owns: (event: KeyboardEvent): boolean =>
      keyOwner(keyFacts(event), boundRef.current) === 'remote',
  };
}
