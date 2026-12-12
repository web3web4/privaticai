/**
 * GET /api/turns — a page of the spoken conversation, newest first.
 *
 * Query params: `limit` (1-500), `offset` (how far back), `outcome`, `since`
 * (ms since epoch). One row per press that reached the models, including a press
 * that was refused, so the page can show why nothing was said.
 *
 * Turns live in the same file as the analysed frames, so the answer is 404 when
 * nothing is being recorded. An empty list would say nobody spoke; the truth is
 * that nothing was kept.
 */
import { badRequest, json, parseTurnQuery, serverError } from '@/server/http';
import { getSession } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const parsed = parseTurnQuery(searchParams);
  if ('error' in parsed) return badRequest(parsed.error);

  const session = getSession();
  await session.ready();
  try {
    const page = await session.listTurns(parsed.query);
    if (!page) {
      return json(
        {
          error: `Nothing is being recorded. Switch recording on under Record to keep what is said at ${session.historyPath()}.`,
        },
        { status: 404 },
      );
    }
    return json(page);
  } catch (err) {
    return serverError(err);
  }
}
