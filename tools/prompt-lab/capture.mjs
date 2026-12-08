// Saves 4 webcam frames from a running web host (frames are personal: data/ is git-ignored).
// usage: node tools/prompt-lab/capture.mjs [hostUrl]   (default http://localhost:3000)
// Use a scene with a person and a door; mkframes.mjs derives the wall and sign frames from frame1.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL('./data/', import.meta.url));
const host = process.argv[2] ?? 'http://localhost:3000';
mkdirSync(dir, { recursive: true });
for (let i = 1; i <= 4; i++) {
  const res = await fetch(`${host}/api/frame.jpg`);
  if (!res.ok) throw new Error(`frame ${i}: HTTP ${res.status}`);
  writeFileSync(`${dir}frame${i}.jpg`, Buffer.from(await res.arrayBuffer()));
  await new Promise((r) => setTimeout(r, 3000));
}
console.log('saved frame1-4.jpg in', dir);
