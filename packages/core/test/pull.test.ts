/**
 * A download is long and can fail half way, so the cases that matter are the
 * ones where the page must not claim a model arrived: an error line, a stream
 * that stops early and a server that goes silent.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { pullModel } from '../src/llm/pull.js';
import type { PullProgress } from '../src/types.js';

let server: Server;
let baseUrl = '';
/** Lines the next request answers with; `null` leaves the stream open. */
let reply: (string | null)[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    for (const line of reply) {
      if (line === null) return;
      res.write(line);
    }
    res.end();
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

const line = (body: object): string => `${JSON.stringify(body)}\n`;

describe('pullModel', () => {
  it('adds up the files, across lines split between chunks', async () => {
    const second = line({
      status: 'pulling b',
      digest: 'b',
      total: 50,
      completed: 50,
    });
    reply = [
      line({ status: 'pulling a', digest: 'a', total: 100, completed: 40 }),
      second.slice(0, 10),
      second.slice(10),
      line({ status: 'success' }),
    ];
    const seen: PullProgress[] = [];
    await pullModel('m', { baseUrl, onProgress: (p) => seen.push(p) });
    expect(seen.at(-1)).toEqual({
      status: 'success',
      completedBytes: 90,
      totalBytes: 150,
    });
  });

  it('fails with the reason the server gives', async () => {
    reply = [line({ error: 'pull model manifest: file does not exist' })];
    await expect(pullModel('nope', { baseUrl })).rejects.toThrow(
      /file does not exist/,
    );
  });

  it('fails when the stream ends without success', async () => {
    reply = [line({ status: 'pulling manifest' })];
    await expect(pullModel('m', { baseUrl })).rejects.toThrow(/before Ollama/);
  });

  it('stops a server that goes silent', async () => {
    reply = [line({ status: 'pulling manifest' }), null];
    await expect(
      pullModel('m', { baseUrl, idleTimeoutMs: 100 }),
    ).rejects.toThrow(/sent nothing/);
  });
});
