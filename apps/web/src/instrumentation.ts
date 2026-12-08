/**
 * Next.js instrumentation hook (https://nextjs.org/docs/app/api-reference/file-conventions/instrumentation).
 *
 * Next calls `register()` once, on the server, before it handles the first
 * request. This is the web host's equivalent of the CLI's signal handler: it
 * releases the camera if the server is stopped with Ctrl-C or `kill`.
 */

export async function register(): Promise<void> {
  // Edge runtimes have no process signals to hook. The import is dynamic so the
  // Edge compile of this file never reaches the Node-only engine; a static
  // import is bundled for Edge even when this guard returns first.
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== 'nodejs') return;
  // Dev hot-reload must not stack listeners -- installShutdown() guards that.
  const { installShutdown } = await import('./server/shutdown');
  installShutdown();
}
