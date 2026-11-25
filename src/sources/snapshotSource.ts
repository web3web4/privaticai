/**
 * HTTP snapshot source: poll `http://host/snapshot.jpg` on a timer.
 *
 * Many V720/Tuya-style cameras expose a snapshot or MJPEG endpoint but no clean
 * RTSP. Polling a snapshot URL is the most compatible fallback and needs no
 * ffmpeg at all — useful on a phone or on a machine without ffmpeg installed.
 */
import type { Frame, FrameSource } from '../types.js';
import { createLogger } from '../logger.js';
import { redactUrl } from './ffmpeg.js';
import { extractCredentials, type BasicAuth } from './credentials.js';
import { firstImage, isJpeg, isPng, normalizeImage } from './imageUtil.js';
import { explainError } from '../errors.js';
import { waitFor } from '../events.js';

const log = createLogger('snapshot-src');

export interface SnapshotOptions {
  /**
   * Snapshot URL. May carry `user:pass@` userinfo; it is moved out of the
   * request URL and sent as a Basic header instead, because `fetch()` rejects
   * URLs with credentials.
   */
  url: string;
  /** Poll interval in seconds. */
  intervalSec: number;
  /**
   * Basic-auth used when `url` carries none (from `--username`/`--password`).
   * Some cameras require it.
   */
  username?: string;
  password?: string;
  timeoutMs?: number;
  /** Longest-edge width to normalise to (0 = leave as delivered). */
  width?: number;
}

export class SnapshotSource implements FrameSource {
  readonly id: string;
  private last: Frame | null = null;
  private seq = 0;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private failures = 0;
  private lastError = '';
  /** Credential-free request URL, credentials split off for the Basic header. */
  private readonly req: { url: string } & BasicAuth;

  constructor(private opts: SnapshotOptions) {
    this.id = `snapshot:${redactUrl(opts.url)}`;
    this.req = extractCredentials(opts.url, opts.username ?? '', opts.password ?? '');
  }

  async start() {
    this.stopped = false;
    await this.tick();
  }

  private async tick() {
    if (this.stopped) return;
    const t0 = Date.now();
    try {
      const headers: Record<string, string> = { accept: 'image/jpeg, image/*' };
      if (this.req.username) {
        const token = Buffer.from(`${this.req.username}:${this.req.password ?? ''}`).toString('base64');
        headers.authorization = `Basic ${token}`;
      }
      const res = await fetch(this.req.url, {
        headers,
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 6000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let buf: Buffer = Buffer.from(await res.arrayBuffer());
      buf = firstImage(buf); // some cameras answer a snapshot URL with MJPEG parts
      if (!isJpeg(buf) && !isPng(buf)) throw new Error('response is not an image');
      if (this.opts.width) buf = await normalizeImage(buf, this.opts.width);
      this.failures = 0;
      this.lastError = '';
      this.seq++;
      this.last = {
        jpeg: buf,
        capturedAt: Date.now(),
        source: this.id,
        seq: this.seq,
      };
    } catch (e) {
      // undici reports a bare "fetch failed"; the real reason is in .cause.
      const why = `${explainError(e)} for ${redactUrl(this.opts.url)}`;
      this.failures++;
      this.lastError = why;
      // Log every failure for the first few attempts, then once a second of
      // attempts, so an unreachable camera is visible without flooding.
      if (this.failures <= 3 || this.failures % 10 === 0) {
        log.warn(`snapshot fetch failed (${this.failures}x): ${why}`);
      } else {
        log.debug(`snapshot fetch failed (${this.failures}x): ${why}`);
      }
    }
    const elapsed = Date.now() - t0;
    this.timer = setTimeout(() => void this.tick(), Math.max(0, this.opts.intervalSec * 1000 - elapsed));
    this.timer.unref?.();
  }

  latest(): Frame | null {
    return this.last;
  }

  /** Most recent failure, so the CLI can explain why no frame ever arrived. */
  get lastErrorMessage(): string {
    return this.lastError;
  }

  async waitForFirstFrame(timeoutMs: number): Promise<Frame | null> {
    await waitFor(() => this.last !== null, timeoutMs, 150);
    return this.last;
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
