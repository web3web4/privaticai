/**
 * Frame source that replays a folder of images on a timer.
 *
 * Why this exists: it lets the entire pipeline (encode → vision LLM → speech)
 * run end-to-end with no camera and no OS permissions, which is how this POC is
 * verified on machines where camera access is blocked, and how CI stays green.
 * It is also handy for demoing with a fixed scene.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Frame, FrameSource } from '../types.js';
import { createLogger } from '../logger.js';
import { normalizeImage } from './imageUtil.js';
import { waitFor } from '../events.js';

const log = createLogger('file-src');
const IMG_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp']);

export interface FileSourceOptions {
  dir: string;
  /** Seconds between frames. */
  intervalSec: number;
  /** Longest-edge width images are normalised to (0 = leave as-is). */
  width?: number;
}

export class FileFrameSource implements FrameSource {
  readonly id: string;
  private files: string[] = [];
  private idx = 0;
  private last: Frame | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(private opts: FileSourceOptions) {
    this.id = `file:${opts.dir}`;
  }

  async start() {
    let entries: string[];
    try {
      entries = await fs.readdir(this.opts.dir);
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      if (err.code === 'ENOENT') {
        throw new Error(
          `No such directory: ${this.opts.dir}  (--source file wants a folder of jpg/png/webp images, e.g. --device ./photos)`,
        );
      }
      throw err;
    }
    this.files = entries
      .filter((f) => IMG_EXT.has(path.extname(f).toLowerCase()))
      .sort();
    if (this.files.length === 0) {
      throw new Error(
        `No images (*.jpg/*.png/*.webp) found in ${this.opts.dir}`,
      );
    }
    log.info(
      `replaying ${this.files.length} image(s) every ${this.opts.intervalSec}s`,
    );
    this.stopped = false;
    this.tick();
  }

  private async tick() {
    if (this.stopped) return;
    try {
      const file = this.files[this.idx % this.files.length];
      this.idx++;
      if (!file) return;
      const raw = await fs.readFile(path.join(this.opts.dir, file));
      const jpeg = this.opts.width
        ? await normalizeImage(raw, this.opts.width)
        : raw;
      this.last = {
        jpeg,
        capturedAt: Date.now(),
        source: this.id,
        seq: this.idx,
      };
      if (process.env.LOG_LEVEL === 'debug') log.debug('frame', file);
    } catch (e) {
      log.warn('read failed:', (e as Error).message);
    }
    this.timer = setTimeout(() => this.tick(), this.opts.intervalSec * 1000);
    this.timer.unref?.();
  }

  latest(): Frame | null {
    return this.last;
  }

  async waitForFirstFrame(timeoutMs: number): Promise<Frame | null> {
    await waitFor(() => this.last !== null, timeoutMs, 100);
    return this.last;
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
