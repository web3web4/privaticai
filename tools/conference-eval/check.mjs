/**
 * Plays a short synthetic English talk through the same `ContinuousSession` a
 * room uses, and reports what a listener would have read.
 *
 *   node tools/conference-eval/check.mjs --model gemma4:e4b [--ollama url] [--out file]
 *
 * Needs `pnpm build`, Ollama with the model, and macOS, which speaks the talk
 * into a file. Nothing is played out loud. Exits with 1 when no caption arrives.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import {
  ContinuousSession,
  OllamaTranscriber,
  OllamaVision,
} from '../../packages/core/dist/index.js';
import { SENTENCES, VOICES } from '../model-bench/sentences.mjs';
import { wordErrors } from './score.mjs';

const { values } = parseArgs({
  options: {
    model: { type: 'string' },
    ollama: { type: 'string', default: 'http://127.0.0.1:11434' },
    out: { type: 'string' },
  },
});
if (!values.model) {
  console.error('usage: check.mjs --model name [--ollama url] [--out file]');
  process.exit(2);
}

const TIMEOUT_MS = 120_000;
const SAMPLE_RATE = 16_000;
const { model, ollama: baseUrl } = values;
const talk = SENTENCES.en;

/** One recording for each sentence, with the second of silence that ends it. */
async function spokenTalk() {
  const dir = await mkdtemp(join(tmpdir(), 'caption-check-'));
  try {
    const parts = [];
    for (const [i, text] of talk.entries()) {
      const file = join(dir, `${i}.wav`);
      await promisify(execFile)('say', [
        '-v',
        VOICES.en,
        '--file-format=WAVE',
        '--data-format=LEI16@16000',
        '-o',
        file,
        text,
      ]);
      const wav = await readFile(file);
      const data = wav.indexOf('data', 12, 'latin1');
      parts.push(
        Buffer.concat([wav.subarray(data + 8), Buffer.alloc(SAMPLE_RATE * 2)]),
      );
    }
    return parts;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const median = (list) =>
  [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? null;

const heard = [];
const captions = [];
const failures = [];
const seconds = [];
const session = new ContinuousSession({
  speech: new OllamaTranscriber({ baseUrl, model, timeoutMs: TIMEOUT_MS }),
  text: new OllamaVision({
    baseUrl,
    model,
    timeoutMs: TIMEOUT_MS,
    temperature: 0,
    numPredict: 64,
  }),
  settings: {
    variety: 'en',
    channels: [{ id: 'ar!', variety: 'ar', mode: 'target' }],
    transcribeModel: model,
    translateModel: model,
    tashkeelModel: model,
    tashkeelSelection: { engines: ['ichkil'], preferred: 'ichkil' },
    tashkeel: false,
    timeoutMs: TIMEOUT_MS,
  },
});
session.on('heard', ({ text }) => heard.push(text));
session.on('caption', (caption) => captions.push(caption));
session.on('error', (error) => failures.push(error.message));

const recordings = await spokenTalk();
session.start();
for (const pcm of recordings) {
  const started = performance.now();
  session.pushPcm(pcm);
  await session.settled();
  seconds.push((performance.now() - started) / 1000);
}
session.stop();
await session.settled();

const { errors, words } = wordErrors(talk.join(' '), heard.join(' '));
const loaded = await fetch(`${baseUrl}/api/ps`)
  .then((res) => res.json())
  .then(({ models = [] }) => models.find((entry) => entry.name === model))
  .catch(() => undefined);
const translated = captions.filter(({ outcome }) => outcome !== 'source-only');
const sample =
  translated.find(({ outcome }) => outcome === 'ok') ?? translated[0];
const result = {
  model,
  words,
  wordErrors: errors,
  parts: heard.length,
  translated: translated.length,
  secondsPerCaption: median(seconds),
  memoryBytes: loaded?.size_vram ?? loaded?.size ?? null,
  sample: sample ? { heard: sample.source, caption: sample.text } : null,
  failure: failures[0] ?? null,
};
const report = `${JSON.stringify(result, null, 2)}\n`;
if (values.out) {
  await mkdir(dirname(values.out), { recursive: true });
  await writeFile(values.out, report);
}
console.log(report);
process.exitCode = sample ? 0 : 1;
