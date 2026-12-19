/**
 * GET /api/events — the server-sent-events stream the HUD listens to.
 *
 * One stream per browser tab. The session pushes state/caption/stats/health
 * events; a heartbeat keeps proxies and Safari from closing an idle stream.
 */
import { getSession } from '@/server/session';
import { serverError } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HEARTBEAT_MS = 15_000;

export async function GET(req: Request): Promise<Response> {
  const session = getSession();
  // The state a new tab is handed at once has to carry the remembered values.
  await session.ready();
  const encoder = new TextEncoder();

  try {
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const send = (event: unknown): void => {
          if (closed) return;
          try {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
            );
          } catch {
            closed = true; // client went away mid-write
          }
        };

        unsubscribe = session.subscribe(send);
        heartbeat = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(': ping\n\n'));
          } catch {
            closed = true;
          }
        }, HEARTBEAT_MS);

        req.signal.addEventListener('abort', () => {
          closed = true;
        });
      },
      cancel() {
        if (heartbeat) clearInterval(heartbeat);
        unsubscribe?.();
      },
    });

    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      },
    });
  } catch (err) {
    return serverError(err);
  }
}
