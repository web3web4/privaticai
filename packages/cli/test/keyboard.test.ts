/**
 * The hand-off between the terminal's own keys and a physical remote.
 *
 * The keyboard has driven a live run since before a ring existed, and a person
 * wearing a ring still needs `q` and Ctrl+C to work. These tests attach a remote
 * that binds real keys and check the two rules that make that safe: a key the
 * profile binds never reaches the local handling, and a key it does not bind
 * behaves exactly as it does with no remote at all.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { PassThrough } from 'node:stream';
import type { AssistMode, Engine, Speech } from '@web3web4/privatic-core';
import { MODE_BY_KEY, MODE_ORDER } from '@web3web4/privatic-core/modes';
import { isRemoteCode, REMOTE_PROFILES } from '@web3web4/privatic-remote';
import { installKeyboard, type RemoteKeySink } from '../src/ui/keyboard.js';

/** stdin with the three things `installKeyboard` asks a terminal for. */
type FakeStdin = PassThrough & {
  isTTY: boolean;
  setRawMode(on: boolean): void;
  setEncoding(encoding: string): void;
};

function fakeStdin(): FakeStdin {
  const stdin: FakeStdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: () => {},
    setEncoding: () => {},
  });
  return stdin;
}

const realStdin = process.stdin;

afterEach(() => {
  Object.defineProperty(process, 'stdin', {
    value: realStdin,
    configurable: true,
  });
  vi.useRealTimers();
});

interface Rig {
  calls: string[];
  /** Sends bytes the way a terminal would. */
  send: (chunk: string) => Promise<void>;
}

function rig(options: { remote?: RemoteKeySink | null } = {}): Rig {
  const stdin = fakeStdin();
  Object.defineProperty(process, 'stdin', { value: stdin, configurable: true });

  const calls: string[] = [];
  let mode: AssistMode = 'guide';
  let muted = false;

  const engine = {
    get mode(): AssistMode {
      return mode;
    },
    setMode: (next: AssistMode) => {
      mode = next;
      calls.push(`setMode:${next}`);
    },
    describeNow: () => {
      calls.push('describeNow');
      return Promise.resolve();
    },
    start: () => calls.push('start'),
    stop: () => calls.push('engineStop'),
  } as unknown as Engine;

  const speech = {
    get isMuted(): boolean {
      return muted;
    },
    get speaking(): boolean {
      return false;
    },
    setMuted: (on: boolean) => {
      muted = on;
      calls.push(`setMuted:${on}`);
    },
    say: (text: string) => calls.push(`say:${text}`),
    stop: () => calls.push('speechStop'),
  } as unknown as Speech;

  installKeyboard({
    engine,
    speech,
    mode,
    quit: () => calls.push('quit'),
    remote: options.remote ?? undefined,
  });

  return {
    calls,
    send: async (chunk: string) => {
      stdin.write(chunk);
      // The 'data' event is asynchronous, so a write is not a key until the
      // microtask queue has run.
      await Promise.resolve();
      await new Promise((done) => setImmediate(done));
    },
  };
}

/** A remote that owns the R1 codes without running any timers of its own. */
function remoteOwning(codes: string[]): RemoteKeySink {
  return {
    listening: true,
    claim: (key) => codes.includes(key.code),
  };
}

describe('installKeyboard: with no remote', () => {
  it('quits on q and on Ctrl+C', async () => {
    for (const bytes of ['q', '\u0003']) {
      const r = rig();
      await r.send(bytes);
      expect(r.calls).toEqual(['quit']);
    }
  });

  it('switches to every mode from its own key', async () => {
    for (const [key, mode] of Object.entries(MODE_BY_KEY)) {
      const r = rig();
      await r.send(key);
      expect(r.calls).toEqual([`setMode:${mode}`]);
    }
  });

  it('mutes, describes now, and steps the mode list with tab', async () => {
    const r = rig();
    await r.send('m');
    await r.send(' ');
    await r.send('\t');
    expect(r.calls).toEqual([
      'setMuted:true',
      'describeNow',
      `setMode:${MODE_ORDER[1]}`,
    ]);
  });

  it('ignores an arrow key, which is what it always did', async () => {
    const r = rig();
    await r.send('\x1b[C');
    await vi.waitFor(() => expect(r.calls).toEqual([]));
  });
});

describe('installKeyboard: with a remote attached', () => {
  it('hands a bound key to the remote and not to the keyboard', async () => {
    // `v` is a letter the ring can claim and nothing in the terminal's own table; a
    // key that is bound must never be double-handled.
    const remote = remoteOwning(['KeyV']);
    const r = rig({ remote });
    await r.send('v');
    expect(r.calls).toEqual([]);
  });

  it('keeps Ctrl+C whatever the ring binds', async () => {
    // The keyboard mode of the ring binds twenty letters, so a plain letter may be
    // the ring's. A control byte arrives as `Ctrl+KeyC`, a code no map names, so the
    // way out of the run survives even a ring that claims every letter in the table.
    const greedy = REMOTE_PROFILES['r1-keys'];
    const remote: RemoteKeySink = {
      listening: true,
      claim: (key) => isRemoteCode(greedy, key.code),
    };
    const r = rig({ remote });
    await r.send('\u0003');
    expect(r.calls).toEqual(['quit']);
  });

  it('leaves the terminal its q to a ring that does not claim the letter', async () => {
    // The stick mode binds Enter and the arrows only, so `q` is still the keyboard's.
    const bound = Object.keys(REMOTE_PROFILES['r1-stick'].keys);
    expect(bound).not.toContain('KeyQ');
    for (const bytes of ['q', '\u0003']) {
      const r = rig({ remote: remoteOwning(bound) });
      await r.send(bytes);
      expect(r.calls).toEqual(['quit']);
    }
  });

  it('leaves an unbound key to the keyboard', async () => {
    const remote = remoteOwning(['Enter']);
    const r = rig({ remote });
    await r.send('m');
    expect(r.calls).toEqual(['setMuted:true']);
  });

  it('asks the remote for every key while it is listening, and never after it stops', async () => {
    const claim = vi.fn(() => false);
    const remote: RemoteKeySink = { listening: true, claim };
    const r = rig({ remote });
    await r.send('g');
    expect(claim).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'KeyG' }),
    );

    const quiet: RemoteKeySink = { listening: false, claim };
    const second = rig({ remote: quiet });
    await second.send('g');
    expect(claim).toHaveBeenCalledTimes(1);
    expect(second.calls).toEqual([`setMode:${MODE_BY_KEY.g}`]);
  });

  it('names the keys of a burst that arrives in one read, in order', async () => {
    // A ring's settle window needs every press, so the decoder may not swallow
    // the tail of a chunk.
    const seen: string[] = [];
    const remote: RemoteKeySink = {
      listening: true,
      claim: (key) => {
        seen.push(key.code);
        return false;
      },
    };
    const r = rig({ remote });
    await r.send('m\r\x1b[A');
    expect(seen).toEqual(['KeyM', 'Enter', 'ArrowUp']);
  });
});

describe('installKeyboard: not a terminal', () => {
  it('does nothing when stdin is piped, so a script keeps its keys', () => {
    const stdin = fakeStdin();
    stdin.isTTY = false;
    Object.defineProperty(process, 'stdin', {
      value: stdin,
      configurable: true,
    });
    const setRawMode = vi.fn();
    stdin.setRawMode = setRawMode;
    const engine = { setMode: vi.fn() } as unknown as Engine;
    expect(() =>
      installKeyboard({
        engine,
        speech: {} as Speech,
        mode: 'guide',
        quit: () => {},
      }),
    ).not.toThrow();
    expect(setRawMode).not.toHaveBeenCalled();
  });
});
