/**
 * The confirmation sound for a remote press.
 *
 * Three cues have to stay distinguishable and one at a time, and none of them
 * may outlive the run or make noise when the app is muted. The file system and
 * `afplay` are both injected, so the rules are checked without a Mac speaker.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCuePlayer, type CueChild } from '../src/cue.js';
import type { RemoteCue } from '@web3web4/privatic-remote';

type FakeChild = CueChild & { kills: number };

/** A child process that reports whatever the test needs it to. */
function fakeChild(overrides: Partial<CueChild> = {}): FakeChild {
  const child: FakeChild = {
    exitCode: null,
    killed: false,
    kills: 0,
    kill() {
      child.kills += 1;
      child.killed = true;
    },
    unref() {},
    on() {},
    ...overrides,
  };
  return child;
}

/** A sounds directory that looks like a Mac's. */
function macSounds(): string {
  const dir = mkdtempSync(join(tmpdir(), 'privatic-sounds-'));
  for (const name of ['Tink', 'Basso', 'Pop'])
    writeFileSync(join(dir, `${name}.aiff`), '');
  return dir;
}

/** A directory with no sounds in it, the way a machine without the files looks. */
function noSounds(): string {
  return mkdtempSync(join(tmpdir(), 'privatic-nosounds-'));
}

interface Started {
  file: string;
  args: string[];
  child: FakeChild;
}

/** A player wired to a fake `afplay`, plus everything it did. */
function player(options: { sounds?: string; muted?: boolean } = {}) {
  const started: Started[] = [];
  const bells: string[] = [];
  /** The child the next start hands back; `queue` sets it, one play at a time. */
  let queued: FakeChild | null = null;

  const cue = createCuePlayer({
    platform: 'darwin',
    soundsDir: options.sounds ?? macSounds(),
    isMuted: () => options.muted ?? false,
    write: (text) => bells.push(text),
    start: (file, args) => {
      // A new sound stands for one the previous has finished with, so a test
      // about which sound plays is not accidentally a test about overlap.
      for (const previous of started) previous.child.exitCode = 0;
      const child = queued ?? fakeChild({ exitCode: 0 });
      queued = null;
      started.push({ file, args, child });
      return child;
    },
  });

  return {
    cue,
    started,
    bells,
    /** Makes the next sound be this child: still playing, or failing to start. */
    queue(child: FakeChild) {
      queued = child;
    },
  };
}

const CUES: RemoteCue[] = ['accept', 'stop', 'ignore'];

describe('createCuePlayer: macOS', () => {
  it('plays a different system sound for each cue', () => {
    const p = player();
    for (const cue of CUES) p.cue.play(cue);
    expect(p.started.map((s) => s.args[0])).toEqual([
      expect.stringContaining('Tink.aiff'),
      expect.stringContaining('Basso.aiff'),
      expect.stringContaining('Pop.aiff'),
    ]);
    expect(p.started[0]?.file).toBe('/usr/bin/afplay');
    expect(p.bells).toEqual([]);
  });

  it('plays one sound at a time', () => {
    // A ring can be pressed twice in a second; two clicks on top of each other
    // say nothing about either press, so the second is dropped rather than added.
    const busy = fakeChild();
    const p = player();
    p.queue(busy);
    p.cue.play('accept');
    p.cue.play('stop');
    expect(p.started).toHaveLength(1);

    busy.exitCode = 0; // the sound ended on its own
    p.cue.play('ignore');
    expect(p.started).toHaveLength(2);
  });

  it('rings the bell instead when this machine has no system sounds', () => {
    const dir = noSounds();
    try {
      const p = player({ sounds: dir });
      p.cue.play('accept');
      expect(p.started).toEqual([]);
      expect(p.bells).toEqual(['\x07']);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it('is quiet while the app is muted', () => {
    const p = player({ muted: true });
    for (const cue of CUES) p.cue.play(cue);
    expect([p.started, p.bells]).toEqual([[], []]);
  });

  it('says nothing and fails nowhere when afplay cannot be started', () => {
    const p = player();
    p.queue(
      fakeChild({
        on(_event: string, listener: (err: Error) => void) {
          listener(new Error('no such file'));
          return undefined;
        },
      }),
    );
    expect(() => p.cue.play('accept')).not.toThrow();
    // A failed sound must not leave the player believing something is still
    // playing, or the next press would be silent too.
    p.cue.play('stop');
    expect(p.started).toHaveLength(2);
  });

  it('stops a sound still playing at shutdown and refuses later ones', () => {
    const p = player();
    const playing = fakeChild();
    p.queue(playing);
    p.cue.play('stop');
    p.cue.close();
    expect(playing.kills).toBe(1);
    p.cue.play('accept');
    expect(p.started).toHaveLength(1);
  });

  it('describes what the wearer is about to hear', () => {
    expect(player().cue.description).toContain('afplay');
    const dir = noSounds();
    try {
      expect(player({ sounds: dir }).cue.description).toContain('bell');
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
    const closed = player();
    closed.cue.close();
    expect(closed.cue.description).toBe('off');
  });
});

describe('createCuePlayer: anywhere without afplay', () => {
  it('uses the terminal bell even where the sounds exist but the player does not', () => {
    const bells: string[] = [];
    const started: string[][] = [];
    const cue = createCuePlayer({
      platform: 'linux',
      soundsDir: macSounds(),
      isMuted: () => false,
      write: (text) => bells.push(text),
      start: (file, args) => {
        started.push([file, ...args]);
        return fakeChild({ exitCode: 0 });
      },
    });
    cue.play('accept');
    expect(started).toEqual([]);
    expect(bells).toEqual(['\x07']);
    expect(cue.description).toContain('bell');
  });
});
