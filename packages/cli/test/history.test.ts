/**
 * The CLI's side of the record: where the file lives, what `--history-list`
 * prints, and that a failing store is reported once instead of forever.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openHistory, type HistoryStore } from '@web3web4/privatic-history';
import type { AnalysisRecord } from '@web3web4/privatic-core/types';
import { loadConfig, type Config } from '../src/config.js';
import {
  clearHistoryDb,
  historyPath,
  openHistoryStore,
  printHistoryList,
} from '../src/history.js';

let dir: string;
const stores: HistoryStore[] = [];

function config(over: Partial<Config> = {}): Config {
  return { ...loadConfig(['--demo', '--once', '--mute']), ...over };
}

function record(over: Partial<AnalysisRecord> = {}): AnalysisRecord {
  return {
    outcome: 'description',
    system: 'You describe scenes in one short sentence.',
    prompt: 'What is in front of me?',
    mode: 'guide',
    question: '',
    model: 'qwen3-vl:2b-instruct',
    language: 'en',
    source: 'demo:kitchen',
    frameSeq: 1,
    capturedAt: 1_700_000_000_000,
    latencyMs: 421,
    steps: [],
    text: 'A mug sits on the desk',
    error: '',
    spokenAt: 1_700_000_000_500,
    image: Buffer.from('jpeg-bytes'),
    ...over,
  };
}

async function storeFor(name: string): Promise<HistoryStore> {
  const opened = await openHistory({ path: join(dir, name) });
  if ('failure' in opened) throw new Error(opened.failure.reason);
  stores.push(opened.store);
  return opened.store;
}

async function seed(
  store: HistoryStore,
  rows: AnalysisRecord[],
): Promise<void> {
  for (const row of rows) await store.record(row);
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'privatic-cli-history-'));
});

afterEach(() => {
  stores.splice(0).forEach((store) => store.close());
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('historyPath', () => {
  it('uses the file that was asked for', () => {
    expect(historyPath(config({ historyDb: join(dir, 'given.db') }))).toBe(
      join(dir, 'given.db'),
    );
  });

  it('falls back to the per-user default', () => {
    expect(historyPath(config()).replace(/\\/g, '/')).toMatch(
      /\.privatic\/history\.db$/,
    );
  });
});

describe('openHistoryStore', () => {
  it('opens the configured file', async () => {
    const opened = await openHistoryStore(
      config({ historyDb: join(dir, 'open.db') }),
    );
    if (!opened.ok) throw new Error(opened.reason);
    expect(opened.store.path).toBe(join(dir, 'open.db'));
    opened.store.close();
  });

  it('explains an unusable path instead of throwing', async () => {
    const opened = await openHistoryStore(config({ historyDb: dir }));
    expect(opened.ok).toBe(false);
  });
});

describe('printHistoryList', () => {
  it('says so when nothing is stored', async () => {
    const out = await printHistoryList(
      config({ historyDb: join(dir, 'empty.db') }),
      20,
    );
    expect(out).toContain('is empty');
  });

  it('prints one line per record, newest first', async () => {
    const path = join(dir, 'list.db');
    const store = await storeFor('list.db');
    await seed(store, [
      record({ capturedAt: 1_700_000_000_000, text: 'first' }),
      record({ capturedAt: 1_700_000_001_000, text: 'second' }),
      record({
        capturedAt: 1_700_000_002_000,
        outcome: 'error',
        text: '',
        error: 'model not found',
      }),
    ]);

    const out = await printHistoryList(config({ historyDb: path }), 20);
    const lines = out.trim().split('\n');
    expect(lines[0]).toContain('3 in');
    expect(lines[0]).toContain(path);
    expect(out.indexOf('second')).toBeLessThan(out.indexOf('first'));
    expect(
      lines.some((l) => l.includes('model not found') && l.includes('failed')),
    ).toBe(true);
  });

  it('honours the count the user asked for', async () => {
    const path = join(dir, 'few.db');
    const store = await storeFor('few.db');
    await seed(store, [record({ text: 'one' }), record({ text: 'two' })]);
    const out = await printHistoryList(config({ historyDb: path }), 1);
    expect(out.trim().split('\n')).toHaveLength(2);
    expect(out).toContain('two');
  });

  it('reports an unreadable file instead of throwing', async () => {
    const out = await printHistoryList(config({ historyDb: dir }), 20);
    expect(out).toContain('History:');
  });
});

describe('clearHistoryDb', () => {
  it('deletes every record and says how many', async () => {
    const path = join(dir, 'clear.db');
    const store = await storeFor('clear.db');
    await seed(store, [record(), record({ text: 'other' })]);

    const out = await clearHistoryDb(config({ historyDb: path }));
    expect(out).toContain('Deleted 2 stored records');

    const again = await store.count();
    expect(again).toBe(0);
  });

  it('is not an error when the record is already empty', async () => {
    const out = await clearHistoryDb(
      config({ historyDb: join(dir, 'clear-empty.db') }),
    );
    expect(out).toContain('Deleted 0 stored records');
  });
});
