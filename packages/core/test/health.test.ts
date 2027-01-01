/**
 * checkEnvironment() is the "why doesn't this work on my machine" answer, so
 * what matters is the *classification*: which lines are ok, which are a
 * suggestion, and which are a hard problem the CLI exits 1 on.
 *
 * The real checks spawn ffmpeg and `/usr/bin/say` and hit the network, and the
 * module exposes no injection seams - so the ffmpeg and speech modules are
 * mocked (vi.mock) and Ollama is a stub HTTP server on 127.0.0.1. No test here
 * spawns a subprocess, touches a camera, or needs a running Ollama.
 */
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  checkEnvironment,
  isVisionModel,
  KNOWN_VISION_MODELS,
} from '../src/tools/health.js';
import type {
  CheckItem,
  CheckStatus,
  HealthOptions,
} from '../src/tools/health.js';
import type { Binaries, VideoDevice } from '../src/sources/ffmpeg.js';
import type { SpeechEngine } from '../src/audio/speech.js';
import type { SpeechVoice } from '../src/audio/languages.js';
import type { TashkeelEngineStatus } from '../src/types.js';
import { setLogSink, type LogSink } from '../src/logger.js';

/* ------------------------------------------------------------------------ *
 * Seams
 * ------------------------------------------------------------------------ */

const BIN: Binaries = {
  ffmpeg: '/fake/bin/ffmpeg',
  ffprobe: '/fake/bin/ffprobe',
};

const ffmpeg = vi.hoisted(() => ({
  find: vi.fn(),
  version: vi.fn(),
  devices: vi.fn(),
  format: vi.fn(),
}));

const speech = vi.hoisted(() => ({ detect: vi.fn() }));

const voweller = vi.hoisted(() => ({ status: vi.fn() }));

vi.mock('../src/sources/ffmpeg.js', () => ({
  findFfmpeg: ffmpeg.find,
  ffmpegVersion: ffmpeg.version,
  listVideoDevices: ffmpeg.devices,
  platformCaptureFormat: ffmpeg.format,
}));

vi.mock('../src/audio/speech.js', () => ({
  detectSpeechEngine: speech.detect,
}));

vi.mock('../src/vision/tashkeelEngines.js', () => {
  const sidecar = {
    installed: true,
    ready: false,
    failed: false,
    loading: false,
    detail: '',
  };
  return {
    tashkeelStatuses: () => ({
      ichkil: voweller.status(),
      catt: sidecar,
      kuwain: sidecar,
    }),
  };
});

/** The local voweller as a healthy machine has it: installed, not yet loaded. */
function vowellerState(
  over: Partial<TashkeelEngineStatus> = {},
): TashkeelEngineStatus {
  return {
    installed: true,
    ready: false,
    failed: false,
    loading: false,
    detail: '',
    ...over,
  };
}

/** Fake `say`-style engine; `speak` is never called by a health check. */
function engine(
  id = 'say',
  voices: SpeechVoice[] = ENGLISH_VOICES,
): SpeechEngine {
  return { id, label: id, voices, speak: vi.fn() as never };
}

const ENGLISH_VOICES: SpeechVoice[] = [
  { name: 'Samantha', language: 'en_US' },
  { name: 'Alex', language: 'en-US' },
];

/* ------------------------------------------------------------------------ *
 * Stub Ollama: only /api/tags is exercised by the health check
 * ------------------------------------------------------------------------ */

interface TagsReply {
  status?: number;
  models?: (string | { name: string; capabilities?: string[] })[];
}

class StubTags {
  reply: TagsReply = { models: [] };
  urls: string[] = [];
  authorized: boolean[] = [];
  private readonly server: Server = createServer((req, res) => {
    void this.handle(req, res);
  });

  static async start(): Promise<StubTags> {
    const stub = new StubTags();
    await new Promise<void>((resolve) =>
      stub.server.listen(0, '127.0.0.1', () => resolve()),
    );
    return stub;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** Tell the check which models the server has pulled. */
  has(...models: string[]): void {
    this.reply = { models };
  }

  /** Same, with the server's own capability list for each model. */
  hasCapabilities(
    ...models: { name: string; capabilities?: string[] }[]
  ): void {
    this.reply = { models };
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    for await (const _chunk of req) void _chunk; // drain
    this.urls.push(req.url ?? '');
    this.authorized.push(req.headers.authorization !== undefined);
    res.writeHead(this.reply.status ?? 200, {
      'content-type': 'application/json',
    });
    res.end(
      JSON.stringify({
        models: (this.reply.models ?? []).map((m) =>
          typeof m === 'string' ? { name: m } : m,
        ),
      }),
    );
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }
}

/* ------------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------------ */

let tags: StubTags;
let previousSink: LogSink | null = null;

function options(over: Partial<HealthOptions> = {}): HealthOptions {
  return {
    ollamaUrl: tags.baseUrl,
    model: 'qwen3-vl:2b-instruct',
    devices: true,
    ...over,
  };
}

function group(items: CheckItem[], name: string): CheckItem[] {
  return items.filter((i) => i.group === name);
}

function find(items: CheckItem[], re: RegExp): CheckItem {
  const hit = items.find((i) => re.test(i.text));
  if (!hit)
    throw new Error(
      `no ${JSON.stringify(re)} item in:\n${items.map((i) => `${i.status} ${i.text}`).join('\n')}`,
    );
  return hit;
}

function status(items: CheckItem[], re: RegExp): CheckStatus {
  return find(items, re).status;
}

/** Default: a healthy machine - ffmpeg present, one camera, model pulled. */
function healthy(): void {
  ffmpeg.find.mockResolvedValue(BIN);
  ffmpeg.version.mockResolvedValue('9.0.2');
  ffmpeg.devices.mockResolvedValue([
    { index: 0, name: 'FaceTime HD Camera' } satisfies VideoDevice,
  ]);
  ffmpeg.format.mockReturnValue('avfoundation');
  speech.detect.mockReturnValue(engine());
  tags.has('qwen3-vl:2b-instruct', 'llama3.2:3b');
}

beforeEach(async () => {
  previousSink = setLogSink(() => {});
  tags = await StubTags.start();
  healthy();
  voweller.status.mockReturnValue(vowellerState());
});

afterEach(async () => {
  await tags.close();
  vi.clearAllMocks();
});

afterAll(() => {
  setLogSink(previousSink);
});

/* ------------------------------------------------------------------------ *
 * Report shape
 * ------------------------------------------------------------------------ */

describe('report shape', () => {
  it('describes the machine the check ran on', async () => {
    const before = Date.now();
    const report = await checkEnvironment(options());
    expect(report.platform).toBe(process.platform);
    expect(report.arch).toBe(process.arch);
    expect(report.node).toBe(process.version);
    expect(report.checkedAt).toBeGreaterThanOrEqual(before);
  });

  it('groups the lines ffmpeg -> ollama -> speech -> tashkeel', async () => {
    const { items } = await checkEnvironment(options());
    const seen = [...new Set(items.map((i) => i.group))];
    expect(seen).toEqual(['ffmpeg', 'ollama', 'speech', 'tashkeel']);
    expect(items.length).toBeGreaterThanOrEqual(4);
  });

  it('counts problems, and only problems', async () => {
    const report = await checkEnvironment(options());
    expect(report.problems).toBe(0);
    expect(report.items.some((i) => i.status === 'warn')).toBe(false);

    ffmpeg.find.mockRejectedValue(new Error('ffmpeg not found'));
    speech.detect.mockReturnValue(null);
    const broken = await checkEnvironment(options());
    expect(broken.problems).toBe(2);
    expect(broken.items.filter((i) => i.status === 'problem').length).toBe(2);
  });

  it('asks ffmpeg for a version and the OS capture format but never a real binary', async () => {
    await checkEnvironment(options());
    expect(ffmpeg.find).toHaveBeenCalled();
    expect(ffmpeg.version).toHaveBeenCalledWith(BIN);
    expect(ffmpeg.format).toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------------ *
 * A healthy machine
 * ------------------------------------------------------------------------ */

describe('healthy machine', () => {
  it('reports every group ok', async () => {
    const { items, problems } = await checkEnvironment(options());
    expect(problems).toBe(0);
    expect(items.every((i) => i.status === 'ok')).toBe(true);
    expect(find(items, /ffmpeg/).text).toContain('9.0.2');
    expect(find(items, /ffmpeg/).text).toContain(BIN.ffmpeg);
    expect(status(items, /capture format/)).toBe('ok');
    expect(find(items, /capture format/).text).toContain('avfoundation');
    expect(find(items, /capture devices/).text).toContain('FaceTime HD Camera');
    expect(find(items, /Ollama reachable/).text).toContain(
      new URL(tags.baseUrl).host,
    );
    expect(find(items, /supports images/).text).toContain(
      'qwen3-vl:2b-instruct',
    );
    expect(find(items, /text-to-speech/).text).toContain('say');
  });

  it('passes the bearer token to the model server', async () => {
    await checkEnvironment(options({ authorization: 'tok-from-settings' }));
    expect(tags.authorized).toContain(true);
  });

  it('never prints the bearer token in a report line', async () => {
    const { items } = await checkEnvironment(
      options({ authorization: 'tok-from-settings' }),
    );
    expect(
      items.some((i) =>
        `${i.text}${i.hint ?? ''}`.includes('tok-from-settings'),
      ),
    ).toBe(false);
  });

  it('reports a credential in the address without echoing it', async () => {
    tags.reply = { status: 503 };
    const { items } = await checkEnvironment({
      ...options(),
      ollamaUrl: `http://user:pw@127.0.0.1:${new URL(tags.baseUrl).port}`,
    });
    const down = find(items, /Ollama not reachable/);
    expect(down.text).not.toContain('user');
    expect(down.text).not.toContain('pw');
    expect(down.text).toContain('127.0.0.1');
  });

  it('only lists devices when they were asked for', async () => {
    const { items } = await checkEnvironment(options({ devices: false }));
    expect(items.some((i) => /capture devices/.test(i.text))).toBe(false);
    expect(ffmpeg.devices).not.toHaveBeenCalled();
  });

  it('warns instead of failing when no capture device shows up', async () => {
    ffmpeg.devices.mockResolvedValue([]);
    const { items, problems } = await checkEnvironment(options());
    const device = find(items, /capture devices/);
    expect(device.status).toBe('warn');
    expect(device.hint).toMatch(/camera permission|--device/);
    expect(problems).toBe(0); // a missing camera is not a broken install
  });
});

/* ------------------------------------------------------------------------ *
 * ffmpeg
 * ------------------------------------------------------------------------ */

describe('ffmpeg', () => {
  it('collapses a missing ffmpeg into one problem and keeps checking', async () => {
    ffmpeg.find.mockRejectedValue(
      new Error('ffmpeg not found - install it, or set FFMPEG_PATH'),
    );
    const { items, problems } = await checkEnvironment(options());
    const failures = group(items, 'ffmpeg').filter(
      (i) => i.status === 'problem',
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]?.text).toMatch(/FFMPEG_PATH/);
    expect(problems).toBe(1);
    // the rest of the report is still useful
    expect(group(items, 'ollama').length).toBeGreaterThan(0);
    expect(group(items, 'speech').length).toBeGreaterThan(0);
  });

  it('reports a device probe failure as a problem, not a hang', async () => {
    ffmpeg.devices.mockRejectedValue(new Error('avfoundation device busy'));
    const { items, problems } = await checkEnvironment(options());
    expect(find(items, /device busy/).status).toBe('problem');
    expect(problems).toBe(1);
  });
});

/* ------------------------------------------------------------------------ *
 * Ollama
 * ------------------------------------------------------------------------ */

describe('ollama', () => {
  it('asks the server what it has', async () => {
    await checkEnvironment(options());
    expect(tags.urls).toContain('/api/tags');
  });

  it('makes an unpulled model a problem and names the fix', async () => {
    tags.has('llama3.2:3b', 'qwen3-vl:2b-instruct');
    const { items, problems } = await checkEnvironment(
      options({ model: 'minicpm-v' }),
    );
    const missing = find(items, /is not pulled/);
    expect(missing.status).toBe('problem');
    expect(missing.hint).toBe('ollama pull minicpm-v');
    expect(problems).toBe(1);
  });

  it('points at the vision models already on the server', async () => {
    tags.has('llava:7b', 'qwen2.5-vl:3b', 'llama3.2:3b');
    const { items } = await checkEnvironment(options({ model: 'pixtral' }));
    const candidates = find(items, /vision models already here/);
    expect(candidates.status).toBe('warn');
    expect(candidates.text).toContain('llava:7b');
    expect(candidates.text).toContain('qwen2.5-vl:3b');
    expect(candidates.text).not.toContain('llama3.2:3b'); // text-only, not a suggestion
    expect(candidates.hint).toMatch(/--model/);
  });

  it('believes the server over its own name table', async () => {
    // The table calls `gemma3:4b` vision-capable; this server says it is not.
    tags.hasCapabilities(
      { name: 'future-vision:1', capabilities: ['completion', 'vision'] },
      { name: 'gemma3:4b', capabilities: ['completion'] },
    );
    const { items } = await checkEnvironment(options({ model: 'pixtral' }));
    expect(find(items, /is not pulled/).status).toBe('problem');
    const candidates = find(items, /vision models already here/);
    expect(candidates.text).toContain('future-vision:1');
    expect(candidates.text).not.toContain('gemma3:4b');

    tags.hasCapabilities({
      name: 'future-vision:1',
      capabilities: ['completion', 'vision'],
    });
    const own = await checkEnvironment(options({ model: 'future-vision:1' }));
    expect(find(own.items, /model future-vision:1 is present/).status).toBe(
      'ok',
    );
  });

  it('recommends the preferred model when the server has nothing usable', async () => {
    tags.has('llama3.2:3b');
    const { items } = await checkEnvironment(
      options({ model: 'qwen3-vl:2b-instruct' }),
    );
    const none = find(items, /no vision models/);
    expect(none.status).toBe('warn');
    expect(none.hint).toContain('qwen3-vl:2b-instruct');
  });

  it('warns when the configured model is present but may not see images', async () => {
    tags.has('llama3.2:3b');
    const { items, problems } = await checkEnvironment(
      options({ model: 'llama3.2:3b' }),
    );
    const present = find(items, /model llama3\.2:3b is present/);
    expect(present.status).toBe('warn');
    expect(present.hint).toMatch(/VISION/);
    expect(problems).toBe(0); // the user may know better than we do
  });

  it('nudges a reasoning model towards the faster one only when it is available', async () => {
    tags.has('qwen3-vl:4b', 'qwen3-vl:2b-instruct');
    const { items } = await checkEnvironment(options({ model: 'qwen3-vl:4b' }));
    const nudge = find(items, /thinks before answering/);
    expect(nudge.status).toBe('warn');
    expect(nudge.hint).toContain('--model qwen3-vl:2b-instruct');

    tags.has('qwen3-vl:4b'); // fast model not pulled: no point suggesting it
    const without = await checkEnvironment(options({ model: 'qwen3-vl:4b' }));
    expect(
      without.items.some((i) => /thinks before answering/.test(i.text)),
    ).toBe(false);
  });

  it('never flags the preferred instruct model as a thinking model', async () => {
    tags.has('qwen3-vl:2b-instruct');
    const { items } = await checkEnvironment(
      options({ model: 'qwen3-vl:2b-instruct' }),
    );
    expect(items.some((i) => /thinks before answering/.test(i.text))).toBe(
      false,
    );
  });

  it('turns an unreachable server into a problem with the startup hint', async () => {
    tags.reply = { status: 503 };
    const { items, problems } = await checkEnvironment(options());
    const down = find(items, /Ollama not reachable/);
    expect(down.status).toBe('problem');
    expect(down.text).toContain(new URL(tags.baseUrl).host);
    expect(down.hint).toBe('start it with: ollama serve');
    expect(problems).toBe(1);
  });

  it('reports an unreachable server when the port is closed', async () => {
    // Port 9 (discard) is never listening; nothing outside localhost is used.
    const { items } = await checkEnvironment(
      options({ ollamaUrl: 'http://127.0.0.1:9' }),
    );
    expect(find(items, /Ollama not reachable/).status).toBe('problem');
  });
});

/* ------------------------------------------------------------------------ *
 * Speech
 * ------------------------------------------------------------------------ */

describe('speech', () => {
  it('names the engine and how many voices it found', async () => {
    speech.detect.mockReturnValue(engine('espeak-ng', []));
    const { items } = await checkEnvironment(options());
    const line = find(items, /text-to-speech/);
    expect(line.status).toBe('ok');
    expect(line.text).toContain('espeak-ng');
    expect(line.text).toContain('0 voices');
    expect(line.text).toContain('system'); // no default voice -> say "system"
  });

  it('makes a missing TTS engine a problem: the app would run silently', async () => {
    speech.detect.mockReturnValue(null);
    const { items, problems } = await checkEnvironment(options());
    const silent = find(items, /no text-to-speech engine/);
    expect(silent.status).toBe('problem');
    expect(silent.text).toMatch(/speech will be silent/);
    expect(problems).toBe(1);
  });

  it('names the voice that speaks the requested language', async () => {
    speech.detect.mockReturnValue(
      engine('say', [{ name: 'Anna', language: 'de_DE' }]),
    );
    const { items } = await checkEnvironment(options({ language: 'de' }));
    const line = find(items, /German voice/);
    expect(line.status).toBe('ok');
    expect(line.text).toContain('Anna');
  });

  it('warns when no installed voice speaks the requested language', async () => {
    speech.detect.mockReturnValue(engine('say', ENGLISH_VOICES));
    const { items, problems } = await checkEnvironment(
      options({ language: 'tr' }),
    );
    const line = find(items, /no installed voice speaks Turkish/);
    expect(line.status).toBe('warn');
    expect(line.hint).toContain('en');
    expect(problems).toBe(0); // a missing voice degrades, it does not break
  });

  it('lets a throwing speech probe surface rather than reporting ok', async () => {
    // detectSpeechEngine() is called outside a try/catch: a probe that throws
    // must not be mistaken for "speech works".
    speech.detect.mockImplementation(() => {
      throw new Error('speech probe failed');
    });
    await expect(checkEnvironment(options())).rejects.toThrow(
      /speech probe failed/,
    );
  });
});

/* ------------------------------------------------------------------------ *
 * Model classification (pure)
 * ------------------------------------------------------------------------ */

/* ------------------------------------------------------------------------ *
 * Arabic voweller
 * ------------------------------------------------------------------------ */

describe('local Arabic voweller', () => {
  it('reports the installed engine without loading it', async () => {
    const { items } = await checkEnvironment(options());
    expect(group(items, 'tashkeel')).toHaveLength(3);
    expect(status(items, /Ichkil/)).toBe('ok');
    expect(find(items, /Ichkil/).text).toContain(
      'loaded on the first Arabic run',
    );
  });

  it('suggests installing the package when it is missing', async () => {
    voweller.status.mockReturnValue(vowellerState({ installed: false }));
    const { items } = await checkEnvironment(options());
    expect(status(items, /Ichkil/)).toBe('warn');
    expect(find(items, /Ichkil/).hint).toContain('ichkil');
    // A missing optional engine is a suggestion, never a reason to refuse to run.
    expect(checkEnvironment(options()).then((r) => r.problems)).resolves.toBe(
      0,
    );
  });

  it('says so when a load failed, and keeps the text-model fallback in the line', async () => {
    voweller.status.mockReturnValue(
      vowellerState({ ready: false, failed: true, detail: 'onnx missing' }),
    );
    const { items } = await checkEnvironment(options());
    const item = find(items, /Ichkil/);
    expect(item.status).toBe('warn');
    expect(item.text).toContain('onnx missing');
  });

  it('reports every local engine when a text model is chosen', async () => {
    const { items } = await checkEnvironment(
      options({ tashkeelSelection: { engines: ['llm'], preferred: 'llm' } }),
    );
    expect(group(items, 'tashkeel')).toHaveLength(3);
  });
});

describe('isVisionModel', () => {
  it('accepts the tags of known vision families', () => {
    for (const tag of [
      'qwen3-vl:2b-instruct',
      'llava:7b',
      'gemma3:4b',
      'moondream',
      'pixtral:12b',
    ]) {
      expect(isVisionModel(tag), tag).toBe(true);
    }
  });

  it('rejects text-only and unknown families', () => {
    for (const tag of ['llama3.2:3b', 'gemma3:1b', 'qwen2.5:7b', '']) {
      expect(isVisionModel(tag), tag).toBe(false);
    }
  });

  it('is driven entirely by KNOWN_VISION_MODELS prefixes', () => {
    for (const family of KNOWN_VISION_MODELS) {
      expect(isVisionModel(`${family}-anything`), family).toBe(true);
    }
  });
});
