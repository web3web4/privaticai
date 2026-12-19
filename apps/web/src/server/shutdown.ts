/**
 * Graceful shutdown for the web host.
 *
 * The CLI installs its own SIGINT/SIGTERM handler because it owns the whole
 * process. The web app does not own the process -- `next start` does -- so the
 * equivalent cleanup hangs off Next's instrumentation hook (see
 * `src/instrumentation.ts`). Without it, killing the server leaves the engine's
 * ffmpeg child alive holding the camera, which is the exact failure this
 * project warns about: the next run then hangs silently.
 *
 * Speech needs nothing here. The browser owns its own utterance queue.
 */

import { getSession } from './session';

/** How long the engine gets to close before the process exits anyway. */
const FORCE_EXIT_MS = 3_000;

let installed = false;

export function installShutdown(
  log: (message: string) => void = console.error,
): void {
  if (installed) return; // dev reloads re-run module init; listeners must not stack
  installed = true;

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      // Registering a handler replaces Node's default "die immediately", so we
      // must exit ourselves once the camera has been released.
      const forceExit = setTimeout(() => process.exit(0), FORCE_EXIT_MS);
      forceExit.unref();
      log(`\n[web] ${signal} received, releasing the camera…`);
      void getSession()
        .close()
        .catch(() => undefined)
        .then(() => process.exit(0));
    });
  }
}

/** Test seam: forget that the handlers were installed. */
export function resetShutdown(): void {
  installed = false;
}
