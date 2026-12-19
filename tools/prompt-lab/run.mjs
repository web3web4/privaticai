// Measures the production prompts: every language x mode x frame through the real
// systemPrompt/resolvePrompt, OllamaVision and the normalize/isBareNone/isNone verdict.
// Needs `pnpm build` (reads packages/core/dist) and the frames from capture.mjs + mkframes.mjs.
// usage: node tools/prompt-lab/run.mjs <label> [runs]
//   env: MODEL (default qwen3-vl:2b-instruct), OLLAMA_URL (default http://127.0.0.1:11434)
// Writes data/result-<label>.json; inspect failures with fails.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const core = fileURLToPath(
  new URL('../../packages/core/dist/', import.meta.url),
);
const { OllamaVision } = await import(core + 'vision/ollama.js');
const P = await import(core + 'vision/prompts.js');

const label = process.argv[2] ?? 'run';
const RUNS = Number(process.argv[3] ?? 2);
const BASE = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
const dir = fileURLToPath(new URL('./data/', import.meta.url));
const frames = {
  person1: readFileSync(dir + 'frame1.jpg'),
  person4: readFileSync(dir + 'frame4.jpg'),
  wall: readFileSync(dir + 'wall.jpg'),
  sign: readFileSync(dir + 'sign.jpg'),
};
const QUESTION = {
  en: 'What colour is the door?',
  de: 'Welche Farbe hat die Tür?',
  ar: 'ما لون الباب؟',
  tr: 'Kapının rengi ne?',
};
const ORANGE = {
  en: /orange|brown|wood/i,
  de: /orange|braun|holz/i,
  ar: /برتقال|بُرْتُقَال|بني|بُنِّي|خشب/,
  tr: /turuncu|kahve|ahşap/i,
};
// what a correct pipeline does for each mode on each frame
const expect = (mode, frame) => {
  const person = frame.startsWith('person');
  if (mode === 'guide') return 'say';
  if (mode === 'hazard') return 'none';
  if (mode === 'read') return frame === 'sign' ? 'say' : 'none';
  if (mode === 'find') return person ? 'say' : 'none';
  if (mode === 'person' || mode === 'social') return person ? 'say' : 'none';
  if (mode === 'ask') return person ? 'say' : 'none';
};

const MODEL = process.env.MODEL ?? 'qwen3-vl:2b-instruct';
const vision = new OllamaVision({
  baseUrl: BASE,
  model: MODEL,
  timeoutMs: 40_000,
  temperature: 0.2,
  numPredict: 64,
  thinkingReserve: 0,
});

// The script check and the repair come from core, never re-implemented here: a
// lab that measures a different rule than the engine applies produces a number
// nobody can act on.

const rows = [];
for (const lang of ['en', 'de', 'ar', 'tr']) {
  for (const mode of P.MODE_ORDER) {
    for (const [frame, jpeg] of Object.entries(frames)) {
      for (let run = 0; run < RUNS; run++) {
        const q = mode === 'ask' ? QUESTION[lang] : '';
        let raw = '',
          ms = 0,
          error = '',
          repair = null;
        try {
          const r = await vision.describe({
            system: P.systemPrompt(mode, lang),
            prompt: P.resolvePrompt(mode, q, lang),
            jpeg,
          });
          raw = r.text;
          ms = r.latencyMs;
        } catch (e) {
          error = e.message;
        }
        const plain = raw ? P.normalize(raw, lang) : '';
        const silent =
          !plain ||
          P.isBareNone(plain, lang) ||
          (P.MODES[mode].canBeSilent && P.isNone(plain, lang));
        const got = silent ? 'none' : 'say';
        const want = expect(mode, frame);
        const words = plain.split(/\s+/).filter(Boolean).length;
        const flags = [];
        if (error) flags.push('error');
        if (!silent) {
          if (P.isScriptContaminated(plain, lang, mode)) {
            flags.push('mixed-script');
            // What the repair ladder would hand the listener, so a run measures
            // the repair and not only the leak.
            repair = P.MODES[mode].prunable
              ? P.dropForeignClauses(plain, lang)
              : null;
          }
          if (words > 22) flags.push('long');
          if (!/[.!?؟。]$/.test(plain.trim())) flags.push('no-stop');
          if (
            mode === 'read' &&
            frame === 'sign' &&
            !/exit/i.test(plain) &&
            !/إكزيت|إِكْزِت|خروج|مخرج|مَخْرَج/.test(plain)
          )
            flags.push('missed-text');
          if (
            mode === 'ask' &&
            frame.startsWith('person') &&
            !ORANGE[lang].test(plain)
          )
            flags.push('ask-miss');
        }
        rows.push({
          model: MODEL,
          lang,
          mode,
          frame,
          run,
          want,
          got,
          ok: got === want,
          flags,
          repair,
          ms,
          raw,
          plain,
          error,
        });
      }
    }
  }
  process.stderr.write(`${label}: ${lang} done\n`);
}
writeFileSync(`${dir}result-${label}.json`, JSON.stringify(rows, null, 1));

const pct = (n, d) => (d ? Math.round((100 * n) / d) + '%' : '-');
console.log(`\n== ${label} (${RUNS} runs/cell, model ${MODEL}) ==`);
for (const lang of ['en', 'de', 'ar', 'tr']) {
  const r = rows.filter((x) => x.lang === lang);
  const say = r.filter((x) => x.want === 'say');
  const none = r.filter((x) => x.want === 'none');
  const flagged = r.filter((x) => x.got === 'say' && x.flags.length);
  const flagCount = {};
  for (const x of flagged)
    for (const f of x.flags) flagCount[f] = (flagCount[f] ?? 0) + 1;
  const lat = r
    .filter((x) => x.ms)
    .map((x) => x.ms)
    .sort((a, b) => a - b);
  // The two numbers the Arabic rule is judged on: how often a sentence arrives
  // in the wrong script, and how often the ladder still saves a true one.
  const leaks = r.filter((x) => x.flags.includes('mixed-script'));
  const saved = leaks.filter((x) => x.repair).length;
  console.log(
    `${lang}: speaks-when-it-should ${pct(say.filter((x) => x.ok).length, say.length)}  silent-when-it-should ${pct(none.filter((x) => x.ok).length, none.length)}  mixed-script ${pct(leaks.length, r.length)} (repaired ${pct(saved, leaks.length)})  flags ${JSON.stringify(flagCount)}  p50 ${lat[Math.floor(lat.length / 2)]}ms`,
  );
}
