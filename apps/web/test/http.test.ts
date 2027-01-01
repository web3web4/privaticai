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
import type { TashkeelSelection } from '@web3web4/privatic-core/types';
import { MAX_PROMPT } from '@web3web4/privatic-settings/limits';
import {
  applyCommand,
  badRequest,
  json,
  parseCaptionQuery,
  parseHistoryQuery,
  parseId,
  parseMode,
  readJson,
  serverError,
  validateCommand,
} from '../src/server/http.js';

const calls: string[] = [];
const session = {
  setMode: vi.fn(async (mode: string) => calls.push(`setMode:${mode}`)),
  describeNow: vi.fn(async (mode?: string) =>
    calls.push(`describeNow:${mode ?? '-'}`),
  ),
  setQuestion: vi.fn(async (q: string) => calls.push(`setQuestion:${q}`)),
  setLanguage: vi.fn(async (language: string) =>
    calls.push(`setLanguage:${language}`),
  ),
  setRunning: vi.fn(async (run: boolean) => calls.push(`setRunning:${run}`)),
  refreshHealth: vi.fn(async (force?: boolean) =>
    calls.push(`refreshHealth:${force}`),
  ),
  setSource: vi.fn(async (kind: string, device?: string) =>
    calls.push(`setSource:${kind}:${device ?? '-'}`),
  ),
  setIntervalSec: vi.fn(async (intervalSec: number) =>
    calls.push(`setIntervalSec:${intervalSec}`),
  ),
  setModel: vi.fn(async (model: string) => calls.push(`setModel:${model}`)),
  setTashkeelModel: vi.fn(async (model: string) =>
    calls.push(`setTashkeelModel:${model}`),
  ),
  setTashkeelSelection: vi.fn(async (selection: TashkeelSelection) =>
    calls.push(
      `setTashkeelSelection:${selection.engines.join(',')}:${selection.preferred}`,
    ),
  ),
  setTalkLanguageModel: vi.fn(async (model: string) =>
    calls.push(`setTalkLanguageModel:${model}`),
  ),
  setOllamaUrl: vi.fn(async (url: string, authorization?: string) =>
    calls.push(
      `setOllamaUrl:${url}:${authorization === undefined ? '-' : authorization}`,
    ),
  ),
  setHazardCheckEvery: vi.fn(async (every: number) =>
    calls.push(`setHazardCheckEvery:${every}`),
  ),
  setDedup: vi.fn(async (on: boolean) => calls.push(`setDedup:${on}`)),
  setRecord: vi.fn(async (on: boolean) => calls.push(`setRecord:${on}`)),
  clearRecord: vi.fn(async () => calls.push('clearRecord')),
  setTashkeel: vi.fn(async (on: boolean) => calls.push(`setTashkeel:${on}`)),
  setSpeak: vi.fn(async (on: boolean) => calls.push(`setSpeak:${on}`)),
  setHistoryLimit: vi.fn(async (rows: number) =>
    calls.push(`setHistoryLimit:${rows}`),
  ),
  startSession: vi.fn(async (start: { variety: string; channels: string[] }) =>
    calls.push(`startSession:${start.variety}:${start.channels.join('+')}`),
  ),
  stopSession: vi.fn(async () => calls.push('stopSession')),
  setSessionChannels: vi.fn(async (channels: string[]) =>
    calls.push(`setSessionChannels:${channels.join('+')}`),
  ),
  clearSessionCaptions: vi.fn(async () => calls.push('clearSessionCaptions')),
  setTranslatePrompt: vi.fn(async (text: string) =>
    calls.push(`setTranslatePrompt:${text}`),
  ),
  setRewritePrompt: vi.fn(async (text: string) =>
    calls.push(`setRewritePrompt:${text}`),
  ),
  resetSettings: vi.fn(async () => calls.push('resetSettings')),
  // Not a command: awaited before every one, so it must not appear in `calls`.
  ready: vi.fn(async () => undefined),
};

vi.mock('../src/server/session.js', () => ({ getSession: () => session }));

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
});

describe('json helpers', () => {
  it('marks every response uncacheable (a stale caption is worse than none)', async () => {
    const res = json({ a: 1 });
    expect(res.headers.get('content-type')).toBe(
      'application/json; charset=utf-8',
    );
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ a: 1 });
  });

  it('lets a caller override the status and headers', async () => {
    const res = json(
      { a: 1 },
      { status: 201, headers: { 'cache-control': 'max-age=5' } },
    );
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

    expect(await serverError('just a string').json()).toEqual({
      error: 'just a string',
    });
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
    const req = new Request('http://x/api/command', {
      method: 'POST',
      body: '{oops',
    });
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
    for (const value of [
      'teleport',
      '',
      undefined,
      null,
      7,
      { mode: 'guide' },
      ['guide'],
    ]) {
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
    expect(validateCommand({ type: 'describe', mode: 'nope' })).toMatch(
      /mode/i,
    );
  });

  it('accepts mode only with a valid mode, passing an optional question through', () => {
    expect(validateCommand({ type: 'mode', mode: 'social' })).toEqual({
      type: 'mode',
      mode: 'social',
      question: undefined,
    });
    expect(
      validateCommand({ type: 'mode', mode: 'ask', question: 'cup?' }),
    ).toEqual({
      type: 'mode',
      mode: 'ask',
      question: 'cup?',
    });
    expect(validateCommand({ type: 'mode' })).toMatch(/mode/i);
    expect(validateCommand({ type: 'mode', mode: 'dodge' })).toMatch(/mode/i);
  });

  it('requires a non-blank question', () => {
    expect(
      validateCommand({ type: 'question', question: 'where am i' }),
    ).toEqual({
      type: 'question',
      question: 'where am i',
    });
    expect(validateCommand({ type: 'question' })).toMatch(/question/i);
    expect(validateCommand({ type: 'question', question: '   ' })).toMatch(
      /question/i,
    );
    expect(validateCommand({ type: 'question', question: 5 })).toMatch(
      /question/i,
    );
  });

  it('requires a real boolean for run, so the string "false" cannot mean true', () => {
    expect(validateCommand({ type: 'run', run: false })).toEqual({
      type: 'run',
      run: false,
    });
    expect(validateCommand({ type: 'run', run: true })).toEqual({
      type: 'run',
      run: true,
    });
    expect(validateCommand({ type: 'run', run: 'false' })).toMatch(/run/i);
    expect(validateCommand({ type: 'run' })).toMatch(/run/i);
  });

  it('accepts only a supported language, naming the choices when it does not', () => {
    expect(validateCommand({ type: 'language', language: 'de' })).toEqual({
      type: 'language',
      language: 'de',
    });
    expect(validateCommand({ type: 'language', language: 'EN' })).toMatch(
      /language/i,
    );
    expect(validateCommand({ type: 'language', language: 'english' })).toMatch(
      /language/i,
    );
    expect(validateCommand({ type: 'language' })).toMatch(/language/i);
    expect(
      validateCommand({ type: 'language', language: 'de', extra: 1 }),
    ).toEqual({
      type: 'language',
      language: 'de',
    });
  });

  it('accepts a bare health re-check', () => {
    expect(validateCommand({ type: 'health' })).toEqual({ type: 'health' });
  });

  it('accepts a source switch, with the device only when it is not blank', () => {
    expect(
      validateCommand({ type: 'source', kind: 'webcam', device: ' 2 ' }),
    ).toEqual({
      type: 'source',
      kind: 'webcam',
      device: '2',
    });
    expect(validateCommand({ type: 'source', kind: 'demo' })).toEqual({
      type: 'source',
      kind: 'demo',
    });
    // A blank device means "pick one for me"; passing '' would open device "".
    expect(
      validateCommand({ type: 'source', kind: 'file', device: '   ' }),
    ).toEqual({
      type: 'source',
      kind: 'file',
    });
    expect(validateCommand({ type: 'source', kind: 'rtsp' })).toMatch(/kind/i);
    expect(validateCommand({ type: 'source' })).toMatch(/kind/i);
  });

  it('holds interval and hazard to the same bounds as the CLI', () => {
    expect(validateCommand({ type: 'interval', intervalSec: 0.2 })).toEqual({
      type: 'interval',
      intervalSec: 0.2,
    });
    expect(validateCommand({ type: 'interval', intervalSec: 0.1 })).toMatch(
      /intervalSec/i,
    );
    expect(validateCommand({ type: 'interval', intervalSec: 3601 })).toMatch(
      /intervalSec/i,
    );
    expect(validateCommand({ type: 'interval', intervalSec: '5' })).toMatch(
      /intervalSec/i,
    );
    expect(validateCommand({ type: 'hazard', every: 0 })).toEqual({
      type: 'hazard',
      every: 0,
    });
    expect(validateCommand({ type: 'hazard', every: 1.5 })).toMatch(/every/i);
    expect(validateCommand({ type: 'hazard', every: -1 })).toMatch(/every/i);
  });

  it('accepts an edited rule for either kind, and empty text too', () => {
    // Empty is a real request: it hands the rule back to the built-in one.
    expect(
      validateCommand({ type: 'prompt', kind: 'translate', text: 'Be brief.' }),
    ).toEqual({ type: 'prompt', kind: 'translate', text: 'Be brief.' });
    expect(
      validateCommand({ type: 'prompt', kind: 'rewrite', text: '' }),
    ).toEqual({ type: 'prompt', kind: 'rewrite', text: '' });
  });

  it('rejects a rule whose kind is unknown or whose text is too long', () => {
    expect(
      validateCommand({ type: 'prompt', kind: 'transcribe', text: 'x' }),
    ).toMatch(/kind/i);
    expect(validateCommand({ type: 'prompt', text: 'x' })).toMatch(/kind/i);
    expect(
      validateCommand({
        type: 'prompt',
        kind: 'translate',
        text: 'x'.repeat(MAX_PROMPT + 1),
      }),
    ).toMatch(/text/i);
    expect(
      validateCommand({ type: 'prompt', kind: 'translate', text: 5 }),
    ).toMatch(/text/i);
  });

  it('accepts the vision and record commands, and normalises what they carry', () => {
    expect(validateCommand({ type: 'model', model: ' gemma3:4b ' })).toEqual({
      type: 'model',
      model: 'gemma3:4b',
    });
    expect(validateCommand({ type: 'model', model: '  ' })).toMatch(/model/i);
    expect(
      validateCommand({ type: 'tashkeelModel', model: ' aya-expanse:8b ' }),
    ).toEqual({
      type: 'tashkeelModel',
      model: 'aya-expanse:8b',
    });
    expect(validateCommand({ type: 'tashkeelModel', model: '' })).toMatch(
      /model/i,
    );
    const selection = { engines: ['ichkil', 'llm'], preferred: 'llm' };
    expect(validateCommand({ type: 'tashkeelSelection', selection })).toEqual({
      type: 'tashkeelSelection',
      selection,
    });
    expect(
      validateCommand({
        type: 'tashkeelSelection',
        selection: { engines: ['ichkil'], preferred: 'llm' },
      }),
    ).toMatch(/preferred/i);
    expect(
      validateCommand({
        type: 'tashkeelSelection',
        selection: { engines: ['ichkil', 'ichkil'], preferred: 'ichkil' },
      }),
    ).toMatch(/unique/i);
    expect(validateCommand({ type: 'tashkeelSelection' })).toMatch(
      /selection/i,
    );
    // The conversation's language model is the one optional name: blank means
    // "the answer model names the language", so '' must survive validation.
    expect(
      validateCommand({ type: 'talkLanguageModel', model: ' aya:8b ' }),
    ).toEqual({ type: 'talkLanguageModel', model: 'aya:8b' });
    expect(validateCommand({ type: 'talkLanguageModel', model: '' })).toEqual({
      type: 'talkLanguageModel',
      model: '',
    });
    expect(
      validateCommand({ type: 'talkLanguageModel', model: '   ' }),
    ).toEqual({
      type: 'talkLanguageModel',
      model: '',
    });
    expect(
      validateCommand({ type: 'talkLanguageModel', model: 'x'.repeat(65) }),
    ).toMatch(/model/i);
    expect(validateCommand({ type: 'talkLanguageModel' })).toMatch(/model/i);
    // The trailing slash is stripped: the client appends /api/... itself.
    expect(
      validateCommand({ type: 'ollama', url: 'http://127.0.0.1:11434/' }),
    ).toEqual({
      type: 'ollama',
      url: 'http://127.0.0.1:11434',
    });
    expect(validateCommand({ type: 'ollama', url: '127.0.0.1:11434' })).toMatch(
      /url/i,
    );
    // The credential is optional. A payload that carries no `authorization`
    // field must not look like an instruction to drop the one in use, so the
    // key stays absent rather than becoming ''.
    expect(
      validateCommand({ type: 'ollama', url: 'http://a:1' }),
    ).not.toHaveProperty('authorization');
    expect(
      validateCommand({
        type: 'ollama',
        url: 'http://a:1',
        authorization: 'Bearer t',
      }),
    ).toEqual({ type: 'ollama', url: 'http://a:1', authorization: 'Bearer t' });
    expect(
      validateCommand({
        type: 'ollama',
        url: 'http://a:1',
        authorization: '  tok  ',
      }),
    ).toEqual({ type: 'ollama', url: 'http://a:1', authorization: 'tok' });
    // Empty after trimming is an explicit "forget it", not "keep it".
    expect(
      validateCommand({
        type: 'ollama',
        url: 'http://a:1',
        authorization: '   ',
      }),
    ).toEqual({
      type: 'ollama',
      url: 'http://a:1',
      authorization: '',
    });
    expect(
      validateCommand({ type: 'ollama', url: 'http://a:1', authorization: 42 }),
    ).toMatch(/url/i);
    expect(
      validateCommand({
        type: 'ollama',
        url: 'http://a:1',
        authorization: 'x'.repeat(4097),
      }),
    ).toMatch(/url/i);
    expect(validateCommand({ type: 'dedup', on: false })).toEqual({
      type: 'dedup',
      on: false,
    });
    expect(validateCommand({ type: 'dedup', on: 'false' })).toMatch(/on/i);
    expect(validateCommand({ type: 'record', on: true })).toEqual({
      type: 'record',
      on: true,
    });
    expect(validateCommand({ type: 'clearRecord' })).toEqual({
      type: 'clearRecord',
    });
  });

  it('validates the stored-setting commands', () => {
    expect(validateCommand({ type: 'tashkeel', on: false })).toEqual({
      type: 'tashkeel',
      on: false,
    });
    expect(validateCommand({ type: 'speak', on: true })).toEqual({
      type: 'speak',
      on: true,
    });
    expect(validateCommand({ type: 'tashkeel', on: 'false' })).toMatch(/on/i);
    expect(validateCommand({ type: 'speak', on: 1 })).toMatch(/on/i);
    expect(validateCommand({ type: 'historyLimit', rows: 500 })).toEqual({
      type: 'historyLimit',
      rows: 500,
    });
    // Same ceiling as PRIVATIC_HISTORY_LIMIT, so the page cannot accept a
    // number the record would later clamp.
    expect(validateCommand({ type: 'historyLimit', rows: 100_000 })).toEqual({
      type: 'historyLimit',
      rows: 100_000,
    });
    expect(validateCommand({ type: 'historyLimit', rows: 0 })).toMatch(/rows/i);
    expect(validateCommand({ type: 'historyLimit', rows: 100_001 })).toMatch(
      /rows/i,
    );
    expect(validateCommand({ type: 'historyLimit', rows: 1.5 })).toMatch(
      /rows/i,
    );
    expect(validateCommand({ type: 'resetSettings' })).toEqual({
      type: 'resetSettings',
    });
  });

  it('hands the endpoint credential to the session only when the command carries one', async () => {
    await applyCommand({ type: 'ollama', url: 'http://box:11434' });
    await applyCommand({
      type: 'ollama',
      url: 'http://box:11434',
      authorization: 'Bearer t',
    });
    await applyCommand({
      type: 'ollama',
      url: 'http://box:11434',
      authorization: '',
    });

    expect(calls).toEqual([
      'setOllamaUrl:http://box:11434:-',
      'setOllamaUrl:http://box:11434:Bearer t',
      'setOllamaUrl:http://box:11434:',
    ]);
  });

  it('validates the session commands by channel id', () => {
    expect(
      validateCommand({
        type: 'sessionStart',
        variety: 'ar-eg',
        channels: ['ar', 'ar-eg!'],
      }),
    ).toEqual({
      type: 'sessionStart',
      variety: 'ar-eg',
      channels: ['ar', 'ar-eg!'],
    });
    expect(
      validateCommand({ type: 'sessionChannels', channels: [' ar-eg! '] }),
    ).toEqual({ type: 'sessionChannels', channels: ['ar-eg!'] });
    expect(validateCommand({ type: 'sessionStop' })).toEqual({
      type: 'sessionStop',
    });
    expect(validateCommand({ type: 'sessionClear' })).toEqual({
      type: 'sessionClear',
    });
    // A variety the rewrite table does not know would start a session that
    // cannot standardise anything.
    expect(
      validateCommand({
        type: 'sessionStart',
        variety: 'ar-sa',
        channels: ['ar'],
      }),
    ).toMatch(/variety/i);
    expect(
      validateCommand({ type: 'sessionStart', variety: 'ar', channels: [] }),
    ).toMatch(/channel/i);
    expect(
      validateCommand({ type: 'sessionChannels', channels: ['en-slang'] }),
    ).toMatch(/channel/i);
    // One listener list per session, so it is capped rather than unbounded.
    const tooMany = [
      'en',
      'de',
      'tr',
      'ar',
      'ar-eg',
      'en!',
      'de!',
      'tr!',
      'ar!',
    ];
    expect(
      validateCommand({ type: 'sessionChannels', channels: tooMany }),
    ).toMatch(/channel/i);
    // A channel listed twice would show the listener the same caption twice.
    expect(
      validateCommand({ type: 'sessionChannels', channels: ['ar', 'ar'] }),
    ).toEqual({ type: 'sessionChannels', channels: ['ar'] });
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
    await applyCommand({ type: 'language', language: 'ar' });
    await applyCommand({ type: 'run', run: true });
    await applyCommand({ type: 'health' });

    expect(calls).toEqual([
      'describeNow:-',
      'describeNow:person',
      'setMode:social',
      'setQuestion:left or right?',
      'setLanguage:ar',
      'setRunning:true',
      'refreshHealth:true',
    ]);
  });

  it('routes the runtime commands to the session too', async () => {
    await applyCommand({ type: 'source', kind: 'webcam', device: '1' });
    await applyCommand({ type: 'source', kind: 'demo' });
    await applyCommand({ type: 'interval', intervalSec: 7 });
    await applyCommand({ type: 'model', model: 'gemma3:4b' });
    await applyCommand({ type: 'tashkeelModel', model: 'aya-expanse:8b' });
    await applyCommand({
      type: 'tashkeelSelection',
      selection: { engines: ['llm'], preferred: 'llm' },
    });
    await applyCommand({ type: 'talkLanguageModel', model: 'aya:8b' });
    await applyCommand({ type: 'ollama', url: 'http://localhost:11434' });
    await applyCommand({ type: 'hazard', every: 3 });
    await applyCommand({ type: 'dedup', on: false });
    await applyCommand({ type: 'record', on: true });
    await applyCommand({ type: 'clearRecord' });
    await applyCommand({ type: 'tashkeel', on: false });
    await applyCommand({ type: 'speak', on: true });
    await applyCommand({ type: 'historyLimit', rows: 500 });
    await applyCommand({ type: 'resetSettings' });

    expect(calls).toEqual([
      'setSource:webcam:1',
      'setSource:demo:-',
      'setIntervalSec:7',
      'setModel:gemma3:4b',
      'setTashkeelModel:aya-expanse:8b',
      'setTashkeelSelection:llm:llm',
      'setTalkLanguageModel:aya:8b',
      'setOllamaUrl:http://localhost:11434:-',
      'setHazardCheckEvery:3',
      'setDedup:false',
      'setRecord:true',
      'clearRecord',
      'setTashkeel:false',
      'setSpeak:true',
      'setHistoryLimit:500',
      'resetSettings',
    ]);
  });

  it('routes each edited rule to the session method that owns it', async () => {
    await applyCommand({
      type: 'prompt',
      kind: 'translate',
      text: 'Be brief.',
    });
    await applyCommand({ type: 'prompt', kind: 'rewrite', text: '' });

    expect(calls).toEqual([
      'setTranslatePrompt:Be brief.',
      'setRewritePrompt:',
    ]);
  });

  it('forces the health re-check: a browser asking means it wants fresh data', async () => {
    await applyCommand({ type: 'health' });
    expect(session.refreshHealth).toHaveBeenCalledWith(true);
  });

  it('routes the session commands to the session', async () => {
    await applyCommand({
      type: 'sessionStart',
      variety: 'ar-eg',
      channels: ['ar', 'ar-eg!'],
    });
    await applyCommand({ type: 'sessionChannels', channels: ['de'] });
    await applyCommand({ type: 'sessionStop' });
    await applyCommand({ type: 'sessionClear' });

    expect(calls).toEqual([
      'startSession:ar-eg:ar+ar-eg!',
      'setSessionChannels:de',
      'stopSession',
      'clearSessionCaptions',
    ]);
  });

  it('uses the one shared session, never a per-command engine', async () => {
    await applyCommand({ type: 'describe' });
    await applyCommand({ type: 'describe' });
    expect(session.describeNow).toHaveBeenCalledTimes(2);
  });
});

describe('parseHistoryQuery', () => {
  it('yields an empty query for a bare URL, so the store applies its own defaults', () => {
    expect(parseHistoryQuery(new URLSearchParams(''))).toEqual({ query: {} });
  });

  it('treats an empty filter as no filter, which is what a cleared select sends', () => {
    expect(
      parseHistoryQuery(new URLSearchParams('mode=&outcome=&limit=&before=')),
    ).toEqual({
      query: {},
    });
  });

  it('coerces the numbers a URLSearchParams always yields as strings', () => {
    const res = parseHistoryQuery(new URLSearchParams('limit=20&before=41'));
    expect(res).toEqual({ query: { limit: 20, before: 41 } });
  });

  it('accepts every mode and outcome the system can produce', () => {
    for (const mode of MODE_ORDER) {
      expect(parseHistoryQuery(new URLSearchParams(`mode=${mode}`))).toEqual({
        query: { mode },
      });
    }
    for (const outcome of [
      'description',
      'no-result',
      'empty',
      'deduped',
      'error',
    ]) {
      expect(
        parseHistoryQuery(new URLSearchParams(`outcome=${outcome}`)),
      ).toEqual({
        query: { outcome },
      });
    }
  });

  it('rejects a typo instead of answering with an empty list', () => {
    for (const q of [
      'mode=teleport',
      'outcome=failed',
      'outcome=Description',
    ]) {
      const res = parseHistoryQuery(new URLSearchParams(q));
      expect('error' in res).toBe(true);
    }
  });

  it('rejects limits and cursors that cannot be served', () => {
    for (const q of [
      'limit=0',
      'limit=501',
      'limit=-3',
      'limit=abc',
      'limit=1.5',
      'before=0',
      'before=x',
    ]) {
      const res = parseHistoryQuery(new URLSearchParams(q));
      expect('error' in res).toBe(true);
    }
  });

  it('names every fixable field in the error, since the URL is hand-editable', () => {
    const res = parseHistoryQuery(new URLSearchParams('limit=9999'));
    expect('error' in res && res.error).toMatch(/limit/);
    expect('error' in res && res.error).toMatch(/before/);
    expect('error' in res && res.error).toMatch(/outcome/);
  });
});

describe('parseCaptionQuery', () => {
  it('yields an empty query for a bare URL', () => {
    expect(parseCaptionQuery(new URLSearchParams(''))).toEqual({ query: {} });
  });

  it("renames `since` to the store's field and keeps the channel as sent", () => {
    expect(
      parseCaptionQuery(
        new URLSearchParams(
          'limit=40&offset=40&channel=ar-eg!&outcome=ok&since=1700000000000',
        ),
      ),
    ).toEqual({
      query: {
        limit: 40,
        offset: 40,
        channel: 'ar-eg!',
        outcome: 'ok',
        sinceMs: 1_700_000_000_000,
      },
    });
  });

  it('does not vet the channel against the variety table', () => {
    // A caption is filed under the id the session ran with; filtering by a
    // channel that no longer exists is an empty list, not a spelling error.
    expect(parseCaptionQuery(new URLSearchParams('channel=ar-sa'))).toEqual({
      query: { channel: 'ar-sa' },
    });
  });

  it('treats an empty channel as no filter, which is what a cleared select sends', () => {
    expect(parseCaptionQuery(new URLSearchParams('channel=&outcome='))).toEqual(
      {
        query: {},
      },
    );
  });

  it('rejects a page or an outcome that cannot be served', () => {
    for (const q of [
      'limit=0',
      'limit=501',
      'limit=abc',
      'offset=-1',
      'outcome=maybe',
      'since=-5',
    ]) {
      const res = parseCaptionQuery(new URLSearchParams(q));
      expect('error' in res).toBe(true);
    }
  });
});

describe('parseId', () => {
  it('reads a path segment as a positive integer', () => {
    expect(parseId('12')).toBe(12);
    expect(parseId('9007199254740991')).toBe(9007199254740991);
  });

  it('rejects anything that is not a row id, so the route answers 400 not 500', () => {
    for (const raw of [
      '0',
      '-1',
      'abc',
      '',
      '1.5',
      'NaN',
      '1e999',
      ' 2 ',
      '2x',
    ]) {
      expect(parseId(raw)).toBeNull();
    }
  });
});
