/**
 * GET /api/frame.jpg — the most recent analysed frame, as an embeddable image.
 *
 * The browser polls this; `cache-control` is set from the analysis interval so
 * a fast HUD re-requests sooner. Before the first frame lands we answer 204,
 * which leaves an `<img>` empty instead of showing a broken-image icon.
 */
import { getSession } from '@/server/session';
import { FRAME_CACHE_S } from '@/server/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const frame = getSession().latestFrame();
  if (!frame) {
    return new Response(null, { status: 204 });
  }
  return new Response(new Uint8Array(frame.jpeg), {
    headers: {
      'content-type': 'image/webp',
      'cache-control': `private, max-age=${FRAME_CACHE_S}`,
      'x-frame-seq': String(frame.seq),
      'x-frame-captured-at': String(frame.capturedAt),
    },
  });
}
