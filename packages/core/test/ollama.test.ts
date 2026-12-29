/**
 * OllamaVision is the only thing in core that talks to the outside world, and
 * the interesting behaviour is all in the edges: what we ask for, and what we
 * refuse to hand back (chain-of-thought must never reach the speaker).
 *
 * So every test here runs against a stub `node:http` server bound to an
 * ephemeral port on 127.0.0.1. Nothing in this file needs a running Ollama, and
 * nothing here may touch the real one on 127.0.0.1:11434.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  isReasoningModel,
  redactEndpoint,
  redactSecrets,
} from '../src/llm/endpoint.js';
import {
  OllamaVision,
  PREFERRED_MODEL,
  TruncatedAnswerError,
  type OllamaConfig,
} from '../src/vision/ollama.js';
import {
  MODE_ORDER,
  resolvePrompt,
  systemPrompt,
} from '../src/vision/prompts.js';
import { setLogSink, type LogSink } from '../src/logger.js';

/* ------------------------------------------------------------------------ *
 * Stub Ollama
 * ------------------------------------------------------------------------ */

/** One canned answer for POST /api/generate (or GET /api/tags). */
interface Reply {
  /** HTTP status to answer with. Default 200. */
  status?: number;
  /** Body to send. Objects are JSON-encoded, strings are sent as text. */
  body?: unknown;
  /** Milliseconds to hold the connection open before answering. */
  delayMs?: number;
  /** Never answer at all - the client's own timeout has to fire. */
  hang?: boolean;
}

/** Body the stub expects, narrowed to the fields under test. */
interface GenerateRequest {
  model?: string;
  system?: string;
  prompt?: string;
  images?: string[];
  stream?: boolean;
  think?: boolean;
  keep_alive?: string;
  options?: {
    temperature?: number;
    num_predict?: number;
    thinking_budget?: number;
  };
}

class StubOllama {
  /** Queue consumed front-to-back; the last entry repeats once it is empty. */
  private readonly replies: Reply[] = [];
  readonly requests: {
    url: string;
    body: GenerateRequest;
    raw: string;
    headers: IncomingHttpHeaders;
  }[] = [];

  private pending: (() => void)[] = [];
  private readonly server: Server = createServer((req, res) => {
    void this.handle(req, res);
  });

  static async start(): Promise<StubOllama> {
    const stub = new StubOllama();
    await new Promise<void>((resolve) =>
      stub.server.listen(0, '127.0.0.1', () => resolve()),
    );
    return stub;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** Number of /api/generate calls received. */
  get generateCount(): number {
    return this.requests.filter((r) => r.url === '/api/generate').length;
  }

  lastGenerate(): GenerateRequest {
    const seen = this.requests.filter((r) => r.url === '/api/generate');
    const last = seen[seen.length - 1];
    if (!last) throw new Error('stub received no /api/generate request');
    return last.body;
  }

  /** @param replies one reply per expected request; the last one repeats. */
  queue(...replies: Reply[]): void {
    this.replies.push(...replies);
  }

  /** Convenience for the normal "the model answered" case. */
  answer(response: string, extra: Record<string, unknown> = {}): void {
    this.queue({ body: { response, ...extra } });
  }

  /** A thinking-only reply: Ollama's shape when the budget ran out mid-reasoning. */
  thinkingOnly(thinking = 'let me look at this image...'): void {
    this.queue({ body: { response: '', thinking, done_reason: 'length' } });
  }

  private nextReply(): Reply {
    return this.replies.length > 1
      ? this.replies.shift()!
      : (this.replies[0] ?? { body: { response: '' } });
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const url = req.url ?? '';
    this.requests.push({
      url,
      raw,
      headers: req.headers,
      body: raw ? (JSON.parse(raw) as GenerateRequest) : {},
    });

    const reply = this.nextReply();
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.pending.push(release);
    if (reply.hang) {
      await gate;
      return; // the client gave up; close() will finish the socket
    }
    if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));

    const status = reply.status ?? 200;
    const body =
      typeof reply.body === 'string'
        ? reply.body
        : JSON.stringify(reply.body ?? {});
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body);
  }

  /** Release hung handlers and close, so no socket or timer outlives a test. */
  async close(): Promise<void> {
    for (const release of this.pending.splice(0)) release();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }
}

/* ------------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------------ */

const JPEG = Buffer.from('fake-jpeg-bytes');

/** Config with everything pinned, so a test only varies what it cares about. */
function config(over: Partial<OllamaConfig> = {}): OllamaConfig {
  return {
    baseUrl: 'http://127.0.0.1:9', // never used: tests always pass the stub url
    model: 'test-vl',
    timeoutMs: 30_000,
    temperature: 0.2,
    numPredict: 64,
    ...over,
  };
}

/** Thinking headroom the client adds by default (see THINKING_RESERVE). */
const DEFAULT_RESERVE = 512;

let stub: StubOllama;
const previousSink = { current: null as LogSink | null };

/** A vision client pointed at the stub server. */
function client(over: Partial<OllamaConfig> = {}): OllamaVision {
  return new OllamaVision(config({ baseUrl: stub.baseUrl, ...over }));
}

function describeFrame(
  over: Partial<OllamaConfig> = {},
  prompt = 'what is in view?',
): Promise<{ text: string; latencyMs: number }> {
  return client(over).describe({ system: 'sys', prompt, jpeg: JPEG });
}

beforeEach(async () => {
  previousSink.current = setLogSink(() => {}); // ollama warns on retries and failed pings
  stub = await StubOllama.start();
});

afterEach(async () => {
  await stub.close();
});

afterAll(() => {
  setLogSink(previousSink.current);
});

/* ------------------------------------------------------------------------ *
 * Request shape
 * ------------------------------------------------------------------------ */

describe('textPass', () => {
  const pass = (prompt: string) =>
    client().textPass({
      system: 'sys',
      prompt,
      model: 'test-llm',
      timeoutMs: 5_000,
    });

  it('throws on an answer the cap cut off instead of returning half of it', async () => {
    stub.answer('Der erste Satz und', { done_reason: 'length' });
    await expect(pass('The first sentence.')).rejects.toThrow(
      TruncatedAnswerError,
    );
  });

  it('reports how long the server took to load the model', async () => {
    stub.answer('ok', { done_reason: 'stop', load_duration: 1_500_000_000 });
    const loads: number[] = [];
    await client().textPass({
      system: 'sys',
      prompt: 'p',
      model: 'test-llm',
      timeoutMs: 5_000,
      onLoad: (ms) => loads.push(ms),
    });
    expect(loads).toEqual([1_500]);
  });

  it('allows a long input a longer answer', async () => {
    stub.answer('ok', { done_reason: 'stop' });
    await pass('word '.repeat(1_000));
    expect(stub.lastGenerate().options?.num_predict).toBeGreaterThan(5_000);
  });
});

/* ------------------------------------------------------------------------ *
 * Request shape
 * ------------------------------------------------------------------------ */

describe('request shape', () => {
  it('posts the one-turn generate request the model needs', async () => {
    stub.answer('A mug on the desk.');
    await describeFrame();

    expect(stub.generateCount).toBe(1);
    const body = stub.lastGenerate();
    expect(body.model).toBe('test-vl');
    expect(body.system).toBe('sys');
    expect(body.prompt).toBe('what is in view?');
    expect(body.images).toEqual([JPEG.toString('base64')]);
    expect(body.stream).toBe(false);
    expect(body.think).toBe(false);
    expect(body.options?.temperature).toBe(0.2);
  });

  it('reserves output tokens for thinking on top of the answer cap', async () => {
    stub.answer('ok');
    await describeFrame();
    // num_predict counts thinking tokens too, so the answer cap gets headroom.
    expect(stub.lastGenerate().options?.num_predict).toBe(64 + DEFAULT_RESERVE);
  });

  it('honours maxTokens for a single request', async () => {
    stub.answer('ok');
    await client().describe({
      system: 'sys',
      prompt: 'p',
      jpeg: JPEG,
      maxTokens: 12,
    });
    expect(stub.lastGenerate().options?.num_predict).toBe(12 + DEFAULT_RESERVE);
  });

  it('passes through keepAlive, temperature and thinkingBudget overrides', async () => {
    stub.answer('ok');
    await describeFrame({
      keepAlive: '10m',
      temperature: 0.8,
      thinkingBudget: 40,
    });
    const body = stub.lastGenerate();
    expect(body.keep_alive).toBe('10m');
    expect(body.options?.temperature).toBe(0.8);
    expect(body.options?.thinking_budget).toBe(40);
  });

  it('defaults keep_alive and thinking_budget for a low-latency live feed', async () => {
    stub.answer('ok');
    await describeFrame();
    const body = stub.lastGenerate();
    expect(body.keep_alive).toBe('3m');
    expect(body.options?.thinking_budget).toBe(0);
  });

  it('sends the mode system prompt verbatim for every mode', async () => {
    stub.answer('ok');
    for (const mode of MODE_ORDER) {
      await client().describe({
        system: systemPrompt(mode, 'de'),
        prompt: resolvePrompt(mode, 'the door?', 'de'),
        jpeg: JPEG,
      });
      const body = stub.lastGenerate();
      expect(body.system, mode).toBe(systemPrompt(mode, 'de'));
      expect(body.prompt, mode).toBe(resolvePrompt(mode, 'the door?', 'de'));
    }
    expect(stub.generateCount).toBe(MODE_ORDER.length);
  });
});

/* ------------------------------------------------------------------------ *
 * Answer handling
 * ------------------------------------------------------------------------ */

describe('answer handling', () => {
  it('returns the trimmed answer plus the measured latency', async () => {
    stub.answer('\n\n A red mug sits by the door. \n');
    const result = await describeFrame();
    expect(result.text).toBe('A red mug sits by the door.');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('measures latency across the whole request', async () => {
    stub.queue({ body: { response: 'late' }, delayMs: 120 });
    const result = await describeFrame();
    expect(result.text).toBe('late');
    expect(result.latencyMs).toBeGreaterThanOrEqual(100);
  });

  it('treats a whitespace-only answer as no answer at all', async () => {
    // The engine turns a model failure into a `silent`/`error` event; only the
    // empty *string* returned here would be spoken as nothing.
    stub.answer('   ');
    await expect(describeFrame()).rejects.toThrow(/empty model response/i);
  });

  it('passes a literal "nothing" through for the caller to decide about', async () => {
    // isNone()/the engine own the "don't speak nothing" decision; the client
    // must not second-guess the model by inventing text.
    stub.answer('nothing');
    expect((await describeFrame()).text).toBe('nothing');
  });

  it('keeps the answer clean when the model also emitted chain-of-thought', async () => {
    stub.answer('A chair.', {
      thinking: 'I am considering the shape of the object...',
    });
    const result = await describeFrame();
    // Nothing the model thought may ever be spoken (DESIGN-DECISIONS D3/D4).
    expect(result.text).toBe('A chair.');
  });

  it('reports an empty response body as a readable error', async () => {
    stub.queue({ body: {} });
    await expect(describeFrame()).rejects.toThrow(/empty model response/i);
  });
});

/* ------------------------------------------------------------------------ *
 * Reasoning overflow
 * ------------------------------------------------------------------------ */

describe('reasoning overflow', () => {
  it('never returns chain-of-thought when the budget ran out', async () => {
    stub.thinkingOnly();
    await expect(describeFrame({ thinkingReserve: 0 })).rejects.toThrow(
      /output tokens on reasoning/,
    );
  });

  it('retries once with doubled headroom and returns the answer', async () => {
    stub.thinkingOnly();
    stub.answer('A kettle on the stove.');

    const result = await describeFrame({ thinkingReserve: 256 });

    expect(result.text).toBe('A kettle on the stove.');
    expect(stub.generateCount).toBe(2);
    const requests = stub.requests
      .filter((r) => r.url === '/api/generate')
      .map((r) => r.body);
    expect(requests[0]?.options?.num_predict).toBe(64 + 256);
    expect(requests[1]?.options?.num_predict).toBe(64 + 512);
    // same turn, only the budget changed
    expect(requests[1]?.system).toBe(requests[0]?.system);
    expect(requests[1]?.images).toEqual(requests[0]?.images);
  });

  it('explains how to fix it once the retry also fails', async () => {
    stub.thinkingOnly();
    await expect(describeFrame({ thinkingReserve: 256 })).rejects.toThrow(
      new RegExp(`Raise --thinking-reserve.*${PREFERRED_MODEL}`),
    );
  });

  it('does not retry when the user asked for no chain-of-thought', async () => {
    stub.thinkingOnly();
    await expect(describeFrame({ thinkingReserve: 0 })).rejects.toThrow(
      /This model thinks before answering/,
    );
    expect(stub.generateCount).toBe(1);
  });

  it('skips the retry when there is no time left for it', async () => {
    // A timeout under the 8s retry floor leaves no room for a second request.
    stub.thinkingOnly();
    await expect(
      describeFrame({ timeoutMs: 6_000, thinkingReserve: 256 }),
    ).rejects.toThrow(/Raise --thinking-reserve/);
    expect(stub.generateCount).toBe(1);
  });
});

/* ------------------------------------------------------------------------ *
 * Transport failures
 * ------------------------------------------------------------------------ */

describe('transport failures', () => {
  it('turns a non-2xx response into a readable error with the server message', async () => {
    stub.queue({
      status: 400,
      body: 'Multimodal data provided, but the model does not support images',
    });
    await expect(describeFrame()).rejects.toThrow(
      /Ollama 400: Multimodal data provided/,
    );
  });

  it('truncates a huge error body', async () => {
    stub.queue({ status: 502, body: 'x'.repeat(1_000) });
    const message = await describeFrame().then(
      () => 'no error thrown',
      (e: Error) => e.message,
    );
    expect(message).toBe(`Ollama 502: ${'x'.repeat(300)}`);
  });

  it('names the server when it cannot be reached', async () => {
    // Port 9 (discard) is never listening; nothing else is contacted.
    const dead = new OllamaVision(config({ baseUrl: 'http://127.0.0.1:9' }));
    await expect(
      dead.describe({ system: 's', prompt: 'p', jpeg: JPEG }),
    ).rejects.toThrow(/Ollama not reachable at 127\.0\.0\.1:9/);
  });

  it('reports its own timeout instead of an abort', async () => {
    stub.queue({ hang: true });
    await expect(
      describeFrame({ timeoutMs: 1_000 }),
      'a hanging server must not hang the caller',
    ).rejects.toThrow(/Ollama timed out after 1s/);
  }, 10_000);

  it('aborts on the deadline and reports the time it really waited', async () => {
    // Two bugs meet here: the abort timer used to be `max(1s, timeLeft)`, so a
    // 300ms budget actually waited a second, and the message printed the
    // configured limit (`round(300/1000)` = "after 0s") instead of the truth.
    stub.queue({ hang: true });
    const started = Date.now();
    const message = await describeFrame({ timeoutMs: 300 }).then(
      () => 'no error thrown',
      (e: Error) => e.message,
    );
    const elapsedMs = Date.now() - started;

    expect(message).toMatch(/^Ollama timed out after 0\.\ds$/);
    expect(message).not.toBe('Ollama timed out after 0s');
    expect(
      elapsedMs,
      'must not round the deadline up to a one-second minimum',
    ).toBeLessThan(900);
  }, 10_000);

  it('stops retrying instead of overruning the deadline', async () => {
    // The thinking-retry only happens while at least 8s remain, so the retry
    // can never inherit a fresh full timeout; pin that contract so a future
    // change to the guard cannot silently allow a late second attempt.
    stub.queue({
      delayMs: 1_600,
      body: { response: '', thinking: 'hmm', done_reason: 'length' },
    });
    stub.queue({ hang: true });
    const started = Date.now();
    const message = await describeFrame({ timeoutMs: 2_000 }).then(
      () => 'no error thrown',
      (e: Error) => e.message,
    );

    expect(
      stub.generateCount,
      'no second attempt once the budget is nearly gone',
    ).toBe(1);
    expect(message).toMatch(/Raise --thinking-reserve/);
    expect(Date.now() - started).toBeLessThan(6_000);
  }, 15_000);
});

/* ------------------------------------------------------------------------ *
 * ping / listModels
 * ------------------------------------------------------------------------ */

describe('ping', () => {
  it('is true when the server answers', async () => {
    stub.answer('pong');
    expect(await client().ping()).toBe(true);
  });

  it('is false for an error status - up but broken is not usable', async () => {
    // A 500 from /api/tags means Ollama is running and unhealthy. Reporting
    // "up" would let the health panel claim the model is available and then
    // fail on every frame, so it counts as a failed ping.
    stub.queue({ status: 500, body: 'boom' });
    expect(await client().ping()).toBe(false);
  });

  it('is false for a 503 while the model is still loading', async () => {
    stub.queue({ status: 503, body: 'model not loaded' });
    expect(await client().ping()).toBe(false);
  });

  it('is false when the server is unreachable', async () => {
    expect(await client({ baseUrl: 'http://127.0.0.1:9' }).ping()).toBe(false);
  });
});

describe('listModels', () => {
  it('returns the pulled models with their vision and audio flags', async () => {
    stub.queue({
      body: {
        models: [
          {
            name: 'qwen3-vl:2b-instruct',
            size: 1_900_000_000,
            capabilities: ['completion', 'vision'],
          },
          {
            name: 'gemma4:e4b',
            capabilities: ['completion', 'vision', 'audio'],
          },
          { name: 'aya-expanse:8b', capabilities: ['completion', 'tools'] },
        ],
      },
    });
    expect(await client().listModels()).toEqual([
      {
        name: 'qwen3-vl:2b-instruct',
        vision: true,
        audio: false,
        text: true,
        sizeBytes: 1_900_000_000,
      },
      {
        name: 'gemma4:e4b',
        vision: true,
        audio: true,
        text: true,
        sizeBytes: null,
      },
      {
        name: 'aya-expanse:8b',
        vision: false,
        audio: false,
        text: true,
        sizeBytes: null,
      },
    ]);
  });

  it("reports an unknown vision flag when the server omits the server's capabilities", async () => {
    stub.queue({ body: { models: [{ name: 'llama3.2:3b' }] } });
    expect(await client().listModels()).toEqual([
      {
        name: 'llama3.2:3b',
        vision: null,
        audio: null,
        text: null,
        sizeBytes: null,
      },
    ]);
  });

  it('is empty when the server lists nothing', async () => {
    stub.queue({ body: {} });
    expect(await client().listModels()).toEqual([]);
  });

  it('drops an entry without a name', async () => {
    stub.queue({
      body: {
        models: [
          { capabilities: ['vision'] },
          { name: 'llava:7b', capabilities: ['vision'] },
        ],
      },
    });
    expect(await client().listModels()).toEqual([
      {
        name: 'llava:7b',
        vision: true,
        audio: false,
        text: false,
        sizeBytes: null,
      },
    ]);
  });

  it('fails loudly on an error status', async () => {
    stub.queue({ status: 503, body: 'unavailable' });
    await expect(client().listModels()).rejects.toThrow(/^Ollama 503$/);
  });

  it('reads what is held in memory, with the context it was loaded with', async () => {
    stub.queue({
      body: {
        models: [
          { name: 'm:1b', size: 33_000_000_000, context_length: 262_144 },
          { name: 'old:1b' },
        ],
      },
    });
    expect(await client().listLoadedModels()).toEqual([
      { name: 'm:1b', bytes: 33_000_000_000, contextLength: 262_144 },
      { name: 'old:1b', bytes: null, contextLength: null },
    ]);
  });
});

/* ------------------------------------------------------------------------ *
 * Model classification
 * ------------------------------------------------------------------------ */

describe('isReasoningModel', () => {
  it('flags the bare qwen3-vl tags that think by default', () => {
    for (const tag of ['qwen3-vl:2b', 'qwen3-vl:4b', 'qwen3-vl:8b']) {
      expect(isReasoningModel(tag), tag).toBe(true);
    }
  });

  it('flags explicitly-thinking tags', () => {
    expect(isReasoningModel('qwen3-vl:4b-thinking')).toBe(true);
    expect(isReasoningModel('thinking-machine')).toBe(true);
  });

  it('leaves instruct and other families alone', () => {
    expect(isReasoningModel(PREFERRED_MODEL)).toBe(false);
    expect(isReasoningModel('gemma3:4b')).toBe(false);
    expect(isReasoningModel('moondream')).toBe(false);
  });
});

describe('OllamaVision', () => {
  it('exposes the configured model name for the HUD and doctor', () => {
    const v = new OllamaVision(config({ model: 'qwen3-vl:4b' }));
    expect(v.model).toBe('qwen3-vl:4b');
  });

  it('names its server by host and port only', () => {
    expect(
      new OllamaVision(
        config({ baseUrl: 'https://me:s3cret@box.lan:11434/ollama' }),
      ).endpoint,
    ).toBe('box.lan:11434');
  });

  it('sends the bearer token to every endpoint it calls', async () => {
    stub.answer('a desk with a lamp');
    stub.queue({ body: { models: [{ name: 'test-vl' }] } });
    const v = client({ authorization: 'Bearer proxy-token' });
    await v.describe({ system: 's', prompt: 'p', jpeg: JPEG });
    await v.listModels();
    expect(stub.requests.map((r) => r.headers.authorization)).toEqual([
      'Bearer proxy-token',
      'Bearer proxy-token',
    ]);
  });

  it('sends no authorization header when no token is configured', async () => {
    stub.answer('a desk');
    await client().describe({ system: 's', prompt: 'p', jpeg: JPEG });
    expect(stub.requests[0]?.headers.authorization).toBeUndefined();
  });

  it('stops sending a token the moment the config is replaced', async () => {
    stub.answer('first');
    stub.answer('second');
    const v = client({ authorization: 'Bearer old-token' });
    await v.describe({ system: 's', prompt: 'p', jpeg: JPEG });
    v.update(config({ baseUrl: stub.baseUrl, model: 'other-vl' }));
    await v.describe({ system: 's', prompt: 'p', jpeg: JPEG });
    expect(stub.requests.map((r) => r.headers.authorization)).toEqual([
      'Bearer old-token',
      undefined,
    ]);
    expect(v.model).toBe('other-vl');
  });
});

describe('redactEndpoint', () => {
  it('keeps host and port and drops scheme, credentials and path', () => {
    expect(redactEndpoint('http://192.168.1.9:11434')).toBe(
      '192.168.1.9:11434',
    );
    expect(redactEndpoint('https://u:p@ai.example.com:8443/v1/x?y=1')).toBe(
      'ai.example.com:8443',
    );
  });

  it('still strips credentials from a value that is not a valid URL', () => {
    expect(redactEndpoint('u:p@box.local:11434')).toBe('box.local:11434');
  });
});

describe('redactSecrets', () => {
  it('replaces a token echoed in a proxy error body', () => {
    expect(redactSecrets('{"error":"bad Authorization: Bearer abc123"}')).toBe(
      '{"error":"bad Authorization: Bearer [redacted]"}',
    );
    expect(redactSecrets('authorization = hunter2, other=kept')).toBe(
      'authorization = [redacted], other=kept',
    );
  });

  it('leaves text without credentials alone', () => {
    expect(redactSecrets('model requires a gpu')).toBe('model requires a gpu');
  });
});
