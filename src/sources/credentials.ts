/**
 * The two ways a camera URL carries credentials, in one place.
 *
 * ffmpeg takes credentials *inside* the rtsp URL, so they have to stay there.
 * `fetch()` refuses a URL with userinfo, so the snapshot source has to take
 * them *out* and send a Basic header instead. Same policy (`--username` /
 * `--password` fill in a URL that has none), opposite mechanics — hence one
 * module holding both, rather than each call site improvising.
 */

export interface BasicAuth {
  username?: string;
  password?: string;
}

/**
 * Put `user:pass` into `url`'s authority if it carries none and `user` is set.
 * Used for rtsp only; values are percent-encoded so `@` / `:` in a password
 * can't truncate the host.
 */
export function embedCredentials(url: string, user: string, pass: string): string {
  if (!user || url.includes('@')) return url;
  const i = url.indexOf('://');
  if (i === -1) return url;
  return `${url.slice(0, i + 3)}${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${url.slice(i + 3)}`;
}

/**
 * Split credentials off `url`: userinfo in the URL wins, else the `user` /
 * `pass` arguments. The returned url is credential-free, which is what
 * `fetch()` needs; `redactUrl` still masks it wherever it is logged.
 */
export function extractCredentials(
  url: string,
  user: string,
  pass: string,
): { url: string } & BasicAuth {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { url, username: user || undefined, password: pass || undefined };
  }
  const username = parsed.username
    ? decodeURIComponent(parsed.username)
    : user || undefined;
  const password = parsed.password
    ? decodeURIComponent(parsed.password)
    : pass || undefined;
  if (!parsed.username && !parsed.password) return { url, username, password };
  parsed.username = '';
  parsed.password = '';
  return { url: parsed.toString(), username, password };
}
