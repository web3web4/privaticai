/**
 * Compare models on the audio a conference kept.
 *
 *   node tools/conference-eval/run.mjs [folder] [--speech a,b] [--text c,d]
 *     [--prompt file] [--no-tashkeel]
 *
 * The folder is one run written by the conference page's "Keep the audio of this
 * room" (default: the newest one). Add the text a person would have written to
 * score against it:
 *
 *   0001.ref.txt            the words of segment 1
 *   0001.<channel>.ref.txt  the caption of segment 1 in that channel
 *
 * Every translation goes through the same `ContinuousSession` a room does, so
 * what is measured is what a listener would have read. The report is written to
 * `report.md` and `report.json` in the folder. Needs `pnpm build` and Ollama.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  ContinuousSession,
  OllamaTranscriber,
  OllamaVision,
  VARIETIES,
} from '../../packages/core/dist/index.js';
import { chrF, wordErrors } from './score.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    speech: { type: 'string' },
    text: { type: 'string' },
    prompt: { type: 'string' },
    'no-tashkeel': { type: 'boolean' },
    ollama: { type: 'string', default: 'http://127.0.0.1:11434' },
  },
});

const TIMEOUT_MS = 180_000;

async function newestRun() {
  const root =
    process.env.PRIVATIC_CONFERENCE_AUDIO_DIR ||
    join(homedir(), '.privatic', 'conference-audio');
  const runs = (await readdir(root).catch(() => [])).sort();
  if (runs.length === 0) {
    console.error(
      `No kept run in ${root}. Switch on "Keep the audio of this room" on /conference.`,
    );
    process.exit(1);
  }
  return join(root, runs.at(-1));
}

const folder = positionals[0] ? resolve(positionals[0]) : await newestRun();
const read = (name) =>
  readFile(join(folder, name), 'utf8')
    .then((text) => text.trim())
    .catch(() => null);

const run = JSON.parse(await readFile(join(folder, 'run.json'), 'utf8'));
const room = VARIETIES[run.variety];
const list = (value, fallback) =>
  value ? value.split(',').filter(Boolean) : [fallback];
const speechModels = list(values.speech, run.speechModel);
const textModels = list(values.text, run.textModel);
const translatePrompt = values.prompt
  ? await readFile(values.prompt, 'utf8')
  : undefined;

const segments = [];
for (const file of (await readdir(folder)).sort()) {
  const match = /^(\d+)\.wav$/.exec(file);
  if (!match) continue;
  const name = match[1];
  segments.push({
    name,
    wav: await readFile(join(folder, file)),
    reference: await read(`${name}.ref.txt`),
    heard: await read(`${name}.heard.txt`),
    references: Object.fromEntries(
      await Promise.all(
        run.channels.map(async (channel) => [
          channel.id,
          await read(`${name}.${channel.id}.ref.txt`),
        ]),
      ),
    ),
  });
}
if (segments.length === 0) {
  console.error(`No segment audio in ${folder}.`);
  process.exit(1);
}

const mean = (values) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const show = (value, digits = 1) =>
  value === null ? '—' : value.toFixed(digits);

async function hear(model) {
  const stt = new OllamaTranscriber({
    baseUrl: values.ollama,
    model,
    timeoutMs: TIMEOUT_MS,
  });
  const rows = [];
  for (const segment of segments) {
    const started = Date.now();
    try {
      const text = await stt.transcribe(
        segment.wav,
        room.speechHint ?? room.language,
      );
      rows.push({
        name: segment.name,
        text,
        seconds: (Date.now() - started) / 1000,
      });
    } catch (error) {
      rows.push({ name: segment.name, text: '', failed: error.message });
    }
    process.stdout.write('.');
  }
  let errors = 0;
  let words = 0;
  for (const [i, row] of rows.entries()) {
    const reference = segments[i].reference;
    if (!reference) continue;
    const score = wordErrors(reference, row.text);
    errors += score.errors;
    words += score.words;
  }
  return {
    model,
    wordErrorRate: words ? (100 * errors) / words : null,
    seconds: mean(rows.flatMap((r) => (r.failed ? [] : [r.seconds]))),
    failed: rows.filter((r) => r.failed).length,
    rows,
  };
}

async function translate(model, inputs) {
  const client = new OllamaVision({
    baseUrl: values.ollama,
    model,
    timeoutMs: TIMEOUT_MS,
    temperature: 0,
    numPredict: 64,
  });
  let input = '';
  const session = new ContinuousSession({
    speech: { model: 'fixed', transcribe: async () => input },
    text: client,
    settings: {
      variety: run.variety,
      channels: run.channels,
      transcribeModel: 'fixed',
      translateModel: model,
      tashkeelModel: model,
      tashkeelSelection: { engines: ['ichkil'], preferred: 'ichkil' },
      tashkeel: !values['no-tashkeel'],
      glossary: run.glossary,
      translatePrompt,
      timeoutMs: TIMEOUT_MS,
    },
  });
  let captions = [];
  let failure = null;
  session.on('caption', (caption) => captions.push(caption));
  session.on('error', (error) => (failure = error.message));
  session.start();
  const rows = [];
  for (const [i, segment] of segments.entries()) {
    input = inputs[i];
    captions = [];
    if (input) {
      const pcm = segment.wav.subarray(44);
      session.pushSegment({
        pcm,
        startedAt: Date.now(),
        samples: pcm.byteLength / 2,
        forced: false,
      });
      await session.settled();
    }
    rows.push({ name: segment.name, input, captions });
    process.stdout.write('.');
  }
  session.stop();

  const channels = run.channels
    .filter((channel) => channel.mode !== 'source')
    .map(({ id }) => {
      const got = rows.map((row) => row.captions.find((c) => c.channel === id));
      const scores = got.flatMap((caption, i) => {
        const reference = segments[i].references[id];
        if (!reference) return [];
        const translated = caption && caption.outcome !== 'source-only';
        return [translated ? chrF(reference, caption.text) : 0];
      });
      const outcome = (name) => got.filter((c) => c?.outcome === name).length;
      return {
        channel: id,
        chrF: mean(scores),
        ok: outcome('ok'),
        partial: outcome('partial'),
        refused: outcome('source-only'),
        warnings: got.filter((c) => c?.warning).length,
        seconds: mean(got.flatMap((c) => (c ? [c.latencyMs / 1000] : []))),
      };
    });
  return { model, channels, failure, rows };
}

console.log(`${segments.length} segment(s) in ${folder}`);
const speech = [];
for (const model of speechModels) {
  process.stdout.write(`hear with ${model} `);
  speech.push(await hear(model));
  console.log();
}

// Every text model gets the same words: what a person wrote, else what the room
// run heard, else what the first speech model heard.
const inputs = segments.map(
  (segment, i) => segment.reference || segment.heard || speech[0].rows[i].text,
);
const text = [];
for (const model of textModels) {
  process.stdout.write(`translate with ${model} `);
  text.push(await translate(model, inputs));
  console.log();
}

const report = [
  `# Conference evaluation`,
  '',
  `Room: ${run.variety}. Segments: ${segments.length}. Vowel marks: ${values['no-tashkeel'] ? 'off' : 'on'}. ${new Date().toISOString()}`,
  '',
  '## Speech',
  '',
  '| Model | Word error rate % | Seconds a segment | Failed |',
  '| --- | --- | --- | --- |',
  ...speech.map(
    (s) =>
      `| ${s.model} | ${show(s.wordErrorRate)} | ${show(s.seconds)} | ${s.failed} |`,
  ),
  '',
  '## Translation',
  '',
  '| Model | Channel | chrF | ok | partial | refused | warnings | Seconds a caption |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...text.flatMap((t) =>
    t.channels.map(
      (c) =>
        `| ${t.model} | ${c.channel} | ${show(c.chrF)} | ${c.ok} | ${c.partial} | ${c.refused} | ${c.warnings} | ${show(c.seconds)} |`,
    ),
  ),
  '',
  '## Side by side',
  ...segments.flatMap((segment, i) => [
    '',
    `### ${segment.name}`,
    '',
    ...(segment.reference ? [`- reference: ${segment.reference}`] : []),
    ...speech.map(
      (s) => `- heard by ${s.model}: ${s.rows[i].failed ?? s.rows[i].text}`,
    ),
    ...text.flatMap((t) =>
      t.rows[i].captions.map(
        (c) =>
          `- ${t.model} → ${c.channel}: ${c.text}${c.outcome === 'ok' ? '' : ` _(${c.outcome}: ${c.rule})_`}${c.standardRule ? ` _(no standard form: ${c.standardRule})_` : ''}`,
      ),
    ),
  ]),
  '',
].join('\n');

const reportName = values['no-tashkeel'] ? 'report-no-tashkeel' : 'report';
await writeFile(join(folder, `${reportName}.md`), report, { mode: 0o600 });
await writeFile(
  join(folder, `${reportName}.json`),
  `${JSON.stringify({ run, speech, text }, null, 2)}\n`,
  { mode: 0o600 },
);
console.log(`\n${report.split('## Side by side')[0]}`);
console.log(`Report: ${join(folder, `${reportName}.md`)}`);
for (const t of text)
  if (t.failure) console.log(`${t.model}: last failure — ${t.failure}`);
