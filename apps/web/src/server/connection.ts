/**
 * The server half of the "which AI endpoint" decision.
 *
 * The default is the local configuration — `OLLAMA_URL` from the environment,
 * `http://127.0.0.1:11434` when that is unset. A visitor on another machine can
 * point the engine at a different Ollama, and that endpoint may sit behind a
 * proxy that requires a bearer token. The browser-side rules (storage, warnings)
 * live in `../shared/connection`; this module holds what needs core.
 */

import { addLogSecret } from '@web3web4/privatic-core';

/**
 * Register a token so the logger replaces it in every message and error.
 *
 * The vision client registers its own secret too. This exists for the paths that
 * print what the caller typed *before* a client exists — an unknown model, a
 * rejected address — where a forgotten call would print the key.
 */
export function protectToken(authorization: string | undefined): void {
  if (authorization) addLogSecret(authorization);
}
