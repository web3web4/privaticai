// Builds the two controlled frames from data/frame1.jpg: a blank wall (must stay silent)
// and a green "EXIT / Second floor" sign (read mode must speak). Run capture.mjs first.
// usage: node tools/prompt-lab/mkframes.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(
  new URL('../../packages/core/package.json', import.meta.url),
);
const sharp = require('sharp');
const dir = fileURLToPath(new URL('./data/', import.meta.url));
// top-left patch of a real frame; adjust the crop if your wall is elsewhere
await sharp(dir + 'frame1.jpg')
  .extract({ left: 0, top: 60, width: 340, height: 280 })
  .resize(960, 540, { fit: 'cover' })
  .jpeg()
  .toFile(dir + 'wall.jpg');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="#e8e4da"/><rect x="230" y="150" width="500" height="200" rx="12" fill="#0a7a3c"/><text x="480" y="275" font-family="Helvetica, Arial, sans-serif" font-size="96" font-weight="bold" fill="white" text-anchor="middle">EXIT</text><text x="480" y="325" font-family="Helvetica, Arial, sans-serif" font-size="34" fill="white" text-anchor="middle">Second floor</text></svg>`;
await sharp(Buffer.from(svg))
  .jpeg()
  .toFile(dir + 'sign.jpg');
console.log('ok');
