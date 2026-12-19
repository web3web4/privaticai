/**
 * GET /api/history — a page of stored analyses, newest first.
 *
 * Query params: `limit` (1-500), `before` (id cursor for older pages), `mode`,
 * `outcome`. Metadata and text only; the picture is a separate request to
 * `/api/history/<id>` so one list request stays small.
 *
 * When recording is off there is no file to read. That is not an empty list —
 * an empty list would tell the user the system saw nothing, when the truth is
 * that it kept nothing — so it answers 404 with the path that would be used.
 */
import {
  badRequest,
  json,
  parseHistoryQuery,
  serverError,
} from '@/server/http';
import { getSession } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const parsed = parseHistoryQuery(searchParams);
  if ('error' in parsed) return badRequest(parsed.error);

  const session = getSession();
  await session.ready();
  try {
    const page = await session.historyList(parsed.query);
    if (!page) {
      return json(
        {
          error: `Nothing is being recorded. Turn recording on under Record to keep a record at ${session.historyPath()}.`,
        },
        { status: 404 },
      );
    }
    return json(page);
  } catch (err) {
    return serverError(err);
  }
}
