/**
 * POST /api/command — every write the HUD can perform, in one endpoint.
 *
 * A single command endpoint keeps the client, the server and the shared
 * protocol in agreement about what the UI is allowed to do; adding a control
 * means adding one discriminant to `ClientCommand` and one case here.
 *
 * The origin rule is checked before the body is read. Without it, any other site
 * a user happens to have open could post a plain form to this address and switch
 * the mode, the model or the camera on a machine it has no business touching.
 */
import {
  applyCommand,
  badRequest,
  crossOrigin,
  errorResponse,
  json,
  readJson,
  sameOrigin,
  validateCommand,
} from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return crossOrigin();

  const command = validateCommand(await readJson(req));
  if (typeof command === 'string') return badRequest(command);

  try {
    await applyCommand(command);
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
