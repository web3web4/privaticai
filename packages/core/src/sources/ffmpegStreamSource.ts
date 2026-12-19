/**
 * Base class: run a persistent `ffmpeg` process that emits MJPEG to stdout and
 * split it into JPEG frames. A single long-lived process (instead of spawning
 * one ffmpeg per frame) keeps latency low and avoids re-opening the device on
 * every grab.
 *
 * The pipeline polls `latest()`, so the pipeline never blocks on ffmpeg and
 * ffmpeg never blocks the pipeline — they are fully decoupled by `lastFrame`.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';
import type { Frame, FrameSource } from '../types.js';
import { JpegStreamParser } from './jpegParser.js';
import { redactUrl } from './ffmpeg.js';
import { createLogger } from '../logger.js';
import { waitFor } from '../events.js';

/** How long `start()` waits for proof-of-life before giving the stream up as stalled. */
const FIRST_FRAME_TIMEOUT_MS = 15_000;

export interface FfmpegStreamOptions {
  ffmpegPath: string;
  /** ffmpeg input args, e.g. ["-f","avfoundation","-i","0"]. Supplied by subclasses. */
  inputArgs?: string[];
  /** Output size (longest edge). Smaller = faster LLM. */
  width: number;
  /** Target capture fps (we still only LLM a fraction of these). */
  fps: number;
  jpegQuality?: number; // 2..31, lower is higher quality
  label?: string;
  /** Milliseconds of silence before we declare the stream dead. */
  stallWarnMs?: number;
}

export abstract class FfmpegStreamSource implements FrameSource {
  abstract readonly id: string;
  protected log = createLogger(this.constructor.name);
  protected proc: ChildProcessByStdio<null, Readable, Readable> | null = null;
  protected last: Frame | null = null;
  protected seq = 0;
  private stopping = false;
  /** Tail of ffmpeg stderr, kept for the "no frames" explanation. */
  private errTail = '';

  constructor(protected opts: FfmpegStreamOptions) {}

  async start() {
    const args = this.buildArgs();
    this.log.debug('spawn', this.opts.ffmpegPath, args.join(' '));
    this.stopping = false;
    await this.spawnOnce(args);
  }

  /** Subclasses contribute the platform/transport-specific input args. */
  protected abstract inputArgs(): string[];

  /**
   * ffmpeg `-vf` value. Overridden by webcam capture, which must throttle to
   * `--fps` because it captures at whatever rate the device mode offers.
   */
  protected videoFilter(): string {
    return `scale='min(${this.opts.width},iw)':-2`;
  }

  protected buildArgs(): string[] {
    return [
      '-hide_banner',
      '-loglevel',
      process.env.LOG_LEVEL === 'debug' ? 'info' : 'error',
      ...this.inputArgs(),
      // normalize any input codec/resolution to small MJPEG on stdout
      '-an',
      '-vf',
      this.videoFilter(),
      '-f',
      'mjpeg',
      '-q:v',
      String(this.opts.jpegQuality ?? 6),
      'pipe:1',
    ];
  }

  /**
   * Spawn ffmpeg and settle as soon as the stream proves itself: resolves on
   * the first frame, rejects if ffmpeg dies first (that rejection is what lets
   * `WebcamSource.start()` retry with different device flags).
   *
   * A process that stays alive while emitting nothing — the usual symptom of
   * another process holding the camera — must not hang `start()` forever, so
   * the wait is bounded and simply resolves; `waitForFirstFrame()` then reports
   * the dead stream with `lastErrorMessage`.
   */
  private spawnOnce(args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(firstFrameTimer);
        fn();
      };
      const firstFrameTimer = setTimeout(() => {
        settle(() => {
          this.log.warn(
            `no frame after ${FIRST_FRAME_TIMEOUT_MS / 1000}s; ffmpeg is running but silent`,
          );
          resolve();
        });
      }, FIRST_FRAME_TIMEOUT_MS);
      firstFrameTimer.unref?.();

      let proc: ChildProcessByStdio<null, Readable, Readable>;
      try {
        proc = spawn(this.opts.ffmpegPath, args, {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (e) {
        reject(e);
        return;
      }
      this.proc = proc;

      const parser = new JpegStreamParser((jpeg) => {
        this.seq++;
        this.last = {
          jpeg,
          capturedAt: Date.now(),
          source: this.id,
          seq: this.seq,
        };
        settle(resolve);
      });

      proc.stdout.on('data', (c: Buffer) => parser.push(c));
      proc.stderr.on('data', (c: Buffer) => {
        // ffmpeg echoes its input on stderr; never let a secret in the command
        // line reach the log (D11). Redact per chunk, not per line.
        this.errTail = (this.errTail + redactUrl(c.toString())).slice(-2000);
      });
      const errTail = () => this.errTail;

      proc.on('error', (e) => {
        if (!settled) {
          settled = true;
          reject(e);
        }
      });
      proc.on('exit', (code) => {
        if (this.stopping) return;
        this.log.warn(
          `ffmpeg exited code=${code}. stderr:\n${errTail().slice(-800)}`,
        );
        if (!settled) {
          settled = true;
          reject(
            new Error(
              `ffmpeg exited early (code ${code}): ${this.lastErrorMessage}`,
            ),
          );
        }
      });
    });
  }

  latest(): Frame | null {
    return this.last;
  }

  /** Last meaningful ffmpeg stderr line, so the CLI can explain a dead stream. */
  get lastErrorMessage(): string {
    const lines = this.errTail
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i] ?? '';
      if (l && !/^\s*frame=/i.test(l)) return l;
    }
    return '';
  }

  async waitForFirstFrame(timeoutMs: number): Promise<Frame | null> {
    await waitFor(() => this.last !== null, timeoutMs, 150);
    return this.last;
  }

  async stop() {
    this.stopping = true;
    const p = this.proc;
    this.proc = null; // a second stop() must not resurrect the same child
    if (!p || p.killed) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        p.kill('SIGKILL');
        resolve();
      }, 1500);
      p.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
      p.kill('SIGINT'); // ask ffmpeg to finalize & close cleanly
    });
  }
}
