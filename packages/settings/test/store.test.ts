/**
 * The store decides what the machine does on the next start, so the tests here
 * are about two things: a value that comes back must be a value the domain can
 * use, and a broken store must never take a session down with it.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  defaultSettingsPath,
  openSettings,
  settingsEnabled,
  storedBool,
} from '../src/store.js';
import type { SettingsKey, SettingsStore } from '../src/store.js';

/** `node:sqlite` is opt-in on older runtimes; the suite says so out loud. */
let sqliteAvailable = true;
try {
  await import('node:sqlite');
} catch {
  sqliteAvailable = false;
}

let dir: string;
let nextFile = 0;
const open: SettingsStore[] = [];

async function store(name?: string): Promise<SettingsStore> {
  const file = name ?? `settings-${nextFile++}.db`;
  const result = await openSettings({ path: join(dir, file) });
  if ('failure' in result) throw new Error(result.failure.reason);
  open.push(result.store);
  return result.store;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'privatic-settings-'));
});

afterEach(() => {
  while (open.length) open.pop()?.close();
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe.skipIf(!sqliteAvailable)('settings store', () => {
  it('stores nothing to begin with', async () => {
    const s = await store();
    expect(await s.get('mode')).toBeNull();
    expect(await s.load()).toEqual({ values: {}, invalid: [] });
  });

  it('round-trips every key', async () => {
    const s = await store();
    const values: Array<[SettingsKey, string]> = [
      ['sourceKind', 'webcam'],
      ['device', '2'],
      ['intervalSec', '2.5'],
      ['hazardCheckEvery', '5'],
      ['dedup', '0'],
      ['visionModel', 'qwen3-vl:4b-instruct'],
      ['ollamaUrl', 'http://127.0.0.1:11434'],
      ['tashkeel', '1'],
      ['tashkeelModel', 'command-r7b-arabic'],
      ['tashkeelSelection', 'llm:llm'],
      ['mode', 'ask'],
      ['question', 'ما هذا؟'],
      ['language', 'ar-EG'],
      ['speak', '1'],
      ['recording', '1'],
      ['historyLimit', '500'],
    ];
    for (const [key, value] of values) await s.set(key, value);
    const { values: loaded, invalid } = await s.load();
    expect(invalid).toEqual([]);
    expect(loaded).toEqual(Object.fromEntries(values));
  });

  it('replaces a value instead of adding a second row', async () => {
    const s = await store();
    await s.set('mode', 'guide');
    await s.set('mode', 'person');
    expect(await s.get('mode')).toBe('person');
    expect(await s.all()).toHaveLength(1);
  });

  it('keeps an empty question and device, and reports them as empty', async () => {
    const s = await store();
    await s.set('question', '');
    await s.set('device', '');
    const { values, invalid } = await s.load();
    expect(invalid).toEqual([]);
    expect(values.question).toBe('');
    expect(values.device).toBe('');
  });

  it('normalises values so a host never re-parses them', async () => {
    const s = await store();
    await s.set('ollamaUrl', 'http://localhost:11434/');
    await s.set('dedup', 'TRUE');
    await s.set('intervalSec', '3.00');
    const { values } = await s.load();
    expect(values.ollamaUrl).toBe('http://localhost:11434');
    expect(values.dedup).toBe('1');
    expect(values.intervalSec).toBe('3');
  });

  it('accepts every tashkeel engine even when a local engine is not installed', async () => {
    const s = await store('tashkeel.db');
    for (const engine of [
      'ichkil:ichkil',
      'catt:catt',
      'kuwain:kuwain',
      'llm:llm',
      'ichkil,catt,llm:catt',
    ]) {
      await s.set('tashkeelSelection', engine);
      expect(await s.get('tashkeelSelection')).toBe(engine);
    }
    const { values, invalid } = await s.load();
    expect(values.tashkeelSelection).toBe('ichkil,catt,llm:catt');
    expect(invalid).toEqual([]);
  });

  it('drops a value that fails its rule and names the key', async () => {
    const s = await store('mixed.db');
    await s.set('mode', 'guide');
    await s.set('intervalSec', '0');
    await s.set('language', 'not a tag!');
    await s.set('speak', 'maybe');
    await s.set('tashkeelSelection', 'not-an-engine');
    const { values, invalid } = await s.load();
    expect(values.mode).toBe('guide');
    expect(values.intervalSec).toBeUndefined();
    expect(values.language).toBeUndefined();
    expect(values.speak).toBeUndefined();
    expect(values.tashkeelSelection).toBeUndefined();
    expect(invalid.sort()).toEqual([
      'intervalSec',
      'language',
      'speak',
      'tashkeelSelection',
    ]);
  });

  it('ignores a key it does not know', async () => {
    const s = await store('unknown.db');
    const db = await import('node:sqlite');
    new db.DatabaseSync(join(dir, 'unknown.db'))
      .prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
      .run('authToken', 'sk-secret', Date.now());
    const { values, invalid } = await s.load();
    expect(values).toEqual({});
    expect(invalid).toEqual([]);
    expect((await s.all()).map((row) => row.key)).toContain('authToken');
  });

  it('removes one key and clears them all', async () => {
    const s = await store();
    await s.set('mode', 'hazard');
    await s.set('language', 'fr');
    await s.remove('mode');
    expect(await s.get('mode')).toBeNull();
    expect(await s.get('language')).toBe('fr');
    await s.clear();
    expect(await s.all()).toEqual([]);
  });

  it('survives being reopened by a second store', async () => {
    const path = join(dir, 'shared.db');
    const openedA = await openSettings({ path });
    if ('failure' in openedA) throw openedA.failure;
    const a = openedA.store;
    await a.set('mode', 'social');
    const openedB = await openSettings({ path });
    if ('failure' in openedB) throw openedB.failure;
    const b = openedB.store;
    expect(await b.get('mode')).toBe('social');
    await b.set('mode', 'guide');
    expect(await a.get('mode')).toBe('guide');
    b.close();
    a.close();
  });

  it('reports a path it cannot use instead of throwing', async () => {
    // A file as the parent folder fails at once on every OS. A path under /proc
    // timed out on Linux CI instead of failing.
    const blocker = join(dir, 'a-file-not-a-folder');
    await writeFile(blocker, '');
    const result = await openSettings({
      path: join(blocker, 'sub', 'settings.db'),
    });
    expect('failure' in result).toBe(true);
    if ('failure' in result) expect(result.failure.reason).not.toBe('');
  });

  it('rejects a use after close', async () => {
    const s = await store();
    s.close();
    await expect(s.get('mode')).rejects.toThrow(/closed/);
  });
});

describe('the environment decides when the store is switched off', () => {
  it('is on unless PRIVATIC_SETTINGS=0', () => {
    expect(settingsEnabled({})).toBe(true);
    expect(settingsEnabled({ PRIVATIC_SETTINGS: '0' })).toBe(false);
    expect(settingsEnabled({ PRIVATIC_SETTINGS: '1' })).toBe(true);
  });

  it('is found from PRIVATIC_SETTINGS_DB, else in ~/.privatic', () => {
    const previous = process.env.PRIVATIC_SETTINGS_DB;
    process.env.PRIVATIC_SETTINGS_DB = '/tmp/custom-settings.db';
    expect(defaultSettingsPath()).toBe('/tmp/custom-settings.db');
    if (previous === undefined) delete process.env.PRIVATIC_SETTINGS_DB;
    else process.env.PRIVATIC_SETTINGS_DB = previous;
    expect(defaultSettingsPath()).toContain('.privatic');
  });
});

describe('storedBool', () => {
  it('turns a stored flag into a real boolean', () => {
    expect(storedBool('1')).toBe(true);
    expect(storedBool('0')).toBe(false);
    expect(storedBool(undefined)).toBeUndefined();
  });
});
