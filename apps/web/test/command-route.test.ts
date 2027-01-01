/**
 * `POST /api/command` as an HTTP contract, not as a call to `applyCommand`.
 *
 * The two guards that live in the route rather than in the command table are the
 * reason this file exists: the origin rule, which is what stops another site a
 * user happens to have open from driving this machine, and the status a refusal
 * gets. Both are only visible by calling the handler, and both fail silently — a
 * missing guard still answers correctly to the page's own requests.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  ready: vi.fn(async () => {}),
  setMode: vi.fn(async () => {}),
  describeNow: vi.fn(async () => {}),
  setQuestion: vi.fn(async () => {}),
  setLanguage: vi.fn(async () => {}),
  setRunning: vi.fn(async () => {}),
  refreshHealth: vi.fn(async () => {}),
  setSource: vi.fn(async () => {}),
  setIntervalSec: vi.fn(async () => {}),
  setModel: vi.fn(async () => {}),
  setTashkeelModel: vi.fn(async () => {}),
  setTashkeelSelection: vi.fn(async () => {}),
  setOllamaUrl: vi.fn(async () => {}),
  setHazardCheckEvery: vi.fn(async () => {}),
  setDedup: vi.fn(async () => {}),
  setRecord: vi.fn(async () => {}),
  setTashkeel: vi.fn(async () => {}),
  setSpeak: vi.fn(async () => {}),
  setHistoryLimit: vi.fn(async () => {}),
  clearRecord: vi.fn(async () => {}),
  setTalk: vi.fn(async () => {}),
  setTalkPair: vi.fn(async () => {}),
  setTalkModels: vi.fn(async () => {}),
  setTalkSpeakTheirs: vi.fn(async () => {}),
  clearTurns: vi.fn(async () => {}),
  startSession: vi.fn(async () => {}),
  stopSession: vi.fn(async () => {}),
  setSessionChannels: vi.fn(async () => {}),
  clearSessionCaptions: vi.fn(async () => {}),
  resetSettings: vi.fn(async () => {}),
}));

vi.mock('@/server/session', () => ({ getSession: () => session }));

const { POST } = await import('@/app/api/command/route');
const { RefusedError } = await import('@/server/errors');
const { sameOrigin } = await import('@/server/http');

const HERE = 'http://localhost:3000';

function command(
  body: unknown,
  origin?: string,
  url = `${HERE}/api/command`,
): Request {
  return new Request(url, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      ...(origin ? { origin } : {}),
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/command', () => {
  it('runs a command from the page and confirms it', async () => {
    const res = await POST(command({ type: 'mode', mode: 'hazard' }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(session.setMode).toHaveBeenCalledWith('hazard', undefined);
  });

  it('accepts a client that sends no Origin at all — the CLI and local probes', async () => {
    const res = await POST(command({ type: 'run', run: false }));
    expect(res.status).toBe(200);
    expect(session.setRunning).toHaveBeenCalledWith(false);
  });

  it('refuses a command from another site before it reaches the session', async () => {
    const res = await POST(
      command({ type: 'clearRecord' }, 'http://elsewhere.example'),
    );
    expect(res.status).toBe(403);
    expect(session.ready).not.toHaveBeenCalled();
    expect(session.clearRecord).not.toHaveBeenCalled();
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('page'),
    });
  });

  it('refuses a sandboxed or opaque origin, which is never this page', async () => {
    const res = await POST(command({ type: 'clearRecord' }, 'null'));
    expect(res.status).toBe(403);
    expect(session.clearRecord).not.toHaveBeenCalled();
  });

  it('accepts the page however the loopback was spelled', () => {
    // The server answers 127.0.0.1; Next builds the request URL from that bind,
    // while a page opened as http://localhost:3000 sends that as its Origin.
    expect(
      sameOrigin(
        command(
          {},
          'http://localhost:3000',
          'http://127.0.0.1:3000/api/command',
        ),
      ),
    ).toBe(true);
    expect(
      sameOrigin(
        command(
          {},
          'http://127.0.0.1:3000',
          'http://localhost:3000/api/command',
        ),
      ),
    ).toBe(true);
    expect(
      sameOrigin(
        command({}, 'http://[::1]:3000', 'http://localhost:3000/api/command'),
      ),
    ).toBe(true);
    expect(
      sameOrigin(
        command(
          {},
          'http://privatic.local:3000',
          'http://127.0.0.1:3000/api/command',
        ),
      ),
    ).toBe(false);
    expect(
      sameOrigin(
        command(
          {},
          'http://localhost:3001',
          'http://127.0.0.1:3000/api/command',
        ),
      ),
    ).toBe(false);
  });

  it('rejects a body that is not a command with a 400 and its reason', async () => {
    const res = await POST(command({ type: 'mode', mode: 'dodge' }));
    expect(res.status).toBe(400);
    expect(session.setMode).not.toHaveBeenCalled();
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('mode'),
    });
  });

  it('answers a refusal with 409, not with a 500 that blames the server', async () => {
    session.clearTurns.mockRejectedValueOnce(
      new RefusedError('recording is off, so there is nothing to erase'),
    );
    const res = await POST(command({ type: 'clearTurns' }));
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: 'recording is off, so there is nothing to erase',
    });
  });

  it('answers a session that cannot start with 409 and the reason', async () => {
    // The presenter pressed Start with a model that is not installed; the page
    // has to be able to say which one, and 500 would blame this server.
    session.startSession.mockRejectedValueOnce(
      new RefusedError('the model gemma4:e4b is not installed'),
    );
    const res = await POST(
      command({ type: 'sessionStart', variety: 'ar-eg', channels: ['ar'] }),
    );
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: 'the model gemma4:e4b is not installed',
    });
  });

  it('still answers 500 for a failure that really is one', async () => {
    session.setModel.mockRejectedValueOnce(
      new Error('ollama refused the model list'),
    );
    const res = await POST(
      command({ type: 'model', model: 'qwen3-vl:2b-instruct' }),
    );
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'ollama refused the model list',
    });
  });
});
