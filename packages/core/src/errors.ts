/**
 * Turn a thrown value into a message that actually explains itself.
 *
 * Node's fetch (undici) rejects with a bare "fetch failed" and puts the real
 * reason one level down in `.cause` (e.g. `connect ECONNREFUSED 127.0.0.1:9`
 * with `code: 'ECONNREFUSED'`). Showing the wrapper alone sent dozens of users
 * chasing the wrong thing.
 */
export function explainError(e: unknown): string {
  const err = e as {
    message?: string;
    cause?: { message?: string; code?: string };
  };
  const msg = err?.message ?? String(e);
  const detail =
    !/fetch failed|network error/i.test(msg) || !err.cause
      ? msg
      : `${err.cause.message ?? err.cause.code ?? msg}${err.cause.code ? ` (${err.cause.code})` : ''}`;
  return dropUrlCredentials(detail);
}

/**
 * Remove the credentials a URL embeds (`https://me:pw@host`) from a message.
 *
 * Node's fetch refuses such a URL and quotes it back in full, so the text of a
 * failed request would otherwise print someone's password into a report line or
 * a log file. The host and path stay, because those are what the message is
 * about.
 */
function dropUrlCredentials(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, '$1');
}
