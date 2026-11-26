/**
 * Event helpers shared by the frame sources and the pipeline.
 */
import { setTimeout as delay } from 'node:timers/promises';

/**
 * Poll `ready()` until it is true or `timeoutMs` elapses. Resolves false on
 * timeout — never throws, so callers decide how loud a timeout is.
 *
 * `firstWaitMs` is the pause before the first check: a source whose process is
 * already running most likely needs a nudge, while a source that has to open a
 * connection wants a fresh attempt immediately.
 */
export async function waitFor(
  ready: () => boolean,
  timeoutMs: number,
  pollMs = 150,
  firstWaitMs = 0,
): Promise<boolean> {
  if (firstWaitMs > 0) await delay(firstWaitMs);
  if (ready()) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await delay(pollMs);
    if (ready()) return true;
  }
  return false;
}
