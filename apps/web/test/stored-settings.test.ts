/**
 * The remembered-settings layer of `WebSession`: what a stored row does to a
 * start, what a change writes back, and what the two reset buttons do.
 *
 * Every test points `PRIVATIC_SETTINGS_DB` at a temporary file, so nothing here
 * reads or writes `~/.privatic`. The engine is stubbed like in `session.test.ts`
 * — none of this needs a camera or Ollama.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Engine } from '@web3web4/privatic-core';
import {
  openSettings,
  type SettingsKey,
  type SettingsStore,
} from '@web3web4/privatic-settings';
import { WebSession } from '../src/server/session.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const health = vi.fn(async () => ({ ok: true, checks: [], checkedAt: 1 }));
vi.mock('../src/server/health.js', () => ({
  getHealth: () => health(),
}));

const ENV = {
  PRIVATIC_SOURCE: 'demo',
  PRIVATIC_MODE: 'guide',
  PRIVATIC_QUESTION: 'What is in front of me?',
  PRIVATIC_LANGUAGE: 'en',
  PRIVATIC_SPEAK: '0',
  PRIVATIC_INTERVAL: '4',
  PRIVATIC_TASHKEEL: '1',
  PRIVATIC_TASHKEEL_MODEL: 'qwen3-vl:4b-instruct',
  OLLAMA_MODEL: 'qwen3-vl:2b-instruct',
  PRIVATIC_HISTORY_LIMIT: '2000',
  PRIVATIC_RECORD: '',
  PRIVATIC_HISTORY_DB: '',
  PRIVATIC_CONFERENCE: '',
  PRIVATIC_CONFERENCE_VARIETY: '',
  PRIVATIC_CONFERENCE_CHANNELS: '',
};

const saved = { ...process.env };
let dir = '';
let dbPath = '';

function makeSession(): {
  session: WebSession;
  engine: ReturnType<typeof fakeEngine>;
} {
  const session = new WebSession();
  const engine = fakeEngine();
  vi.spyOn(session, 'ensure').mockResolvedValue(engine as unknown as Engine);
  (session as unknown as { engine: unknown }).engine = engine;
  return { session, engine };
}

function fakeEngine() {
  return {
    stats: { analyses: 0, descriptions: 0, noResult: 0, empty: 0 },
    setMode: vi.fn(),
    setQuestion: vi.fn(),
    setLanguage: vi.fn(),
    setSource: vi.fn(),
    updateVision: vi.fn(),
    setAnalyzeIntervalSec: vi.fn(),
    setHazardCheckEvery: vi.fn(),
    setTashkeelModel: vi.fn(),
    setTashkeelSelection: vi.fn(),
    setTashkeel: vi.fn(),
    setDedupEnabled: vi.fn(),
    describeNow: vi.fn(async () => undefined),
    on: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
}

/** Rows currently in the settings file. */
async function rows(path: string): Promise<Record<string, string>> {
  const opened = await openSettings({ path });
  if (!('store' in opened)) throw new Error(opened.failure.reason);
  const all = await opened.store.all();
  opened.store.close();
  return Object.fromEntries(all.map((row) => [row.key, row.value]));
}

async function writeRows(
  path: string,
  values: Array<[SettingsKey, string]>,
): Promise<void> {
  const opened = await openSettings({ path });
  if (!('store' in opened)) throw new Error(opened.failure.reason);
  for (const [key, value] of values) await opened.store.set(key, value);
  opened.store.close();
}

/** Collects the log lines a session emits, so a warning can be asserted. */
function logs(session: WebSession): string[] {
  const lines: string[] = [];
  session.subscribe((event) => {
    if (event.type === 'log') lines.push(`${event.level}: ${event.text}`);
  });
  return lines;
}

beforeEach(async () => {
  health.mockClear();
  for (const [k, v] of Object.entries(ENV)) process.env[k] = v;
  dir = await mkdtemp(join(tmpdir(), 'privatic-web-settings-'));
  dbPath = join(dir, 'settings.db');
  process.env.PRIVATIC_SETTINGS_DB = dbPath;
  delete process.env.PRIVATIC_SETTINGS;
});

afterEach(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const key of Object.keys(ENV)) delete process.env[key];
  delete process.env.PRIVATIC_SETTINGS_DB;
  delete process.env.PRIVATIC_SETTINGS;
  await rm(dir, { recursive: true, force: true });
  dir = '';
});

describe('stored settings at start', () => {
  it('persists and restores the selected vowel engines and preferred engine', async () => {
    const selection = { engines: ['catt', 'llm'], preferred: 'llm' } as const;
    const first = makeSession();
    await first.session.ready();
    await first.session.setTashkeelSelection(selection);
    expect(await rows(dbPath)).toMatchObject({
      tashkeelSelection: 'catt,llm:llm',
    });
    await first.session.close();
    const second = makeSession();
    await second.session.ready();
    expect(second.session.runtime().tashkeelSelection).toEqual(selection);
    await second.session.close();
  });

  it('replaces the environment values with what the file holds', async () => {
    await writeRows(dbPath, [
      ['intervalSec', '9'],
      ['mode', 'hazard'],
      ['question', 'Where is the door?'],
      ['language', 'de'],
      ['speak', '1'],
      ['visionModel', 'llama3.2-vision:11b'],
      ['tashkeelModel', 'aya-expanse:8b'],
      ['dedup', '0'],
    ]);

    const { session, engine } = makeSession();
    await session.ready();

    const runtime = session.runtime();
    expect(runtime.intervalSec).toBe(9);
    expect(runtime.model).toBe('llama3.2-vision:11b');
    expect(runtime.tashkeelModel).toBe('aya-expanse:8b');
    expect(runtime.dedup).toBe(false);
    expect(session.state().mode).toBe('hazard');
    expect(session.state().question).toBe('Where is the door?');
    expect(session.state().language).toBe('de');
    expect(session.state().speak).toBe(true);

    // The engine is built from the stored values, not from the environment.
    expect(engine.setAnalyzeIntervalSec).not.toHaveBeenCalled();
    // `settings` stays the startup snapshot on purpose.
    expect(session.settings.intervalSec).toBe(4);
    expect(session.runtime().settingsFile).toBe(dbPath);
    await session.close();
  });

  it('drops a value this build cannot honour and keeps the rest', async () => {
    await writeRows(dbPath, [
      ['mode', 'teleport'],
      ['language', 'klingon'],
      ['sourceKind', 'rtsp'],
      ['intervalSec', '0.001'],
      ['question', 'Is the kettle on?'],
    ]);

    const { session } = makeSession();
    const lines = logs(session);
    await session.ready();

    // The range is checked by the store, so the bad interval never reaches the host.
    expect(session.runtime().intervalSec).toBe(4);
    expect(session.state().mode).toBe('guide');
    expect(session.state().language).toBe('en');
    expect(session.runtime().sourceKind).toBe('demo');
    // A value that parses but does not exist here is dropped with a line.
    expect(lines.join('\n')).toContain('teleport');
    // Everything else still applied.
    expect(session.state().question).toBe('Is the kettle on?');
    await session.close();
  });

  it('starts from the environment when the store is switched off', async () => {
    await writeRows(dbPath, [['intervalSec', '9']]);
    process.env.PRIVATIC_SETTINGS = '0';

    const { session } = makeSession();
    await session.ready();
    expect(session.runtime().intervalSec).toBe(4);
    expect(session.runtime().settingsFile).toBeNull();
    await session.close();
  });

  it('names a stored source channel after the room it will be read in', async () => {
    // A room can be changed underneath a stored list, and the list survives. A
    // source channel shows the room's words whatever it is named after, so the
    // name is corrected rather than the row dropped: the presenter's count of
    // languages stays theirs, and the heading stops lying.
    process.env.PRIVATIC_CONFERENCE = '1';
    await writeRows(dbPath, [
      ['conferenceVariety', 'ar-eg'],
      ['conferenceChannels', 'ar,ar!,en!'],
    ]);

    const { session } = makeSession();
    await session.ready();
    const conference = session.runtime().session;
    expect(conference?.variety).toBe('ar-eg');
    expect(conference?.channels.map((c) => c.id)).toEqual([
      'ar-eg',
      'ar!',
      'en!',
    ]);
    await session.close();
  });

  it('runs on the environment values when the file cannot be opened', async () => {
    // A regular file where the folder should be is the cheapest way to make the
    // store refuse to open.
    const blocker = join(dir, 'blocker');
    await writeFile(blocker, 'not a folder');
    process.env.PRIVATIC_SETTINGS_DB = join(blocker, 'settings.db');

    const { session } = makeSession();
    const lines = logs(session);
    await session.ready();
    expect(session.runtime().intervalSec).toBe(4);
    expect(lines.join('\n')).toContain('Settings disabled');
    await session.close();
  });
});

describe('stored settings on change', () => {
  it('writes every accepted change back to the file', async () => {
    const { session } = makeSession();
    await session.setIntervalSec(6);
    await session.setMode('read', 'What does the sign say?');
    await session.setLanguage('de');
    await session.setQuestion('What does the sign say?');
    await session.setDedup(false);
    await session.setHazardCheckEvery(5);
    await session.setModel('gemma3:4b');
    await session.setTashkeelModel('aya-expanse:8b');
    await session.setTashkeel(false);
    await session.setSpeak(true);
    await session.setHistoryLimit(500);
    await session.setSource('demo');

    expect(await rows(dbPath)).toMatchObject({
      intervalSec: '6',
      mode: 'read',
      question: 'What does the sign say?',
      language: 'de',
      dedup: '0',
      hazardCheckEvery: '5',
      visionModel: 'gemma3:4b',
      tashkeelModel: 'aya-expanse:8b',
      tashkeel: '0',
      speak: '1',
      historyLimit: '500',
      sourceKind: 'demo',
    });
    await session.close();
  });

  it('never remembers an endpoint credential', async () => {
    const { session } = makeSession();
    await session.setOllamaUrl('https://gpu.lan:11434', 'Bearer secret-token');
    expect(session.runtime().ollamaUrl).toBe('https://gpu.lan:11434');

    const stored = await rows(dbPath);
    expect(stored.ollamaUrl).toBe('https://gpu.lan:11434');
    expect(JSON.stringify(stored)).not.toContain('secret-token');
    await session.close();
  });

  it('keeps working when the file is unreadable, and says so once', async () => {
    const { session } = makeSession();
    const lines = logs(session);
    await session.ready();
    const store = (session as unknown as { settingsStore: SettingsStore })
      .settingsStore;
    store.close();

    await session.setIntervalSec(6);
    expect(session.runtime().intervalSec).toBe(6);
    expect(lines.join('\n')).toContain('closed');
    await session.close();
  });
});

describe('stored settings reset', () => {
  it('a later start reads back what was written', async () => {
    const first = makeSession();
    await first.session.setIntervalSec(11);
    await first.session.setMode('find');
    await first.session.close();

    process.env.PRIVATIC_INTERVAL = '4';
    process.env.PRIVATIC_MODE = 'guide';
    const second = makeSession();
    await second.session.ready();
    expect(second.session.runtime().intervalSec).toBe(11);
    expect(second.session.state().mode).toBe('find');
    await second.session.close();
  });

  it('resetting clears the file and returns this run to the environment', async () => {
    await writeRows(dbPath, [
      ['intervalSec', '9'],
      ['mode', 'hazard'],
      ['language', 'de'],
      ['speak', '1'],
    ]);
    const { session } = makeSession();
    await session.ready();
    expect(session.runtime().intervalSec).toBe(9);

    await session.setIntervalSec(12);
    await session.resetSettings();

    expect(await rows(dbPath)).toEqual({});
    expect(session.runtime().intervalSec).toBe(4);
    expect(session.state().mode).toBe('guide');
    expect(session.state().language).toBe('en');
    expect(session.state().speak).toBe(false);
    await session.close();
  });

  it('refuses to reset when nothing is remembered', async () => {
    process.env.PRIVATIC_SETTINGS = '0';
    const { session } = makeSession();
    await expect(session.resetSettings()).rejects.toThrow(/nothing to reset/);
    await session.close();
  });

  it('waits for a write in flight before shutting down', async () => {
    const { session } = makeSession();
    await Promise.all([
      session.setIntervalSec(7),
      session.setHazardCheckEvery(3),
      session.setSpeak(true),
    ]);
    await session.close();
    expect(await rows(dbPath)).toMatchObject({
      intervalSec: '7',
      hazardCheckEvery: '3',
      speak: '1',
    });
  });
});
