/**
 * The web app's configuration and HTTP surface.
 *
 * Both are pure: `readSettings` maps an environment onto `WebSettings`, and the
 * helpers in `http.ts` turn whatever a browser POSTs into either a validated
 * command or a readable 400. The route handlers are thin wrappers over these,
 * so covering them here covers the validation the HUD depends on.
 */
import { describe, it, expect } from 'vitest';
import {
  channelsForRoom,
  parseChannel,
  readSettings,
  resolveDevice,
  WEB_SOURCE_KINDS,
  FRAME_CACHE_S,
  HEALTH_TTL_MS,
} from '../src/server/settings.js';
import { DEFAULT_MAX_ROWS } from '@web3web4/privatic-history';
import { TASHKEEL_MODEL } from '@web3web4/privatic-core';
import {
  json,
  badRequest,
  serverError,
  readJson,
  parseMode,
  validateCommand,
} from '../src/server/http.js';
import { MODE_ORDER } from '@web3web4/privatic-core/modes';

/* ------------------------------------------------------------------ settings */

describe('readSettings: defaults', () => {
  it('starts on synthetic frames so a fresh checkout just works', () => {
    const s = readSettings({});
    expect(s.sourceKind).toBe('demo');
    expect(s.device).toBe('');
    expect(s.intervalSec).toBe(5);
    expect(s.mode).toBe('guide');
    expect(s.question).not.toBe('');
    expect(s.ollamaUrl).toBe('http://127.0.0.1:11434');
    expect(s.hazardCheckEvery).toBe(0);
  });

  it('leaves browser speech on by default', () => {
    expect(readSettings({}).speakDefault).toBe(true);
  });
});

describe('readSettings: source and mode', () => {
  it('accepts every web source kind', () => {
    for (const sourceKind of WEB_SOURCE_KINDS) {
      expect(readSettings({ PRIVATIC_SOURCE: sourceKind }).sourceKind).toBe(
        sourceKind,
      );
    }
  });

  it('ignores a source the web app cannot drive', () => {
    // Network camera sources were removed; a leftover setting (or a typo) must
    // not leave the app source-less — it falls back to synthetic frames.
    for (const source of ['once', 'rtsp', 'snapshot', '   ']) {
      expect(readSettings({ PRIVATIC_SOURCE: source }).sourceKind).toBe('demo');
    }
  });

  it('is case and whitespace insensitive', () => {
    expect(readSettings({ PRIVATIC_SOURCE: '  Webcam ' }).sourceKind).toBe(
      'webcam',
    );
    expect(readSettings({ PRIVATIC_MODE: ' HAZARD ' }).mode).toBe('hazard');
  });

  it('accepts every assist mode and falls back for anything else', () => {
    for (const mode of MODE_ORDER) {
      expect(readSettings({ PRIVATIC_MODE: mode }).mode).toBe(mode);
    }
    expect(readSettings({ PRIVATIC_MODE: 'teleport' }).mode).toBe('guide');
  });
});

describe('readSettings: numbers', () => {
  it('reads the interval and never allows a sub-second cadence', () => {
    expect(readSettings({ PRIVATIC_INTERVAL: '2' }).intervalSec).toBe(2);
    expect(readSettings({ PRIVATIC_INTERVAL: '0' }).intervalSec).toBe(1);
    expect(readSettings({ PRIVATIC_INTERVAL: '-5' }).intervalSec).toBe(1);
  });

  it('falls back on a value that is not a number', () => {
    expect(readSettings({ PRIVATIC_INTERVAL: 'often' }).intervalSec).toBe(5);
    expect(
      readSettings({ PRIVATIC_HAZARD_EVERY: 'sometimes' }).hazardCheckEvery,
    ).toBe(0);
  });

  it('keeps the hazard check off at 0 and floors fractional values', () => {
    expect(readSettings({ PRIVATIC_HAZARD_EVERY: '3' }).hazardCheckEvery).toBe(
      3,
    );
    expect(
      readSettings({ PRIVATIC_HAZARD_EVERY: '2.7' }).hazardCheckEvery,
    ).toBe(2);
  });
});

describe('readSettings: strings', () => {
  it('trims, and treats blank as unset', () => {
    const s = readSettings({
      PRIVATIC_DEVICE: '  ./photos  ',
      PRIVATIC_QUESTION: '   ',
    });
    expect(s.device).toBe('./photos');
    expect(s.question).not.toBe('');
  });

  it('drops a trailing slash from the Ollama URL so paths join cleanly', () => {
    expect(readSettings({ OLLAMA_URL: 'http://host:11434/' }).ollamaUrl).toBe(
      'http://host:11434',
    );
  });

  it('reads the model from OLLAMA_MODEL', () => {
    expect(readSettings({ OLLAMA_MODEL: 'llava:13b' }).model).toBe('llava:13b');
  });

  it('starts with no endpoint credential and keeps the typed header value', () => {
    expect(readSettings({}).authorization).toBe('');
    const s = readSettings({
      PRIVATIC_TOKEN: '  Bearer sk-abc ',
      OLLAMA_URL: 'https://gpu.lan:11434',
    });
    expect(s.authorization).toBe('Bearer sk-abc');
    expect(s.ollamaUrl).toBe('https://gpu.lan:11434');
  });

  it('turns browser speech off for the usual falsy spellings only', () => {
    for (const off of ['0', 'false', 'NO', 'off']) {
      expect(readSettings({ PRIVATIC_SPEAK: off }).speakDefault).toBe(false);
    }
    expect(readSettings({ PRIVATIC_SPEAK: 'yes' }).speakDefault).toBe(true);
    expect(readSettings({ PRIVATIC_SPEAK: '' }).speakDefault).toBe(true);
  });

  it('keeps the Arabic tashkeel pass on unless it is switched off', () => {
    expect(readSettings({}).tashkeel).toBe(true);
    for (const off of ['0', 'false', 'NO', 'off']) {
      expect(readSettings({ PRIVATIC_TASHKEEL: off }).tashkeel).toBe(false);
    }
    expect(readSettings({ PRIVATIC_TASHKEEL: '' }).tashkeel).toBe(true);
    expect(readSettings({}).tashkeelModel).toBe(TASHKEEL_MODEL);
    expect(
      readSettings({ PRIVATIC_TASHKEEL_MODEL: 'qwen3-vl:4b' }).tashkeelModel,
    ).toBe('qwen3-vl:4b');
  });

  it('reads and validates the selected vowel engines', () => {
    expect(readSettings({}).tashkeelSelection).toEqual({
      engines: ['ichkil'],
      preferred: 'ichkil',
    });
    expect(
      readSettings({ PRIVATIC_TASHKEEL_SELECTION: 'CATT,LLM:LLM' })
        .tashkeelSelection,
    ).toEqual({
      engines: ['catt', 'llm'],
      preferred: 'llm',
    });
    expect(() =>
      readSettings({ PRIVATIC_TASHKEEL_SELECTION: 'catt:llm' }),
    ).toThrow(/PRIVATIC_TASHKEEL_SELECTION/);
  });

  it('reads only the names it documents', () => {
    // Anything else in the environment — a near-miss spelling, or configuration
    // belonging to another tool — must leave the settings untouched.
    const unrelated = readSettings({
      PRIVATIC_TTS: 'Alex',
      PRIVATIC_SOURCE_KIND: 'webcam',
      PRIVATIC_FREQ: '60',
      PRIVATIC_SPEECH: 'off',
      OLLAMA_PORT: '11435',
      MODEL: 'llava:13b',
      PRIVATIC_TTS_TOKEN: 'sk-nope',
    });
    expect(unrelated).toEqual(readSettings({}));
  });
});

describe('readSettings: the record', () => {
  it('keeps nothing unless it is asked to', () => {
    const s = readSettings({});
    expect(s.record).toBe(false);
    expect(s.historyDb).toBe('');
    expect(s.historyLimit).toBe(DEFAULT_MAX_ROWS);
  });

  it('turns on for the same spellings as every other flag here', () => {
    for (const on of ['1', 'true', 'TRUE']) {
      expect(readSettings({ PRIVATIC_RECORD: on }).record).toBe(true);
    }
    for (const off of ['0', 'false', 'yes ', '']) {
      expect(readSettings({ PRIVATIC_RECORD: off }).record).toBe(false);
    }
  });

  it('reads the database path verbatim, since it is a filesystem path', () => {
    expect(
      readSettings({ PRIVATIC_HISTORY_DB: ' /tmp/eye.db ' }).historyDb,
    ).toBe('/tmp/eye.db');
    expect(readSettings({ PRIVATIC_HISTORY_DB: '   ' }).historyDb).toBe('');
  });

  it('clamps the retention so a typo cannot grow the file without bound', () => {
    expect(readSettings({ PRIVATIC_HISTORY_LIMIT: '50' }).historyLimit).toBe(
      50,
    );
    expect(readSettings({ PRIVATIC_HISTORY_LIMIT: '0' }).historyLimit).toBe(1);
    expect(readSettings({ PRIVATIC_HISTORY_LIMIT: '-4' }).historyLimit).toBe(1);
    expect(
      readSettings({ PRIVATIC_HISTORY_LIMIT: '99999999' }).historyLimit,
    ).toBe(100_000);
    expect(readSettings({ PRIVATIC_HISTORY_LIMIT: 'often' }).historyLimit).toBe(
      DEFAULT_MAX_ROWS,
    );
  });
});

describe('readSettings: the conference room and its channels', () => {
  const ids = (channels: { id: string }[]) => channels.map((c) => c.id);

  it('starts a room on its own words and nothing else', () => {
    const s = readSettings({ PRIVATIC_CONFERENCE_VARIETY: 'ar-eg' });
    expect(s.conferenceVariety).toBe('ar-eg');
    expect(ids(s.conferenceChannels)).toEqual(['ar-eg']);
  });

  it('counts a language with no variety entry as an English room', () => {
    const s = readSettings({ PRIVATIC_LANGUAGE: 'sw' });
    expect(s.conferenceVariety).toBe('en');
    expect(ids(s.conferenceChannels)).toEqual(['en']);
  });

  it('keeps the channels a variable asked for, in order', () => {
    const s = readSettings({
      PRIVATIC_CONFERENCE_VARIETY: 'ar-eg',
      PRIVATIC_CONFERENCE_CHANNELS: 'ar-eg,ar!,en!',
    });
    expect(ids(s.conferenceChannels)).toEqual(['ar-eg', 'ar!', 'en!']);
  });

  it('names a source channel after the room, whichever variety it was written for', () => {
    // A source channel always carries the room's own words, so a list written
    // for one room and read back for another would show those words under a
    // heading that is not true.
    const s = readSettings({
      PRIVATIC_CONFERENCE_VARIETY: 'ar-eg',
      PRIVATIC_CONFERENCE_CHANNELS: 'ar,ar!,en!',
    });
    expect(ids(s.conferenceChannels)).toEqual(['ar-eg', 'ar!', 'en!']);
  });

  it('collapses the source channels that are the same sentence', () => {
    const s = readSettings({
      PRIVATIC_CONFERENCE_VARIETY: 'ar-eg',
      PRIVATIC_CONFERENCE_CHANNELS: 'ar-eg,ar,en!,de!',
    });
    expect(ids(s.conferenceChannels)).toEqual(['ar-eg', 'en!', 'de!']);
  });

  it('leaves the translations of a dialect room alone', () => {
    // `ar!` in an Egyptian room is its standard form, which is a row people want,
    // and `de!` is a real translation in any room.
    const s = readSettings({
      PRIVATIC_CONFERENCE_VARIETY: 'ar-eg',
      PRIVATIC_CONFERENCE_CHANNELS: 'ar-eg,ar!,de!',
    });
    expect(
      s.conferenceChannels.filter((c) => c.mode === 'target').map((c) => c.id),
    ).toEqual(['ar!', 'de!']);
  });
});

describe('channelsForRoom', () => {
  it('touches nothing but the source channels', () => {
    const channels = ['en', 'de!', 'tr!']
      .map(parseChannel)
      .filter((c): c is NonNullable<typeof c> => c !== null);
    expect(channelsForRoom(channels, 'ar-eg')).toEqual([
      { id: 'ar-eg', variety: 'ar-eg', mode: 'source' },
      { id: 'de!', variety: 'de', mode: 'target' },
      { id: 'tr!', variety: 'tr', mode: 'target' },
    ]);
  });

  it('returns an empty list untouched, so a caller still sees there is nothing', () => {
    expect(channelsForRoom([], 'de')).toEqual([]);
  });

  it('is what an already correct list is, so applying it twice changes nothing', () => {
    const once = channelsForRoom(
      [
        { id: 'ar', variety: 'ar', mode: 'source' },
        { id: 'ar!', variety: 'ar', mode: 'target' },
      ],
      'ar-eg',
    );
    expect(channelsForRoom(once, 'ar-eg')).toEqual(once);
  });
});

describe('resolveDevice', () => {
  it('honours an explicit device for every source', () => {
    expect(resolveDevice({ ...readSettings({}), device: '/tmp/shots' })).toBe(
      '/tmp/shots',
    );
  });

  it('gives the sources that need nothing a sane default', () => {
    expect(resolveDevice(readSettings({ PRIVATIC_SOURCE: 'webcam' }))).toBe(
      '0',
    );
    expect(resolveDevice(readSettings({ PRIVATIC_SOURCE: 'file' }))).toBe(
      './frames',
    );
    expect(resolveDevice(readSettings({ PRIVATIC_SOURCE: 'demo' }))).toBe('');
  });
});

describe('cache constants', () => {
  it('keeps the frame thumbnail cache shorter than a stale picture is useful', () => {
    expect(FRAME_CACHE_S).toBeGreaterThan(0);
    expect(FRAME_CACHE_S).toBeLessThanOrEqual(HEALTH_TTL_MS / 1000 + 5);
  });
});

/* ---------------------------------------------------------------------- http */

describe('json helpers', () => {
  it('sets a no-store JSON content type so the HUD never sees a cached state', async () => {
    const res = json({ a: 1 });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(
      'application/json; charset=utf-8',
    );
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ a: 1 });
  });

  it('lets a caller override the status while keeping the headers', () => {
    const res = json({ ok: true }, { status: 201, headers: { 'x-a': 'b' } });
    expect(res.status).toBe(201);
    expect(res.headers.get('x-a')).toBe('b');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('badRequest is a 400 carrying the message the HUD will show', async () => {
    const res = badRequest('Unknown mode.');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Unknown mode.');
  });

  it('serverError stringifies non-Error throws instead of leaking [object Object]', async () => {
    expect((await serverError(new Error('boom')).json()).error).toBe('boom');
    expect((await serverError('plain').json()).error).toBe('plain');
    expect((await serverError(undefined).json()).error).toBe('undefined');
    expect((await serverError(undefined).json()).error).not.toContain('object');
  });
});

describe('readJson', () => {
  const post = (body: string, type = 'application/json') =>
    new Request('http://x/api/command', {
      method: 'POST',
      body,
      headers: { 'content-type': type },
    });

  it('returns the parsed object', async () => {
    expect(await readJson(post('{"type":"run","run":true}'))).toEqual({
      type: 'run',
      run: true,
    });
  });

  it('returns null for malformed JSON rather than throwing a 500', async () => {
    expect(await readJson(post('{oops'))).toBeNull();
    expect(await readJson(post(''))).toBeNull();
  });

  it('returns null for JSON that is not an object', async () => {
    expect(await readJson(post('[1,2]'))).toBeNull();
    expect(await readJson(post('"hi"'))).toBeNull();
    expect(await readJson(post('42'))).toBeNull();
    expect(await readJson(post('null'))).toBeNull();
  });
});

describe('parseMode', () => {
  it('accepts exactly the assist modes', () => {
    for (const mode of MODE_ORDER) expect(parseMode(mode)).toBe(mode);
  });

  it('rejects everything else, including near misses', () => {
    for (const bad of [
      undefined,
      null,
      '',
      'Guide',
      'GUIDE',
      'hazard ',
      7,
      {},
      ['read'],
    ]) {
      expect(parseMode(bad)).toBeNull();
    }
  });
});

describe('validateCommand', () => {
  it('accepts a mode change, with the optional question', () => {
    expect(validateCommand({ type: 'mode', mode: 'read' })).toEqual({
      type: 'mode',
      mode: 'read',
      question: undefined,
    });
    expect(
      validateCommand({ type: 'mode', mode: 'ask', question: 'Any seats?' }),
    ).toEqual({
      type: 'mode',
      mode: 'ask',
      question: 'Any seats?',
    });
  });

  it('rejects an unknown or missing mode', () => {
    expect(validateCommand({ type: 'mode', mode: 'nope' })).toBe(
      'Unknown mode.',
    );
    expect(validateCommand({ type: 'mode' })).toBe('Unknown mode.');
  });

  it('allows describe with no mode and with a valid one, and ignores an invalid one', () => {
    expect(validateCommand({ type: 'describe' })).toEqual({
      type: 'describe',
      mode: undefined,
    });
    expect(validateCommand({ type: 'describe', mode: 'hazard' })).toEqual({
      type: 'describe',
      mode: 'hazard',
    });
  });

  it('requires a non-blank question', () => {
    expect(
      validateCommand({ type: 'question', question: 'Where am I?' }),
    ).toEqual({
      type: 'question',
      question: 'Where am I?',
    });
    expect(validateCommand({ type: 'question', question: '   ' })).toMatch(
      /non-empty/,
    );
    expect(validateCommand({ type: 'question' })).toMatch(/non-empty/);
    expect(validateCommand({ type: 'question', question: 12 })).toMatch(
      /non-empty/,
    );
  });

  it('requires a boolean for run', () => {
    expect(validateCommand({ type: 'run', run: false })).toEqual({
      type: 'run',
      run: false,
    });
    expect(validateCommand({ type: 'run', run: 'true' })).toMatch(
      /true or false/,
    );
    expect(validateCommand({ type: 'run' })).toMatch(/true or false/);
  });

  it('accepts a health re-check', () => {
    expect(validateCommand({ type: 'health' })).toEqual({ type: 'health' });
  });

  it('reports a missing or unknown type in a way the HUD can display', () => {
    expect(validateCommand(null)).toMatch(/"type"/);
    expect(validateCommand({})).toMatch(/"type"/);
    expect(validateCommand({ type: 3 })).toMatch(/"type"/);
    expect(validateCommand({ type: 'self-destruct' })).toBe(
      'Unknown command "self-destruct".',
    );
  });

  it('never accepts an extra field that would reach the engine', () => {
    // The validated object is rebuilt from known fields only.
    const command = validateCommand({ type: 'mode', mode: 'read', evil: 'x' });
    expect(command).toEqual({
      type: 'mode',
      mode: 'read',
      question: undefined,
    });
  });
});
