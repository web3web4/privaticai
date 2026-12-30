/**
 * The two routes a continuous session is made of, as HTTP contracts.
 *
 * `/api/session/audio` is the only route called many times a second, so its
 * guards are the ones that matter most and the ones easiest to lose: a body
 * that is not PCM, a body that is too big, a session that stopped — each has to
 * be refused before the samples are buffered, and none of it is visible from a
 * call to the session method. `/api/captions` is read-only and has one rule of
 * its own: a page must be able to tell "nobody spoke" from "nothing was kept".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptionRecord } from '@web3web4/privatic-core/types';

const session = vi.hoisted(() => ({
  ready: vi.fn(async () => {}),
  pushSessionAudio: vi.fn(),
  listCaptions: vi.fn(),
  historyPath: vi.fn(() => '/home/tester/.privatic/history.db'),
}));

vi.mock('@/server/session', () => ({ getSession: () => session }));

const { POST } = await import('@/app/api/session/audio/route');
const { GET } = await import('@/app/api/captions/route');

const HERE = 'http://localhost:3000';

/** The one property the audio route reads off the session. */
let running = true;
Object.defineProperty(session, 'sessionRunning', {
  get: () => running,
  configurable: true,
});

function pcm(
  body: BodyInit | null,
  contentType = 'application/octet-stream',
  headers: Record<string, string> = {},
): Request {
  return new Request(`${HERE}/api/session/audio`, {
    method: 'POST',
    body,
    headers: { 'content-type': contentType, ...headers },
  });
}

function caption(over: Partial<CaptionRecord> = {}): CaptionRecord {
  return {
    seq: 3,
    segment: 2,
    saidAt: 1_700_000_000_000,
    channel: 'ar-eg!',
    variety: 'ar-eg',
    roomVariety: 'ar-eg',
    source: 'رايح السوق',
    text: 'ذاهب إلى السوق',
    rewritten: true,
    outcome: 'ok',
    latencyMs: 820,
    steps: [],
    sharedSteps: [],
    transcribeModel: 'gemma4:e4b',
    translateModel: 'gemma4:e4b',
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  running = true;
  session.pushSessionAudio.mockReturnValue(undefined);
});

describe('POST /api/session/audio', () => {
  it('takes the samples and answers with only how many bytes', async () => {
    const res = await POST(pcm(new Uint8Array([1, 2, 3, 4])));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ received: 4 });
    const [sent] = session.pushSessionAudio.mock.calls[0] as [Buffer];
    expect(Buffer.isBuffer(sent)).toBe(true);
    expect([...sent]).toEqual([1, 2, 3, 4]);
  });

  it('accepts the type that names linear PCM, which describes the same bytes', async () => {
    const res = await POST(pcm(new Uint8Array([1, 2]), 'audio/L16;rate=16000'));
    expect(res.status).toBe(200);
  });

  it('refuses a request from another site before reading the body', async () => {
    const res = await POST(
      new Request(`${HERE}/api/session/audio`, {
        method: 'POST',
        body: new Uint8Array([1, 2]),
        headers: {
          'content-type': 'application/octet-stream',
          origin: 'http://elsewhere.example',
        },
      }),
    );
    expect(res.status).toBe(403);
    expect(session.pushSessionAudio).not.toHaveBeenCalled();
  });

  it('names the format it wanted when the body is something else', async () => {
    const res = await POST(pcm('not audio', 'audio/webm'));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('PCM'),
    });
    expect(session.pushSessionAudio).not.toHaveBeenCalled();
  });

  it('refuses an empty body rather than treating it as silence', async () => {
    const res = await POST(pcm(new Uint8Array()));
    expect(res.status).toBe(400);
    expect(session.pushSessionAudio).not.toHaveBeenCalled();
  });

  it('refuses half a sample, which the bounder cannot place', async () => {
    const res = await POST(pcm(new Uint8Array([1, 2, 3])));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('sample'),
    });
  });

  it('refuses an oversized body on its declared length, before reading it', async () => {
    // The header is a lie on purpose: the point is that the body is never
    // buffered. A tab streaming samples must not be able to fill memory first
    // and be refused second.
    const res = await POST(
      pcm('small', 'application/octet-stream', {
        'content-length': String(8 * 1024 * 1024),
      }),
    );
    expect(res.status).toBe(413);
    expect(session.pushSessionAudio).not.toHaveBeenCalled();
  });

  it('catches an oversized body that declared nothing, from its real size', async () => {
    const res = await POST(pcm(new Uint8Array(40_000)));
    expect(res.status).toBe(413);
    expect(session.pushSessionAudio).not.toHaveBeenCalled();
  });

  it('does not read a malformed content-length as an enormous one', async () => {
    const res = await POST(
      pcm(new Uint8Array([1, 2]), 'application/octet-stream', {
        'content-length': 'unknown',
      }),
    );
    expect(res.status).toBe(200);
  });

  it('refuses samples with no session listening, without buffering them', async () => {
    running = false;
    const res = await POST(pcm(new Uint8Array(40_000)));
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('session'),
    });
    expect(session.pushSessionAudio).not.toHaveBeenCalled();
  });

  it('turns a throwing session into a readable 500', async () => {
    session.pushSessionAudio.mockImplementationOnce(() => {
      throw new Error('the bounder went away');
    });
    const res = await POST(pcm(new Uint8Array([1, 2])));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({
      error: 'the bounder went away',
    });
  });
});

describe('GET /api/captions', () => {
  const get = (query = '') =>
    GET(new Request(`${HERE}/api/captions${query}`)) as Promise<Response>;

  it('serves the page the session returned', async () => {
    const page = {
      captions: [caption()],
      total: 1,
      path: '/home/tester/.privatic/history.db',
      next: null,
    };
    session.listCaptions.mockResolvedValue(page);
    const res = await get('?limit=20&offset=20&channel=ar-eg!');
    expect(res.status).toBe(200);
    expect(session.listCaptions).toHaveBeenCalledWith({
      limit: 20,
      offset: 20,
      channel: 'ar-eg!',
    });
    await expect(res.json()).resolves.toEqual(page);
  });

  it('asks no questions when the query is empty', async () => {
    session.listCaptions.mockResolvedValue({
      captions: [],
      total: 0,
      path: '/x',
      next: null,
    });
    await get();
    expect(session.listCaptions).toHaveBeenCalledWith({});
  });

  it('refuses a page it cannot serve', async () => {
    const res = await get('?limit=5000');
    expect(res.status).toBe(400);
    expect(session.listCaptions).not.toHaveBeenCalled();
  });

  it('says nothing is kept, rather than that nobody spoke, when recording is off', async () => {
    session.listCaptions.mockResolvedValue(null);
    const res = await get();
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('record'),
    });
  });

  it('names the file a person would look in', async () => {
    session.listCaptions.mockResolvedValue(null);
    const res = await get();
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('/home/tester/.privatic/history.db'),
    });
  });
});
