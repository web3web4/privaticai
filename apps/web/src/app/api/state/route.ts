/**
 * GET /api/state — one-shot snapshot for callers that do not want a stream.
 */
import { getSession } from '@/server/session';
import { json, serverError } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    const session = getSession();
    await session.ready();
    return json(session.state());
  } catch (err) {
    return serverError(err);
  }
}
