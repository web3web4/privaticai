/**
 * Tiny helpers shared by every route handler.
 *
 * Route handlers must never 500 on a bad request or a camera that refused to
 * open: the HUD shows whatever comes back, so errors are returned as readable
 * JSON with an honest status code.
 */
import { getSession } from './session';
import type { AssistMode } from '@web3web4/privatic-core/types';
import { isAssistMode } from '@web3web4/privatic-core/modes';
import type { ClientCommand } from '../shared/protocol';

export function json(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...init?.headers },
  });
}

export function badRequest(message: string): Response {
  return json({ error: message }, { status: 400 });
}

/** Turn any thrown value into a 500 the browser can display. */
export function serverError(err: unknown): Response {
  const message = err instanceof Error ? err.message : String(err);
  return json({ error: message }, { status: 500 });
}

/** Parse a JSON body without throwing on malformed input. */
export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await req.json();
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Validate the one enum the browser is allowed to pick. */
export function parseMode(value: unknown): AssistMode | null {
  return isAssistMode(value) ? value : null;
}

/** Validate a POSTed command; returns an error string when it is not usable. */
export function validateCommand(body: Record<string, unknown> | null): ClientCommand | string {
  if (!body || typeof body.type !== 'string') return 'Expected a JSON body with a "type" field.';
  switch (body.type) {
    case 'mode':
      const mode = parseMode(body.mode);
      return mode
        ? { type: 'mode', mode, question: typeof body.question === 'string' ? body.question : undefined }
        : 'Unknown mode.';
    case 'describe': {
      // A one-shot mode is validated like any other: silently dropping a bad
      // one would describe with the wrong mode and look like it had worked.
      if (body.mode === undefined) return { type: 'describe' };
      const oneShot = parseMode(body.mode);
      return oneShot ? { type: 'describe', mode: oneShot } : 'Unknown mode.';
    }
    case 'question':
      return typeof body.question === 'string' && body.question.trim()
        ? { type: 'question', question: body.question }
        : 'A non-empty "question" string is required.';
    case 'run':
      return typeof body.run === 'boolean' ? { type: 'run', run: body.run } : '"run" must be true or false.';
    case 'health':
      return { type: 'health' };
    default:
      return `Unknown command "${body.type}".`;
  }
}

/**
 * Apply a validated command. Kept separate from the route so the same logic is
 * reachable from a future websocket/keyboard bridge without duplicating it.
 */
export async function applyCommand(command: ClientCommand): Promise<void> {
  const session = getSession();
  switch (command.type) {
    case 'mode':
      await session.setMode(command.mode, command.question);
      return;
    case 'describe':
      await session.describeNow(command.mode);
      return;
    case 'question':
      await session.setQuestion(command.question);
      return;
    case 'run':
      await session.setRunning(command.run);
      return;
    case 'health':
      await session.refreshHealth(true);
      return;
  }
}
