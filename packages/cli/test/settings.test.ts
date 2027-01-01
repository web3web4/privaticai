/**
 * The CLI side of the stored settings: the precedence rule the two hosts share
 * (a typed flag, then the store, then the environment), and what happens to a
 * row this build cannot honour.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  openSettings,
  type SettingsKey,
  type SettingsStore,
} from '@web3web4/privatic-settings';
import { parseFlags, type Config } from '../src/config.js';
import { clearSettingsDb, withStoredSettings } from '../src/settings.js';

let dir: string;
let db: string;
let counter = 0;
const stores: SettingsStore[] = [];
const touched = new Set<string>();

/** Set an environment variable for one test, restored by `afterEach`. */
function env(name: string, value: string | undefined): void {
  touched.add(name);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

async function seed(rows: Partial<Record<SettingsKey, string>>): Promise<void> {
  const opened = await openSettings({ path: db });
  if ('failure' in opened) throw new Error(opened.failure.reason);
  for (const [key, value] of Object.entries(rows)) {
    await opened.store.set(key as SettingsKey, String(value));
  }
  opened.store.close();
}

/** Rows still in the file, ignoring `updated_at`. */
async function rows(): Promise<Array<{ key: string; value: string }>> {
  const opened = await openSettings({ path: db });
  if ('failure' in opened) throw new Error(opened.failure.reason);
  const all = await opened.store.all();
  opened.store.close();
  return all.map(({ key, value }) => ({ key, value }));
}

/** Parse argv and let the store overlay it, the way `main.ts` does. */
async function run(
  argv: string[],
): Promise<{ config: Config; notes: string[]; explicit: Set<string> }> {
  const { config, explicit } = parseFlags(argv);
  const stored = await withStoredSettings(config, explicit);
  return { ...stored, explicit };
}

beforeEach(async () => {
  dir ??= await mkdtemp(join(tmpdir(), 'privatic-cli-settings-'));
  db = join(dir, `settings-${counter++}.db`);
  env('PRIVATIC_SETTINGS_DB', db);
});

afterEach(() => {
  stores.splice(0).forEach((store) => store.close());
  for (const name of touched) delete process.env[name];
  touched.clear();
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('withStoredSettings', () => {
  it('leaves the config alone when nothing is stored', async () => {
    const { config, notes } = await run(['--demo', '--once', '--mute']);
    expect(notes).toEqual([]);
    expect(config.mode).toBe('guide');
  });

  it('a stored value wins over the environment', async () => {
    env('OLLAMA_MODEL', 'env-model');
    env('PRIVATIC_LANGUAGE', 'fr');
    await seed({ visionModel: 'stored-model', language: 'de' });
    const { config } = await run(['--demo', '--once', '--mute']);
    expect(config.model).toBe('stored-model');
    expect(config.language).toBe('de');
  });

  it('names a row that changed something and stays quiet about one that did not', async () => {
    await seed({ mode: 'read', intervalSec: '4' });
    const { config, notes } = await run(['--demo', '--once', '--mute']);
    expect(config.mode).toBe('read');
    expect(config.analyzeIntervalSec).toBe(4);
    expect(notes).toEqual(['mode read']);
  });

  it('a typed flag wins over the store', async () => {
    await seed({ visionModel: 'stored-model', mode: 'read', language: 'de' });
    const { config } = await run([
      '--demo',
      '--once',
      '--mute',
      '--model',
      'flag-model',
      '--mode',
      'social',
    ]);
    expect(config.model).toBe('flag-model');
    expect(config.mode).toBe('social');
    expect(config.language).toBe('de');
  });

  it('a flag that writes another field wins too', async () => {
    await seed({
      sourceKind: 'file',
      device: './photos',
      speak: '1',
      intervalSec: '2',
    });
    // --demo picks a source, --quiet picks speech and cadence: neither writes
    // its own field, so this works only if they mark the fields they write.
    const { config } = await run(['--demo', '--once', '--quiet']);
    expect(config.source).toBe('demo');
    expect(config.speak).toBe(false);
    expect(config.analyzeIntervalSec).toBe(8);
  });

  it('PRIVATIC_SETTINGS=0 ignores the store completely', async () => {
    env('PRIVATIC_SETTINGS', '0');
    await seed({ mode: 'read', visionModel: 'stored-model' });
    const { config, notes } = await run(['--demo', '--once', '--mute']);
    expect(config.mode).toBe('guide');
    expect(config.model).not.toBe('stored-model');
    expect(notes).toEqual([]);
  });

  it('a stored file source with a stored folder starts', async () => {
    await seed({ sourceKind: 'file', device: './photos' });
    const { config } = await run(['--once', '--mute']);
    expect(config.source).toBe('file');
    expect(config.device).toBe('./photos');
  });

  it('a stored file source with no folder anywhere is a bad-flag error', async () => {
    await seed({ sourceKind: 'file' });
    await expect(run(['--once', '--mute'])).rejects.toThrow(
      /--source file needs a folder/,
    );
  });

  it('drops a row this build cannot honour, and says so', async () => {
    await seed({ mode: 'teleport', language: 'qq' });
    const { config, notes } = await run(['--demo', '--once', '--mute']);
    expect(config.mode).toBe('guide');
    expect(config.language).toBe('');
    expect(notes).toEqual([
      'the stored mode cannot be used here, so it was left alone',
      'the stored language cannot be used here, so it was left alone',
    ]);
  });

  it('applies a stored speech, record and vowelling switch', async () => {
    env('PRIVATIC_RECORD', '1');
    await seed({ speak: '0', recording: '0', tashkeel: '0' });
    const { config, notes } = await run(['--demo', '--once']);
    expect(config.speak).toBe(false);
    expect(config.record).toBe(false);
    expect(config.tashkeel).toBe(false);
    expect(notes).toContain('speech off');
    expect(notes).toContain('not recording');
  });

  it('a stored vowelling engine loses to a typed flag', async () => {
    await seed({ tashkeelSelection: 'llm:llm' });
    expect((await run(['--demo', '--once'])).config.tashkeelSelection).toEqual({
      engines: ['llm'],
      preferred: 'llm',
    });
    const typed = await run([
      '--demo',
      '--once',
      '--tashkeel-selection',
      'ichkil:ichkil',
    ]);
    expect(typed.config.tashkeelSelection).toEqual({
      engines: ['ichkil'],
      preferred: 'ichkil',
    });
  });

  it('a store that will not open is one note and an environment run', async () => {
    // A regular file where the database's parent directory should be makes the
    // store unopenable, which is the failure the CLI must survive.
    const blocked = join(dir, 'blocked');
    await writeFile(blocked, 'not a directory', 'utf8');
    env('PRIVATIC_SETTINGS_DB', join(blocked, 'settings.db'));
    const { config, notes } = await run(['--demo', '--once', '--mute']);
    expect(config.mode).toBe('guide');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('settings not used');
  });
});

describe('the store rejects a row the CLI must never see', () => {
  it('a record limit above the ceiling never reaches the config', async () => {
    const opened = await openSettings({ path: db });
    if ('failure' in opened) throw new Error(opened.failure.reason);
    await opened.store.set('historyLimit', '99999999');
    const { values, invalid } = await opened.store.load();
    opened.store.close();
    expect(values.historyLimit).toBeUndefined();
    expect(invalid).toEqual(['historyLimit']);
  });
});

describe('clearSettingsDb', () => {
  it('empties the stored settings and reports the count', async () => {
    await seed({ mode: 'read', language: 'de' });
    expect(await rows()).toHaveLength(2);
    const out = await clearSettingsDb();
    expect(out).toMatch(/^Deleted 2 stored settings from /);
    expect(await rows()).toHaveLength(0);
  });

  it('says so when the store is switched off', async () => {
    env('PRIVATIC_SETTINGS', '0');
    expect(await clearSettingsDb()).toContain('switched off');
  });
});
