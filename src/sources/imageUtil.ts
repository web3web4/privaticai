/**
 * Optional image normalisation.
 *
 * The capture paths (ffmpeg, the demo renderer) already emit JPEG/PNG, which
 * Ollama accepts. But file replay and random camera snapshot endpoints can hand
 * us WebP/BMP/HEIC or a huge PNG, and Ollama resizes/samples at full cost.
 * `sharp` (optional) shrinks + re-encodes to JPEG here, which measurably cuts
 * VLM latency. Everything degrades gracefully when sharp is not installed so
 * the zero-dependency demo path keeps working.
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
export function isJpeg(b: Buffer): boolean {
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

export function isPng(b: Buffer): boolean {
  return b.length > 8 && b.subarray(1, 4).toString() === 'PNG';
}

/**
 * Some V720/Tuya cameras answer a "snapshot" URL with an MJPEG multipart
 * stream. Keep only the first complete image so polling still works.
 */
export function firstImage(b: Buffer): Buffer {
  const soi = b.indexOf(SOI);
  if (soi === -1) return b;
  const eoi = b.indexOf(EOI, soi);
  return eoi === -1 ? b.subarray(soi) : b.subarray(soi, eoi + 2);
}

const SOI = Buffer.from([0xff, 0xd8, 0xff]);
const EOI = Buffer.from([0xff, 0xd9]);

/**
 * Resize to `width` (longest edge) and encode JPEG. Returns the input untouched
 * if sharp is unavailable or anything goes wrong — never blocks the pipeline.
 */
export async function normalizeImage(buf: Buffer, width: number, quality = 5): Promise<Buffer> {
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
