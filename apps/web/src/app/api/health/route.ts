/**
 * GET /api/health — "can this machine actually do the job?"
 *
 * `?refresh=1` skips the cache, which is what the HUD's Re-check button sends.
 * The expensive part lives in `@web3web4/privatic-core`'s `checkEnvironment()`, so the
 * CLI's `--doctor` and this route can never drift apart.
 */
import { getSession } from '@/server/session';
import { json, serverError } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const force = new URL(req.url).searchParams.get('refresh') === '1';
  try {
    return json(await getSession().refreshHealth(force));
  } catch (err) {
    return serverError(err);
  }
}
