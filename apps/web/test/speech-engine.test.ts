/**
 * The speech models the app runs itself: the process starts for the first
 * sentence, stops when told, and says why when it cannot start. A small Node
 * script stands in for Python.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  HostTranscriber,
  installedSpeechModels,
  SpeechEngine,
} from '../src/server/speech-engine.js';

const FAKE = `
import { createServer } from 'node:http';
if (process.argv[2] === 'list') {
  console.log(JSON.stringify([{ id: 'cohere-transcribe-2.0', size_bytes: 5 }]));
} else {
  const server = createServer((req, res) => {
    req.resume().on('end', () => res.end(JSON.stringify({ text: 'heard' })));
  });
  server.listen(0, '127.0.0.1', () =>
    console.log(JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port })),
  );
  process.stdin.resume().on('end', () => process.exit(0));
}
`;

let dir = '';
let fake = { python: process.execPath, script: '' };
let broken = { python: process.execPath, script: '' };

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'privatic-speech-'));
  fake = { python: process.execPath, script: join(dir, 'fake.mjs') };
  broken = { python: process.execPath, script: join(dir, 'broken.mjs') };
  await writeFile(fake.script, FAKE);
  await writeFile(
    broken.script,
    `console.error('no weights here'); process.exit(1);`,
  );
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const config = {
  baseUrl: '',
  model: 'cohere-transcribe-2.0',
  timeoutMs: 5000,
};

describe('the speech engine', () => {
  it('lists what is downloaded, and nothing where it was never set up', async () => {
    expect(await installedSpeechModels(fake)).toMatchObject([
      { name: 'cohere-transcribe-2.0', audio: true, sizeBytes: 5 },
    ]);
    expect(
      await installedSpeechModels({ ...fake, python: join(dir, 'no-python') }),
    ).toEqual([]);
  });

  it('starts for the first sentence and stops when told', async () => {
    const states: string[] = [];
    const engine: SpeechEngine = new SpeechEngine(
      () => states.push(engine.status().state),
      fake,
    );
    const hears = new HostTranscriber(config, engine);
    expect(await hears.transcribe(Buffer.alloc(10))).toBe('heard');
    const url = await engine.url();

    engine.stop();
    expect(states).toEqual(['loading', 'ready', 'off']);
    await expect
      .poll(() =>
        fetch(url).then(
          () => 'up',
          () => 'down',
        ),
      )
      .toBe('down');
  });

  it('says why it could not start', async () => {
    const engine = new SpeechEngine(undefined, broken);
    const hears = new HostTranscriber(config, engine);
    await expect(hears.transcribe(Buffer.alloc(10))).rejects.toThrow(
      /no weights here/,
    );
    expect(engine.status()).toEqual({
      state: 'failed',
      detail: 'no weights here',
    });
  });
});
