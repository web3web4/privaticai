/**
 * The store is the inspection record for the whole system, so the tests here
 * are about fidelity: what went in must come back out byte for byte, the trim
 * must never eat the newest rows, and a host without `node:sqlite` must get a
 * reason instead of a crash.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_MAX_ROWS, openHistory } from '../src/recorder.js';
import type { HistoryDetail, HistoryEntry, HistoryStore } from '../src/recorder.js';
import type { AnalysisRecord } from '@web3web4/privatic-core/types';

/** `node:sqlite` is opt-in on older runtimes; the suite says so out loud. */
let sqliteAvailable = true;
try {
  await import('node:sqlite');
} catch {
  sqliteAvailable = false;
}

let dir: string;
const open: HistoryStore[] = [];

function record(over: Partial<AnalysisRecord> = {}): AnalysisRecord {
  return {
    outcome: 'description',
    system: 'You describe scenes in one short sentence.',
    prompt: 'What is in front of me?',
    mode: 'guide',
    question: '',
    model: 'qwen3-vl:2b-instruct',
    language: 'en',
    source: 'demo:synthetic/kitchen',
    frameSeq: 1,
    capturedAt: 1_700_000_000_000,
    latencyMs: 421,
    text: 'A mug sits on the desk',
    error: '',
    spokenAt: 1_700_000_000_500,
    image: Buffer.from('jpeg-bytes-1'),
    ...over,
  };
}

async function openStore(
  name: string,
  options: { maxRows?: number; encodeDisplay?: (jpeg: Buffer) => Promise<Buffer | null> } = {},
): Promise<HistoryStore> {
  const result = await openHistory({ path: join(dir, name), ...options });
  if ('failure' in result) throw new Error(`openHistory failed: ${result.failure.reason}`);
  open.push(result.store);
  return result.store;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'privatic-history-'));
});

afterEach(async () => {
  for (const store of open.splice(0)) store.close();
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const describeSqlite = sqliteAvailable ? describe : describe.skip;

if (!sqliteAvailable) {
  it('node:sqlite is unavailable on this runtime, so the store tests are skipped', () => {
    expect(sqliteAvailable).toBe(false);
  });
}

describeSqlite('openHistory', () => {
  it('creates the file and its parent directory, and starts empty', async () => {
    const store = await openStore('nested/deep/history.db');
    expect(store.path).toContain('nested/deep/history.db');
    expect(await store.count()).toBe(0);
    expect(await store.list()).toEqual([]);
    expect(await store.get(1)).toBeNull();
    expect(await store.image(1)).toBeNull();
  });

  it('reports a reason instead of throwing when the path cannot be opened', async () => {
    const result = await openHistory({ path: dir }); // a directory, not a file
    expect('failure' in result).toBe(true);
    if ('failure' in result) expect(result.failure.reason).toBeTruthy();
  });

  it('opens the same file twice, so a restart continues the record', async () => {
    const a = await openStore('shared.db');
    await a.record(record());
    a.close();

    const b = await openStore('shared.db');
    expect(await b.count()).toBe(1);
  });
});

describeSqlite('record + read', () => {
  it('round-trips every field, including the verbatim prompts and image', async () => {
    const store = await openStore('roundtrip.db');
    const input = record({
      outcome: 'error',
      question: 'Where is the door?',
      language: 'de',
      mode: 'ask',
      text: '',
      error: 'connect ECONNREFUSED 127.0.0.1:11434',
      spokenAt: 0,
      latencyMs: 12,
    });
    await store.record(input);

    const detail: HistoryDetail | null = await store.get(1);
    expect(detail).not.toBeNull();
    expect(detail).toMatchObject({
      id: 1,
      outcome: 'error',
      system: input.system,
      prompt: input.prompt,
      mode: 'ask',
      question: 'Where is the door?',
      model: input.model,
      language: 'de',
      source: input.source,
      capturedAt: input.capturedAt,
      spokenAt: 0,
      latencyMs: 12,
      text: '',
      error: input.error,
    });
    expect(detail!.hasImage).toBe(true);
    expect(detail!.hasDisplay).toBe(false);

    const image = await store.image(1);
    expect(image?.mime).toBe('image/jpeg');
    expect(Buffer.compare(image!.body, input.image)).toBe(0);
  });

  it('serves the display copy when the host supplied one', async () => {
    const store = await openStore('display.db', {
      encodeDisplay: async (jpeg) => Buffer.concat([Buffer.from('webp:'), jpeg]),
    });
    await store.record(record());

    const [entry] = await store.list();
    expect(entry).toMatchObject({ hasDisplay: true, hasImage: true });
    const image = await store.image(1);
    expect(image?.mime).toBe('image/webp');
    expect(image?.body.toString()).toBe('webp:jpeg-bytes-1');
  });

  it('still stores the record when the display encoder fails', async () => {
    const store = await openStore('bad-encoder.db', {
      encodeDisplay: async () => {
        throw new Error('sharp is missing');
      },
    });
    await store.record(record());

    expect(await store.count()).toBe(1);
    const [entry] = await store.list();
    expect(entry?.hasDisplay).toBe(false);
    expect((await store.image(1))?.mime).toBe('image/jpeg');
  });

  it('never stores the image bytes in a list row', async () => {
    const store = await openStore('list.db');
    await store.record(record({ image: Buffer.alloc(50_000, 7) }));
    const [entry]: (HistoryEntry | undefined)[] = await store.list();
    expect(Object.keys(entry!).sort()).toEqual(
      [
        'capturedAt',
        'error',
        'hasDisplay',
        'hasImage',
        'id',
        'language',
        'latencyMs',
        'mode',
        'model',
        'outcome',
        'question',
        'source',
        'spokenAt',
        'text',
      ].sort(),
    );
  });

  it('keeps two analyses of the same frame as two rows', async () => {
    const store = await openStore('hazard.db');
    await store.record(record({ mode: 'hazard', outcome: 'no-result', text: 'None' }));
    await store.record(record({ mode: 'guide' }));

    expect(await store.count()).toBe(2);
    // Newest first, so the hazard pass that ran first is the older row.
    expect((await store.list()).map((r) => r.mode)).toEqual(['guide', 'hazard']);
  });
});

describeSqlite('list filters and paging', () => {
  it('filters by mode and outcome', async () => {
    const store = await openStore('filter.db');
    await store.record(record({ mode: 'guide' }));
    await store.record(record({ mode: 'hazard', outcome: 'no-result', text: 'None' }));
    await store.record(record({ mode: 'read' }));

    expect((await store.list({ mode: 'hazard' })).map((r) => r.mode)).toEqual(['hazard']);
    expect((await store.list({ outcome: 'no-result' })).map((r) => r.id)).toEqual([2]);
    expect(await store.list({ mode: 'read', outcome: 'no-result' })).toEqual([]);
    expect((await store.list({ mode: 'read', outcome: 'description' })).map((r) => r.id)).toEqual([
      3,
    ]);
  });

  it('pages backwards without gaps or repeats', async () => {
    const store = await openStore('paging.db');
    for (let i = 1; i <= 7; i++) await store.record(record({ frameSeq: i }));

    const page1 = await store.list({ limit: 3 });
    expect(page1.map((r) => r.id)).toEqual([7, 6, 5]);
    const page2 = await store.list({ limit: 3, before: page1[2]!.id });
    expect(page2.map((r) => r.id)).toEqual([4, 3, 2]);
    const page3 = await store.list({ limit: 3, before: page2[2]!.id });
    expect(page3.map((r) => r.id)).toEqual([1]);
  });

  it('counts the rows a filter matches, whatever the paging cursor', async () => {
    const store = await openStore('total.db');
    await store.record(record({ mode: 'guide' }));
    await store.record(record({ mode: 'hazard', outcome: 'no-result', text: 'None' }));
    await store.record(record({ mode: 'hazard' }));

    expect(await store.total()).toBe(3);
    expect(await store.total({ mode: 'hazard' })).toBe(2);
    expect(await store.total({ mode: 'hazard', outcome: 'no-result' })).toBe(1);
    expect(await store.total({ outcome: 'error' })).toBe(0);
    // `before` pages the list; it must not shrink the total mid-page.
    expect((await store.list({ before: 4, mode: 'hazard' })).map((r) => r.id)).toEqual([3, 2]);
    expect(await store.total({ before: 4, mode: 'hazard' })).toBe(2);
    expect(await store.total({ before: 2, mode: 'hazard' })).toBe(2);
    expect((await store.list({ before: 2, mode: 'hazard' })).map((r) => r.id)).toEqual([]);
  });

  it('clamps the limit so a bad query cannot read the whole file', async () => {
    const store = await openStore('clamp.db');
    for (let i = 1; i <= 3; i++) await store.record(record());
    expect(await store.list({ limit: 0 })).toHaveLength(1);
    expect(await store.list({ limit: -5 })).toHaveLength(1);
    expect(await store.list({ limit: 100_000 })).toHaveLength(3);
  });
});

describeSqlite('retention', () => {
  it('trims the oldest rows and keeps the newest', async () => {
    const store = await openStore('trim.db', { maxRows: 3 });
    for (let i = 1; i <= 5; i++) await store.record(record({ frameSeq: i }));

    expect(await store.count()).toBe(3);
    expect((await store.list()).map((r) => r.id)).toEqual([5, 4, 3]);
    expect(await store.get(1)).toBeNull();
    expect(await store.get(2)).toBeNull();
    expect(await store.image(1)).toBeNull();
  });

  it('defaults to 2000 rows', async () => {
    const store = await openStore('default-cap.db');
    // Rather than write 2000 rows, read the cap back from a fresh store: the
    // trim runs on write, so the value under test is the constant itself.
    expect(DEFAULT_MAX_ROWS).toBe(2000);
    expect(await store.count()).toBe(0);
  });
});

describeSqlite('clear and close', () => {
  it('clears the rows but keeps the store usable', async () => {
    const store = await openStore('clear.db');
    await store.record(record());
    await store.record(record());
    await store.clear();

    expect(await store.count()).toBe(0);
    expect(await store.list()).toEqual([]);
    await store.record(record());
    expect(await store.count()).toBe(1);
  });

  it('refuses reads after close and ignores a second close', async () => {
    const store = await openStore('close.db');
    await store.record(record());
    store.close();
    store.close();

    await expect(store.count()).rejects.toThrow(/closed/);
    await expect(store.list()).rejects.toThrow(/closed/);
    await expect(store.record(record())).rejects.toThrow(/closed/);
  });

  it('drops a record that races shutdown instead of rejecting', async () => {
    const store = await openStore('race.db');
    const pending = store.record(record());
    store.close();

    await expect(pending).resolves.toBeUndefined();
  });
});
