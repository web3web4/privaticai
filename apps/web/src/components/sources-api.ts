/**
 * Reading what the settings page can offer.
 *
 * The option lists are probed on the server — capture devices by ffmpeg,
 * models by the Ollama API — so the browser never guesses at hardware it cannot
 * see. A failed probe arrives as a message, not an empty list, because "no
 * cameras" and "ffmpeg is missing" need different fixes.
 */
import type { SourcesDto } from '../shared/protocol';

export interface SourcesFetchResult {
  sources: SourcesDto | null;
  error: string | null;
}

export async function fetchSources(): Promise<SourcesFetchResult> {
  let res: Response;
  try {
    res = await fetch('/api/sources', {
      headers: { accept: 'application/json' },
    });
  } catch {
    return { sources: null, error: 'Could not reach the server.' };
  }
  const body = (await res.json().catch(() => null)) as
    (SourcesDto & { error?: string }) | null;
  if (!res.ok || !body || typeof body.sourceKind !== 'string') {
    return {
      sources: null,
      error: body?.error ?? `Could not read the settings (HTTP ${res.status}).`,
    };
  }
  return { sources: body, error: null };
}
