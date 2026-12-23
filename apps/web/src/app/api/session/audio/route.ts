/**
 * POST /api/session/audio — the room, as the browser heard it.
 *
 * The body is raw 16 kHz mono signed 16-bit little-endian PCM: the samples the
 * capture hook resampled, with no container and no encoding. This is the one
 * route called many times a second rather than once per press, so it reads the
 * body itself, does as little as possible with it, and answers without waiting
 * for a model. Captions reach every page as `sessionCaption` events, exactly as
 * a turn does — a body that carried them would make the presenter's tab show
 * each sentence twice.
 *
 * The PCM is raw on purpose. `MediaRecorder` gives Opus or AAC on a schedule no
 * caller controls, so a stream that has to be decoded on the server needs one
 * decoder per browser and a decode per chunk, in the one path that has to keep
 * up with a person talking.
 *
 * Statuses: 200 the samples were taken, 400 nothing usable in the body, 403 from
 * another origin, 409 no session is running, 413 a body over one chunk.
 */
import { crossOrigin, json, sameOrigin, serverError } from '@/server/http';
import { getSession } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Ceiling on one request. The capture hook posts about half a second of audio at
 * a time (16 000 samples), so this is one second of it: room for a tab that was
 * throttled in a background window, small enough that a session nobody is
 * listening to cannot be fed a file.
 */
const MAX_CHUNK_BYTES = 32_000;

/**
 * What a body may be called. `application/octet-stream` is what the hook sends;
 * `audio/L16` is the registered type for linear PCM, and a request that declares
 * the format is describing the same bytes.
 */
function isPcm(contentType: string | null): boolean {
  const [first = ''] = (contentType ?? '').split(';');
  const type = first.trim().toLowerCase();
  return type === 'application/octet-stream' || type === 'audio/l16';
}

/** Refused before any of the samples were read, so the reason is the whole body. */
function refused(status: number, error: string): Response {
  return json({ error }, { status });
}

const TOO_BIG = 'That is more than one chunk of audio.';

export async function POST(req: Request): Promise<Response> {
  // A stream of samples is not JSON, so the origin rule other routes get from
  // `readJson()` has to be checked here. Without it, any other site a user
  // happens to have open could spend this machine's models.
  if (!sameOrigin(req)) return crossOrigin();

  if (!isPcm(req.headers.get('content-type'))) {
    return refused(
      400,
      'Send raw 16 kHz mono 16-bit PCM as application/octet-stream.',
    );
  }

  // A chunked request declares nothing and a garbage header must not be read as
  // "huge"; the check on the parsed size below catches both.
  const declared = req.headers.get('content-length');
  if (declared !== null && Number(declared) > MAX_CHUNK_BYTES) {
    return refused(413, TOO_BIG);
  }

  // Asked before the samples are buffered: a tab that kept posting after the
  // session stopped is refused without being read at all.
  const session = getSession();
  await session.ready();
  if (!session.sessionRunning) {
    return refused(
      409,
      'No session is reading the room, so there is nothing to hear.',
    );
  }

  let body: Buffer;
  try {
    body = Buffer.from(await req.arrayBuffer());
  } catch (err) {
    return serverError(err);
  }
  if (body.byteLength === 0)
    return refused(400, 'The request carried no audio.');
  if (body.byteLength > MAX_CHUNK_BYTES) return refused(413, TOO_BIG);
  // Half a sample is not audio, and the bounder would have to guess which byte of
  // the next chunk completes it. The capture hook always sends whole samples.
  if (body.byteLength % 2 !== 0) {
    return refused(400, 'The body is not a whole number of samples.');
  }

  try {
    session.pushSessionAudio(body);
  } catch (err) {
    return serverError(err);
  }
  return json({ received: body.byteLength });
}
