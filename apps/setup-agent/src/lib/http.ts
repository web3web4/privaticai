import { createHash, timingSafeEqual } from 'node:crypto';
import type { z } from 'zod';
import { SetupError } from './domain';

const loopback = new Set(['127.0.0.1', 'localhost']);

/**
 * Only this device may talk to the server. The `Host` check stops a foreign
 * page that points its own name at 127.0.0.1.
 */
export function isLocal(request: Request): boolean {
  const host = request.headers.get('host') ?? '';
  const origin = request.headers.get('origin');
  return (
    loopback.has(host.replace(/:\d+$/, '')) &&
    (origin === null || origin === `http://${host}`)
  );
}

const digest = (value: string) => createHash('sha256').update(value).digest();

export function codeMatches(request: Request, code: string): boolean {
  const given = request.headers.get('x-consultant-code') ?? '';
  return timingSafeEqual(digest(given), digest(code));
}

const refuse = (status: number, error: string) =>
  Response.json({ error }, { status });

export interface RouteOptions {
  /** Present on consultant routes. An empty code means none was set. */
  consultantCode?: string;
}

function guard(request: Request, options: RouteOptions): Response | null {
  if (!isLocal(request)) {
    return refuse(403, 'This interface answers only on this device.');
  }
  const code = options.consultantCode;
  if (code === undefined) return null;
  if (code === '') {
    return refuse(
      503,
      'Set SETUP_CONSULTANT_CODE, then restart the setup agent.',
    );
  }
  return codeMatches(request, code)
    ? null
    : refuse(401, 'Enter the consultant code.');
}

async function answer(work: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await work());
  } catch (error) {
    if (error instanceof SetupError) return refuse(409, error.message);
    console.error(error);
    return refuse(500, 'The setup agent failed. See its terminal.');
  }
}

export async function read(
  request: Request,
  options: RouteOptions,
  view: () => Promise<unknown>,
): Promise<Response> {
  return guard(request, options) ?? answer(view);
}

export async function command<T>(
  request: Request,
  options: RouteOptions,
  schema: z.ZodType<T>,
  apply: (input: T) => Promise<unknown>,
): Promise<Response> {
  const refused = guard(request, options);
  if (refused) return refused;
  const body: unknown = await request.json().catch(() => null);
  const input = schema.safeParse(body);
  if (!input.success) return refuse(400, 'The request is not valid.');
  return answer(() => apply(input.data));
}
