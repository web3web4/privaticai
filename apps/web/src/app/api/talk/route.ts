/**
 * POST /api/talk — one thing somebody said, answered in the other language.
 *
 * A press of Talk. The body is `multipart/form-data` with an `audio` file (any
 * shape the browser records — Opus, AAC, WAV), or a `text` field for the same
 * sentence typed instead. A recording may carry `waitedMs`, how long the browser
 * listened to silence before it ended the press. The server turns the recording
 * into 16 kHz mono PCM, reads it with the speech model, and answers in the other
 * language.
 *
 * The two sentences are **not** in this response. They arrive as a `turn` event
 * on /api/events, which is how a second tab hears the exchange too. The response
 * only says whether a turn happened, so a page never reads the same exchange
 * twice — and says what to announce when one did not.
 *
 * Statuses: 200 a turn was taken (including one the models refused on purpose),
 * 400 nothing usable in the body, 403 from another origin, 409 the conversation
 * is off or another recording is being read, 413 a recording over the cap,
 * 502 a model failed.
 */
import { z } from 'zod';
import type { StepTiming } from '@web3web4/privatic-core/types';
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

/**
 * Ceiling on a recording, comfortably above what this route produces: a 30 s
 * press is about 50 kB of Opus, and the cap only stops someone posting a file
 * they found.
 */
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;

/** A typed turn is one sentence, not a document. */
const MAX_TEXT_CHARS = 2000;

/**
 * Ceiling on the whole request body, so an oversized upload can be refused
 * before it is buffered. The multipart envelope — two boundary lines, the part
 * headers, the terminating boundary — costs a couple of hundred bytes, and the
 * allowance keeps a recording of exactly the maximum size acceptable.
 */
const MAX_BODY_BYTES = MAX_AUDIO_BYTES + 4096;

const BODY_ERROR =
  'Send an "audio" file, or a non-empty "text" field, as multipart/form-data.';
const TOO_LONG = 'The recording is too long.';

const WAITED = z.coerce.number().int().min(0).max(60_000);

/** A declared size over the cap, or null when nothing usable was declared. */
function declaredTooLong(req: Request): boolean {
  const raw = req.headers.get('content-length');
  if (raw === null) return false;
  const length = Number(raw);
  // A chunked request declares nothing, and a garbage header must not be read as
  // "huge"; the parsed-size check below catches both.
  return Number.isFinite(length) && length > MAX_BODY_BYTES;
}

export async function POST(req: Request): Promise<Response> {
  // A recording is audio, so this route reads the body itself rather than
  // through readJson(), and the same-origin rule that guards a JSON body is not
  // in the path. Checking it here is what stops another site a user happens to
  // have open from spending this machine's models.
  if (!sameOrigin(req)) return crossOrigin();

  // formData() buffers the whole body first, so the cap on the parsed size
  // alone cannot stop someone filling the memory with a request they announced.
  if (declaredTooLong(req)) return json({ error: TOO_LONG }, { status: 413 });

  let form: FormData;
  const receiving = performance.now();
  try {
    form = await req.formData();
  } catch {
    return badRequest(BODY_ERROR);
  }
  const uploadMs = Math.round(performance.now() - receiving);

  const audio = form.get('audio');
  const rawText = form.get('text');
  const text =
    typeof rawText === 'string' ? rawText.trim().slice(0, MAX_TEXT_CHARS) : '';
  const waited = WAITED.safeParse(form.get('waitedMs') ?? 0);
  if (!waited.success)
    return badRequest('"waitedMs" must be a number of milliseconds.');

  if (audio instanceof Blob) {
    if (text)
      return badRequest('Send a recording or a typed sentence, not both.');
    if (audio.size === 0) return badRequest('The recording is empty.');
    if (audio.size > MAX_AUDIO_BYTES) {
      return json({ error: TOO_LONG }, { status: 413 });
    }
  } else if (!text) {
    return badRequest(BODY_ERROR);
  }

  const session = getSession();
  await session.ready();
  const waits: StepTiming[] = [];
  if (waited.data > 0) waits.push({ step: 'end-of-speech', ms: waited.data });
  waits.push({ step: 'upload', ms: uploadMs });
  try {
    const result = await session.talkTurn({
      ...(audio instanceof Blob
        ? { audio: Buffer.from(await audio.arrayBuffer()), waits }
        : {}),
      ...(text ? { text } : {}),
    });
    switch (result.state) {
      case 'turn':
        return json({ state: 'turn' });
      case 'silent':
        return json({ state: 'silent' });
      case 'busy':
        return json(
          { state: 'busy', error: 'A sentence is already being answered.' },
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
