/**
 * Tests for the audio request, against a stub server.
 *
 * The contract being locked here is the one the real server was measured on:
 * `POST /v1/audio/transcriptions`, a multipart body whose `file` part is the WAV,
 * and a 400 that means "this model cannot listen" rather than "try again".
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  OllamaTranscriber,
  TranscribeError,
  audioFailure,
} from '../src/llm/transcribe.js';
import { toWav16kMono } from '../src/audio/pcm.js';

interface Reply {
  status?: number;
  body?: unknown;
  delayMs?: number;
  hang?: boolean;
}

interface Captured {
  url: string;
  method: string;
  headers: IncomingMessage['headers'];
  raw: string;
  contentType: string;
}

class StubServer {
  private replies: Reply[] = [];
  readonly requests: Captured[] = [];
  private readonly server: Server = createServer(
    (req, res) => void this.handle(req, res),
  );

  static async start(): Promise<StubServer> {
    const stub = new StubServer();
    await new Promise<void>((resolve) =>
      stub.server.listen(0, '127.0.0.1', () => resolve()),
    );
    return stub;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  queue(...replies: Reply[]): void {
    this.replies.push(...replies);
  }

  heard(text: string): void {
    this.queue({ body: { text } });
  }

  last(): Captured {
    const last = this.requests[this.requests.length - 1];
    if (!last) throw new Error('stub received no request');
    return last;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** One reply per request; a request with nothing queued is answered empty. */
  private next(): Reply {
    return this.replies.shift() ?? { body: { text: '' } };
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    this.requests.push({
      url: req.url ?? '',
      method: req.method ?? '',
      headers: req.headers,
      raw: Buffer.concat(chunks).toString('latin1'),
      contentType: String(req.headers['content-type'] ?? ''),
    });
    const reply = this.next();
    if (reply.hang) return;
    if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
    const body =
      typeof reply.body === 'string'
        ? reply.body
        : JSON.stringify(reply.body ?? { text: '' });
    res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
    res.end(body);
  }
}

const wav = toWav16kMono(Buffer.alloc(3200));

let stub: StubServer;
beforeAll(async () => {
  stub = await StubServer.start();
});
afterAll(async () => {
  await stub.stop();
});

function client(timeoutMs = 3000, authorization?: string): OllamaTranscriber {
  return new OllamaTranscriber({
    baseUrl: stub.baseUrl,
    model: 'gemma4:e4b',
    timeoutMs,
    authorization,
  });
}

describe('transcribe', () => {
  it('drops its own instructions when the model writes them down', async () => {
    stub.heard(
      'Good morning. Follow these specific instructions for formatting the answer: * Only output the transcription, with no newlines. * When transcribing numbers, write the digits, i.e. write 1.7 and not one point seven, and write 3 instead of three.',
    );
    expect(await client().transcribe(wav)).toBe('Good morning.');
  });

  it('posts the recording to the OpenAI-compatible route', async () => {
    stub.heard('merhaba');
    expect(await client().transcribe(wav)).toBe('merhaba');
    const req = stub.last();
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/audio/transcriptions');
    expect(req.contentType).toContain('multipart/form-data');
  });

  it('names the model and sends the WAV as the file part', async () => {
    stub.heard('hello');
    await client().transcribe(wav);
    const raw = stub.last().raw;
    expect(raw).toContain('name="model"');
    expect(raw).toContain('gemma4:e4b');
    expect(raw).toContain('name="file"');
    expect(raw).toContain('filename="turn.wav"');
    expect(raw).toContain('audio/wav');
    // The bytes really are the recording, not an empty part.
    expect(raw).toContain('RIFF');
  });

  it('passes the language as a hint only when given one', async () => {
    stub.heard('x');
    await client().transcribe(wav);
    expect(stub.last().raw).not.toContain('name="language"');

    stub.heard('x');
    await client().transcribe(wav, 'tr');
    expect(stub.last().raw).toContain('name="language"');
    expect(stub.last().raw).toContain('tr');
  });

  it('names the candidate languages instead of the hint', async () => {
    stub.heard('x');
    await new OllamaTranscriber({
      baseUrl: stub.baseUrl,
      model: 'cohere-transcribe-2.0',
      timeoutMs: 3000,
      candidates: ['de', 'tr'],
    }).transcribe(wav, 'de');
    expect(stub.last().raw).toContain('name="languages"');
    expect(stub.last().raw).toContain('de,tr');
    expect(stub.last().raw).not.toContain('name="language"');
  });

  it('sends no authorization header for a local server with no token', async () => {
    stub.heard('x');
    await client().transcribe(wav);
    expect(stub.last().headers.authorization).toBeUndefined();
  });

  it('normalises a bare token to a Bearer credential', async () => {
    stub.heard('x');
    await client(3000, 'abc123').transcribe(wav);
    expect(stub.last().headers.authorization).toBe('Bearer abc123');
  });

  it('reports a recording that says nothing as an empty answer, not a failure', async () => {
    stub.heard('');
    expect(await client().transcribe(wav)).toBe('');
  });

  it('cuts the call off at its own deadline', async () => {
    stub.queue({ hang: true });
    const started = Date.now();
    await expect(client(250).transcribe(wav)).rejects.toThrow(/aborted/i);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('names a model that cannot listen as a setting to change', async () => {
    stub.queue({
      status: 400,
      body: { error: { message: 'this model does not support audio input' } },
    });
    const err = await client()
      .transcribe(wav)
      .then(() => null)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TranscribeError);
    expect((err as TranscribeError).stage).toBe('audio-unsupported');
  });

  it('names an unreachable server', async () => {
    const dead = new OllamaTranscriber({
      baseUrl: 'http://127.0.0.1:1',
      model: 'm',
      timeoutMs: 1500,
    });
    const err = await dead.transcribe(wav).catch((e: unknown) => e);
    expect((err as TranscribeError).stage).toBe('unreachable');
  });
});

describe('audioFailure', () => {
  it('recognises the refusals that mean "pick another model"', () => {
    for (const m of [
      'this model does not support audio input',
      'no audio in request',
      'media expansion produced no tokens',
    ]) {
      expect(audioFailure(m), m).toBe('audio-unsupported');
    }
  });

  it('leaves anything else a plain failure', () => {
    expect(audioFailure('upstream 502')).toBe('failed');
  });
});
