/**
 * The two routes a conversation is made of, as HTTP contracts.
 *
 * `/api/talk` is the one route that does not read a JSON body, so the guards that
 * `readJson()` normally provides — the origin rule, a ceiling on the size — are
 * written here and have to be tested here. What the response deliberately leaves
 * out matters as much: the two sentences ride on the SSE stream, so a page that
 * read them from this body would show every exchange twice.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationTurn } from '@web3web4/privatic-core/types';
import type { TalkResult } from '../src/server/session.js';

const session = vi.hoisted(() => ({
  ready: vi.fn(async () => {}),
  talkTurn: vi.fn(),
  listTurns: vi.fn(),
  historyPath: vi.fn(() => '/home/tester/.privatic/history.db'),
}));

vi.mock('@/server/session', () => ({ getSession: () => session }));

const { POST } = await import('@/app/api/talk/route');
const { GET } = await import('@/app/api/turns/route');

const HERE = 'http://localhost:3000';

function turn(over: Partial<ConversationTurn> = {}): ConversationTurn {
  return {
    seq: 4,
    saidAt: 1_700_000_000_000,
    speaker: 'me',
    text: 'أين الباب؟',
    translation: 'Where is the door?',
    heard: 'ar',
    answer: 'en',
    latencyMs: 940,
    steps: [],
    transcribeModel: 'gemma4:e4b',
    translateModel: 'gemma4:e4b',
    speak: true,
    outcome: 'ok',
    via: 'voice',
    ...over,
  };
}

/** A press of Talk: the browser's `FormData`, with a recording in it. */
function recording(bytes = new Uint8Array([1, 2, 3, 4])): Request {
  const form = new FormData();
  form.append('audio', new Blob([bytes], { type: 'audio/webm' }), 'take.webm');
  return new Request(`${HERE}/api/talk`, { method: 'POST', body: form });
}

function typed(text: string, origin?: string): Request {
  const form = new FormData();
  form.append('text', text);
  return new Request(`${HERE}/api/talk`, {
    method: 'POST',
    body: form,
    ...(origin ? { headers: { origin } } : {}),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  session.talkTurn.mockResolvedValue({
    state: 'turn',
    turn: turn(),
  } satisfies TalkResult);
});

describe('POST /api/talk', () => {
  it('answers a typed sentence and keeps only the outcome in the body', async () => {
    const res = await POST(typed('  Where is the door?  '));
    expect(res.status).toBe(200);
    // The sentences come from the `turn` event; this body must not carry them.
    await expect(res.json()).resolves.toEqual({ state: 'turn' });
    expect(session.talkTurn).toHaveBeenCalledWith({
      text: 'Where is the door?',
    });
  });

  it('hands a recording to the session as bytes', async () => {
    const res = await POST(recording());
    expect(res.status).toBe(200);
    const [sent] = session.talkTurn.mock.calls[0] as [
      { audio?: Buffer; text?: string },
    ];
    expect(Buffer.isBuffer(sent.audio)).toBe(true);
    expect([...(sent.audio ?? [])]).toEqual([1, 2, 3, 4]);
    expect(sent.text).toBeUndefined();
  });

  it('counts the silence and the upload of a recording as waits', async () => {
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array([1])]), 'take.webm');
    form.append('waitedMs', '700');
    await POST(new Request(`${HERE}/api/talk`, { method: 'POST', body: form }));
    const [sent] = session.talkTurn.mock.calls[0] as [
      { waits?: { step: string; ms: number }[] },
    ];
    expect(sent.waits?.map((w) => w.step)).toEqual(['end-of-speech', 'upload']);
    expect(sent.waits?.[0]?.ms).toBe(700);
  });

  it('refuses a wait that is not a number of milliseconds', async () => {
    const form = new FormData();
    form.append('text', 'Where is the door?');
    form.append('waitedMs', 'soon');
    const res = await POST(
      new Request(`${HERE}/api/talk`, { method: 'POST', body: form }),
    );
    expect(res.status).toBe(400);
    expect(session.talkTurn).not.toHaveBeenCalled();
  });

  it('refuses a request from another site before it reads the body', async () => {
    const res = await POST(
      typed('Where is the door?', 'http://elsewhere.example'),
    );
    expect(res.status).toBe(403);
    expect(session.talkTurn).not.toHaveBeenCalled();
  });

  it('accepts the page opened as localhost on a server bound to 127.0.0.1', async () => {
    const form = new FormData();
    form.append('text', 'Where is the door?');
    const res = await POST(
      new Request('http://127.0.0.1:3000/api/talk', {
        method: 'POST',
        body: form,
        headers: { origin: 'http://localhost:3000' },
      }),
    );
    expect(res.status).toBe(200);
    expect(session.talkTurn).toHaveBeenCalled();
  });

  it('says what a usable body looks like when there is nothing in it', async () => {
    const empty = new Request(`${HERE}/api/talk`, {
      method: 'POST',
      body: new FormData(),
    });
    const res = await POST(empty);
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('audio'),
    });
    expect(session.talkTurn).not.toHaveBeenCalled();
  });

  it('will not guess which of a recording and a typed sentence to answer', async () => {
    const form = new FormData();
    form.append(
      'audio',
      new Blob([new Uint8Array([1, 2])], { type: 'audio/webm' }),
    );
    form.append('text', 'Where is the door?');
    const res = await POST(
      new Request(`${HERE}/api/talk`, { method: 'POST', body: form }),
    );
    expect(res.status).toBe(400);
    expect(session.talkTurn).not.toHaveBeenCalled();
  });

  it('rejects a recording with no bytes in it', async () => {
    const res = await POST(recording(new Uint8Array()));
    expect(res.status).toBe(400);
  });

  it('rejects a file that is far too large to be a sentence', async () => {
    const res = await POST(recording(new Uint8Array(3 * 1024 * 1024)));
    expect(res.status).toBe(413);
    expect(session.talkTurn).not.toHaveBeenCalled();
  });

  it('refuses an oversized body on its declared length, before parsing it', async () => {
    // The header is a lie here on purpose: the point is that the body is never
    // read. formData() buffers everything it is given, so this is the only check
    // that stops a huge upload from being buffered first and refused second.
    const res = await POST(
      new Request(`${HERE}/api/talk`, {
        method: 'POST',
        body: 'small',
        headers: { 'content-length': String(8 * 1024 * 1024) },
      }),
    );
    expect(res.status).toBe(413);
    expect(session.talkTurn).not.toHaveBeenCalled();
  });

  it('does not read a malformed content-length as an enormous one', async () => {
    const form = new FormData();
    form.append('text', 'Where is the door?');
    const res = await POST(
      new Request(`${HERE}/api/talk`, {
        method: 'POST',
        body: form,
        headers: { 'content-length': 'unknown' },
      }),
    );
    expect(res.status).toBe(200);
  });

  it('answers a body that is not multipart at all with the same 400', async () => {
    const res = await POST(
      new Request(`${HERE}/api/talk`, {
        method: 'POST',
        body: 'where is the door',
      }),
    );
    expect(res.status).toBe(400);
  });

  it('cuts a typed sentence to one sentence rather than a document', async () => {
    await POST(typed('a'.repeat(5000)));
    const [sent] = session.talkTurn.mock.calls[0] as [{ text?: string }];
    expect(sent.text).toHaveLength(2000);
  });

  const statuses: [TalkResult['state'], number][] = [
    ['silent', 200],
    ['refused', 409],
    ['busy', 409],
    ['failed', 502],
  ];
  it.each(statuses)(
    'maps a %s turn onto the status a page can announce',
    async (state, code) => {
      session.talkTurn.mockResolvedValue(
        state === 'silent'
          ? ({ state } as TalkResult)
          : ({
              state,
              reason: 'the conversation is switched off on this page',
            } as TalkResult),
      );
      const res = await POST(typed('Where is the door?'));
      expect(res.status).toBe(code);
      const body = await res.json();
      expect(body.state).toBe(state);
      if (state === 'refused' || state === 'failed') {
        // The reason came from the session, in the words the page shows.
        expect(body.error).toMatch(/switched off/);
      }
      if (state === 'busy')
        expect(body.error).toMatch(/already being answered/);
      if (state === 'silent') expect(body.error).toBeUndefined();
    },
  );

  it('turns a throwing session into a readable 500', async () => {
    session.talkTurn.mockRejectedValue(new Error('ollama went away'));
    const res = await POST(typed('Where is the door?'));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({
      error: 'ollama went away',
    });
  });
});

describe('GET /api/turns', () => {
  const get = (query = '') =>
    GET(new Request(`${HERE}/api/turns${query}`)) as Promise<Response>;

  it('serves the page the session returned', async () => {
    session.listTurns.mockResolvedValue({ turns: [turn()], total: 1 });
    const res = await get('?limit=5&offset=5');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(session.listTurns).toHaveBeenCalledWith({ limit: 5, offset: 5 });
    // The page reads `turns`, so the key is part of the contract, not a detail.
    await expect(res.json()).resolves.toEqual({ turns: [turn()], total: 1 });
  });

  it('filters by outcome and by time', async () => {
    session.listTurns.mockResolvedValue({ turns: [], total: 0 });
    await get('?outcome=silent&since=1700000000000');
    expect(session.listTurns).toHaveBeenCalledWith({
      outcome: 'silent',
      sinceMs: 1_700_000_000_000,
    });
  });

  it('asks no questions when the query is empty', async () => {
    session.listTurns.mockResolvedValue({ turns: [], total: 0 });
    await get();
    expect(session.listTurns).toHaveBeenCalledWith({});
  });

  it('refuses a limit outside one page', async () => {
    const res = await get('?limit=5000');
    expect(res.status).toBe(400);
    expect(session.listTurns).not.toHaveBeenCalled();
  });

  it('refuses an outcome this build cannot have recorded', async () => {
    const res = await get('?outcome=nonsense');
    expect(res.status).toBe(400);
  });

  it('says nothing is kept, rather than that nobody spoke, when recording is off', async () => {
    session.listTurns.mockResolvedValue(null);
    const res = await get();
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('record'),
    });
  });
});
