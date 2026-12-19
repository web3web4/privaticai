// usage: node tools/prompt-lab/fails.mjs <label> <lang>
// Per-mode pass counts for one language, then every wrong or flagged answer.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL('./data/', import.meta.url));
const rows = JSON.parse(
  readFileSync(`${dir}result-${process.argv[2]}.json`, 'utf8'),
);
const lang = process.argv[3];
const m = {};
for (const r of rows.filter((r) => r.lang === lang)) {
  const k = r.mode;
  m[k] ??= { ok: 0, n: 0 };
  m[k].n++;
  if (r.ok) m[k].ok++;
}
console.log(JSON.stringify(m));
for (const r of rows.filter(
  (r) => r.lang === lang && (!r.ok || r.flags.length),
))
  console.log(
    r.mode,
    r.frame,
    r.run,
    'want',
    r.want,
    'got',
    r.got,
    r.flags.join(','),
    '|',
    (r.raw || '').replace(/\n/g, ' ').slice(0, 110),
    r.repair ? `| kept ${r.repair}` : '',
  );
