/**
 * POST /api/command — every write the HUD can perform, in one endpoint.
 *
 * A single command endpoint keeps the client, the server and the shared
 * protocol in agreement about what the UI is allowed to do; adding a control
 * means adding one discriminant to `ClientCommand` and one case here.
 */
import {
  applyCommand,
  badRequest,
  json,
  readJson,
  serverError,
  validateCommand,
} from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const command = validateCommand(await readJson(req));
  if (typeof command === 'string') return badRequest(command);

  try {
    await applyCommand(command);
    return json({ ok: true });
  } catch (err) {
    return serverError(err);
  }
}
