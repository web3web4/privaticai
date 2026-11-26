/**
 * Next.js instrumentation hook (https://nextjs.org/docs/app/api-reference/file-conventions/instrumentation).
 *
 * Next calls `register()` once, on the server, before it handles the first
 * request. This is the web host's equivalent of the CLI's signal handler: it
 * releases the camera if the server is stopped with Ctrl-C or `kill`.
 */

import { installShutdown } from './server/shutdown';

export function register(): void {
  // Edge runtimes have no process signals to hook, and dev hot-reload must not
  // stack listeners -- installShutdown() guards both.
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== 'nodejs') return;
  installShutdown();
}
