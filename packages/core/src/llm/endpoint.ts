/**
 * The rules every Ollama request shares, whatever it sends.
 *
 * A credential and a server address travel together on these calls, and both end
 * up in a log line the moment a call fails, so they are written once here rather
 * than once per client. Three clients ask the same server today — a frame, a
 * text pass, a spoken sentence — and a rule that lives in one of them is a rule
 * the other two can break.
 */
import { explainError } from '../errors.js';

/**
 * Server identity for anything that can be logged: host and port, never URL
 * userinfo. The address of someone's own inference box is not a secret, their
 * embedded credentials are.
 */
export function redactEndpoint(baseUrl: string): string {
  const stripped = baseUrl
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^[^/@]*@/, '')
    .split(/[/?#]/)[0];
  if (!stripped) return '';
  // A URL that parses gives the default port too; a bare host:port is already the answer.
  try {
    return new URL(`http://${stripped}`).host;
  } catch {
    return stripped;
  }
}

/**
 * Hide a bearer token that a proxy may echo back inside an error body, so the
 * user's credential cannot travel from a server response into a log line.
 */
export function redactSecrets(text: string): string {
  return text.replace(
    /(authorization["'\s]*[:=]\s*(?:bearer\s+)?)[^"'\s,}]+/gi,
    '$1[redacted]',
  );
}

/**
 * The `authorization` header to send, normalised. Someone typing a token into a
 * phone keyboard should not have to know the scheme name, so a bare secret
 * becomes a Bearer credential; a value that already names a scheme (`Bearer x`,
 * `Basic x`) is sent untouched.
 */
export function authHeaders(authorization?: string): Record<string, string> {
  const value = authorization?.trim();
  if (!value) return {};
  const schemeless = !/^\S+\s/.test(value);
  return { authorization: schemeless ? `Bearer ${value}` : value };
}

/**
 * A server that answered with an error status. The body says why, and a proxy
 * can repeat the request headers in it, so it is shortened and redacted on the
 * way into the message.
 */
export async function httpError(
  res: Response,
  server = 'Ollama',
): Promise<Error> {
  const body = await res.text().catch(() => '');
  return new Error(
    `${server} ${res.status}: ${redactSecrets(body.slice(0, 300))}`,
  );
}

/** True when `e` is undici's wrapper for "never got an answer", not a server reply. */
export function isUnreachable(e: unknown): boolean {
  return /fetch failed|could not connect/i.test(
    (e as Error | undefined)?.message ?? String(e),
  );
}

/** A request that never got an answer, naming the server it tried. */
export function unreachable(
  endpoint: string,
  cause: unknown,
  server = 'Ollama',
): Error {
  return new Error(
    `${server} not reachable at ${endpoint}: ${explainError(cause)}`,
  );
}

/** A literal address inside loopback, a private range, or link-local. */
export function isPrivateNetworkAddress(host: string): boolean {
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  )
    return true;
  if (host.startsWith('127.') || host.startsWith('169.254.')) return true;
  if (host.startsWith('10.') || host.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (host === '::1' || host.startsWith('fe80:')) return true;
  return /^\[?(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
    host,
  );
}

/**
 * A credential is only ever sent to a server this machine can already reach.
 *
 * Someone points the app at their own box, and the address may leave the
 * network to do it. Loopback, `.local` and the private ranges stay on the local
 * network, so a token there travels no further than the request already does.
 * Anything outside them must be https with a credential, or nothing is sent at
 * all — an unauthenticated plain call to a public host would carry a photo.
 */
export function tokenMayTravelTo(
  baseUrl: string,
  authorization?: string,
): boolean {
  if (!authorization) return true;
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return isPrivateNetworkAddress(baseUrl);
  }
  return (
    parsed.protocol === 'https:' || isPrivateNetworkAddress(parsed.hostname)
  );
}

/**
 * Ollama tags whose default behaviour is to reason before answering. They
 * spend part of the output budget on chain-of-thought, so they need
 * `--thinking-reserve` headroom. The `-instruct` / `-thinking` suffixed tags
 * of the same families pin the behaviour explicitly.
 */
export const REASONING_VARIANTS = [
  'qwen3-vl:8b',
  'qwen3-vl:4b',
  'qwen3-vl:2b',
  'qwen3-vl:32b',
  'qwen3-vl:30b',
];

/** True when a model tag is known/likely to emit chain-of-thought before answering. */
export function isReasoningModel(model: string): boolean {
  return (
    /(?:^|[-:])thinking\b/i.test(model) || REASONING_VARIANTS.includes(model)
  );
}
