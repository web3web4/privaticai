/**
 * Reading the record from the browser.
 *
 * The URL rules and the failure sentences are the part worth pinning: a filter
 * that leaked into the query as an empty string would silently return an empty
 * list, and a 404 must keep the server's explanation because "recording is off"
 * and "nothing was seen" are different answers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildHistoryUrl,
  fetchHistoryDetail,
  fetchHistoryPage,
} from '../src/components/history-api.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const entry = {
  id: 7,
  capturedAt: 1000,
  spokenAt: 1200,
  source: 'demo/room',
  mode: 'guide',
  question: '',
  model: 'qwen3-vl:2b-instruct',
  language: 'en',
  outcome: 'description',
  text: 'A desk with a laptop.',
  error: '',
  latencyMs: 410,
  hasImage: true,
};

const requested: string[] = [];

beforeEach(() => {
  requested.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('buildHistoryUrl', () => {
  it('sends no query at all when nothing was chosen', () => {
    expect(buildHistoryUrl()).toBe('/api/history');
    expect(buildHistoryUrl({ mode: '', outcome: '', before: null })).toBe(
      '/api/history',
    );
  });

  it('keeps only the params that have a value', () => {
    expect(buildHistoryUrl({ limit: 8 })).toBe('/api/history?limit=8');
    expect(buildHistoryUrl({ mode: 'hazard', outcome: 'error' })).toBe(
      '/api/history?mode=hazard&outcome=error',
    );
    expect(buildHistoryUrl({ before: 41, limit: 20 })).toBe(
      '/api/history?limit=20&before=41',
    );
  });
});

describe('fetchHistoryPage', () => {
  it('returns the page and fills in the fields the list needs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        requested.push(url);
        return jsonResponse({
          entries: [entry],
          total: 3,
          path: '/tmp/h.db',
          next: 4,
        });
      }),
    );

    const { page, error } = await fetchHistoryPage({ limit: 8 });
    expect(error).toBeNull();
    expect(requested).toEqual(['/api/history?limit=8']);
    expect(page?.entries).toEqual([entry]);
    expect(page?.total).toBe(3);
    expect(page?.path).toBe('/tmp/h.db');
    expect(page?.next).toBe(4);
  });

  it('defaults the optional fields so a caller can page without null checks', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ entries: [entry] })),
    );
    const { page, error } = await fetchHistoryPage();
    expect(error).toBeNull();
    expect(page?.total).toBe(1);
    expect(page?.path).toBe('');
    expect(page?.next).toBeNull();
  });

  it('passes the server explanation through when recording is off', async () => {
    const message = 'Nothing is being recorded. Start with PRIVATIC_RECORD=1.';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: message }, 404)),
    );
    const { page, error } = await fetchHistoryPage();
    expect(page).toBeNull();
    expect(error).toBe(message);
  });

  it('says the server is unreachable when fetch itself fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );
    const { page, error } = await fetchHistoryPage();
    expect(page).toBeNull();
    expect(error).toBe('Could not reach the server.');
  });

  it('rejects a body without entries instead of rendering an empty list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ hello: 'world' })),
    );
    const { page, error } = await fetchHistoryPage();
    expect(page).toBeNull();
    expect(error).toMatch(/unreadable/);
  });

  it('falls back to a status sentence when an error body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>boom</html>', { status: 502 })),
    );
    const { error } = await fetchHistoryPage();
    expect(error).toBe('Could not read the record (HTTP 502).');
  });
});

describe('fetchHistoryDetail', () => {
  it('returns the row with its verbatim prompts', async () => {
    const detail = {
      ...entry,
      system: 'You are terse.',
      prompt: 'Describe the frame.',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        requested.push(url);
        return jsonResponse(detail);
      }),
    );
    const result = await fetchHistoryDetail(7);
    expect(requested).toEqual(['/api/history/7']);
    expect(result).toEqual(detail);
  });

  it('returns the error text for an unknown row', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ error: 'No stored analysis with id 9.' }, 404),
      ),
    );
    expect(await fetchHistoryDetail(9)).toBe('No stored analysis with id 9.');
  });

  it('treats an unreadable body as an error, never as an empty prompt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ id: 'seven' })),
    );
    expect(await fetchHistoryDetail(7)).toMatch(/Could not read record 7/);
  });
});
