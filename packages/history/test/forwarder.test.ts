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
  openHistory,
  type HistoryStore,
} from '../src/index.js';
import type { AnalysisRecord } from '@web3web4/privatic-core/types';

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
