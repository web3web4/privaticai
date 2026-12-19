/**
 * The one audio format a speech model is sent, and how to get there.
 *
 * A browser records whatever its codec likes — usually Opus in a WebM container,
 * sometimes AAC in MP4 — and the server is measured to accept a 16 kHz mono PCM
 * WAV. Asking `ffmpeg` to convert what the browser produced is one decode step
 * with no npm dependency, and it needs no microphone of its own, so it is testable
 * with a recorded file.
 *
 * An already-conforming WAV is returned untouched: the browser is asked for
 * 16 kHz mono first, and when it complies no child process is started at all.
 */
import { spawn } from 'node:child_process';
import { createLogger } from '../logger.js';

const log = createLogger('audio:pcm');

/** The sample rate the speech models are measured at. */
export const SPEECH_SAMPLE_RATE = 16_000;

/** How long `decodeToWav16kMono` waits for ffmpeg before it kills it. */
const DECODE_TIMEOUT_MS = 10_000;

/** A recording in the format a speech model is sent. */
export interface SpeechAudio {
  /** A whole RIFF WAVE file: 16-bit signed PCM, mono, {@link SPEECH_SAMPLE_RATE}. */
  wav: Buffer;
  /** Decoded samples, so a duration is arithmetic rather than a guess. */
  samples: number;
}

/** A recording too short, too long, or too damaged to read. */
export class AudioFormatError extends Error {}

/** A 44-byte canonical PCM header. */
function wavHeader(byteLength: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM, not a codec
  header.writeUInt16LE(1, 22); // one channel
  header.writeUInt32LE(SPEECH_SAMPLE_RATE, 24);
  header.writeUInt32LE(SPEECH_SAMPLE_RATE * 2, 28); // bytes per second
  header.writeUInt16LE(2, 32); // bytes per frame
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(byteLength, 40);
  return header;
}

/** A whole WAV file for 16-bit mono samples at {@link SPEECH_SAMPLE_RATE}. */
export function toWav16kMono(pcm: Buffer): Buffer {
  return Buffer.concat([wavHeader(pcm.byteLength), pcm]);
}

/** Already a 16 kHz mono 16-bit PCM WAV, so no decode is needed. */
function isSpeechWav(bytes: Buffer): boolean {
  if (bytes.byteLength < 44) return false;
  if (bytes.subarray(0, 4).toString('latin1') !== 'RIFF') return false;
  if (bytes.subarray(8, 12).toString('latin1') !== 'WAVE') return false;
  if (bytes.readUInt16LE(20) !== 1) return false;
  if (bytes.readUInt16LE(22) !== 1) return false;
  if (bytes.readUInt16LE(34) !== 16) return false;
  return bytes.readUInt32LE(24) === SPEECH_SAMPLE_RATE;
}

/**
 * `bytes` in whatever the browser recorded, as a 16 kHz mono PCM WAV.
 *
 * `ffmpegPath` is the binary the capture layer already found (`findFfmpeg()`). It
 * is passed in rather than looked up here so a port that decodes some other way
 * can skip the probe, and so a test can point at a script.
 *
 * Both pipes are written and drained before anything is awaited: ffmpeg reads its
 * whole input before it writes output, and a large input against an unread output
 * pipe would deadlock on a full buffer.
 */
export async function decodeToWav16kMono(
  bytes: Buffer,
  ffmpegPath: string,
  timeoutMs = DECODE_TIMEOUT_MS,
): Promise<SpeechAudio> {
  if (isSpeechWav(bytes)) {
    return { wav: bytes, samples: (bytes.byteLength - 44) / 2 };
  }
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    'pipe:0',
    '-vn',
    '-sn',
    '-ac',
    '1',
    '-ar',
    String(SPEECH_SAMPLE_RATE),
    '-f',
    's16le',
    '-acodec',
    'pcm_s16le',
    'pipe:1',
  ];
  const child = spawn(ffmpegPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  child.stdin.end(bytes);

  const chunks: Buffer[] = [];
  let stderr = '';
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, timeoutMs);
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.stdout.on('data', (d: Buffer) => chunks.push(d));
      child.stderr.on('data', (d: Buffer) => {
        stderr += d.toString('utf8');
        if (stderr.length > 4000) stderr = stderr.slice(-4000);
      });
      child.once('error', reject);
      child.once('close', resolve);
    });
    const pcm = Buffer.concat(chunks);
    if (timedOut)
      throw new AudioFormatError(
        `ffmpeg did not answer within ${timeoutMs / 1000}s`,
      );
    if (code !== 0 || pcm.byteLength < 2) {
      log.debug(
        `ffmpeg refused the recording (exit ${code}): ${stderr.trim().slice(0, 200)}`,
      );
      throw new AudioFormatError('Could not read the recording');
    }
    const usable =
      pcm.byteLength % 2 === 0 ? pcm : pcm.subarray(0, pcm.byteLength - 1);
    return { wav: toWav16kMono(usable), samples: usable.byteLength / 2 };
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGKILL');
  }
}

/** Seconds of audio a decoded recording holds. */
export function speechDurationSeconds(samples: number): number {
  return samples / SPEECH_SAMPLE_RATE;
}
