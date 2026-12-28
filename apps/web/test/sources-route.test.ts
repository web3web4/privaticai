/**
 * `GET /api/sources` as an HTTP contract.
 *
 * The route only forwards the session's answer, so the test pins the parts a
 * browser depends on: the status code, `no-store`, and the fact that the body
 * is the session's object untouched — the Setup page preselects every
 * control from it, so a renamed field would silently reset the form.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourcesDto } from '../src/shared/protocol.js';

const session = vi.hoisted(() => ({ sources: vi.fn() }));

vi.mock('@/server/session', () => ({ getSession: () => session }));

const { GET } = await import('@/app/api/sources/route');

const sources: SourcesDto = {
  sourceKind: 'webcam',
  device: '1',
  devices: [{ index: 1, name: 'FaceTime HD Camera' }],
  devicesError: null,
  models: [
    { name: 'qwen3-vl:2b-instruct', vision: true, takes: ['vision', 'text'] },
    { name: 'aya-expanse:8b', vision: false, takes: ['text'] },
  ],
  modelsError: null,
  facts: [],
  loaded: [],
  intervalSec: 3,
  hazardCheckEvery: 4,
  dedup: true,
  recording: false,
  recordPath: '/home/tester/.privatic/history.db',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/sources', () => {
  it('serves what the machine offers alongside the live values', async () => {
    session.sources.mockResolvedValue(sources);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    await expect(res.json()).resolves.toEqual(sources);
  });

  it('passes the failure reasons through instead of answering with empty lists', async () => {
    session.sources.mockResolvedValue({
      ...sources,
      devices: [],
      devicesError: 'ffmpeg was not found. Install it or set FFMPEG_PATH.',
      models: [],
      modelsError: 'Ollama is not answering at http://127.0.0.1:11434.',
    });
    const body = await (await GET()).json();
    expect(body.devicesError).toMatch(/ffmpeg/);
    expect(body.modelsError).toMatch(/Ollama/);
  });

  it('turns a failing scan into a 500 the page can display', async () => {
    session.sources.mockRejectedValue(new Error('camera busy'));
    const res = await GET();
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: 'camera busy' });
  });
});
