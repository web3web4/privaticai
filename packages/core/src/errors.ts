/**
 * Turn a thrown value into a message that actually explains itself.
 *
 * Node's fetch (undici) rejects with a bare "fetch failed" and puts the real
 * reason one level down in `.cause` (e.g. `connect ECONNREFUSED 127.0.0.1:9`
 * with `code: 'ECONNREFUSED'`). Showing the wrapper alone sent dozens of users
 * chasing the wrong thing.
 */
export function explainError(e: unknown): string {
  const err = e as { message?: string; cause?: { message?: string; code?: string } };
  const msg = err?.message ?? String(e);
  if (!/fetch failed|network error/i.test(msg)) return msg;
  const cause = err.cause;
  if (!cause) return msg;
  const code = cause.code ? ` (${cause.code})` : '';
  return `${cause.message ?? cause.code ?? msg}${code}`;
}
