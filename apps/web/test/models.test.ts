/**
 * What `/models` lists, and the downloads behind its buttons.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { downloadText, modelRows } from '../src/components/model-rows.js';
import { ModelDownloads } from '../src/server/downloads.js';
import type {
  InstalledModelDto,
  ModelFactsDto,
  ModelRating,
} from '../src/shared/protocol.js';

const installed = (
  name: string,
  takes: InstalledModelDto['takes'],
): InstalledModelDto => ({
  name,
  vision: takes.includes('vision'),
  takes,
  sizeBytes: 1_000_000_000,
});

const fact = (
  name: string,
  rating: ModelRating,
  offer = true,
): ModelFactsDto => ({
  job: 'speech',
  name,
  sizeBytes: 2e9,
  offer,
  rating,
  speed: '1 s',
  quality: 'q',
});

describe('modelRows', () => {
  const lists = {
    models: [
      installed('other:1b', ['audio', 'text']),
      installed('weak:1b', ['audio', 'text']),
      installed('lfm3-omni:latest', ['audio', 'text']),
      installed('silent:1b', ['text']),
    ],
    facts: [
      fact('later:1b', 'good'),
      fact('gemma4:e4b', 'best'),
      fact('weak:1b', 'poor', false),
      fact('dropped:1b', 'poor', false),
      fact('lfm3-omni', 'fair'),
    ],
    loaded: [{ name: 'lfm3-omni:latest', bytes: 3e9, contextLength: 262_144 }],
  };

  it('lists a model this app runs before it is installed', () => {
    const facts = [{ ...fact('cohere:2b', 'best', false), local: true }];
    const rows = modelRows('speech', { models: [], facts, loaded: [] }, [], []);
    expect(rows.map((r) => [r.name, r.installed, r.local])).toEqual([
      ['cohere:2b', false, true],
    ]);
  });

  it('lists what is in use, then tried, then offered, then the rest', () => {
    const rows = modelRows(
      'speech',
      lists,
      [],
      [{ label: 'Talk', model: 'lfm3-omni' }],
    );
    expect(
      rows.map((r) => [r.name, r.installed, r.facts?.rating ?? null]),
    ).toEqual([
      // The same model under its short name is one row, not two.
      ['lfm3-omni:latest', true, 'fair'],
      ['weak:1b', true, 'poor'],
      ['gemma4:e4b', false, 'best'],
      ['later:1b', false, 'good'],
      // `dropped:1b` was tried, does badly and is not offered.
      ['other:1b', true, null],
    ]);
    expect(rows[0]?.loaded?.bytes).toBe(3e9);
    expect(rows[1]?.loaded).toBeNull();
  });

  it('keeps a model in use that cannot do the job, and says so', () => {
    const rows = modelRows(
      'speech',
      lists,
      [],
      [{ label: 'Talk', model: 'silent:1b' }],
    );
    expect(rows.find((r) => r.name === 'silent:1b')?.fits).toBe(false);
  });
});

describe('downloadText', () => {
  it('gives a share once the size is known', () => {
    const base = { model: 'm', status: 'pulling', error: null };
    expect(downloadText({ ...base, completedBytes: 0, totalBytes: 0 })).toBe(
      'pulling',
    );
    expect(
      downloadText({ ...base, completedBytes: 1e9, totalBytes: 4e9 }),
    ).toBe('25% of 4.0 GB · pulling');
  });
});

describe('ModelDownloads', () => {
  let server: Server;
  let baseUrl = '';
  let fail = true;
  let requests = 0;

  beforeAll(async () => {
    server = createServer((req, res) => {
      requests += 1;
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        if (body.includes('slow')) {
          res.writeHead(200);
          res.write('{"status":"pulling manifest"}\n');
          return;
        }
        res.end(fail ? '{"error":"disk full"}\n' : '{"status":"success"}\n');
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', () => resolve()),
    );
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  const events = () => ({ changed: vi.fn(), done: vi.fn(), failed: vi.fn() });

  it('keeps a failure with its reason until it is retried', async () => {
    const seen = events();
    const downloads = new ModelDownloads(seen);
    downloads.start('m', { baseUrl });
    await vi.waitFor(() => expect(seen.failed).toHaveBeenCalled());
    expect(downloads.list()).toMatchObject([
      { model: 'm', error: 'disk full' },
    ]);

    fail = false;
    downloads.start('m', { baseUrl });
    await vi.waitFor(() => expect(seen.done).toHaveBeenCalledWith('m'));
    expect(downloads.list()).toEqual([]);
  });

  it('starts one request for a model, and forgets a cancelled one', async () => {
    const seen = events();
    const downloads = new ModelDownloads(seen);
    const before = requests;
    downloads.start('slow', { baseUrl });
    downloads.start('slow:latest', { baseUrl });
    await vi.waitFor(() => expect(requests).toBe(before + 1));
    downloads.cancel('slow');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(downloads.list()).toEqual([]);
    expect(seen.failed).not.toHaveBeenCalled();
    expect(requests).toBe(before + 1);
  });
});
