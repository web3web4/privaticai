/**
 * Reading the record from the browser.
 *
 * The URL builder is kept apart from the fetch so the query rules — skip empty
 * filters, carry the cursor forward — are testable without a network.
 */
import type { HistoryDetailDto, HistoryPageDto } from '../shared/protocol';

export interface HistoryRequest {
  limit?: number;
  /** Id to page from: return rows older than this one. */
  before?: number | null;
  mode?: string;
  outcome?: string;
}

/** `/api/history?...` with only the params that were actually chosen. */
export function buildHistoryUrl(request: HistoryRequest = {}): string {
  const params = new URLSearchParams();
  if (request.limit) params.set('limit', String(request.limit));
  if (request.before) params.set('before', String(request.before));
  if (request.mode) params.set('mode', request.mode);
  if (request.outcome) params.set('outcome', request.outcome);
  const query = params.toString();
  return query ? `/api/history?${query}` : '/api/history';
}

export interface HistoryFetchResult {
  page: HistoryPageDto | null;
  /** Ready to show; null on success. */
  error: string | null;
}

/**
 * One page of the record.
 *
 * A 404 means recording is off, which is a different sentence from "no rows",
 * so the server's explanation is passed through rather than replaced.
 */
export async function fetchHistoryPage(
  request: HistoryRequest = {},
): Promise<HistoryFetchResult> {
  let res: Response;
  try {
    res = await fetch(buildHistoryUrl(request), {
      headers: { accept: 'application/json' },
    });
  } catch {
    return { page: null, error: 'Could not reach the server.' };
  }
  const body = (await res.json().catch(() => null)) as
    (Partial<HistoryPageDto> & { error?: string }) | null;
  if (!res.ok) {
    return {
      page: null,
      error: body?.error ?? `Could not read the record (HTTP ${res.status}).`,
    };
  }
  if (!body || !Array.isArray(body.entries)) {
    return {
      page: null,
      error: 'The server sent an unreadable page of records.',
    };
  }
  return {
    page: {
      entries: body.entries,
      total: body.total ?? body.entries.length,
      path: body.path ?? '',
      next: body.next ?? null,
    },
    error: null,
  };
}

/**
 * One row with the verbatim prompts.
 *
 * The list deliberately omits the prompt text — it is the heaviest column and
 * only needed for the row being inspected, so it arrives on demand.
 */
export async function fetchHistoryDetail(
  id: number,
): Promise<HistoryDetailDto | string> {
  let res: Response;
  try {
    res = await fetch(`/api/history/${id}`, {
      headers: { accept: 'application/json' },
    });
  } catch {
    return 'Could not reach the server.';
  }
  const body = (await res.json().catch(() => null)) as
    (HistoryDetailDto & { error?: string }) | null;
  if (!res.ok || !body || typeof body.id !== 'number') {
    return body?.error ?? `Could not read record ${id} (HTTP ${res.status}).`;
  }
  return body;
}
