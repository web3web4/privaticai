/**
 * GET /api/history/<id>/image — the picture of one stored analysis.
 *
 * Serves the small display copy when the recorder made one and the original
 * bytes otherwise, so a database written without WebP still shows a picture. A
 * row with no image, or an unknown id, answers 204, which leaves an `<img>`
 * empty instead of showing a broken-image icon.
 *
 * `private, max-age=31536000, immutable` is honest: a stored row is never
 * rewritten, so its id always refers to the same bytes.
 */
import { badRequest, parseId } from '@/server/http';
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
    const image = await getSession().historyImage(rowId);
    if (!image) return new Response(null, { status: 204 });
    return new Response(new Uint8Array(image.body), {
      headers: {
        'content-type': image.mime,
        'cache-control': 'private, max-age=31536000, immutable',
      },
    });
  } catch {
    return new Response(null, { status: 204 });
  }
}
