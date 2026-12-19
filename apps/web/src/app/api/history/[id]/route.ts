/**
 * GET /api/history/<id> — one stored analysis, including the exact prompt.
 *
 * The prompts are only served here, never in the list: they are long, and the
 * point of the list is to scan many rows quickly. This is the view that answers
 * "why did it say that?" — the input and the output side by side.
 */
import { badRequest, json, parseId, serverError } from '@/server/http';
import { getSession } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const rowId = parseId(id);
  if (rowId === null) return badRequest('"id" must be a positive number.');

  try {
    const detail = await getSession().historyDetail(rowId);
    if (!detail) {
      return json(
        { error: `No stored analysis with id ${rowId}.` },
        { status: 404 },
      );
    }
    return json(detail);
  } catch (err) {
    return serverError(err);
  }
}
