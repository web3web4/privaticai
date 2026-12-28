/**
 * The numbers behind the hints on `/models`: speed and quality of the models on
 * this machine, one job at a time, through the same calls the app makes.
 *
 *   node tools/model-bench/run.mjs <speech|translate|tashkeel|vision> [--models a,b]
 *
 * Writes `<job>.json` to --out (default: a folder under the system's temporary
 * one). Needs `pnpm build` and Ollama. `speech` needs macOS, which synthesizes
 * the audio; `tashkeel` downloads a public test set on first use.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir, cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import {
  addTashkeel,
  checkTranslation,
  closeTashkeelEngine,
  DemoSource,
  OllamaTranscriber,
  OllamaVision,
  resolvePrompt,
  systemPrompt,
  translateSystem,
  warmTashkeelEngine,
} from '../../packages/core/dist/index.js';
import { chrF, wordErrors } from '../conference-eval/score.mjs';
import { SENTENCES, VOICES } from './sentences.mjs';

const run = promisify(execFile);
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    models: { type: 'string' },
    out: { type: 'string', default: join(tmpdir(), 'privatic-model-bench') },
    ollama: { type: 'string', default: 'http://127.0.0.1:11434' },
  },
});

const job = positionals[0];
const TIMEOUT_MS = 120_000;
const DIRECTIONS = [
  ['en', 'de'],
  ['en', 'ar'],
  ['en', 'tr'],
  ['de', 'en'],
  ['ar', 'en'],
  ['tr', 'en'],
];
const TASHKEEL_SET =
  'https://raw.githubusercontent.com/AliOsm/arabic-text-diacritization/master/dataset/test.txt';
const TASHKEEL_LINES = 40;

const client = (model) =>
  new OllamaVision({
    baseUrl: values.ollama,
    model,
    timeoutMs: TIMEOUT_MS,
    temperature: 0.2,
    numPredict: 64,
    thinkingBudget: 0,
    keepAlive: '5m',
  });

const post = (path, body) =>
  fetch(`${values.ollama}${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
  }).then((res) => res.json());

/** One model in memory at a time, so a large one cannot push out another. */
const unload = (model) =>
  post('/api/generate', { model, keep_alive: 0 }).catch(() => undefined);

async function loadedBytes(model) {
  const res = await fetch(`${values.ollama}/api/ps`);
  const data = await res.json();
  const entry = (data.models ?? []).find(
    (m) => m.name === model || m.name === `${model}:latest`,
  );
  return entry?.size_vram ?? entry?.size ?? null;
}

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

async function timed(call) {
  const start = performance.now();
  const value = await call();
  return { value, seconds: (performance.now() - start) / 1000 };
}

const DIGITS = { en: 'three', de: 'drei', ar: 'ثلاث', tr: 'üç' };

async function speechSet() {
  const dir = join(values.out, 'audio');
  await mkdir(dir, { recursive: true });
  const clips = [];
  for (const [language, sentences] of Object.entries(SENTENCES)) {
    for (const [i, text] of sentences.entries()) {
      const file = join(dir, `${language}-${i}.wav`);
      await run('say', [
        '-v',
        VOICES[language],
        '--file-format=WAVE',
        '--data-format=LEI16@16000',
        '-o',
        file,
        text,
      ]);
      clips.push({ language, text, wav: await readFile(file) });
    }
  }
  return clips;
}

async function speech(models) {
  const clips = await speechSet();
  const results = {};
  for (const model of models) {
    const hears = new OllamaTranscriber({
      baseUrl: values.ollama,
      model,
      timeoutMs: TIMEOUT_MS,
    });
    try {
      await hears.transcribe(clips[0].wav, 'en');
      const memory = await loadedBytes(model);
      const counts = {};
      const seconds = [];
      for (const clip of clips) {
        const answer = await timed(() =>
          hears.transcribe(clip.wav, clip.language),
        );
        seconds.push(answer.seconds);
        const heard = answer.value.replace(/\b3\b/g, DIGITS[clip.language]);
        const { errors, words } = wordErrors(clip.text, heard);
        const sum = (counts[clip.language] ??= { errors: 0, words: 0 });
        sum.errors += errors;
        sum.words += words;
      }
      results[model] = {
        wordErrorPercent: Object.fromEntries(
          Object.entries(counts).map(([language, sum]) => [
            language,
            Math.round((100 * sum.errors) / sum.words),
          ]),
        ),
        secondsPerSentence: median(seconds),
        memoryBytes: memory,
      };
    } catch (err) {
      results[model] = { failed: err.message };
    }
    console.log(model, JSON.stringify(results[model]));
    await unload(model);
  }
  return results;
}

async function translate(models) {
  const results = {};
  for (const model of models) {
    const text = client(model);
    try {
      await text.textPass({
        system: 'Answer with one word.',
        prompt: 'Hello',
        model,
        timeoutMs: TIMEOUT_MS,
      });
      const memory = await loadedBytes(model);
      const scores = {};
      const seconds = [];
      let refused = 0;
      for (const [from, to] of DIRECTIONS) {
        const list = [];
        for (const [i, source] of SENTENCES[from].entries()) {
          const answer = await timed(() =>
            text
              .textPass({
                system: translateSystem(from, to),
                prompt: source,
                model,
                timeoutMs: TIMEOUT_MS,
              })
              .catch(() => ''),
          );
          seconds.push(answer.seconds);
          const checked = checkTranslation(source, answer.value, from, to);
          if (checked.text === null) refused += 1;
          list.push(chrF(SENTENCES[to][i], checked.text ?? ''));
        }
        scores[`${from}-${to}`] = Math.round(
          list.reduce((a, b) => a + b, 0) / list.length,
        );
      }
      const all = Object.values(scores);
      results[model] = {
        chrF: Math.round(all.reduce((a, b) => a + b, 0) / all.length),
        byDirection: scores,
        refused,
        secondsPerSentence: median(seconds),
        memoryBytes: memory,
      };
    } catch (err) {
      results[model] = { failed: err.message };
    }
    console.log(model, JSON.stringify(results[model]));
    await unload(model);
  }
  return results;
}

const LETTER = /[\u0621-\u063A\u0641-\u064A]/u;
const MARK = /[\u064B-\u0652]/u;

/** Each Arabic letter with the marks that follow it. */
function letters(text) {
  const out = [];
  for (const char of text) {
    if (LETTER.test(char)) out.push({ letter: char, marks: [] });
    else if (MARK.test(char)) out.at(-1)?.marks.push(char);
  }
  return out.map((l) => ({ letter: l.letter, marks: l.marks.sort().join('') }));
}

const bare = (text) => text.replace(/[\u064B-\u0652\u0640]/gu, '');

async function tashkeelSet() {
  const file = join(values.out, 'tashkeel-test.txt');
  let text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) {
    const res = await fetch(TASHKEEL_SET);
    if (!res.ok) throw new Error(`test set: HTTP ${res.status}`);
    text = await res.text();
    await writeFile(file, text);
  }
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (l) => l.length >= 50 && l.length <= 160 && !/[0-9a-z()[\]{}]/i.test(l),
    )
    .slice(0, TASHKEEL_LINES);
}

/** Diacritic error rate: letters whose marks differ from the test set's. */
async function tashkeel(models) {
  const lines = await tashkeelSet();
  const results = {};
  for (const model of models) {
    const local = model === 'ichkil';
    // Without a warm local engine the pass has no fallback, so a model is
    // scored on its own.
    await closeTashkeelEngine();
    if (local && !(await warmTashkeelEngine())) {
      results[model] = { failed: 'the ichkil package is not installed' };
      continue;
    }
    const text = client(local ? 'none' : model);
    if (local) text.textPass = () => Promise.reject(new Error('local only'));
    else {
      await text.textPass({
        system: 'Answer with one word.',
        prompt: 'Hello',
        model,
        timeoutMs: TIMEOUT_MS,
      });
    }
    const memory = local ? null : await loadedBytes(model);
    let wrong = 0;
    let total = 0;
    let kept = 0;
    const seconds = [];
    for (const line of lines) {
      const input = bare(line);
      const answer = await timed(() =>
        addTashkeel(input, text, model, TIMEOUT_MS, local ? 'ichkil' : 'llm'),
      );
      seconds.push(answer.seconds);
      if (answer.value === input) kept += 1;
      const want = letters(line);
      const got = letters(answer.value);
      total += want.length;
      wrong += want.filter((w, i) => got[i]?.marks !== w.marks).length;
    }
    results[model] = {
      diacriticErrorPercent: Math.round((1000 * wrong) / total) / 10,
      sentencesLeftPlain: kept,
      sentences: lines.length,
      secondsPerSentence: median(seconds),
      memoryBytes: memory,
    };
    console.log(model, JSON.stringify(results[model]));
    if (!local) await unload(model);
  }
  await closeTashkeelEngine();
  return results;
}

async function frames(count) {
  const source = new DemoSource({ intervalSec: 0.5 });
  await source.start();
  await source.waitForFirstFrame(5000);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(source.latest().jpeg);
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  await source.stop();
  return out;
}

async function vision(models) {
  const pictures = await frames(6);
  const results = {};
  for (const model of models) {
    const eye = client(model);
    const ask = (jpeg) =>
      eye.describe({
        system: systemPrompt('guide', 'en'),
        prompt: resolvePrompt('guide', '', 'en'),
        jpeg,
      });
    try {
      await ask(pictures[0]);
      const memory = await loadedBytes(model);
      const seconds = [];
      const answers = [];
      for (const jpeg of pictures) {
        const answer = await timed(() =>
          ask(jpeg).catch((e) => ({ text: e.message })),
        );
        seconds.push(answer.seconds);
        answers.push(answer.value.text);
      }
      results[model] = {
        secondsPerFrame: median(seconds),
        memoryBytes: memory,
        answers,
      };
    } catch (err) {
      results[model] = { failed: err.message };
    }
    console.log(model, JSON.stringify(results[model]));
    await unload(model);
  }
  return results;
}

const JOBS = { speech, translate, tashkeel, vision };
if (!JOBS[job] || !values.models) {
  console.error(
    `usage: run.mjs <${Object.keys(JOBS).join('|')}> --models a,b [--out folder]`,
  );
  process.exit(2);
}

await mkdir(values.out, { recursive: true });
const results = await JOBS[job](values.models.split(',').filter(Boolean));
const file = join(values.out, `${job}.json`);
await writeFile(
  file,
  `${JSON.stringify(
    {
      date: new Date().toISOString().slice(0, 10),
      machine: `${cpus()[0]?.model}, ${Math.round(totalmem() / 1024 ** 3)} GB`,
      results,
    },
    null,
    2,
  )}\n`,
);
console.log(`written to ${file}`);
