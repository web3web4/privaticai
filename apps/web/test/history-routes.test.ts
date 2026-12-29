/**
 * The three read-only history endpoints, tested as HTTP contracts.
 *
 * The session is replaced by a stand-in because these routes only translate a
 * request into a session call and a status code. What matters here is the
 * status code and the body a person sees, so both are asserted verbatim.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  HistoryDetailDto,
  HistoryEntryDto,
  HistoryPageDto,
} from '../src/shared/protocol.js';

const store = vi.hoisted(() => ({
  historyList: vi.fn(),
  historyDetail: vi.fn(),
  historyImage: vi.fn(),
  historyPath: vi.fn(() => '/home/tester/.privatic/history.db'),
  ready: vi.fn(async () => undefined),
}));

vi.mock('@/server/session', () => ({ getSession: () => store }));

const listRoute = await import('@/app/api/history/route');
const detailRoute = await import('@/app/api/history/[id]/route');
const imageRoute = await import('@/app/api/history/[id]/image/route');
const listGET = listRoute.GET;
const detailGET = detailRoute.GET;
const imageGET = imageRoute.GET;

const entry: HistoryEntryDto = {
  id: 7,
  capturedAt: 1700000000000,
  spokenAt: 1700000001000,
  source: 'demo:kitchen',
  mode: 'guide',
  question: '',
  model: 'qwen3-vl:2b-instruct',
  language: 'en',
  outcome: 'description',
  text: 'A wooden desk with a laptop.',
  error: '',
  latencyMs: 900,
  hasImage: true,
};

const page: HistoryPageDto = {
  entries: [entry],
  total: 1,
  path: '/home/tester/.privatic/history.db',
  next: null,
};

const detail: HistoryDetailDto = {
  ...entry,
  system: 'You are a guide for a blind person.',
  prompt: 'Describe what is directly in front of the camera.',
  steps: [],
};

function request(url: string): Request {
  return new Request(`http://localhost:3000${url}`);
}

function withId(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  store.historyPath.mockReturnValue('/home/tester/.privatic/history.db');
});

describe('GET /api/history', () => {
  it('serves a page of the record', async () => {
    store.historyList.mockResolvedValue(page);
    const res = await listGET(request('/api/history?limit=20&mode=guide'));
    expect(res.status).toBe(200);
    expect(store.historyList).toHaveBeenCalledWith({
      limit: 20,
      mode: 'guide',
    });
    await expect(res.json()).resolves.toEqual(page);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('passes the cursor through', async () => {
    store.historyList.mockResolvedValue({ ...page, entries: [] });
    const res = await listGET(request('/api/history?before=41&outcome=error'));
    expect(res.status).toBe(200);
    expect(store.historyList).toHaveBeenCalledWith({
      before: 41,
      outcome: 'error',
    });
  });

  it('explains that nothing is being recorded instead of answering with an empty list', async () => {
    store.historyList.mockResolvedValue(null);
    const res = await listGET(request('/api/history'));
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({
      error:
        'Nothing is being recorded. Turn recording on under Record to keep a record at /home/tester/.privatic/history.db.',
    });
  });

  it('rejects a limit above the ceiling', async () => {
    const res = await listGET(request('/api/history?limit=5000'));
    expect(res.status).toBe(400);
    expect(store.historyList).not.toHaveBeenCalled();
  });

  it('rejects an outcome the record can never contain', async () => {
    const res = await listGET(request('/api/history?outcome=nonsense'));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error:
        '"limit" must be 1-500, "before" a positive id, "mode" one of the assist modes, "outcome" one of: description, no-result, empty, deduped, error.',
    });
  });

  it('turns a failing read into a 500 the browser can display', async () => {
    store.historyList.mockRejectedValue(
      new Error('database disk image is malformed'),
    );
    const res = await listGET(request('/api/history'));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'database disk image is malformed',
    });
  });
});

describe('GET /api/history/<id>', () => {
  it('serves one record with the exact prompt', async () => {
    store.historyDetail.mockResolvedValue(detail);
    const res = await detailGET(request('/api/history/7'), withId('7'));
    expect(res.status).toBe(200);
    expect(store.historyDetail).toHaveBeenCalledWith(7);
    await expect(res.json()).resolves.toEqual(detail);
  });

  it('names the missing id when the row is gone', async () => {
    store.historyDetail.mockResolvedValue(null);
    const res = await detailGET(request('/api/history/99'), withId('99'));
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({
      error: 'No stored analysis with id 99.',
    });
  });

  it('rejects an id that is not a positive integer', async () => {
    for (const id of ['abc', '0', '-3', '1.5', ' 2 ']) {
      const res = await detailGET(
        request(`/api/history/${encodeURIComponent(id)}`),
        withId(id),
      );
      expect(res.status, id).toBe(400);
    }
    expect(store.historyDetail).not.toHaveBeenCalled();
  });

  it('turns a failing read into a 500', async () => {
    store.historyDetail.mockRejectedValue(new Error('no such table: records'));
    const res = await detailGET(request('/api/history/7'), withId('7'));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'no such table: records',
    });
  });
});

describe('GET /api/history/<id>/image', () => {
  it('serves the picture and says it never changes', async () => {
    store.historyImage.mockResolvedValue({
      body: Buffer.from('webp-bytes'),
      mime: 'image/webp',
    });
    const res = await imageGET(request('/api/history/7/image'), withId('7'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe(
      'private, max-age=31536000, immutable',
    );
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(
      new Uint8Array(Buffer.from('webp-bytes')),
    );
  });

  it('answers 204 for a row without a picture, which leaves an <img> empty', async () => {
    store.historyImage.mockResolvedValue(null);
    const res = await imageGET(request('/api/history/7/image'), withId('7'));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });

  it('answers 204 when the file cannot be read, rather than a broken image', async () => {
    store.historyImage.mockRejectedValue(new Error('disk read failed'));
    const res = await imageGET(request('/api/history/7/image'), withId('7'));
    expect(res.status).toBe(204);
  });

  it('rejects an id that is not a positive integer', async () => {
    const res = await imageGET(request('/api/history/x/image'), withId('x'));
    expect(res.status).toBe(400);
    expect(store.historyImage).not.toHaveBeenCalled();
  });
});
