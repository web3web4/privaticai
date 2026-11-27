/**
 * Tiny helpers shared by every route handler.
 *
 * Route handlers must never 500 on a bad request or a camera that refused to
 * open: the HUD shows whatever comes back, so errors are returned as readable
 * JSON with an honest status code.
 */
import { z } from 'zod';
import { getSession } from './session';
import type { AssistMode } from '@web3web4/privatic-core/types';
import { isAssistMode } from '@web3web4/privatic-core/modes';
import type { ClientCommand } from '../shared/protocol';

export function json(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...init?.headers,
    },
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

/**
 * Field schemas. `modeField` allows an absent mode (the one-shot `describe`
 * command); the `mode` command uses the strict variant, because silently
 * dropping a bad standing mode would describe with the wrong one and look
 * like it had worked.
 */
const modeField = z.custom<AssistMode>((v) => isAssistMode(v)).optional();
const requiredModeField = z.custom<AssistMode>((v) => isAssistMode(v));

const commandSchemas = {
  mode: z.object({ mode: requiredModeField, question: z.string().optional() }),
  describe: z.object({ mode: modeField }),
  // Keep the caller's exact string (only non-blank is required), so a
  // question is spoken exactly as typed.
  question: z.object({ question: z.string().refine((v) => v.trim().length > 0) }),
  run: z.object({ run: z.boolean() }),
};

/** Error a caller can act on, per command, matching the HUD's wording. */
const commandErrors = {
  mode: 'Unknown mode.',
  describe: 'Unknown mode.',
  question: 'A non-empty "question" string is required.',
  run: '"run" must be true or false.',
};

/**
 * Validate a POSTed command; returns an error string when it is not usable.
 *
 * Dispatch stays a switch because each command has its own honest message and
 * its own schema; parsing inside each case lets TypeScript narrow the result
 * to the exact `ClientCommand` variant without a cast.
 */
export function validateCommand(body: Record<string, unknown> | null): ClientCommand | string {
  if (!body || typeof body.type !== 'string') return 'Expected a JSON body with a "type" field.';
  switch (body.type) {
    case 'mode': {
      const p = commandSchemas.mode.safeParse(body);
      return p.success
        ? { type: 'mode', mode: p.data.mode, question: p.data.question }
        : commandErrors.mode;
    }
    case 'describe': {
      const p = commandSchemas.describe.safeParse(body);
      if (!p.success) return commandErrors.describe;
      return p.data.mode ? { type: 'describe', mode: p.data.mode } : { type: 'describe' };
    }
    case 'question': {
      const p = commandSchemas.question.safeParse(body);
      return p.success ? { type: 'question', question: p.data.question } : commandErrors.question;
    }
    case 'run': {
      const p = commandSchemas.run.safeParse(body);
      return p.success ? { type: 'run', run: p.data.run } : commandErrors.run;
    }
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
