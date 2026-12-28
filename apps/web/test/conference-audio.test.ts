import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConferenceAudio } from '../src/server/conference-audio';

const run = {
  variety: 'en',
  channels: [{ id: 'de', variety: 'de', mode: 'target' }],
  speechModel: 'gemma4:e4b',
  textModel: 'gemma4:e4b',
  glossary: '',
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'conference-audio-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('ConferenceAudio', () => {
  it('keeps a run in its own folder, readable by its owner only', async () => {
    const audio = new ConferenceAudio(root, () => {});
    audio.begin(run);
    expect(await readdir(root)).toEqual([]);

    audio.heard(1, Buffer.from('RIFF'), 'Good morning.');
    await audio.settled();

    const [folder] = await readdir(root);
    const path = join(root, folder ?? '');
    expect((await readdir(path)).sort()).toEqual([
      '0001.heard.txt',
      '0001.wav',
      'run.json',
    ]);
    expect(await readFile(join(path, '0001.heard.txt'), 'utf8')).toBe(
      'Good morning.\n',
    );
    expect(JSON.parse(await readFile(join(path, 'run.json'), 'utf8'))).toEqual(
      expect.objectContaining(run),
    );
    expect((await stat(join(path, '0001.wav'))).mode & 0o077).toBe(0);
  });

  it('reports a folder it cannot write once, and carries on', async () => {
    const onFailure = vi.fn();
    const audio = new ConferenceAudio('/dev/null/nowhere', onFailure);
    audio.begin(run);
    audio.heard(1, Buffer.from('RIFF'), 'one');
    audio.heard(2, Buffer.from('RIFF'), 'two');
    await audio.settled();

    expect(onFailure).toHaveBeenCalledTimes(1);
  });
});
