/**
 * Optional image normalisation.
 *
 * The ffmpeg capture paths already emit JPEG, which Ollama accepts. But file
 * replay can hand us WebP/BMP/HEIC or a huge PNG, and Ollama resizes/samples
 * at full cost. `sharp` (optional) shrinks + re-encodes to JPEG here, which
 * measurably cuts VLM latency. Everything degrades gracefully when sharp is
 * not installed so the zero-dependency demo path keeps working.
 */
import { createLogger } from '../logger.js';

const log = createLogger('image');

type SharpModule = (typeof import('sharp'))['default'];
let sharpPromise: Promise<SharpModule | null> | null = null;

function loadSharp(): Promise<SharpModule | null> {
  sharpPromise ??= import('sharp')
    .then((m) => m.default as SharpModule)
    .catch(() => {
      log.debug('sharp not installed; passing images through unchanged');
      return null;
    });
  return sharpPromise;
}

/** True for payloads we can hand straight to the model. */
function isJpeg(b: Buffer): boolean {
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

/**
 * Resize to `width` (longest edge) and encode JPEG. Returns the input untouched
 * if sharp is unavailable or anything goes wrong — never blocks the pipeline.
 */
export async function normalizeImage(
  buf: Buffer,
  width: number,
  quality = 5,
): Promise<Buffer> {
  // Small JPEGs are already in the exact form we want; don't burn CPU on them.
  if (isJpeg(buf) && buf.length < 220_000) return buf;
  const sharp = await loadSharp();
  if (!sharp) return buf;
  try {
    return await sharp(buf, { failOn: 'none' })
      .rotate() // honour EXIF orientation from phone/web cameras
      .resize({ width, withoutEnlargement: true })
      .jpeg({ quality: qualityToJpeg(quality) })
      .toBuffer();
  } catch (err) {
    log.debug(`normalize failed, using original: ${(err as Error).message}`);
    return buf;
  }
}

function qualityToJpeg(q: number): number {
  // ffmpeg -q:v scale (2..31, lower is better) -> sharp quality (1..100).
  return Math.max(40, Math.min(95, Math.round(100 - q * 2.2)));
}

/**
 * Downscale and encode WebP for hosts that display frames (the web app's HUD).
 * Returns null when sharp is unavailable or the image cannot be decoded, so a
 * missing optional dependency costs a thumbnail and nothing else.
 */
export async function encodeWebp(
  buf: Buffer,
  width: number,
  quality = 70,
): Promise<Buffer | null> {
  const sharp = await loadSharp();
  if (!sharp) return null;
  try {
    return await sharp(buf, { animated: false, failOn: 'none' })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();
  } catch (err) {
    log.debug(`webp encode failed: ${(err as Error).message}`);
    return null;
  }
}
