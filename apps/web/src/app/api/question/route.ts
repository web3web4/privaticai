/**
 * POST /api/question — a question spoken about what the camera sees.
 *
 * The body is `multipart/form-data` with an `audio` file, in any shape the
 * browser records. The words become the standing question and the mode becomes
 * `ask`. The response carries the question, so the page can say it back before
 * it asks for the answer.
 *
 * Statuses: 200 a question was heard, or `silent` when there were no words,
 * 400 nothing usable in the body, 403 from another origin, 409 refused or
 * another question is being read, 413 a recording over the cap, 502 the speech
 * model failed.
 */
import {
  badRequest,
  crossOrigin,
  json,
  sameOrigin,
  serverError,
} from '@/server/http';
import { getSession } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_AUDIO_BYTES = 2 * 1024 * 1024;

/** The allowance covers the multipart envelope around a recording at the cap. */
const MAX_BODY_BYTES = MAX_AUDIO_BYTES + 4096;

const BODY_ERROR = 'Send an "audio" file as multipart/form-data.';
const TOO_LONG = 'The recording is too long.';

export async function POST(req: Request): Promise<Response> {
  // This route reads the body itself, so the same-origin rule of readJson() is
  // not in the path.
  if (!sameOrigin(req)) return crossOrigin();
  // formData() buffers the whole body, so a declared oversize is refused first.
  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES)
    return json({ error: TOO_LONG }, { status: 413 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return badRequest(BODY_ERROR);
  }
  const audio = form.get('audio');
  if (!(audio instanceof Blob)) return badRequest(BODY_ERROR);
  if (audio.size === 0) return badRequest('The recording is empty.');
  if (audio.size > MAX_AUDIO_BYTES)
    return json({ error: TOO_LONG }, { status: 413 });

  const session = getSession();
  await session.ready();
  try {
    const result = await session.hearQuestion(
      Buffer.from(await audio.arrayBuffer()),
    );
    switch (result.state) {
      case 'question':
        return json({ state: 'question', question: result.question });
      case 'silent':
        return json({ state: 'silent' });
      case 'busy':
        return json(
          { state: 'busy', error: 'A question is already being read.' },
          { status: 409 },
        );
      case 'refused':
        return json(
          { state: 'refused', error: result.reason },
          { status: 409 },
        );
      case 'failed':
        return json({ state: 'failed', error: result.reason }, { status: 502 });
    }
  } catch (err) {
    return serverError(err);
  }
}
