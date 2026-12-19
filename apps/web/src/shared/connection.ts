/**
 * The rules a browser tab follows when it points the engine at an AI endpoint.
 *
 * The default is the local configuration the server started with — the address
 * in `OLLAMA_URL`, `http://127.0.0.1:11434` when that is unset. A person using
 * the app from another machine can point it somewhere else: the same laptop, a
 * box on the LAN, a remote server behind a proxy. That endpoint may need a
 * bearer token, which is why an endpoint can carry a secret.
 *
 * The secret only ever travels inward: this tab's `sessionStorage` →
 * `POST /api/command` → the session → `OllamaConfig.authorization`. Nothing
 * here returns it in a form that can be displayed, and nothing here writes it to
 * disk or to `localStorage`, so a second tab has to type it again.
 *
 * Browser-safe by design: no Node APIs and no core root import, so the client
 * bundle can include it.
 */

/**
 * Where the connection lives in browser storage. Never `localStorage`, which
 * would outlive the tab and survive a logout. The credential is read back only
 * when the saved origin matches the page reading it.
 */
export const STORAGE_KEY = 'privatic.connection';

export interface StoredConnection {
  url: string;
  authorization?: string;
  /** Origin of the page that saved the record. */
  origin?: string;
}

/** Drop surrounding space and the trailing slash a person pastes along with it. */
export function normalizeEndpoint(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Does this endpoint need the page to be served over HTTPS?
 *
 * A page served over plain HTTP cannot call an https:// endpoint: the browser
 * blocks the mixed request. The server never sees that failure, so the settings
 * form warns before the person waits for a frame that never arrives. Loopback,
 * `.local` names and private ranges are exempt — that is the local case, where a
 * tunnel terminating TLS on this machine still counts as local.
 */
export function needsSecurePage(url: string, pageIsSecure: boolean): boolean {
  if (pageIsSecure) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  )
    return false;
  return (
    !/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) &&
    host !== '::1'
  );
}

/**
 * A problem with this endpoint the person can fix themselves, or `null`.
 *
 * Advice text rather than an exception: the frame loop already reports the
 * failure. This exists so the settings page can name the likely cause up front.
 */
export function connectionAdvice(
  url: string,
  pageIsSecure: boolean,
): string | null {
  if (needsSecurePage(url, pageIsSecure)) {
    return 'This page is served over HTTP, so the browser blocks a call to an https:// endpoint. Serve the app over https, or use a plain http:// address.';
  }
  return null;
}

/**
 * Read the connection saved in this tab.
 *
 * A stale or hand-edited entry must not stop the page from loading, so anything
 * unparseable is ignored and the server's own configuration stays in place.
 */
export function readStoredConnection(
  storage: Storage | undefined | null,
  pageOrigin = '',
): StoredConnection | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { url, authorization, origin } = parsed as Record<string, unknown>;
    if (typeof url !== 'string' || !url.trim()) return null;
    const savedHere = typeof origin === 'string' && origin === pageOrigin;
    return {
      url: url.trim(),
      authorization:
        savedHere && typeof authorization === 'string' && authorization
          ? authorization
          : undefined,
      origin: typeof origin === 'string' ? origin : undefined,
    };
  } catch {
    return null;
  }
}

/** Save the connection in this tab, or clear it when both fields are empty. */
export function writeStoredConnection(
  storage: Storage | undefined | null,
  value: StoredConnection,
): void {
  if (!storage) return;
  try {
    const url = value.url.trim();
    if (!url && !value.authorization) storage.removeItem(STORAGE_KEY);
    else
      storage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          url,
          authorization: value.authorization,
          origin: value.origin,
        }),
      );
  } catch {
    // Private browsing can refuse writes. The connection still works for this
    // session; it is simply not restored on reload.
  }
}
