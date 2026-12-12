/**
 * GET /api/sources — what the machine can offer right now, plus the values the
 * running engine is actually using.
 *
 * the pages that pick a source or a model need both halves in one request: the camera list and the
 * model list come from the machine (ffmpeg and Ollama), while the current
 * source, interval, model and record state come from the live engine. Showing
 * only one of the two would let the page offer a camera it cannot name, or mark
 * the wrong one as in use.
 */
import { getSession } from '@/server/session';
import { json, serverError } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    return json(await getSession().sources());
  } catch (err) {
    return serverError(err);
  }
}
