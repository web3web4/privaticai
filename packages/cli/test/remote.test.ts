/**
 * The terminal's remote layer: who owns a key, what a press does, and what a bad
 * mapping file answers with.
 *
 * The press rules themselves live in `@web3web4/privatic-remote` and are tested
 * there. These tests cover the host's share of the job: a key the profile does
 * not bind must reach the keyboard untouched, the timer has to be armed by the
 * layer rather than the controller, and the state a button depends on has to be
 * read at the moment of the press so the emergency button stops the voice instead
 * of asking twice.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AssistMode,
  Description,
  Engine,
  Speech,
} from '@web3web4/privatic-core';
import { MODE_ORDER, spokenModeName } from '@web3web4/privatic-core/modes';
import {
  parseRemoteMap,
  REMOTE_PROFILES,
  type RemoteCapabilities,
  type RemoteProfile,
} from '@web3web4/privatic-remote';
import {
  createRemoteLayer,
  prepareRemote,
  TERMINAL_CAPABILITIES,
} from '../src/remote.js';
import { decodeTerminalKeys, type TerminalKey } from '../src/terminal-keys.js';
import type { Config } from '../src/config.js';
import type { CuePlayer } from '../src/cue.js';

/** Longer than the 120 ms settle window, so a press is decided by then. */
const SETTLED = 200;

/** The ring with its stick left on, and the one with it switched off. */
const STICK = REMOTE_PROFILES['r1-stick'];
const KEYS = REMOTE_PROFILES['r1-keys'];

/** One temp file per test id, so parallel runs cannot read each other's maps. */
function mapFile(name: string, text: string): string {
  const path = join(
    tmpdir(),
    `privatic-remote-test-${name}-${process.pid}.map`,
  );
  writeFileSync(path, text);
  return path;
}

/** The first key of a chunk, which is what one read from a ring holds. */
function key(chunk: string, kind: TerminalKey['kind'] = 'press'): TerminalKey {
  const decoded = decodeTerminalKeys(chunk, Date.now());
  const first = decoded.keys[0];
  if (!first)
    throw new Error(`test input decoded to nothing: ${JSON.stringify(chunk)}`);
  return { ...first, kind };
}

interface Harness {
  layer: ReturnType<typeof createRemoteLayer>;
  /** Engine and speech calls, in the order they happened. */
  calls: string[];
  lines: string[];
  cues: string[];
  /** Makes the app answer as if a sentence were still playing. */
  speaking(on: boolean): void;
  /** Makes the app answer as if the sentence were held where it is. */
  paused(on: boolean): void;
  /** Makes the app answer as if the camera were taking frames. */
  running(on: boolean): void;
  setMode(mode: AssistMode): void;
}

/** A surface that can do everything, so a rule is not tested against one platform. */
const EVERYTHING = { ...TERMINAL_CAPABILITIES, speechPause: true };

function harness(
  profile: RemoteProfile | null = STICK,
  logLevel: 'off' | 'press' | 'all' = 'off',
  capabilities: RemoteCapabilities = EVERYTHING,
): Harness {
  const calls: string[] = [];
  const lines: string[] = [];
  const cues: string[] = [];
  let mode: AssistMode = 'guide';
  let muted = false;
  let speaking = false;
  let paused = false;
  let running = false;

  const engine = {
    get mode(): AssistMode {
      return mode;
    },
    language: 'en',
    get running(): boolean {
      return running;
    },
    setMode: (next: AssistMode) => {
      mode = next;
      calls.push(`setMode:${next}`);
    },
    describeNow: (override?: AssistMode) => {
      calls.push(override ? `describeNow:${override}` : 'describeNow');
      return Promise.resolve();
    },
    start: () => {
      running = true;
      calls.push('start');
    },
    stop: () => {
      running = false;
      calls.push('engineStop');
    },
  } as unknown as Engine;

  const speech = {
    get speaking(): boolean {
      return speaking;
    },
    get isPaused(): boolean {
      return paused;
    },
    get isMuted(): boolean {
      return muted;
    },
    setMuted: (on: boolean) => {
      muted = on;
      calls.push(`setMuted:${on}`);
    },
    say: (text: string) => {
      calls.push(`say:${text}`);
    },
    stop: () => {
      speaking = false;
      paused = false;
      calls.push('speechStop');
    },
    pause: () => {
      if (!speaking || paused) return false;
      paused = true;
      calls.push('speechPause');
      return true;
    },
    resume: () => {
      if (!paused) return false;
      paused = false;
      calls.push('speechResume');
      return true;
    },
  } as unknown as Speech;

  const cue = {
    play: (name: string) => cues.push(name),
    close: () => {},
  } as unknown as CuePlayer;

  const layer = createRemoteLayer({
    profile,
    logLevel,
    engine,
    speech,
    cue,
    capabilities,
    print: (msg) => lines.push(msg),
    quit: () => calls.push('quit'),
  });

  return {
    layer,
    calls,
    lines,
    cues,
    speaking: (on: boolean) => {
      speaking = on;
    },
    paused: (on: boolean) => {
      paused = on;
    },
    running: (on: boolean) => {
      running = on;
    },
    setMode: (next: AssistMode) => {
      mode = next;
    },
  };
}

/** A device written as a map file, which is how a ring nobody has shipped arrives. */
function written(text: string): RemoteProfile {
  const parsed = parseRemoteMap(text, { modes: MODE_ORDER });
  expect(parsed.errors).toEqual([]);
  return {
    ...REMOTE_PROFILES.custom,
    directions: parsed.directions,
    keys: parsed.keys,
  };
}

const sentence: Description = {
  text: 'A desk with a closed laptop.',
  frameSeq: 4,
  capturedAt: 1,
  spokenAt: 2,
  latencyMs: 900,
  steps: [],
  model: 'test-model',
  mode: 'guide',
  priority: 'normal',
  spoken: true,
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('prepareRemote', () => {
  const config = (over: Partial<Config>): Config =>
    ({ remote: 'off', remoteMap: '', remoteLog: 'off', ...over }) as Config;

  it('has nothing to say when the remote is off', () => {
    expect(prepareRemote(config({}))).toEqual({
      profile: null,
      problems: [],
      notes: [],
    });
  });

  it('says plainly that a shipped map has not been read off the device', () => {
    const setup = prepareRemote(config({ remote: 'r1-stick' }));
    expect(setup.profile?.id).toBe('r1-stick');
    expect(setup.problems).toEqual([]);
    expect(setup.notes.join(' ')).toContain('has not been read off the device');
  });

  it('says nothing of the kind about the mode that has', () => {
    const setup = prepareRemote(config({ remote: 'r1-keys' }));
    expect(setup.profile?.id).toBe('r1-keys');
    expect(setup.notes.join(' ')).not.toContain(
      'has not been read off the device',
    );
    // A paired button times its own hold between the two halves of one press, so a
    // terminal that never sees a release has nothing to warn about.
    expect(setup.notes.filter((n) => n.includes('held press'))).toEqual([]);
  });

  it('names the terminal keys a keyboard-mode ring takes over', () => {
    // `q` is how the terminal quits and the ring's person button. The wearer chose the
    // ring, so the ring wins — but the run has to say so before the first press.
    const notes = prepareRemote(config({ remote: 'r1-keys' })).notes.join(' ');
    expect(notes).toContain('the ring takes');
    expect(notes).toContain('Ctrl+C ends the run');
    // The stick mode binds no letter, so it says nothing of the kind.
    expect(
      prepareRemote(config({ remote: 'r1-stick' })).notes.join(' '),
    ).not.toContain('the ring takes');
  });

  it('names the buttons a terminal cannot receive before the run starts', () => {
    const path = mapFile(
      'unreachable',
      'MediaPlayPause  stop-or-describe\nKeyC  quit hold\n',
    );
    try {
      const setup = prepareRemote(
        config({ remote: 'custom', remoteMap: path }),
      );
      const notes = setup.notes.join(' ');
      expect(notes).toContain('MediaPlayPause');
      expect(notes).toContain('KeyC');
    } finally {
      rmSync(path, { force: true });
    }
  });

  it('refuses a mapping file that is not there, and says how to get one', () => {
    const setup = prepareRemote(
      config({
        remote: 'custom',
        remoteMap: join(tmpdir(), 'privatic-no-such-ring.map'),
      }),
    );
    expect(setup.profile).toBeNull();
    expect(setup.problems).toHaveLength(1);
    expect(setup.problems[0]).toContain('no such file');
    expect(setup.problems[0]).toContain('--remote-log');
  });

  it('refuses a mapping file with a bad line and names the line', () => {
    const path = mapFile('bad', 'Enter describe\nNope nonsense\n');
    try {
      const setup = prepareRemote(
        config({ remote: 'custom', remoteMap: path }),
      );
      expect(setup.profile).toBeNull();
      expect(setup.problems[0]).toContain('line 2');
    } finally {
      rmSync(path, { force: true });
    }
  });

  it('refuses a mapping file with no keys in it', () => {
    const path = mapFile('empty', '# my ring, still learning\n');
    try {
      const setup = prepareRemote(
        config({ remote: 'custom', remoteMap: path }),
      );
      expect(setup.problems[0]).toContain('No key found');
    } finally {
      rmSync(path, { force: true });
    }
  });

  it('takes a mapping file a person wrote from the logger', () => {
    const path = mapFile(
      'good',
      '# my ring\nF13   stop-or-describe\nKeyV  mute\narrow:up mode-next\n',
    );
    try {
      const setup = prepareRemote(
        config({ remote: 'custom', remoteMap: path }),
      );
      expect(setup.problems).toEqual([]);
      expect(setup.profile?.keys.F13?.single).toEqual({
        action: 'stop-or-describe',
      });
      expect(setup.profile?.directions).toEqual(['ArrowUp']);
      expect(setup.notes[0]).toContain('Your own mapping');
    } finally {
      rmSync(path, { force: true });
    }
  });

  it('reports that a terminal sees no release, no media keys and no microphone', () => {
    expect(TERMINAL_CAPABILITIES).toEqual({
      release: false,
      mediaKeys: false,
      quit: true,
      // The voice is this process's own child, so it can be held on every platform
      // but Windows — which is why it is not a flat false like the other two.
      speechPause: process.platform !== 'win32',
      // A sentence is recorded through a browser, so the microphone button is refused
      // here and honoured on the page.
      mic: false,
      spokenQuestion: false,
    });
  });
});

describe('remote layer: who owns a key', () => {
  it('selects Describe scene from another mode when the R1 sends x and y', () => {
    for (const [first, second] of [
      ['x', 'y'],
      ['y', 'x'],
    ] as const) {
      const h = harness(KEYS);
      h.setMode('read');
      expect(h.layer.claim(key(first))).toBe(true);
      expect(h.calls).toEqual([]);
      expect(h.layer.claim(key(second))).toBe(true);
      expect(h.calls).toEqual(['setMode:guide', 'say:Scene', 'describeNow']);
      expect(h.cues).toEqual(['accept']);
      h.layer.close();
    }
  });

  it('leaves a key the profile does not bind to the keyboard, silent', () => {
    const h = harness();
    expect(h.layer.claim(key('q'))).toBe(false);
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual([]);
    expect(h.cues).toEqual([]);
    expect(h.lines).toEqual([]);
  });

  it('keeps a bound key even when the press is dropped', () => {
    // The first press of a burst is held as a candidate; it is still claimed, or
    // the keyboard would act on a press the wearer aimed at the ring.
    const h = harness();
    expect(h.layer.claim(key('\r'))).toBe(true);
    vi.advanceTimersByTime(30);
    expect(h.layer.claim(key('\r'))).toBe(true);
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['describeNow']);
    expect(h.cues).toEqual(['accept']);
  });

  it('claims both halves of a button, so the terminal keyboard loses its letter too', () => {
    // `h` is the terminal's hazard shortcut and the ring's other half of that button.
    // The ring was named on the command line, so the letter belongs to the ring.
    const h = harness(KEYS);
    expect(h.layer.claim(key('h'))).toBe(true);
    expect(h.layer.claim(key('r'))).toBe(true);
    vi.advanceTimersByTime(SETTLED);
    // The two halves are one control: the mode, once.
    expect(h.calls).toEqual(['setMode:social', 'say:People', 'describeNow']);
  });

  it('says mode, running and a model fault when top D is held', () => {
    const h = harness(KEYS);
    h.layer.analyzed('error');
    h.layer.claim(key('j'));
    vi.advanceTimersByTime(700);
    h.layer.claim(key('n'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['say:Scene, paused. The model is not answering.']);
  });

  it('listens for the logger with no profile at all', () => {
    const h = harness(null, 'press');
    expect(h.layer.listening).toBe(true);
    expect(h.layer.claim(key('q'))).toBe(false);
    expect(h.lines).toEqual(['remote  Q (KeyQ) press raw q']);
  });

  it('does nothing once closed', () => {
    const h = harness();
    h.layer.close();
    expect(h.layer.listening).toBe(false);
    expect(h.layer.claim(key('\r'))).toBe(false);
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual([]);
  });

  it('is not listening when there is neither a profile nor a logger', () => {
    expect(harness(null).layer.listening).toBe(false);
  });
});

describe('remote layer: what a press does', () => {
  it('waits for the burst to go quiet, then acts once', () => {
    const h = harness();
    h.layer.claim(key('\r'));
    vi.advanceTimersByTime(100);
    expect(h.calls).toEqual([]);
    vi.advanceTimersByTime(60);
    expect(h.calls).toEqual(['describeNow']);
    vi.advanceTimersByTime(1000);
    expect(h.calls).toEqual(['describeNow']);
  });

  it('stops the voice while it speaks', () => {
    const h = harness();
    h.speaking(true);
    h.layer.claim(key('\r'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['speechStop']);
    expect(h.cues).toEqual(['stop']);
  });

  it('asks for a sentence while it is quiet', () => {
    const h = harness();
    h.layer.claim(key('\r'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['describeNow']);
    expect(h.cues).toEqual(['accept']);
  });

  it('reads the speaking state at the press, not at startup', () => {
    const h = harness();
    h.speaking(true);
    h.layer.claim(key('\r'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['speechStop']);
  });

  it('holds the sentence where it is, and gives it back from there', () => {
    // `V`+`L` is the voice control, and a terminal with no key release still measures
    // its hold: the gap between the two halves of one press is the hold.
    const h = harness(KEYS);
    h.speaking(true);
    h.layer.claim(key('v'));
    vi.advanceTimersByTime(300);
    h.layer.claim(key('l'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['speechPause']);

    vi.advanceTimersByTime(1_000);
    h.layer.claim(key('v'));
    vi.advanceTimersByTime(300);
    h.layer.claim(key('l'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['speechPause', 'speechResume']);
  });

  it('starts the camera and stops it with the same button', () => {
    const h = harness(KEYS);
    h.layer.claim(key('n'));
    vi.advanceTimersByTime(SETTLED);
    h.layer.claim(key('j'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['start']);

    vi.advanceTimersByTime(1_000);
    h.layer.claim(key('n'));
    vi.advanceTimersByTime(300);
    h.layer.claim(key('j'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['start', 'engineStop']);
  });

  it('steps the mode list through the engine', () => {
    // The engine starts in `guide`, so the next name comes from the mode table.
    const h = harness();
    h.layer.claim(key('\x1b[A'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual([
      `setMode:${MODE_ORDER[1]}`,
      `say:${spokenModeName(MODE_ORDER[1]!, 'en')}`,
      'describeNow',
    ]);
  });

  it('steps the mode list backwards from wherever it is', () => {
    const h = harness();
    h.setMode('find');
    h.layer.claim(key('\x1b[B'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['setMode:read', 'say:Text', 'describeNow']);
  });

  it('cancels a bump that pressed two opposite directions', () => {
    const h = harness();
    h.layer.claim(key('\x1b[A'));
    vi.advanceTimersByTime(20);
    h.layer.claim(key('\x1b[B'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual([]);
    expect(h.cues).toEqual(['ignore', 'ignore']);
  });

  it('pauses and resumes the camera on the stick', () => {
    const h = harness();
    h.layer.claim(key('\x1b[D'));
    vi.advanceTimersByTime(SETTLED);
    // The next step waits out the anti-brush window around the accepted one.
    vi.advanceTimersByTime(SETTLED);
    h.layer.claim(key('\x1b[C'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['engineStop', 'start']);
  });

  it('mutes from a button a person bound to it', () => {
    const h = harness(written('KeyM  mute'));
    h.layer.claim(key('m'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual(['setMuted:true']);
  });

  it('says the last sentence again on a held press, and is quiet when there is none', () => {
    const h = harness(KEYS);
    h.layer.claim(key('v'));
    vi.advanceTimersByTime(700);
    h.layer.claim(key('l'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual([]);

    h.layer.remember(sentence);
    vi.advanceTimersByTime(1_000);
    h.layer.claim(key('v'));
    vi.advanceTimersByTime(700);
    h.layer.claim(key('l'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual([`say:${sentence.text}`]);
  });

  it('says nothing for a held-only binding a terminal cannot honour', () => {
    const h = harness(written('KeyC  quit hold'));
    h.layer.claim(key('c'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.calls).toEqual([]);
    expect(h.cues).toEqual(['ignore']);
  });
});

describe('remote layer: the key logger', () => {
  it('at level all prints the press and the command it became', () => {
    const h = harness(STICK, 'all');
    h.layer.claim(key('\r'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.lines).toEqual([
      'remote  Enter press raw \\r',
      'remote  Enter → describe now',
    ]);
  });

  it('at level press prints the command for a bound key and the code for any other', () => {
    const h = harness(STICK, 'press');
    h.layer.claim(key('\r'));
    vi.advanceTimersByTime(SETTLED);
    h.layer.claim(key('g'));
    expect(h.lines).toEqual([
      'remote  Enter → describe now',
      'remote  G (KeyG) press raw g',
    ]);
  });

  it('off prints nothing at all', () => {
    const h = harness(STICK, 'off');
    h.layer.claim(key('\r'));
    h.layer.claim(key('g'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.lines).toEqual([]);
  });

  it('explains a dropped press instead of staying mute about it', () => {
    const h = harness(STICK, 'all');
    h.layer.claim(key('\x1b[A'));
    vi.advanceTimersByTime(20);
    h.layer.claim(key('\x1b[B'));
    vi.advanceTimersByTime(SETTLED);
    expect(h.lines.filter((l) => l.includes('ignored'))).toHaveLength(2);
    expect(h.lines.join(' ')).toContain('a bump');
  });

  it('explains a half press of a paired button, which is the ring switching itself', () => {
    const h = harness(KEYS, 'all');
    h.layer.claim(key('d'));
    // The other half never comes: this is the ring switching its own mode, and the
    // control gives up on `pairMs` and says what it saw.
    vi.advanceTimersByTime(5_000);
    expect(h.lines.join(' ')).toContain('half a press');
  });

  it('prints bytes that name no key, which is the whole point of the logger', () => {
    const h = harness(null, 'all');
    h.layer.claim({ code: '', kind: 'press', text: '', raw: '\x1b[?62;c' });
    expect(h.lines).toEqual(['remote  (unnamed) press raw ESC[?62;c']);
  });
});
