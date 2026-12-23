/**
 * GET /api/captions — a page of the continuous session, newest first.
 *
 * Query params: `limit` (1-500), `offset` (how far back), `outcome`
 * (`ok` or `source-only`), `channel` (a channel id such as `ar-eg!`), `since`
 * (ms since epoch). One row per caption: one segment of the room in one channel,
 * including a caption that fell back to the room's own words, so a listener can
 * see that a channel failed rather than guess from a missing row.
 *
 * Captions live in the same file as the analysed frames, so the answer is 404
 * when nothing is being recorded. An empty list would say nobody spoke; the
 * truth is that nothing was kept.
 */
import {
  badRequest,
  json,
  parseCaptionQuery,
  serverError,
} from '@/server/http';
import { getSession } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const parsed = parseCaptionQuery(searchParams);
  if ('error' in parsed) return badRequest(parsed.error);

  const session = getSession();
  await session.ready();
  try {
    const page = await session.listCaptions(parsed.query);
    if (!page) {
      return json(
        {
          error: `Nothing is being recorded. Switch recording on under Record to keep what the room says at ${session.historyPath()}.`,
        },
        { status: 404 },
      );
    }
    return json(page);
  } catch (err) {
    return serverError(err);
  }
}
