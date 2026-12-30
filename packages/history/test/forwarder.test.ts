/**
 * The forwarder is the part a host actually calls, so the tests cover the two
 * promises it makes: `flush()` really does wait for every queued write, and a
 * store that fails says so exactly once instead of on every frame.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  forwardAnalyses,
  forwardCaptions,
  openHistory,
  type HistoryStore,
} from '../src/index.js';
import type {
  AnalysisRecord,
  CaptionRecord,
} from '@web3web4/privatic-core/types';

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
  open.push(opened.store);
  return opened.store;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'privatic-history-forward-'));
});

afterEach(() => {
  for (const store of open.splice(0)) store.close();
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** One caption of one segment of one room. */
function caption(over: Partial<CaptionRecord> = {}): CaptionRecord {
  return {
    seq: 1,
    segment: 1,
    saidAt: 1_700_000_000_000,
    channel: 'ar!',
    variety: 'ar',
    roomVariety: 'ar-eg',
    source: 'قال المتحدث كذا',
    text: 'قال المتحدث كذا',
    rewritten: true,
    outcome: 'ok',
    latencyMs: 1200,
    steps: [],
    sharedSteps: [],
    transcribeModel: 'gemma4:e4b',
    translateModel: 'qwen3:4b',
    ...over,
  };
}

describe('forwardCaptions', () => {
  it('writes every caption it is given, and needs no flush', async () => {
    const store = await storeFor('captions.db');
    const forward = forwardCaptions(store, () => {});
    forward(caption());
    forward(caption({ seq: 2, channel: 'en' }));

    // Synchronous by design: a caption is a small row, and a session that has to
    // await the record would drop captions when the disk is slow.
    expect(store.countCaptions()).toBe(2);
    expect(store.listCaptions().rows[0]?.channel).toBe('en');
  });

  it('reports a store that says no, such as a closed one, and stops trying', () => {
    const failures: string[] = [];
    const store = {
      recordCaption: () => false,
    } as unknown as HistoryStore;

    const forward = forwardCaptions(store, (message) => failures.push(message));
    forward(caption());
    forward(caption({ seq: 2 }));

    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('closed');
  });

  it('reports a store that throws, and never throws at the session', () => {
    const failures: string[] = [];
    const store = {
      recordCaption: () => {
        throw new Error('disk full');
      },
    } as unknown as HistoryStore;

    const forward = forwardCaptions(store, (message) => failures.push(message));
    expect(() => forward(caption())).not.toThrow();
    expect(() => forward(caption({ seq: 2 }))).not.toThrow();

    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('disk full');
  });
});

describe('forwardAnalyses', () => {
  it('writes every record it is given', async () => {
    const store = await storeFor('forward.db');
    const forward = forwardAnalyses(store, () => {});
    forward(record({ text: 'a door' }));
    forward(record({ text: 'a window', capturedAt: 1_700_000_001_000 }));
    await forward.flush();
    expect(await store.count()).toBe(2);
  });

  it('returns before the write has landed', async () => {
    const store = await storeFor('fire-and-forget.db');
    const forward = forwardAnalyses(store, () => {});
    expect(forward(record())).toBeUndefined();
    await forward.flush();
    expect(await store.count()).toBe(1);
  });

  it('flush waits for the accepted writes', async () => {
    const store = await storeFor('flush.db');
    const forward = forwardAnalyses(store, () => {});
    forward(record());
    await forward.flush();
    expect(await store.count()).toBe(1);
  });

  it('reports a broken store once and stops trying', async () => {
    const failures: string[] = [];
    const broken = {
      record: () => Promise.reject(new Error('disk full')),
    } as unknown as HistoryStore;

    const forward = forwardAnalyses(broken, (message) =>
      failures.push(message),
    );
    forward(record());
    await forward.flush();
    forward(record());
    await forward.flush();

    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('disk full');
  });

  it('reports a store that throws synchronously, such as a closed one', async () => {
    const failures: string[] = [];
    const store = await storeFor('closed.db');
    const forward = forwardAnalyses(store, (message) => failures.push(message));
    store.close();
    expect(() => forward(record())).not.toThrow();
    await forward.flush();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('closed');
  });
});
