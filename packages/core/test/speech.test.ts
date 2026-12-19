/**
 * `speaking` is what a remote's emergency button reads, so it has to be right
 * in the three cases that matter: a sentence in the air, a sentence queued
 * behind it, and a run that has been told to stop.
 *
 * The engine is injected. Its child is a process that stays alive until it is
 * killed, so "playing" is observable without a voice, without a speaker, and
 * without a platform binary.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, it, afterEach } from 'vitest';
import { Speech, type SpeechEngine } from '../src/audio/speech.js';
import type { SpeechVoice } from '../src/audio/languages.js';

class FakeEngine implements SpeechEngine {
  readonly id = 'fake';
  readonly label = 'fake';
  readonly voices: SpeechVoice[] = [];
  readonly children: ChildProcess[] = [];

  speak(): ChildProcess {
    const child = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      {
        stdio: 'ignore',
      },
    );
    this.children.push(child);
    return child;
  }

  get playing(): number {
    return this.children.filter(
      (c) => c.exitCode === null && c.signalCode === null,
    ).length;
  }

  async settle(): Promise<void> {
    for (const child of this.children) {
      if (child.exitCode === null && child.signalCode === null)
        await once(child, 'close');
    }
  }

  dispose(): void {
    for (const child of this.children) {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL');
    }
  }
}

function speech(engine: FakeEngine): Speech {
  return new Speech({ enabled: true, voice: 'Test Voice', rate: 180, engine });
}

let engine: FakeEngine | undefined;

afterEach(() => {
  engine?.dispose();
  engine = undefined;
});

function made(): FakeEngine {
  engine = new FakeEngine();
  return engine;
}

describe('Speech.speaking', () => {
  it('is false before anything is said and after the utterance ends', async () => {
    const fake = made();
    const s = speech(fake);
    expect(s.speaking).toBe(false);

    s.say('A chair by the wall.');
    expect(s.speaking).toBe(true);
    expect(fake.children).toHaveLength(1);

    s.stop();
    await fake.settle();
    expect(s.speaking).toBe(false);
  });

  it('stays true while a sentence waits behind the one being spoken', async () => {
    const fake = made();
    const s = speech(fake);

    s.say('First.');
    s.say('Second.');

    // One process is talking; the second sentence has not been handed over yet.
    expect(fake.children).toHaveLength(1);
    expect(s.speaking).toBe(true);

    s.stop();
    await fake.settle();
    // The queued sentence was dropped, not spoken after the stop.
    expect(fake.children).toHaveLength(1);
    expect(s.speaking).toBe(false);
  });

  it('is false while muted, and muting mid-sentence stops the count', async () => {
    const fake = made();
    const s = speech(fake);

    s.setMuted(true);
    s.say('Never spoken.');
    expect(s.speaking).toBe(false);
    expect(fake.children).toHaveLength(0);

    s.setMuted(false);
    s.say('Spoken.');
    expect(s.speaking).toBe(true);

    s.setMuted(true);
    await fake.settle();
    expect(s.speaking).toBe(false);
  });

  it('is false for a run with speech disabled', () => {
    const fake = made();
    const s = new Speech({
      enabled: false,
      voice: 'Test Voice',
      rate: 180,
      engine: fake,
    });
    s.say('Nothing.');
    expect(s.speaking).toBe(false);
    expect(fake.children).toHaveLength(0);
  });
});

/** Whether a process is stopped by a signal right now (`T` in `ps` state). */
function stopped(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  const out = spawnSync('ps', ['-o', 'state=', '-p', String(pid)], {
    encoding: 'utf8',
  });
  return out.stdout.includes('T');
}

/**
 * A ring's voice button has to hold a sentence and give it back: the person who
 * pressed it wants their ears for a moment, not a sentence they have to start over.
 * Windows is the one platform that cannot stop a child process without ending it,
 * so `canPause` is what tells a host not to promise this.
 */
describe('Speech.pause', () => {
  it('holds the sentence where it is and gives it back', async () => {
    const fake = made();
    const s = speech(fake);
    s.say('A person at the window.');
    const child = fake.children[0]!;
    expect(stopped(child.pid)).toBe(false);

    expect(s.pause()).toBe(true);
    expect(s.isPaused).toBe(true);
    // Still the same utterance: not restarted, not replaced, still owed its ending.
    expect(fake.children).toHaveLength(1);
    expect(stopped(child.pid)).toBe(true);
    expect(s.speaking).toBe(true);

    expect(s.resume()).toBe(true);
    expect(s.isPaused).toBe(false);
    expect(stopped(child.pid)).toBe(false);
    expect(s.speaking).toBe(true);

    s.stop();
    await fake.settle();
    expect(s.speaking).toBe(false);
  });

  it('ends a held sentence on stop, rather than leaving it stopped forever', async () => {
    const fake = made();
    const s = speech(fake);
    s.say('A person at the window.');
    const child = fake.children[0]!;
    s.pause();

    s.stop();
    await fake.settle();
    expect(s.isPaused).toBe(false);
    expect(s.speaking).toBe(false);
    expect(stopped(child.pid)).toBe(false);
  });

  it('pauses nothing when nothing is speaking, and resumes nothing that is not held', () => {
    const fake = made();
    const s = speech(fake);
    expect(s.pause()).toBe(false);
    expect(s.resume()).toBe(false);

    s.say('A doorway.');
    expect(s.resume()).toBe(false);
    expect(s.pause()).toBe(true);
    // A second press of the same button is the host's business: it reads `isPaused`
    // and asks for the other half. Here it must not report a second hold.
    expect(s.pause()).toBe(false);
    s.stop();
  });

  it('refuses to hold a voice that is switched off', () => {
    const fake = made();
    const s = speech(fake);
    s.setMuted(true);
    s.say('Never spoken.');
    expect(s.pause()).toBe(false);
  });

  it('says what the platform can do before a host promises it', () => {
    const fake = made();
    const s = speech(fake);
    expect(s.canPause).toBe(process.platform !== 'win32');

    const silent = new Speech({
      enabled: false,
      voice: '',
      rate: 180,
      engine: fake,
    });
    expect(silent.canPause).toBe(false);
  });
});
