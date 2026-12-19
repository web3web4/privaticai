/**
 * Demo source: renders synthetic scenes to JPEG in-process, so the POC can be
 * launched and verified on ANY machine — no camera, no files, no OS permissions.
 * This is the "does the whole loop work?" path and the default for `pnpm demo`.
 *
 * Scenes are drawn with a tiny built-in canvas (no `canvas`/skia native module)
 * which also keeps the POC installable on Windows/Linux with zero build tools.
 */
import { deflateSync } from 'node:zlib';
import type { Frame, FrameSource } from '../types.js';
import { createLogger } from '../logger.js';
import { waitFor } from '../events.js';

const log = createLogger('demo-src');

/** Minimal RGB raster + PNG encoder (PNG is accepted directly by Ollama). */
class Canvas {
  data: Buffer;
  constructor(
    public w: number,
    public h: number,
    rgb: [number, number, number],
  ) {
    this.data = Buffer.alloc(w * h * 3);
    this.fillRect(0, 0, w, h, rgb);
  }
  set(x: number, y: number, r: number, g: number, b: number) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
  }
  fillRect(
    x0: number,
    y0: number,
    w: number,
    h: number,
    rgb: [number, number, number],
  ) {
    for (let y = Math.max(0, y0 | 0); y < Math.min(this.h, y0 + h); y++) {
      for (let x = Math.max(0, x0 | 0); x < Math.min(this.w, x0 + w); x++) {
        this.set(x, y, rgb[0], rgb[1], rgb[2]);
      }
    }
  }
  fillCircle(
    cx: number,
    cy: number,
    rad: number,
    rgb: [number, number, number],
  ) {
    for (let y = cy - rad; y <= cy + rad; y++) {
      for (let x = cx - rad; x <= cx + rad; x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= rad * rad)
          this.set(x, y, rgb[0], rgb[1], rgb[2]);
      }
    }
  }
  toPng(): Buffer {
    const { w, h, data } = this;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) {
      raw[y * (w * 3 + 1)] = 0; // filter: none
      data.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
    }
    const chunks = [
      chunk('IHDR', ihdr(w, h)),
      chunk('IDAT', deflateSync(raw, { level: 6 })),
      chunk('IEND', Buffer.alloc(0)),
    ];
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      ...chunks,
    ]);
  }
}

function ihdr(w: number, h: number) {
  const b = Buffer.alloc(13);
  b.writeUInt32BE(w, 0);
  b.writeUInt32BE(h, 4);
  b[8] = 8; // bit depth
  b[9] = 2; // color type: truecolor
  return b;
}

function chunk(type: string, body: Buffer): Buffer {
  const out = Buffer.alloc(8 + body.length + 4);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'ascii');
  body.copy(out, 8);
  out.writeUInt32BE(
    crc32(Buffer.concat([Buffer.from(type, 'ascii'), body])),
    8 + body.length,
  );
  return out;
}

let CRC_TABLE: number[] | null = null;
function crc32(buf: Buffer): number {
  if (!CRC_TABLE) {
    CRC_TABLE = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    const tableValue = CRC_TABLE[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0;
    c = tableValue ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface Scene {
  name: string;
  draw: (cv: Canvas) => void;
}

/** Synthetic indoor scenes that exercise each assist mode. */
const SCENES: Scene[] = [
  {
    name: 'table-with-cup',
    draw: (cv) => {
      cv.fillRect(0, 0, cv.w, cv.h * 0.6, [226, 226, 230]); // wall
      cv.fillRect(0, cv.h * 0.6, cv.w, cv.h * 0.4, [124, 88, 56]); // wooden table
      cv.fillCircle(cv.w * 0.62, cv.h * 0.72, 46, [240, 240, 245]); // white mug
      cv.fillCircle(cv.w * 0.62, cv.h * 0.72, 32, [70, 45, 30]); // coffee
      cv.fillRect(cv.w * 0.15, cv.h * 0.68, 150, 96, [40, 40, 46]); // laptop base
      cv.fillRect(cv.w * 0.15, cv.h * 0.55, 150, 16, [90, 90, 100]); // laptop screen edge
    },
  },
  {
    name: 'doorway-ahead',
    draw: (cv) => {
      cv.fillRect(0, 0, cv.w, cv.h, [210, 205, 198]); // wall
      cv.fillRect(
        cv.w * 0.38,
        cv.h * 0.12,
        cv.w * 0.26,
        cv.h * 0.88,
        [78, 54, 36],
      ); // door
      cv.fillCircle(cv.w * 0.59, cv.h * 0.56, 12, [212, 180, 60]); // brass knob
      cv.fillRect(0, cv.h * 0.9, cv.w, cv.h * 0.1, [150, 145, 140]); // floor
    },
  },
  {
    name: 'person-left',
    draw: (cv) => {
      cv.fillRect(0, 0, cv.w, cv.h, [222, 228, 234]); // background
      cv.fillRect(0, cv.h * 0.8, cv.w, cv.h * 0.2, [170, 168, 165]); // floor
      // person standing slightly left of centre
      cv.fillCircle(cv.w * 0.4, cv.h * 0.3, 34, [224, 186, 150]); // head
      cv.fillRect(cv.w * 0.4 - 46, cv.h * 0.38, 92, cv.h * 0.42, [56, 86, 140]); // torso
    },
  },
  {
    name: 'obstacle-in-path',
    draw: (cv) => {
      cv.fillRect(0, 0, cv.w, cv.h * 0.55, [224, 224, 224]); // wall
      cv.fillRect(0, cv.h * 0.55, cv.w, cv.h * 0.45, [158, 152, 148]); // floor
      cv.fillRect(
        cv.w * 0.45,
        cv.h * 0.7,
        cv.w * 0.34,
        cv.h * 0.16,
        [188, 40, 40],
      ); // red box hazard
      cv.fillRect(cv.w * 0.45, cv.h * 0.7, cv.w * 0.34, 8, [230, 120, 120]);
    },
  },
  {
    name: 'sign-text',
    draw: (cv) => {
      cv.fillRect(0, 0, cv.w, cv.h, [240, 240, 240]);
      cv.fillRect(
        cv.w * 0.2,
        cv.h * 0.3,
        cv.w * 0.6,
        cv.h * 0.3,
        [10, 90, 200],
      ); // blue sign
      cv.fillRect(cv.w * 0.24, cv.h * 0.38, cv.w * 0.52, 26, [255, 255, 255]); // text line 1
      cv.fillRect(cv.w * 0.24, cv.h * 0.46, cv.w * 0.34, 26, [255, 255, 255]); // text line 2
    },
  },
];

export interface DemoOptions {
  intervalSec: number;
  width?: number;
  height?: number;
}

export class DemoSource implements FrameSource {
  readonly id = 'demo:synthetic';
  private last: Frame | null = null;
  private seq = 0;
  private idx = 0;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(private opts: DemoOptions) {}

  async start() {
    this.stopped = false;
    log.info(
      `rendering ${SCENES.length} synthetic scenes every ${this.opts.intervalSec}s`,
    );
    this.tick();
  }

  private tick() {
    if (this.stopped) return;
    const scene = SCENES[this.idx % SCENES.length] ?? SCENES[0];
    if (!scene) return;
    this.idx++;
    const w = this.opts.width ?? 640;
    const h = this.opts.height ?? 480;
    const cv = new Canvas(w, h, [235, 235, 235]);
    scene.draw(cv);
    this.seq++;
    this.last = {
      jpeg: cv.toPng(), // sources may emit PNG; Ollama accepts both
      capturedAt: Date.now(),
      source: `${this.id}/${scene.name}`,
      seq: this.seq,
    };
    this.timer = setTimeout(() => this.tick(), this.opts.intervalSec * 1000);
    this.timer.unref?.();
  }

  latest(): Frame | null {
    return this.last;
  }

  async waitForFirstFrame(timeoutMs: number): Promise<Frame | null> {
    await waitFor(() => this.last !== null, timeoutMs, 80);
    return this.last;
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
