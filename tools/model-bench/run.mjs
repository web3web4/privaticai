/**
 * The numbers behind the hints on `/models`: speed and quality of the models on
 * this machine, one job at a time, through the same calls the app makes.
 *
 *   node tools/model-bench/run.mjs <speech|translate|tashkeel|vision> [--models a,b]
 *
 * Writes `<job>.json` to --out (default: a folder under the system's temporary
 * one). Needs `pnpm build` and Ollama. `speech` needs macOS, which synthesizes
 * the audio; `tashkeel` downloads a public test set on first use. Its `--models`
 * takes text model names and the engines `ichkil`, `catt`, `kuwain` and
 * `consensus`, and reports how far the local ones agree with each other.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir, cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import {
  addTashkeel,
  checkTranslation,
  closeTashkeelEngines,
  DemoSource,
  isTashkeelEngine,
  localVoweller,
  OllamaTranscriber,
  OllamaVision,
  resolvePrompt,
  systemPrompt,
  translateSystem,
  vowellersFor,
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

const words = (text) => text.split(/\s+/u).filter(Boolean);
const percent = (part, whole) =>
  whole ? Math.round((1000 * part) / whole) / 10 : 0;

/**
 * How often each pair of local engines put the same marks on a letter, over the
 * sentences both of them vowelled, and the words where they did not. Agreement
 * is not correctness: the error rate against the test set is what says that.
 */
function agreement(inputs, answers) {
  const names = Object.keys(answers);
  const matrix = {};
  for (const first of names) {
    for (const second of names) {
      if (first >= second) continue;
      let same = 0;
      let total = 0;
      for (const [i, input] of inputs.entries()) {
        const a = answers[first][i];
        const b = answers[second][i];
        if (a === input || b === input) continue;
        const other = letters(b);
        for (const [j, letter] of letters(a).entries()) {
          total += 1;
          if (other[j]?.marks === letter.marks) same += 1;
        }
      }
      matrix[`${first}+${second}`] = {
        agreePercent: percent(same, total),
        letters: total,
      };
    }
  }
  const disagreements = [];
  for (const [i, input] of inputs.entries()) {
    const answered = names.filter((name) => answers[name][i] !== input);
    if (answered.length < 2) continue;
    for (const [j] of words(input).entries()) {
      const readings = Object.fromEntries(
        answered.map((name) => [name, words(answers[name][i])[j]]),
      );
      const distinct = new Set(
        Object.values(readings).map((word) => JSON.stringify(letters(word))),
      );
      if (distinct.size > 1) disagreements.push(readings);
    }
  }
  return { matrix, disagreements };
}

/**
 * Diacritic error rate (letters whose marks differ from the test set's), what
 * the pass left alone, and latency, for each engine or text model on its own.
 */
async function tashkeel(models) {
  const lines = await tashkeelSet();
  const inputs = lines.map(bare);
  const results = {};
  const localAnswers = {};
  for (const model of models) {
    const engine =
      model === 'consensus' || (isTashkeelEngine(model) && model !== 'llm')
        ? model
        : 'llm';
    const local = engine !== 'llm';
    const selection =
      engine === 'consensus'
        ? { engines: ['ichkil', 'catt', 'kuwain'], preferred: 'ichkil' }
        : { engines: [engine], preferred: engine };
    // Only the engine under test is loaded, so it is scored on its own.
    await closeTashkeelEngines();
    const needed = vowellersFor(selection);
    const load = await timed(() =>
      Promise.all(needed.map((name) => localVoweller(name).warm())),
    );
    if (local && !load.value.some(Boolean)) {
      results[model] = { failed: `no engine of ${model} is installed` };
      console.log(model, JSON.stringify(results[model]));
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
    let changed = 0;
    let total = 0;
    let bareWords = 0;
    let allWords = 0;
    let plain = 0;
    const seconds = [];
    const given = [];
    for (const [i, line] of lines.entries()) {
      const input = inputs[i];
      const answer = await timed(() =>
        addTashkeel(input, text, model, TIMEOUT_MS, selection),
      );
      given.push(answer.value);
      seconds.push(answer.seconds);
      if (answer.value === input) plain += 1;
      for (const word of words(answer.value)) {
        allWords += 1;
        if (!MARK.test(word)) bareWords += 1;
      }
      const want = letters(line);
      const got = letters(answer.value);
      total += want.length;
      wrong += want.filter((w, j) => got[j]?.marks !== w.marks).length;
      changed += want.filter((w, j) => got[j]?.letter !== w.letter).length;
    }
    if (local && engine !== 'consensus') localAnswers[model] = given;
    results[model] = {
      diacriticErrorPercent: percent(wrong, total),
      lettersChanged: changed,
      bareWordPercent: percent(bareWords, allWords),
      sentencesLeftPlain: plain,
      sentences: lines.length,
      ...(needed.length ? { loadSeconds: load.seconds } : {}),
      firstSentenceSeconds: seconds[0],
      secondsPerSentence: median(seconds),
      memoryBytes: memory,
    };
    console.log(model, JSON.stringify(results[model]));
    if (!local) await unload(model);
  }
  await closeTashkeelEngines();
  if (Object.keys(localAnswers).length > 1) {
    const compared = agreement(inputs, localAnswers);
    results.agreement = compared;
    console.log('agreement', JSON.stringify(compared.matrix));
  }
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
