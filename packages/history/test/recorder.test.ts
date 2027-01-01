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
import {
  DEFAULT_MAX_CAPTIONS,
  DEFAULT_MAX_ROWS,
  DEFAULT_MAX_TURNS,
  openHistory,
} from '../src/recorder.js';
import type {
  HistoryDetail,
  HistoryEntry,
  HistoryStore,
} from '../src/recorder.js';
import type {
  AnalysisRecord,
  CaptionRecord,
  ConversationTurn,
  TurnOutcome,
} from '@web3web4/privatic-core/types';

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
    steps: [{ step: 'look', ms: 400, loadMs: 120, model: 'qwen3-vl:2b' }],
    text: 'A mug sits on the desk',
    error: '',
    spokenAt: 1_700_000_000_500,
    image: Buffer.from('jpeg-bytes-1'),
    ...over,
  };
}

function turn(over: Partial<ConversationTurn> = {}): ConversationTurn {
  return {
    seq: 1,
    saidAt: 1_700_000_010_000,
    speaker: 'person on my left',
    text: 'Wo ist die Tür?',
    translation: 'Where is the door?',
    heard: 'de',
    answer: 'en',
    latencyMs: 940,
    steps: [{ step: 'answer', ms: 900, model: 'qwen3:4b' }],
    transcribeModel: 'whisper',
    translateModel: 'qwen3:4b',
    speak: true,
    outcome: 'ok',
    via: 'voice',
    ...over,
  };
}

async function openStore(
  name: string,
  options: {
    maxRows?: number;
    maxTurns?: number;
    maxCaptions?: number;
    encodeDisplay?: (jpeg: Buffer) => Promise<Buffer | null>;
  } = {},
): Promise<HistoryStore> {
  const result = await openHistory({ path: join(dir, name), ...options });
  if ('failure' in result)
    throw new Error(`openHistory failed: ${result.failure.reason}`);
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
  it('keeps the vowel engine outcomes with the caption timing', async () => {
    const store = await openStore('vowellers.db');
    const input = record({
      steps: [
        {
          step: 'vowelling',
          ms: 200,
          model: 'ichkil',
          vowellers: [
            { engine: 'ichkil', outcome: 'contributed' },
            { engine: 'kuwain', outcome: 'timed-out' },
          ],
        },
      ],
    });
    await store.record(input);
    expect((await store.get(1))?.steps).toEqual(input.steps);
  });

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
      encodeDisplay: async (jpeg) =>
        Buffer.concat([Buffer.from('webp:'), jpeg]),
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
    await store.record(
      record({ mode: 'hazard', outcome: 'no-result', text: 'None' }),
    );
    await store.record(record({ mode: 'guide' }));

    expect(await store.count()).toBe(2);
    // Newest first, so the hazard pass that ran first is the older row.
    expect((await store.list()).map((r) => r.mode)).toEqual([
      'guide',
      'hazard',
    ]);
  });
});

describeSqlite('list filters and paging', () => {
  it('filters by mode and outcome', async () => {
    const store = await openStore('filter.db');
    await store.record(record({ mode: 'guide' }));
    await store.record(
      record({ mode: 'hazard', outcome: 'no-result', text: 'None' }),
    );
    await store.record(record({ mode: 'read' }));

    expect((await store.list({ mode: 'hazard' })).map((r) => r.mode)).toEqual([
      'hazard',
    ]);
    expect(
      (await store.list({ outcome: 'no-result' })).map((r) => r.id),
    ).toEqual([2]);
    expect(await store.list({ mode: 'read', outcome: 'no-result' })).toEqual(
      [],
    );
    expect(
      (await store.list({ mode: 'read', outcome: 'description' })).map(
        (r) => r.id,
      ),
    ).toEqual([3]);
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
    await store.record(
      record({ mode: 'hazard', outcome: 'no-result', text: 'None' }),
    );
    await store.record(record({ mode: 'hazard' }));

    expect(await store.total()).toBe(3);
    expect(await store.total({ mode: 'hazard' })).toBe(2);
    expect(await store.total({ mode: 'hazard', outcome: 'no-result' })).toBe(1);
    expect(await store.total({ outcome: 'error' })).toBe(0);
    // `before` pages the list; it must not shrink the total mid-page.
    expect(
      (await store.list({ before: 4, mode: 'hazard' })).map((r) => r.id),
    ).toEqual([3, 2]);
    expect(await store.total({ before: 4, mode: 'hazard' })).toBe(2);
    expect(await store.total({ before: 2, mode: 'hazard' })).toBe(2);
    expect(
      (await store.list({ before: 2, mode: 'hazard' })).map((r) => r.id),
    ).toEqual([]);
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

describeSqlite('turns', () => {
  it('keeps every turn field through a round trip', async () => {
    const store = await openStore('turn-fields.db');
    expect(store.recordTurn(turn())).toBe(true);
    expect(store.listTurns()).toEqual({ rows: [turn()], total: 1 });
  });

  it('keeps a turn that produced nothing', async () => {
    const nothing = turn({
      text: '',
      translation: null,
      latencyMs: 0,
      transcribeModel: '',
      translateModel: '',
      speak: false,
      outcome: 'none',
      via: 'text',
    });
    const store = await openStore('turn-nothing.db');
    expect(store.recordTurn(nothing)).toBe(true);
    expect(store.listTurns().rows).toEqual([nothing]);
  });

  it('refuses a repeated seq and stays usable', async () => {
    const store = await openStore('turn-seq.db');
    expect(store.recordTurn(turn({ seq: 7 }))).toBe(true);
    expect(store.recordTurn(turn({ seq: 7, text: 'said twice' }))).toBe(false);
    expect(store.countTurns()).toBe(1);
    expect(store.listTurns().rows[0]?.text).toBe('Wo ist die Tür?');
    // A refused write has to be rolled back, not left open: the frame side of
    // the same file keeps working after it.
    await store.record(record({ frameSeq: 2 }));
    expect(await store.count()).toBe(1);
  });

  it('lists turns newest first and pages without changing the total', async () => {
    const store = await openStore('turn-list.db');
    store.recordTurn(turn({ seq: 1, saidAt: 1000 }));
    store.recordTurn(turn({ seq: 2, saidAt: 3000 }));
    store.recordTurn(turn({ seq: 3, saidAt: 2000 }));
    // The same `saidAt` as seq 2, so the sequence number breaks the tie.
    store.recordTurn(turn({ seq: 4, saidAt: 3000 }));

    expect(store.listTurns().rows.map((row) => row.seq)).toEqual([4, 2, 3, 1]);
    expect(store.listTurns().total).toBe(4);
    expect(store.listTurns({ limit: 2 }).rows.map((row) => row.seq)).toEqual([
      4, 2,
    ]);
    const page = store.listTurns({ limit: 2, offset: 2 });
    expect(page.rows.map((row) => row.seq)).toEqual([3, 1]);
    expect(page.total).toBe(4);
    // `offset` pages the list rather than filtering it, so the total is the same
    // on a page past the end.
    expect(store.listTurns({ offset: 10 })).toEqual({ rows: [], total: 4 });
  });

  it('filters turns by outcome and by time', async () => {
    const store = await openStore('turn-filter.db');
    store.recordTurn(turn({ seq: 1, saidAt: 1000 }));
    store.recordTurn(turn({ seq: 2, saidAt: 2000, outcome: 'timeout' }));
    store.recordTurn(turn({ seq: 3, saidAt: 3000, outcome: 'silent' }));

    expect(store.listTurns({ outcome: 'timeout' })).toEqual({
      rows: [expect.objectContaining({ seq: 2 })],
      total: 1,
    });
    expect(
      store.listTurns({ sinceMs: 2000 }).rows.map((row) => row.seq),
    ).toEqual([3, 2]);
    expect(store.listTurns({ outcome: 'ok', sinceMs: 2000 })).toEqual({
      rows: [],
      total: 0,
    });
    expect(store.listTurns({ outcome: 'ok', sinceMs: 1000 }).total).toBe(1);
  });

  it('counts turns and groups the outcomes', async () => {
    const empty = await openStore('turn-stats-empty.db');
    expect(empty.countTurns()).toBe(0);
    expect(empty.stats()).toEqual({
      records: 0,
      turns: 0,
      captions: 0,
      turnOutcomes: { ok: 0, silent: 0, refused: 0, failed: 0 },
    });

    const store = await openStore('turn-stats.db');
    await store.record(record({ frameSeq: 1 }));
    await store.record(record({ frameSeq: 2 }));
    const outcomes: TurnOutcome[] = [
      'ok',
      'ok',
      'silent',
      'none',
      'language-mismatch',
      'too-much',
      'timeout',
      'error',
    ];
    outcomes.forEach((outcome, i) =>
      store.recordTurn(turn({ seq: i + 1, outcome })),
    );

    expect(store.countTurns()).toBe(8);
    expect(store.stats()).toEqual({
      records: 2,
      turns: 8,
      captions: 0,
      turnOutcomes: { ok: 2, silent: 1, refused: 3, failed: 2 },
    });
  });

  it('defaults to 2000 turns', async () => {
    const store = await openStore('turn-default-cap.db');
    expect(DEFAULT_MAX_TURNS).toBe(2000);
    expect(store.countTurns()).toBe(0);
  });
});

describeSqlite('turn retention and clearing', () => {
  it('trims turns to maxTurns and leaves the frames alone', async () => {
    const store = await openStore('turn-trim.db', { maxTurns: 3, maxRows: 50 });
    await store.record(record({ frameSeq: 1 }));
    await store.record(record({ frameSeq: 2 }));
    for (const seq of [1, 2, 3, 4, 5]) {
      store.recordTurn(turn({ seq, saidAt: 1_700_000_000_000 + seq * 1000 }));
    }

    expect(store.countTurns()).toBe(3);
    expect(store.listTurns().rows.map((row) => row.seq)).toEqual([5, 4, 3]);
    expect(await store.count()).toBe(2);
  });

  it('keeps turns through a frame trim', async () => {
    const store = await openStore('frame-trim.db', {
      maxRows: 2,
      maxTurns: 50,
    });
    store.recordTurn(turn({ seq: 1 }));
    for (let i = 1; i <= 5; i++) await store.record(record({ frameSeq: i }));

    expect(await store.count()).toBe(2);
    expect(store.countTurns()).toBe(1);
    expect(store.stats().turns).toBe(1);
  });

  it('clears turns without touching the frames', async () => {
    const store = await openStore('turn-clear.db');
    await store.record(record({ frameSeq: 1 }));
    store.recordTurn(turn({ seq: 1 }));
    store.recordTurn(turn({ seq: 2 }));

    expect(store.clearTurns()).toEqual({ ok: true, removed: 2 });
    expect(store.countTurns()).toBe(0);
    expect(store.listTurns()).toEqual({ rows: [], total: 0 });
    expect(await store.count()).toBe(1);
    // An already empty table is not a failure.
    expect(store.clearTurns()).toEqual({ ok: true, removed: 0 });
  });

  it('clears frames without touching the turns', async () => {
    const store = await openStore('frame-clear.db');
    await store.record(record({ frameSeq: 1 }));
    store.recordTurn(turn({ seq: 1 }));
    await store.clear();

    expect(await store.count()).toBe(0);
    expect(store.countTurns()).toBe(1);
  });

  it('clears both tables at once', async () => {
    const store = await openStore('clear-all.db');
    await store.record(record({ frameSeq: 1 }));
    store.recordTurn(turn({ seq: 1 }));

    expect(store.clearAll()).toBe(true);
    expect(store.countTurns()).toBe(0);
    expect(await store.count()).toBe(0);
    expect(store.stats()).toEqual({
      records: 0,
      turns: 0,
      captions: 0,
      turnOutcomes: { ok: 0, silent: 0, refused: 0, failed: 0 },
    });
  });
});

describeSqlite('turns after close', () => {
  it('answers without throwing, where the frame methods throw', async () => {
    const store = await openStore('turn-closed.db');
    await store.record(record({ frameSeq: 1 }));
    expect(store.recordTurn(turn({ seq: 1 }))).toBe(true);
    store.close();

    expect(store.recordTurn(turn({ seq: 2 }))).toBe(false);
    expect(store.listTurns()).toEqual({ rows: [], total: 0 });
    expect(store.countTurns()).toBe(0);
    expect(store.stats()).toEqual({
      records: 0,
      turns: 0,
      captions: 0,
      turnOutcomes: { ok: 0, silent: 0, refused: 0, failed: 0 },
    });
    expect(store.clearTurns()).toEqual({
      ok: false,
      error: 'history store is closed',
      removed: 0,
    });
    expect(store.clearAll()).toBe(false);
    await expect(store.count()).rejects.toThrow(/closed/);
  });
});

describeSqlite('a file from an earlier schema', () => {
  it('opens it, keeps its frames, and gains the tables it is missing', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const path = join(dir, 'v1.db');
    const created = await openHistory({ path });
    if ('failure' in created)
      throw new Error(`openHistory failed: ${created.failure.reason}`);
    await created.store.record(record({ frameSeq: 1 }));
    created.store.close();

    // Put the file back the way the previous build left it.
    const older = new DatabaseSync(path);
    older.exec(
      'DROP TABLE turns;\nDROP TABLE captions;\nPRAGMA user_version = 1;',
    );
    older.close();

    const opened = await openHistory({ path });
    if ('failure' in opened)
      throw new Error(`openHistory failed: ${opened.failure.reason}`);
    const store = opened.store;
    open.push(store);

    expect(await store.count()).toBe(1);
    expect(store.countTurns()).toBe(0);
    expect(store.recordTurn(turn({ seq: 1 }))).toBe(true);
    expect(store.countTurns()).toBe(1);
    expect(await store.count()).toBe(1);

    const file = new DatabaseSync(path);
    expect(file.prepare('PRAGMA user_version').get()).toEqual({
      user_version: 5,
    });
    file.close();
  });

  it('adds the caption columns an earlier table lacks', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const path = join(dir, 'v3.db');
    const original = await openStore('v3.db');
    expect(original.recordCaption(caption())).toBe(true);
    original.close();
    const older = new DatabaseSync(path);
    older.exec(
      'ALTER TABLE captions DROP COLUMN untranslated;\nALTER TABLE captions DROP COLUMN warning;\n' +
        'ALTER TABLE captions DROP COLUMN steps;\nALTER TABLE turns DROP COLUMN steps;\n' +
        'ALTER TABLE captions DROP COLUMN audio_ms;\nALTER TABLE turns DROP COLUMN audio_ms;\n' +
        'ALTER TABLE captions DROP COLUMN ready_at;\nALTER TABLE turns DROP COLUMN ready_at;\n' +
        'ALTER TABLE captions DROP COLUMN shared_steps;\n' +
        'ALTER TABLE captions DROP COLUMN standard_rule;\n' +
        'ALTER TABLE records DROP COLUMN steps;',
    );
    older.close();

    const store = await openStore('v3.db');
    expect(store.listCaptions().rows[0]?.sharedSteps).toEqual([]);
    await store.record(record());
    expect((await store.get(1))?.steps).toEqual(record().steps);
    const timed = turn({ audioMs: 3_200, readyAt: 1_700_000_011_000 });
    expect(store.recordTurn(timed)).toBe(true);
    expect(store.listTurns().rows[0]).toEqual(timed);
    const partial = caption({
      seq: 2,
      audioMs: 3_500,
      readyAt: 1_700_000_021_000,
      sharedSteps: [{ step: 'rewrite', ms: 900, model: 'qwen3:4b' }],
      standardRule: 'the model refused to rewrite it',
      outcome: 'partial',
      untranslated: 'One sentence.',
      warning: 'Check the numbers: 62',
    });
    expect(store.recordCaption(partial)).toBe(true);
    expect(store.listCaptions().rows[0]).toEqual(partial);
  });
});

/* ------------------------------------------------------------------------ *
 * Captions
 * ------------------------------------------------------------------------ */

function caption(over: Partial<CaptionRecord> = {}): CaptionRecord {
  return {
    seq: 1,
    segment: 1,
    saidAt: 1_700_000_020_000,
    channel: 'en',
    variety: 'en',
    roomVariety: 'ar-eg',
    source: '\u0645\u062a\u0649 \u0646\u0633\u062a\u0631\u062f\u061f',
    text: 'When do we ship?',
    rewritten: true,
    outcome: 'ok',
    latencyMs: 810,
    steps: [{ step: 'queue', ms: 40 }],
    sharedSteps: [],
    transcribeModel: 'gemma4:e4b',
    translateModel: 'qwen3:4b',
    ...over,
  };
}

describeSqlite('captions', () => {
  it('stores a caption and reads it back whole', async () => {
    const store = await openStore('caption-roundtrip.db');
    await store.record(record({ frameSeq: 1 }));
    store.recordTurn(turn({ seq: 1 }));
    expect(store.recordCaption(caption())).toBe(true);
    expect(store.recordCaption(caption({ seq: 2, channel: 'de' }))).toBe(true);

    const { rows, total } = store.listCaptions();
    expect(total).toBe(2);
    // Newest first, and a caption never disturbs the frames or the turns.
    expect(rows.map((row) => row.channel)).toEqual(['de', 'en']);
    expect(rows[1]).toEqual(caption());
    expect(await store.count()).toBe(1);
    expect(store.countTurns()).toBe(1);
    expect(store.countCaptions()).toBe(2);
  });

  it('keeps the rule of a caption that fell back to the room\u2019s words', async () => {
    const store = await openStore('caption-rule.db');
    store.recordCaption(
      caption({
        outcome: 'source-only',
        rule: 'source-letters',
        rewritten: false,
      }),
    );

    expect(store.listCaptions().rows[0]).toMatchObject({
      outcome: 'source-only',
      rule: 'source-letters',
      rewritten: false,
    });
    expect(store.listCaptions().rows[0]?.rule).toBe('source-letters');
  });

  it('filters by channel and outcome, and pages without changing the total', async () => {
    const store = await openStore('caption-filters.db');
    store.recordCaption(caption({ seq: 1, saidAt: 1000 }));
    store.recordCaption(
      caption({ seq: 2, saidAt: 2000, channel: 'de', outcome: 'source-only' }),
    );
    store.recordCaption(caption({ seq: 3, saidAt: 3000, channel: 'de' }));

    expect(store.listCaptions({ channel: 'de' }).total).toBe(2);
    expect(store.listCaptions({ outcome: 'source-only' }).total).toBe(1);
    expect(store.listCaptions({ sinceMs: 2000 }).total).toBe(2);
    expect(store.listCaptions({ sinceMs: 2001 }).total).toBe(1);
    expect(store.listCaptions({ channel: 'de', sinceMs: 2500 }).total).toBe(1);
    const page = store.listCaptions({ limit: 1, offset: 1 });
    expect(page.rows).toHaveLength(1);
    expect(page.total).toBe(3);
  });

  it('trims captions to its own cap and leaves the other tables alone', async () => {
    const store = await openStore('caption-cap.db', { maxCaptions: 2 });
    await store.record(record({ frameSeq: 1 }));
    store.recordTurn(turn({ seq: 1 }));
    for (let i = 1; i <= 5; i++)
      store.recordCaption(caption({ seq: i, saidAt: 1000 + i }));

    expect(store.countCaptions()).toBe(2);
    expect(store.listCaptions().rows.map((row) => row.seq)).toEqual([5, 4]);
    expect(store.countTurns()).toBe(1);
    expect(await store.count()).toBe(1);
  });

  it('counts captions in the stats and clears only them', async () => {
    const store = await openStore('caption-clear.db');
    await store.record(record({ frameSeq: 1 }));
    store.recordTurn(turn({ seq: 1 }));
    store.recordCaption(caption({ seq: 1 }));
    store.recordCaption(caption({ seq: 2 }));

    expect(store.stats()).toMatchObject({
      records: 1,
      turns: 1,
      captions: 2,
    });
    expect(store.clearCaptions()).toEqual({ ok: true, removed: 2 });
    expect(store.countCaptions()).toBe(0);
    expect(store.countTurns()).toBe(1);
    expect(await store.count()).toBe(1);

    expect(store.clearAll()).toBe(true);
    expect(store.stats()).toEqual({
      records: 0,
      turns: 0,
      captions: 0,
      turnOutcomes: { ok: 0, silent: 0, refused: 0, failed: 0 },
    });
  });

  it('answers without throwing after the store is closed', async () => {
    const store = await openStore('caption-closed.db');
    expect(store.recordCaption(caption())).toBe(true);
    store.close();

    expect(store.recordCaption(caption({ seq: 2 }))).toBe(false);
    expect(store.listCaptions()).toEqual({ rows: [], total: 0 });
    expect(store.countCaptions()).toBe(0);
    expect(store.clearCaptions()).toEqual({
      ok: false,
      error: 'history store is closed',
      removed: 0,
    });
  });

  it('caps at the documented default when the host says nothing', async () => {
    await openStore('caption-default-cap.db');
    expect(DEFAULT_MAX_CAPTIONS).toBeGreaterThan(0);
    // The cap is enforced on write, not by a timer a host could forget.
    const small = await openStore('caption-small-cap.db', { maxCaptions: 1 });
    small.recordCaption(caption({ seq: 1, saidAt: 1000 }));
    small.recordCaption(caption({ seq: 2, saidAt: 2000 }));
    expect(small.listCaptions().rows.map((row) => row.seq)).toEqual([2]);
  });
});
