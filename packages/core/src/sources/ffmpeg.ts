/**
 * Locate the ffmpeg/ffprobe binaries and describe the platform capture layer.
 *
 * One ffmpeg binary gives us every input we need on every OS:
 *   macOS   -> -f avfoundation
 *   Linux   -> -f v4l2
 *   Windows -> -f dshow
 * This is why the POC has no native Node camera dependency to rebuild per-OS.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { createLogger } from '../logger.js';

const execFileP = promisify(execFile);
const log = createLogger('ffmpeg');

const CANDIDATES = [
  process.env.FFMPEG_PATH,
  '/opt/homebrew/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
  '/usr/bin/ffmpeg',
].filter(Boolean) as string[];

export interface Binaries {
  ffmpeg: string;
  ffprobe: string;
}

export function platformCaptureFormat(): string {
  switch (process.platform) {
    case 'darwin':
      return 'avfoundation';
    case 'linux':
      return 'v4l2';
    case 'win32':
      return 'dshow';
    default:
      return 'avfoundation';
  }
}

/** Find ffmpeg from env/PATH/common brew locations. Throws with install hint. */
export async function findFfmpeg(): Promise<Binaries> {
  // 1) explicit env or well-known absolute paths
  for (const p of CANDIDATES) {
    if (existsSync(p)) return toBinaries(p);
  }
  // 2) PATH lookup
  const which = process.platform === 'win32' ? 'where' : 'which';
  try {
    const { stdout } = await execFileP(which, ['ffmpeg']);
    const p = stdout.split(/\r?\n/)[0]?.trim();
    if (p && existsSync(p)) return toBinaries(p);
  } catch {
    /* not on PATH */
  }
  throw new Error(
    'ffmpeg not found. Install it:  macOS: brew install ffmpeg   ·   Ubuntu: sudo apt install ffmpeg   ·   Windows: winget install Gyan.FFmpeg',
  );
}

function toBinaries(ffmpegPath: string): Binaries {
  const dir = ffmpegPath.replace(/[\\/]ffmpeg(\.exe)?$/, '');
  const probe = `${dir}/ffprobe${process.platform === 'win32' ? '.exe' : ''}`;
  return { ffmpeg: ffmpegPath, ffprobe: existsSync(probe) ? probe : 'ffprobe' };
}

export interface VideoDevice {
  index: number;
  name: string;
}

/** List local capture devices (best-effort; parses ffmpeg -list_devices output). */
export async function listVideoDevices(bin: Binaries): Promise<VideoDevice[]> {
  const fmt = platformCaptureFormat();
  const args: string[] =
    fmt === 'dshow'
      ? ['-hide_banner', '-f', 'dshow', '-list_devices', 'true', '-i', 'dummy']
      : fmt === 'v4l2'
        ? ['-hide_banner', '-f', 'v4l2', '-list_devices', 'true', '-i', '']
        : [
            '-hide_banner',
            '-f',
            'avfoundation',
            '-list_devices',
            'true',
            '-i',
            '',
          ];

  try {
    // ffmpeg writes the device list to stderr and exits non-zero for dummy input.
    const { stderr } = await execFileP(bin.ffmpeg, args, {
      maxBuffer: 4 << 20,
    }).catch((e: { stderr?: string }) => ({ stderr: e.stderr ?? '' }));
    return parseDevices(stderr, fmt);
  } catch (e) {
    log.warn('device listing failed:', (e as Error).message);
    return [];
  }
}

export function parseDevices(stderr: string, fmt: string): VideoDevice[] {
  const out: VideoDevice[] = [];
  const lines = stderr.split(/\r?\n/);
  let inVideo = false;
  for (const line of lines) {
    if (/audio devices/i.test(line)) inVideo = false;
    if (/video devices/i.test(line)) inVideo = true;
    if (!inVideo) continue;
    const m = line.match(/\[(\d+)\]\s*(.+)/);
    if (m?.[1] && m[2]) out.push({ index: Number(m[1]), name: m[2].trim() });
  }
  // avfoundation lists screens too; drop them for camera selection UX.
  return fmt === 'avfoundation'
    ? out.filter((d) => !/Capture screen/i.test(d.name))
    : out;
}

export interface CaptureMode {
  width: number;
  height: number;
  minFps: number;
  maxFps: number;
}

/**
 * Parse the "Supported modes:" block ffmpeg prints when a requested
 * -video_size is not offered by the device, e.g. `640x480@[15.000000 30.000000]fps`.
 */
export function parseCaptureModes(text: string): CaptureMode[] {
  const out: CaptureMode[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /(\d{2,5})x(\d{2,5})\s*@\s*\[?\s*([\d.]+)(?:\s+([\d.]+))?/.exec(
      line,
    );
    if (!m?.[1] || !m[2]) continue;
    out.push({
      width: Number(m[1]),
      height: Number(m[2]),
      minFps: Number(m[3] ?? 1),
      maxFps: Number(m[4] ?? m[3] ?? 30),
    });
  }
  return out;
}

/**
 * Ask a capture device which modes it supports. There is no dedicated listing
 * command, so we deliberately request an impossible size and read the error,
 * which contains the full mode table. Fails soft to an empty list.
 */
export async function probeCaptureModes(
  ffmpegPath: string,
  input: string,
  opts: { format?: string; pixelFormat?: string; fps?: number } = {},
): Promise<CaptureMode[]> {
  const fmt = opts.format ?? platformCaptureFormat();
  const inputArgs: string[] =
    fmt === 'avfoundation'
      ? [
          '-f',
          'avfoundation',
          '-framerate',
          String(opts.fps ?? 30),
          ...(opts.pixelFormat ? ['-pixel_format', opts.pixelFormat] : []),
          '-video_size',
          '2x2',
          '-i',
          input,
        ]
      : [
          '-f',
          fmt,
          '-framerate',
          String(opts.fps ?? 30),
          '-video_size',
          '2x2',
          '-i',
          input,
        ];
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    ...inputArgs,
    '-frames:v',
    '1',
    '-f',
    'null',
    '-',
  ];
  try {
    // ffmpeg exits non-zero here (that is the point) and prints the mode table.
    const { stderr } = await execFileP(ffmpegPath, args, {
      timeout: 8000,
      maxBuffer: 4 << 20,
    }).catch((e: { stderr?: string }) => ({ stderr: e.stderr ?? '' }));
    return parseCaptureModes(stderr || '');
  } catch (e) {
    log.debug('mode probe failed:', (e as Error).message);
    return [];
  }
}

/** Best device mode for a requested width: smallest that still covers it, else the biggest. */
export function pickCaptureMode(
  modes: CaptureMode[],
  wantWidth: number,
  wantHeight?: number,
): CaptureMode | null {
  if (!modes.length) return null;
  const usable = modes.filter(
    (m) => m.width >= wantWidth && (!wantHeight || m.height >= wantHeight),
  );
  const pool = usable.length ? usable : modes;
  const wantH = wantHeight ?? Math.round((wantWidth * 9) / 16);
  const dist = (m: CaptureMode) =>
    Math.abs(m.width - wantWidth) * 2 + Math.abs(m.height - wantH);
  let best: CaptureMode = pool[0]!;
  for (const m of pool) if (dist(m) < dist(best)) best = m;
  return best;
}

/** Strip credentials from a URL before logging it. */
export function redactUrl(url: string): string {
  return url.replace(/\/\/([^/@:]+)(:[^@/]*)?@/, '//***@');
}

/** Quick "is ffmpeg usable" probe for the health-check screen. */
export async function ffmpegVersion(bin: Binaries): Promise<string> {
  try {
    const { stdout, stderr } = await execFileP(bin.ffmpeg, ['-version']);
    // ffmpeg 9 prints "-version" on stdout; older builds used stderr. The banner
    // is always "ffmpeg version <ver> Copyright ...", so take token #2.
    const line = (stdout || stderr).split('\n')[0] ?? '';
    return (
      line.match(/^ffmpeg version (\S+)/)?.[1] ??
      line.trim().slice(0, 30) ??
      '?'
    );
  } catch {
    return 'unavailable';
  }
}
