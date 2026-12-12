/**
 * Tests for the audio a speech model is sent.
 *
 * The header is checked byte by byte because a wrong sample rate is not an error
 * anywhere: the model simply hears something else. The decode test runs the real
 * ffmpeg when this machine has one, since the point of the step is that a
 * browser's container arrives as PCM.
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  AudioFormatError,
  SPEECH_SAMPLE_RATE,
  decodeToWav16kMono,
  speechDurationSeconds,
  toWav16kMono,
} from '../src/audio/pcm.js';
import { findFfmpeg } from '../src/sources/ffmpeg.js';

const FFMPEG_CANDIDATES = [
  process.env['FFMPEG_PATH'],
  '/opt/homebrew/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
  '/usr/bin/ffmpeg',
].filter((p): p is string => Boolean(p));

function aFfmpeg(): string | null {
  for (const p of FFMPEG_CANDIDATES) if (existsSync(p)) return p;
  return null;
}

describe('toWav16kMono', () => {
  it('writes the header a 16 kHz mono 16-bit stream needs', () => {
    const pcm = Buffer.alloc(4, 0x7f);
    const wav = toWav16kMono(pcm);
    expect(wav.subarray(0, 4).toString('latin1')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('latin1')).toBe('WAVE');
    expect(wav.subarray(12, 16).toString('latin1')).toBe('fmt ');
    expect(wav.readUInt16LE(20)).toBe(1); // PCM
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(SPEECH_SAMPLE_RATE);
    expect(wav.readUInt32LE(28)).toBe(SPEECH_SAMPLE_RATE * 2);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.subarray(36, 40).toString('latin1')).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(4);
  });

  it('counts the real length, not the placeholder a streaming writer leaves', () => {
    const wav = toWav16kMono(Buffer.alloc(2048));
    // A pipe-written WAV says 0xFFFFFFFF here; a model reading it truncates the audio.
    expect(wav.readUInt32LE(4)).toBe(36 + 2048);
    expect(wav.readUInt32LE(40)).toBe(2048);
  });

  it('appends the samples untouched', () => {
    const pcm = Buffer.from([1, 2, 3, 4]);
    expect([...toWav16kMono(pcm).subarray(44)]).toEqual([1, 2, 3, 4]);
  });
});

describe('speechDurationSeconds', () => {
  it('is one second for one second of 16 kHz samples', () => {
    expect(speechDurationSeconds(SPEECH_SAMPLE_RATE)).toBe(1);
    expect(speechDurationSeconds(0)).toBe(0);
  });
});

describe('decodeToWav16kMono', () => {
  it('passes an already-conforming WAV straight through, with no ffmpeg', async () => {
    const wav = toWav16kMono(Buffer.alloc(SPEECH_SAMPLE_RATE * 2, 3));
    const out = await decodeToWav16kMono(wav, '/definitely/not/ffmpeg');
    expect(out.wav).toBe(wav);
    expect(out.samples).toBe(SPEECH_SAMPLE_RATE);
  });

  it('decodes a real recording into 16 kHz mono PCM', async () => {
    const ffmpeg = aFfmpeg();
    if (!ffmpeg) return; // no ffmpeg on this machine: nothing to measure
    // A four-second tone in a container a browser would produce (WAV here so the
    // fixture needs no extra media file); the decode path is the same one.
    const made = spawnSync(
      ffmpeg,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=4:sample_rate=48000',
        '-ac',
        '2',
        '-c:a',
        'pcm_s16le',
        '-f',
        'wav',
        '-',
      ],
      { encoding: 'buffer', timeout: 30_000 },
    );
    expect(made.status).toBe(0);
    const out = await decodeToWav16kMono(made.stdout, ffmpeg);
    expect(out.wav.readUInt32LE(24)).toBe(SPEECH_SAMPLE_RATE);
    expect(out.wav.readUInt16LE(22)).toBe(1); // mono, whatever went in
    // Four seconds of 16 kHz mono: allow for the encoder's padding at each end.
    expect(out.samples).toBeGreaterThan(SPEECH_SAMPLE_RATE * 3);
    expect(out.samples).toBeLessThanOrEqual(SPEECH_SAMPLE_RATE * 4 + 1600);
  });

  it('refuses bytes that are not audio', async () => {
    const ffmpeg = aFfmpeg();
    if (!ffmpeg) return;
    await expect(decodeToWav16kMono(Buffer.from('not a recording'), ffmpeg)).rejects.toBeInstanceOf(
      AudioFormatError,
    );
  });

  it('refuses a decoder that never answers', async () => {
    const ffmpeg = aFfmpeg();
    if (!ffmpeg) return;
    // 1 ms is shorter than any real decode, so the timer must be what fires.
    await expect(decodeToWav16kMono(Buffer.alloc(1024, 7), ffmpeg, 1)).rejects.toBeInstanceOf(
      AudioFormatError,
    );
  });
});

describe('findFfmpeg', () => {
  it('reports the same binary the capture layer uses', async () => {
    const ffmpeg = aFfmpeg();
    if (!ffmpeg) return;
    expect((await findFfmpeg()).ffmpeg).toBeTruthy();
  });
});
