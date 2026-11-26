/**
 * The HTTP contract of the web app: what a browser may send, and what the
 * server does with it.
 *
 * `applyCommand` reaches the session through `getSession()`, so that module is
 * mocked with a recording stand-in; everything else here is pure and needs no
 * stub at all.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MODE_ORDER } from '@web3web4/privatic-core';
import {
  applyCommand,
  badRequest,
  json,
  parseMode,
  readJson,
  serverError,
  validateCommand,
} from '../src/server/http.js';

const calls: string[] = [];
const session = {
  setMode: vi.fn(async (mode: string) => calls.push(`setMode:${mode}`)),
  describeNow: vi.fn(async (mode?: string) => calls.push(`describeNow:${mode ?? '-'}`)),
  setQuestion: vi.fn(async (q: string) => calls.push(`setQuestion:${q}`)),
  setRunning: vi.fn(async (run: boolean) => calls.push(`setRunning:${run}`)),
  refreshHealth: vi.fn(async (force?: boolean) => calls.push(`refreshHealth:${force}`)),
};

vi.mock('../src/server/session.js', () => ({ getSession: () => session }));

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
});

describe('json helpers', () => {
  it('marks every response uncacheable (a stale caption is worse than none)', async () => {
    const res = json({ a: 1 });
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ a: 1 });
  });

  it('lets a caller override the status and headers', async () => {
    const res = json({ a: 1 }, { status: 201, headers: { 'cache-control': 'max-age=5' } });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('max-age=5');
  });

  it('renders 400s and 500s as readable messages, never as a thrown value', async () => {
    const bad = badRequest('nope');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'nope' });

    const boom = serverError(new Error('ffmpeg missing'));
    expect(boom.status).toBe(500);
    expect(await boom.json()).toEqual({ error: 'ffmpeg missing' });

    expect(await serverError('just a string').json()).toEqual({ error: 'just a string' });
  });
});

describe('readJson', () => {
  it('returns the object body', async () => {
    const req = new Request('http://x/api/command', {
      method: 'POST',
      body: JSON.stringify({ type: 'describe' }),
    });
    expect(await readJson(req)).toEqual({ type: 'describe' });
  });

  it('returns null for malformed JSON instead of throwing', async () => {
    const req = new Request('http://x/api/command', { method: 'POST', body: '{oops' });
    expect(await readJson(req)).toBeNull();
  });

  it('returns null for arrays, scalars and empty bodies', async () => {
    for (const body of ['[1,2]', '"hi"', '7', 'null', '']) {
      const req = new Request('http://x/api/command', { method: 'POST', body });
      expect(await readJson(req)).toBeNull();
    }
  });
});

describe('parseMode', () => {
  it('accepts every mode the core exposes', () => {
    for (const mode of MODE_ORDER) expect(parseMode(mode)).toBe(mode);
  });

  it('rejects anything else with null, which the caller turns into a 400', () => {
    for (const value of ['teleport', '', undefined, null, 7, { mode: 'guide' }, ['guide']]) {
      expect(parseMode(value)).toBeNull();
    }
  });

  it('is exact: the API is machine-facing, so no case or space tolerance', () => {
    expect(parseMode('GUIDE')).toBeNull();
    expect(parseMode(' guide')).toBeNull();
  });
});

describe('validateCommand', () => {
  it('accepts describe with and without a one-shot mode', () => {
    expect(validateCommand({ type: 'describe' })).toEqual({ type: 'describe' });
    expect(validateCommand({ type: 'describe', mode: 'hazard' })).toEqual({
      type: 'describe',
      mode: 'hazard',
    });
  });

  it('rejects a bad one-shot mode instead of silently ignoring it', () => {
    expect(validateCommand({ type: 'describe', mode: 'nope' })).toMatch(/mode/i);
  });

  it('accepts mode only with a valid mode, passing an optional question through', () => {
    expect(validateCommand({ type: 'mode', mode: 'social' })).toEqual({
      type: 'mode',
      mode: 'social',
      question: undefined,
    });
    expect(validateCommand({ type: 'mode', mode: 'ask', question: 'cup?' })).toEqual({
      type: 'mode',
      mode: 'ask',
      question: 'cup?',
    });
    expect(validateCommand({ type: 'mode' })).toMatch(/mode/i);
    expect(validateCommand({ type: 'mode', mode: 'dodge' })).toMatch(/mode/i);
  });

  it('requires a non-blank question', () => {
    expect(validateCommand({ type: 'question', question: 'where am i' })).toEqual({
      type: 'question',
      question: 'where am i',
    });
    expect(validateCommand({ type: 'question' })).toMatch(/question/i);
    expect(validateCommand({ type: 'question', question: '   ' })).toMatch(/question/i);
    expect(validateCommand({ type: 'question', question: 5 })).toMatch(/question/i);
  });

  it('requires a real boolean for run, so the string "false" cannot mean true', () => {
    expect(validateCommand({ type: 'run', run: false })).toEqual({ type: 'run', run: false });
    expect(validateCommand({ type: 'run', run: true })).toEqual({ type: 'run', run: true });
    expect(validateCommand({ type: 'run', run: 'false' })).toMatch(/run/i);
    expect(validateCommand({ type: 'run' })).toMatch(/run/i);
  });

  it('accepts a bare health re-check', () => {
    expect(validateCommand({ type: 'health' })).toEqual({ type: 'health' });
  });

  it('rejects a missing or unknown type and says what was wrong', () => {
    expect(validateCommand(null)).toMatch(/type/);
    expect(validateCommand({})).toMatch(/type/);
    expect(validateCommand({ type: 3 })).toMatch(/type/);
    expect(validateCommand({ type: 'self-destruct' })).toMatch(/self-destruct/);
  });
});

describe('applyCommand', () => {
  it('routes each command to exactly one session method', async () => {
    await applyCommand({ type: 'describe' });
    await applyCommand({ type: 'describe', mode: 'person' });
    await applyCommand({ type: 'mode', mode: 'social', question: 'who' });
    await applyCommand({ type: 'question', question: 'left or right?' });
    await applyCommand({ type: 'run', run: true });
    await applyCommand({ type: 'health' });

    expect(calls).toEqual([
      'describeNow:-',
      'describeNow:person',
      'setMode:social',
      'setQuestion:left or right?',
      'setRunning:true',
      'refreshHealth:true',
    ]);
  });

  it('forces the health re-check: a browser asking means it wants fresh data', async () => {
    await applyCommand({ type: 'health' });
    expect(session.refreshHealth).toHaveBeenCalledWith(true);
  });

  it('uses the one shared session, never a per-command engine', async () => {
    await applyCommand({ type: 'describe' });
    await applyCommand({ type: 'describe' });
    expect(session.describeNow).toHaveBeenCalledTimes(2);
  });
});
