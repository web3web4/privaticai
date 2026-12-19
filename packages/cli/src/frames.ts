import { mkdir, writeFile } from 'node:fs/promises';
import type { Frame, FrameSink } from '@web3web4/privatic-core';

/**
 * Archive frames to a directory as `frame-00042-2026-11-23T09-12-00-123Z.jpg`.
 * The core engine owns the "when"; this owns the "where", which is the part
 * that only makes sense on a filesystem.
 */
export function directoryFrameSink(dir: string): FrameSink {
  let mkdirDone = false;
  return async (frame: Frame): Promise<void> => {
    const stamp = new Date(frame.capturedAt)
      .toISOString()
      .replace(/[:.]/g, '-');
    const path = `${dir}/frame-${String(frame.seq).padStart(5, '0')}-${stamp}.jpg`;
    if (!mkdirDone) {
      await mkdir(dir, { recursive: true });
      mkdirDone = true;
    }
    await writeFile(path, frame.jpeg);
  };
}
