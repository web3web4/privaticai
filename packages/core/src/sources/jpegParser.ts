/**
 * Split a continuous MJPEG byte stream into individual JPEG frames.
 *
 * Works because baseline JPEG byte-stuffs every 0xFF inside entropy-coded data
 * (it is always followed by 0x00), so the 3-byte marker FF D8 FF can only occur
 * at a Start-Of-Image boundary. That makes it a safe delimiter for concatenated
 * JPEGs (the same trick used to parse MJPEG-over-HTTP).
 */
export class JpegStreamParser {
  private buf: Buffer = Buffer.alloc(0);

  constructor(private onFrame: (jpeg: Buffer) => void) {}

  push(chunk: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    // Need at least an SOI + something.
    let start = this.findSoi(0);
    while (start !== -1) {
      const next = this.findSoi(start + 3);
      if (next === -1) {
        // Last (possibly incomplete) frame: keep it, wait for more bytes.
        break;
      }
      this.emit(this.buf.subarray(start, next));
      this.buf = this.buf.subarray(next);
      start = this.findSoi(0);
    }
    // Guard against unbounded growth if a stream stalls mid-frame.
    if (this.buf.length > 40 * 1024 * 1024) this.buf = Buffer.alloc(0);
  }

  private emit(jpeg: Buffer) {
    // Trim any trailing garbage after the EOI marker.
    const eoi = jpeg.lastIndexOf(Buffer.from([0xff, 0xd9]));
    const frame = eoi === -1 ? jpeg : jpeg.subarray(0, eoi + 2);
    if (frame.length < 100) return; // ignore stub fragments
    this.onFrame(Buffer.from(frame)); // copy: underlying buf is reused
  }

  private findSoi(from: number): number {
    const b = this.buf;
    for (let i = from; i < b.length - 2; i++) {
      if (b[i] === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff) return i;
    }
    return -1;
  }
}
