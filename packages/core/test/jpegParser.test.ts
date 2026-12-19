import { describe, expect, it } from 'vitest';
import { JpegStreamParser } from '../src/sources/jpegParser.js';

/**
 * A JPEG is only known to be finished when the *next* SOI shows up, so the last
 * frame in a buffer is always held back until more bytes arrive. Every test
 * below pushes a successor frame to flush the one under test — that hold-back
 * is exactly what stops a half-received frame being narrated.
 */

/** A fake but structurally valid JPEG: SOI + APP0-ish marker + body + EOI. */
function jpeg(tag: number, bodyLen = 400): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.alloc(bodyLen, tag),
    Buffer.from([0xff, 0xd9]),
  ]);
}

function collect(): { frames: Buffer[]; parser: JpegStreamParser } {
  const frames: Buffer[] = [];
  return { frames, parser: new JpegStreamParser((f) => frames.push(f)) };
}

describe('JpegStreamParser', () => {
  it('emits one frame per complete JPEG once a successor flushes it', () => {
    const { frames, parser } = collect();
    parser.push(Buffer.concat([jpeg(1), jpeg(2), jpeg(3)]));

    expect(frames).toHaveLength(2); // jpeg(3) is still buffered
    expect(frames[0]!).toHaveLength(jpeg(1).length);
    expect(frames[1]!).toHaveLength(jpeg(2).length);
  });

  it('reassembles frames split across chunk boundaries', () => {
    const { frames, parser } = collect();
    const stream = Buffer.concat([jpeg(7), jpeg(8), jpeg(9)]);
    for (let i = 0; i < stream.length; i += 7) {
      parser.push(stream.subarray(i, Math.min(i + 7, stream.length)));
    }

    expect(frames).toHaveLength(2);
    expect(frames[0]).toContainEqual(7);
    expect(frames[1]).toContainEqual(8);
  });

  it('discards leading garbage before the first SOI', () => {
    const { frames, parser } = collect();
    parser.push(
      Buffer.concat([
        Buffer.from('--multipart/x-mixed-replace;boundary=x\n'),
        jpeg(3),
        jpeg(4),
      ]),
    );

    expect(frames).toHaveLength(1);
    expect(frames[0]![0]).toBe(0xff);
    expect(frames[0]![1]).toBe(0xd8);
    expect(frames[0]![2]).toBe(0xff);
  });

  it('never emits a truncated trailing frame', () => {
    const { frames, parser } = collect();
    parser.push(jpeg(1));
    expect(frames).toHaveLength(0);

    // The partial SOI flushes jpeg(1); the partial itself stays buffered.
    parser.push(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]));
    expect(frames).toHaveLength(1);
    expect(frames[0]).toContainEqual(1);

    parser.push(Buffer.from([0x03, 0x04])); // more of the partial, no new SOI
    expect(frames).toHaveLength(1);
  });

  it('drops fragments smaller than 100 bytes (a stub is not a picture)', () => {
    const { frames, parser } = collect();
    parser.push(jpeg(9, 10)); // ~22 bytes
    parser.push(jpeg(10, 500)); // flushes the stub -> discarded
    parser.push(jpeg(11, 500)); // flushes jpeg(10)

    expect(frames).toHaveLength(1);
    expect(frames[0]).toContainEqual(10);
  });

  it('hands each frame a copy so callers cannot corrupt the stream buffer', () => {
    const { frames, parser } = collect();
    const bytes = jpeg(4);
    parser.push(Buffer.concat([bytes, jpeg(5)]));

    frames[0]![4] = 0x00;
    expect(bytes[4]).toBe(4);
  });

  it('ignores chunks that contain no JPEG at all', () => {
    const { frames, parser } = collect();
    parser.push(Buffer.from('hello'.repeat(100)));
    expect(frames).toHaveLength(0);
  });

  it('forgets a stalled partial frame instead of growing forever', () => {
    const { frames, parser } = collect();
    parser.push(Buffer.alloc(30 * 1024 * 1024, 0x41));
    parser.push(Buffer.alloc(15 * 1024 * 1024, 0x41)); // crosses the 40 MB guard
    parser.push(Buffer.concat([jpeg(6), jpeg(7)]));

    expect(frames).toHaveLength(1);
    expect(frames[0]).toContainEqual(6);
  });

  it('keeps up with a long stream', () => {
    const { frames, parser } = collect();
    for (let i = 0; i < 50; i++) parser.push(jpeg(1 + (i % 200)));
    parser.push(jpeg(250)); // flush the last one under test

    expect(frames).toHaveLength(50);
  });
});
