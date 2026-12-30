/**
 * `WebSession` behaviour that the HTTP layer cannot prove on its own: what the
 * snapshot looks like before the engine exists, what a new browser tab is told,
 * and the semantics of the commands that touch session state.
 *
 * The engine is never built for real — `ensure()` is replaced with a stand-in —
 * so nothing here touches the camera, ffmpeg, or Ollama.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_TURN_MODELS,
  MODE_ORDER,
  REWRITE_SYSTEM_DEFAULT,
  TRANSLATE_SYSTEM_DEFAULT,
  languageOptions,
  type Engine,
} from '@web3web4/privatic-core';
import {
  DEFAULT_MAX_ROWS,
  defaultHistoryPath,
  openHistory,
} from '@web3web4/privatic-history';
import { installedModel, MODEL_FACTS } from '../src/server/model-catalog.js';
import { WebSession } from '../src/server/session.js';
import type { AnalysisRecord, CaptionRecord } from '@web3web4/privatic-core';
import type { ModelInfo } from '@web3web4/privatic-core/types';
import type { DeviceDto, ServerEvent } from '../src/shared/protocol.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const health = vi.fn(async () => ({ ok: true, checks: [], checkedAt: 1 }));
/** Every settings object the session handed the health probe, in call order. */
const healthCalls: unknown[] = [];
vi.mock('../src/server/health.js', () => ({
  getHealth: (settings?: unknown) => {
    healthCalls.push(settings);
    return health();
  },
}));

/** Session with the engine call stubbed out; returns the fake engine it uses. */
function makeSession(): {
  session: WebSession;
  engine: ReturnType<typeof fakeEngine>;
} {
  const session = new WebSession();
  const engine = fakeEngine();
  vi.spyOn(session, 'ensure').mockResolvedValue(engine as unknown as Engine);
  return { session, engine };
}

function fakeEngine() {
  return {
    stats: { analyses: 3, descriptions: 2, noResult: 1, empty: 0 },
    setMode: vi.fn(),
    setQuestion: vi.fn(),
    setLanguage: vi.fn(),
    setSource: vi.fn(),
    updateVision: vi.fn(),
    setAnalyzeIntervalSec: vi.fn(),
    setHazardCheckEvery: vi.fn(),
    setTashkeelModel: vi.fn(),
    setTashkeelEngine: vi.fn(),
    setTashkeel: vi.fn(),
    setDedupEnabled: vi.fn(),
    describeNow: vi.fn(async () => undefined),
    start: vi.fn(),
    stop: vi.fn(),
  };
}

/** Collects what a subscribed browser receives. */
function recorder(session: WebSession): {
  events: ServerEvent[];
  stop: () => void;
} {
  const events: ServerEvent[] = [];
  const stop = session.subscribe((e) => events.push(e));
  return { events, stop };
}

/**
 * Let the background health check settle.
 *
 * Subscribing kicks it off, and it lands as a `health` event a tick later; a
 * test that asserts on "the last event" has to let it arrive first, or it is
 * racing the very behaviour it is not about.
 */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1)
    await new Promise((resolve) => setImmediate(resolve));
}

const ENV = {
  // Nothing in this suite may read or write the real home directory.
  PRIVATIC_SETTINGS_DB: 'off',
  PRIVATIC_SOURCE: 'demo',
  PRIVATIC_MODE: 'guide',
  PRIVATIC_QUESTION: 'What is in front of me?',
  PRIVATIC_SPEAK: '0',
  PRIVATIC_INTERVAL: '4',
  PRIVATIC_TASHKEEL: '1',
  PRIVATIC_TASHKEEL_MODEL: 'qwen3-vl:4b-instruct',
};

const saved = { ...process.env };

beforeEach(() => {
  health.mockClear();
  for (const [k, v] of Object.entries(ENV)) process.env[k] = v;
});

afterEach(() => {
  for (const key of Object.keys(ENV)) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('WebSession before the engine exists', () => {
  it('reports a stopped engine and a source that is still starting', () => {
    const { session } = makeSession();
    const stats = session.stats();
    expect(stats.running).toBe(false);
    expect(stats.source).toBe('demo starting…');
    expect(stats.analyses).toBe(0);
    expect(stats.lastLatencyMs).toBeNull();
  });

  it('serves a full state snapshot so a late tab can render immediately', () => {
    const { session } = makeSession();
    const state = session.state();
    expect(state.settings).toEqual({
      source: 'demo',
      model: state.settings.model,
      ollamaUrl: state.settings.ollamaUrl,
      intervalSec: 4,
      question: 'What is in front of me?',
      language: state.settings.language,
      tashkeel: true,
    });
    // Nothing pinned it, so it is whatever this machine speaks by default.
    expect(['en', 'de', 'ar', 'tr']).toContain(state.settings.language);
    expect(state.mode).toBe('guide');
    expect(state.speak).toBe(false); // PRIVATIC_SPEAK=0
    expect(state.caption).toBeNull();
    expect(state.frameSeq).toBeNull();
    expect(state.modes.map((m) => m.key)).toEqual([...MODE_ORDER]);
  });

  it('reports the voweller as it was configured, including when it is off', () => {
    expect(makeSession().session.state().settings.tashkeel).toBe(true);
    expect(makeSession().session.runtime().tashkeelModel).toBe(
      'qwen3-vl:4b-instruct',
    );
    process.env.PRIVATIC_TASHKEEL = '0';
    process.env.PRIVATIC_TASHKEEL_MODEL = 'ara-model:1b';
    const { session } = makeSession();
    expect(session.state().settings.tashkeel).toBe(false);
    expect(session.settings.tashkeelModel).toBe('ara-model:1b');
    expect(session.runtime().tashkeelModel).toBe('ara-model:1b');
  });

  it('switches the voweller live and keeps the startup value behind', async () => {
    const { session, engine } = makeSession();
    await session.setTashkeelModel(' aya-expanse:8b ');
    expect(engine.setTashkeelModel).toHaveBeenCalledWith('aya-expanse:8b');
    expect(session.runtime().tashkeelModel).toBe('aya-expanse:8b');
    expect(session.stats().runtime.tashkeelModel).toBe('aya-expanse:8b');
    expect(session.settings.tashkeelModel).toBe('qwen3-vl:4b-instruct');
    await session.close();
  });

  it('switches the vowelling engine live and persists it', async () => {
    const { session, engine } = makeSession();
    await session.setTashkeelEngine('llm');
    expect(engine.setTashkeelEngine).toHaveBeenCalledWith('llm');
    expect(session.runtime().tashkeelEngine).toBe('llm');
    expect(session.stats().runtime.tashkeelEngine).toBe('llm');
    await session.close();
  });

  it('can be closed before anything was started', async () => {
    const { session } = makeSession();
    await expect(session.close()).resolves.toBeUndefined();
    await expect(session.close()).resolves.toBeUndefined();
  });
});

describe('WebSession: runtime settings', () => {
  const DEVICES: DeviceDto[] = [{ index: 0, name: 'Test Camera' }];
  const MODELS: ModelInfo[] = [
    { name: 'qwen3-vl:2b-instruct', vision: true },
    { name: 'aya-expanse:8b', vision: false },
  ];

  // The probe helpers reach the real camera and the real Ollama, so each test
  // replaces them with a fixed answer and asserts what the page would receive.
  type Probes = {
    listDevices(): Promise<{ devices: DeviceDto[]; error: string | null }>;
    listModels(): Promise<{ models: ModelInfo[]; error: string | null }>;
    listLoaded(): Promise<unknown[]>;
    listSpeechModels(): Promise<unknown[]>;
  };

  function mockProbes(session: WebSession, devices = DEVICES, models = MODELS) {
    const target = session as unknown as Probes;
    vi.spyOn(target, 'listDevices').mockResolvedValue({ devices, error: null });
    vi.spyOn(target, 'listModels').mockResolvedValue({ models, error: null });
    vi.spyOn(target, 'listLoaded').mockResolvedValue([]);
    vi.spyOn(target, 'listSpeechModels').mockResolvedValue([]);
  }

  /**
   * The setters talk to `this.engine` directly and never build one, so a test
   * that expects a live effect has to install the fake the same way `ensure()`
   * would have.
   */
  function withEngine(
    session: WebSession,
    engine: ReturnType<typeof fakeEngine>,
  ) {
    (session as unknown as { engine: unknown }).engine = engine;
  }

  function supportedCodes(session: WebSession): string[] {
    return session
      .state()
      .languages.filter((option) => option.supports)
      .map((option) => option.code);
  }

  const saved = { ...process.env };

  beforeEach(() => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    process.env.PRIVATIC_SOURCE = 'demo';
    process.env.PRIVATIC_MODE = 'guide';
    process.env.PRIVATIC_QUESTION = '';
    process.env.PRIVATIC_SPEAK = '0';
    process.env.PRIVATIC_INTERVAL = '4';
    process.env.PRIVATIC_SETTINGS_DB = 'off';
    // A leaked PRIVATIC_RECORD / PRIVATIC_HISTORY_DB from another suite would
    // silently change what the record tests assert.
    delete process.env.PRIVATIC_RECORD;
    delete process.env.PRIVATIC_HISTORY_DB;
  });

  afterEach(async () => {
    for (const key of Object.keys(ENV)) delete process.env[key];
    Object.assign(process.env, saved);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 10));
  });

  it('reports the live config before anything is built', () => {
    const { session } = makeSession();
    expect(session.runtime()).toEqual({
      sourceKind: 'demo',
      device: '',
      intervalSec: 4,
      hazardCheckEvery: 0,
      ollamaUrl: 'http://127.0.0.1:11434',
      model: session.settings.model,
      tashkeelModel: 'qwen3-vl:4b-instruct',
      tashkeelEngine: 'ichkil',
      // Whether the optional voweller is installed depends on the machine.
      tashkeelLocal: {
        installed: expect.any(Boolean),
        ready: expect.any(Boolean),
        failed: expect.any(Boolean),
        loading: expect.any(Boolean),
        detail: expect.any(String),
      },
      speechEngine: { state: 'off', detail: '' },
      dedup: true,
      recording: false,
      tashkeel: true,
      historyLimit: DEFAULT_MAX_ROWS,
      speak: false,
      // The conversation has its own page, so its settings ride on the same
      // snapshot rather than on the sources payload. Both languages default to the
      // machine's own: nothing is guessed, and the page says a pair is needed.
      talk: {
        allowed: true,
        on: false,
        my: 'en',
        their: 'en',
        speechModel: session.settings.talkSpeechModel,
        textModel: session.settings.talkTextModel,
        // Empty by default: the model that answers also names the language.
        languageModel: '',
        modelCap: MAX_TURN_MODELS,
        speakTheirs: true,
      },
      // The conference has its own page too. It is not running: nothing has
      // started it, and a start only happens when a person presses there.
      session: {
        allowed: true,
        running: false,
        variety: session.settings.conferenceVariety,
        channels: session.settings.conferenceChannels,
        segments: 0,
        captions: 0,
        dropped: 0,
        noise: 0,
        backlog: 0,
        lastError: null,
        refusal: null,
        speechModel: session.settings.talkSpeechModel,
        textModel: session.settings.talkTextModel,
        speechChoice: '',
        textChoice: '',
        speakDefault: session.settings.speakDefault,
        storedCaptions: null,
        keepAudio: false,
        audioDir: expect.any(String),
      },
      // Both features are on here, so every editable text is offered, each
      // carrying the built-in it currently stands for.
      prompts: [
        {
          kind: 'translate',
          label: expect.any(String),
          pages: expect.any(Array),
          builtIn: TRANSLATE_SYSTEM_DEFAULT,
          value: TRANSLATE_SYSTEM_DEFAULT,
          edited: false,
        },
        {
          kind: 'rewrite',
          label: expect.any(String),
          pages: expect.any(Array),
          builtIn: REWRITE_SYSTEM_DEFAULT,
          value: REWRITE_SYSTEM_DEFAULT,
          edited: false,
        },
        {
          kind: 'glossary',
          label: expect.any(String),
          pages: ['Conference'],
          builtIn: '',
          value: '',
          edited: false,
        },
      ],
      settingsFile: null,
      downloads: [],
    });
    // The same numbers ride on every stats event, which is what the UI reads.
    expect(session.stats().runtime.intervalSec).toBe(4);
  });

  it('lists what the server can offer', async () => {
    const { session } = makeSession();
    mockProbes(session);
    await expect(session.sources()).resolves.toEqual({
      sourceKind: 'demo',
      device: '',
      intervalSec: 4,
      hazardCheckEvery: 0,
      dedup: true,
      recording: false,
      devices: DEVICES,
      devicesError: null,
      models: MODELS.map(installedModel),
      modelsError: null,
      facts: MODEL_FACTS,
      loaded: [],
      recordPath: defaultHistoryPath(),
    });
    await session.close();
  });

  it('surfaces a device scan that failed instead of hiding it', async () => {
    const { session } = makeSession();
    mockProbes(session, [], MODELS);
    vi.spyOn(session as unknown as Probes, 'listDevices').mockResolvedValue({
      devices: [],
      error: 'ffmpeg is not installed',
    });
    const sources = await session.sources();
    expect(sources.devices).toEqual([]);
    expect(sources.devicesError).toBe('ffmpeg is not installed');
    await session.close();
  });

  it('moves the analyse interval without restarting the loop', async () => {
    const { session, engine } = makeSession();
    mockProbes(session);
    withEngine(session, engine);
    await session.setIntervalSec(7);
    expect(engine.setAnalyzeIntervalSec).toHaveBeenCalledWith(7);
    expect(session.runtime().intervalSec).toBe(7);
    expect(session.stats().runtime.intervalSec).toBe(7);
    expect((await session.sources()).intervalSec).toBe(7);
    await session.close();
  });

  it('moves the hazard beat and the dedup gate', async () => {
    const { session, engine } = makeSession();
    withEngine(session, engine);
    await session.setHazardCheckEvery(6);
    expect(engine.setHazardCheckEvery).toHaveBeenCalledWith(6);
    expect(session.runtime().hazardCheckEvery).toBe(6);

    await session.setDedup(false);
    expect(engine.setDedupEnabled).toHaveBeenCalledWith(false);
    expect(session.runtime().dedup).toBe(false);
    await session.close();
  });

  it('rebuilds the model, the endpoint and the language list', async () => {
    const { session, engine } = makeSession();
    mockProbes(session);
    withEngine(session, engine);
    const before = supportedCodes(session);

    await session.setModel('gemma3:4b');
    expect(engine.updateVision).toHaveBeenCalled();
    expect(session.runtime().model).toBe('gemma3:4b');
    // `settings` is the startup snapshot and stays behind on purpose.
    expect(session.settings.model).not.toBe('gemma3:4b');
    // Every language stays on offer; the model decides which ones it can answer in.
    const after = supportedCodes(session);
    expect(after).toEqual(['en', 'de', 'ar']);
    expect(before).toContain('tr');
    expect(after).not.toContain('tr');
    expect(session.state().languages.length).toBe(
      languageOptions('gemma3:4b').length,
    );
    expect((await session.sources()).models).toEqual(
      MODELS.map(installedModel),
    );

    await session.setOllamaUrl('http://gpu.local:11434/');
    expect(session.runtime().ollamaUrl).toBe('http://gpu.local:11434');
    expect(engine.updateVision).toHaveBeenLastCalledWith(
      expect.objectContaining({
        baseUrl: 'http://gpu.local:11434',
        model: 'gemma3:4b',
      }),
    );
    await session.close();
  });

  it('carries an endpoint credential to the engine and forgets it on request', async () => {
    const { session, engine } = makeSession();
    withEngine(session, engine);
    mockProbes(session);
    healthCalls.length = 0;
    const lastVision = () =>
      engine.updateVision.mock.calls.at(-1)?.[0] as Record<string, unknown>;

    await session.setOllamaUrl('https://gpu.lan:11434', 'Bearer secret-token');
    expect(session.runtime().ollamaUrl).toBe('https://gpu.lan:11434');
    expect(lastVision()).toMatchObject({
      baseUrl: 'https://gpu.lan:11434',
      authorization: 'Bearer secret-token',
    });
    // A model-only change must not drop a credential the endpoint needs.
    await session.setModel('gemma3:4b');
    expect(lastVision()).toMatchObject({
      model: 'gemma3:4b',
      authorization: 'Bearer secret-token',
    });
    expect(healthCalls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ollamaUrl: 'https://gpu.lan:11434',
          authorization: 'Bearer secret-token',
        }),
      ]),
    );

    // A new address without a credential must not inherit the previous one.
    await session.setOllamaUrl('http://localhost:11434');
    expect(lastVision().authorization).toBeUndefined();

    await session.setOllamaUrl('https://gpu.lan:11434', 'Bearer secret-token');
    expect(lastVision().authorization).toBe('Bearer secret-token');
    await session.setOllamaUrl('https://gpu.lan:11434', '');
    expect(lastVision().authorization).toBeUndefined();
    await session.close();
  });

  it('never echoes an endpoint credential back to the browser', async () => {
    const { session, engine } = makeSession();
    withEngine(session, engine);
    mockProbes(session);

    await session.setOllamaUrl('https://gpu.lan:11434', 'Bearer secret-token');
    const visible = JSON.stringify({
      state: session.state(),
      stats: session.stats(),
      sources: await session.sources(),
    });
    expect(visible).toContain('https://gpu.lan:11434');
    expect(visible).not.toContain('secret-token');
    await session.close();
  });

  it('switches to the demo source while it runs', async () => {
    const { session, engine } = makeSession();
    withEngine(session, engine);
    expect(session.stats().source).toBe('demo starting…');

    await session.setSource('demo');
    expect(engine.setSource).toHaveBeenCalled();
    expect(session.runtime().sourceKind).toBe('demo');
    expect(session.stats().source).toMatch(/^demo/);
    await session.close();
  });

  it('keeps the running source when a real one will not open', async () => {
    const { session, engine } = makeSession();
    withEngine(session, engine);
    await session.setSource('demo');
    const before = session.stats().source;
    engine.setSource.mockClear();

    // A folder without images cannot start, and the message says which one.
    await expect(
      session.setSource('file', '/no/such/frames-folder'),
    ).rejects.toThrow(/frames-folder/);
    expect(session.runtime().sourceKind).toBe('demo');
    expect(session.stats().source).toBe(before);
    expect(engine.setSource).not.toHaveBeenCalled();
    await session.close();
  });

  it('turns the record on and off, and refuses to clear when it is off', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'privatic-web-runtime-'));
    process.env.PRIVATIC_HISTORY_DB = join(dir, 'runtime.db');
    const { session } = makeSession();

    expect(session.runtime().recording).toBe(false);
    await session.setRecord(false); // already off: no reopen, no throw
    await expect(session.clearRecord()).rejects.toThrow(/nothing to clear/);

    if (await sqliteAvailable()) {
      await session.setRecord(true);
      expect(session.runtime().recording).toBe(true);
      await session.clearRecord();
      await session.setRecord(false);
      expect(session.runtime().recording).toBe(false);
    }
    await session.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('broadcasts the new values to every subscribed tab', async () => {
    const { session, engine } = makeSession();
    mockProbes(session);
    withEngine(session, engine);
    const events: ServerEvent[] = [];
    const stop = session.subscribe((e) => events.push(e));
    await settle();
    events.length = 0;

    await session.setIntervalSec(9);
    const stats = events.filter((e) => e.type === 'stats').at(-1);
    expect(stats).toEqual({
      type: 'stats',
      stats: expect.objectContaining({}),
    });
    expect(
      (stats as { stats: { runtime: { intervalSec: number } } }).stats.runtime
        .intervalSec,
    ).toBe(9);

    events.length = 0;
    await session.setModel('gemma3:4b');
    expect(events.some((e) => e.type === 'health')).toBe(true);

    stop();
    await session.close();
  });
});

async function sqliteAvailable(): Promise<boolean> {
  try {
    await import('node:sqlite');
    return true;
  } catch {
    return false;
  }
}

const SQLITE = await sqliteAvailable();

function storedRecord(id: number): AnalysisRecord {
  return {
    outcome: 'description',
    system: 'You are a guide for a blind person.',
    prompt: 'Describe what is directly in front of the camera.',
    mode: 'guide',
    question: '',
    model: 'qwen3-vl:2b-instruct',
    language: 'en',
    source: 'demo:kitchen',
    frameSeq: id,
    capturedAt: 1700000000000 + id,
    latencyMs: 900,
    steps: [],
    text: `Sentence ${id}`,
    error: '',
    spokenAt: 1700000001000 + id,
    image: Buffer.from(`jpeg-${id}`),
  };
}

/** One caption of an Egyptian room, as the core session would emit it. */
function spokenCaption(over: Partial<CaptionRecord> = {}): CaptionRecord {
  return {
    seq: 1,
    segment: 1,
    saidAt: 1_700_000_000_000,
    channel: 'ar!',
    variety: 'ar',
    roomVariety: 'ar-eg',
    source: 'أنا ذاهب إلى السوق الآن',
    text: 'أنا ذاهب إلى السوق الآن',
    rewritten: true,
    outcome: 'ok',
    latencyMs: 900,
    steps: [],
    sharedSteps: [],
    transcribeModel: 'gemma4:e4b',
    translateModel: 'gemma4:e4b',
    ...over,
  };
}

describe('WebSession: the record', () => {
  const saved = { ...process.env };
  let dir = '';

  afterEach(async () => {
    process.env = { ...saved };
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  it('answers null for every read while nothing is recorded', async () => {
    process.env.PRIVATIC_RECORD = '';
    const session = new WebSession();
    expect(await session.historyList({})).toBeNull();
    expect(await session.historyDetail(1)).toBeNull();
    expect(await session.historyImage(1)).toBeNull();
    expect(session.stats().stored).toBeNull();
    await session.close();
  });

  it('names the file recording would use, default or configured', () => {
    process.env.PRIVATIC_RECORD = '';
    delete process.env.PRIVATIC_HISTORY_DB;
    const own = new WebSession();
    expect(own.historyPath()).toBe(defaultHistoryPath());
    own.close();

    process.env.PRIVATIC_HISTORY_DB = '/tmp/elsewhere.db';
    const other = new WebSession();
    expect(other.historyPath()).toBe('/tmp/elsewhere.db');
    other.close();
  });

  it.skipIf(!SQLITE)(
    'serves rows written to the configured database',
    async () => {
      dir = await mkdtemp(join(tmpdir(), 'privatic-web-history-'));
      process.env.PRIVATIC_RECORD = '1';
      process.env.PRIVATIC_HISTORY_DB = join(dir, 'history.db');

      const opened = await openHistory({
        path: process.env.PRIVATIC_HISTORY_DB,
      });
      if (!('store' in opened)) throw new Error(opened.failure.reason);
      await opened.store.record(storedRecord(1));
      opened.store.close();

      const session = new WebSession();
      // A tab is told the row count as soon as it subscribes, without waiting
      // for the engine to exist.
      const { events } = recorder(session);
      // Any read opens the store, and opening counts the rows already in it.
      const page = await session.historyList({});
      expect(page).not.toBeNull();
      const stats = events.filter((e) => e.type === 'stats').at(-1);
      expect(stats?.type === 'stats' ? stats.stats.stored : null).toBe(1);
      expect(page?.entries).toHaveLength(1);
      expect(page?.entries[0]).toMatchObject({
        id: 1,
        text: 'Sentence 1',
        hasImage: true,
      });
      expect(page?.entries[0]).not.toHaveProperty('prompt');

      const detail = await session.historyDetail(1);
      expect(detail?.prompt).toBe(
        'Describe what is directly in front of the camera.',
      );
      expect(detail?.system).toContain('blind');

      const image = await session.historyImage(1);
      expect(image?.body.toString()).toBe('jpeg-1');
      expect(image?.mime).toBe('image/jpeg');

      expect(await session.historyDetail(99)).toBeNull();
      await session.close();
    },
  );

  it.skipIf(!SQLITE)(
    'writes one row per analysis, even after the record is reopened',
    async () => {
      dir = await mkdtemp(join(tmpdir(), 'privatic-web-once-'));
      process.env.PRIVATIC_HISTORY_DB = join(dir, 'history.db');

      const { session } = makeSession();
      const engine = emitter();
      session.relay(engine as unknown as Engine);
      // A reopened file only reaches the running engine, so the session has to have one.
      (session as unknown as { engine: unknown }).engine = engine;

      // Recording starts off, then on: the writer is attached to an engine whose
      // `analysis` handler has existed since `relay()`, so this must add a
      // forwarder, not a second subscription.
      await session.setRecord(true);
      engine.fire('analysis', storedRecord(1));
      // Changing the limit reopens the file, which is the same situation again.
      await session.setHistoryLimit(500);
      engine.fire('analysis', storedRecord(2));
      await session.setRecord(false);
      await session.setRecord(true);
      engine.fire('analysis', storedRecord(3));

      // Switching off flushes the writes in flight and releases the file.
      await session.setRecord(false);
      const reopened = await openHistory({
        path: process.env.PRIVATIC_HISTORY_DB,
      });
      if (!('store' in reopened)) throw new Error(reopened.failure.reason);
      const entries = await reopened.store.list({});
      reopened.store.close();
      expect(entries.map((entry) => entry.text)).toEqual([
        'Sentence 3',
        'Sentence 2',
        'Sentence 1',
      ]);
      await session.close();
    },
  );

  it.skipIf(!SQLITE)(
    'records captions from a session that never built an engine',
    async () => {
      dir = await mkdtemp(join(tmpdir(), 'privatic-web-captions-'));
      process.env.PRIVATIC_RECORD = '1';
      process.env.PRIVATIC_HISTORY_DB = join(dir, 'history.db');
      process.env.PRIVATIC_CONFERENCE_VARIETY = 'ar-eg';
      process.env.PRIVATIC_CONFERENCE_SPEECH_MODEL = 'gemma4:e4b';
      process.env.PRIVATIC_CONFERENCE_TEXT_MODEL = 'gemma4:e4b';

      const session = new WebSession();
      // The start checks the two models are on the machine; that request is not
      // what this test is about.
      vi.spyOn(
        session as unknown as {
          listModels(): Promise<{
            models: ModelInfo[];
            error: string | null;
          }>;
        },
        'listModels',
      ).mockResolvedValue({
        models: [{ name: 'gemma4:e4b', vision: false }],
        error: null,
      });

      // No `ensure()`, no `setRecord()`: a session started by the ring or by a
      // fresh page has never had a record writer attached, and that must not
      // cost the talk its transcript.
      await session.startSession({ variety: 'ar-eg', channels: ['ar', 'ar!'] });
      const room = (
        session as unknown as {
          session: { emit(event: 'caption', caption: CaptionRecord): boolean };
        }
      ).session;
      room.emit(
        'caption',
        spokenCaption({ channel: 'ar', text: 'رايح السوق' }),
      );
      room.emit('caption', spokenCaption({ channel: 'ar!' }));

      const page = await session.listCaptions({ limit: 10 });
      expect(page).not.toBeNull();
      expect(page?.total).toBe(2);
      expect(page?.captions.map((c) => c.channel)).toEqual(['ar!', 'ar']);

      await session.close();
    },
  );

  it.skipIf(!SQLITE)('keeps the file closed after close', async () => {
    dir = await mkdtemp(join(tmpdir(), 'privatic-web-close-'));
    process.env.PRIVATIC_RECORD = '1';
    process.env.PRIVATIC_HISTORY_DB = join(dir, 'history.db');

    const session = new WebSession();
    const page = await session.historyList({});
    expect(page).not.toBeNull();

    await session.close();
    await session.close();
    expect(await session.historyList({})).toBeNull();
    expect(await session.historyDetail(1)).toBeNull();
    expect(await session.historyImage(1)).toBeNull();
    expect(session.stats().stored).toBeNull();

    // A reopened file would answer again, so the record stays out of reach.
    const reopened = await openHistory({
      path: process.env.PRIVATIC_HISTORY_DB,
    });
    if (!('store' in reopened)) throw new Error(reopened.failure.reason);
    await reopened.store.record(storedRecord(7));
    reopened.store.close();
    expect(await session.historyList({})).toBeNull();
  });
});

describe('WebSession.subscribe', () => {
  it('hands a new tab the state at once and unsubscribes cleanly', async () => {
    const { session } = makeSession();
    const { events, stop } = recorder(session);
    expect(events.map((e) => e.type)).toEqual(['state']);
    stop();
    await settle();
    session.pushLog('warn', 'after unsubscribe');
    expect(events).toHaveLength(1);
  });

  it('starts one background health check for a storm of tabs', () => {
    const { session } = makeSession();
    const a = recorder(session);
    const b = recorder(session);
    a.stop();
    b.stop();
    expect(health).toHaveBeenCalledTimes(1);
  });

  it('fans events out to every open tab and drops a dead one', async () => {
    const { session } = makeSession();
    const a = recorder(session);
    const b = recorder(session);
    await settle();
    session.pushLog('info', 'hello');
    expect(a.events.at(-1)).toEqual({
      type: 'log',
      level: 'info',
      text: 'hello',
    });
    expect(b.events.at(-1)).toEqual(a.events.at(-1));
  });
});

describe('WebSession commands', () => {
  it('setMode is sticky: it updates the session and tells every tab', async () => {
    const { session, engine } = makeSession();
    const { events } = recorder(session);
    await settle(); // the background health check lands before we judge "last"
    await session.setMode('hazard');
    expect(engine.setMode).toHaveBeenCalledWith('hazard');
    expect(session.state().mode).toBe('hazard');
    expect(events.at(-1)).toEqual({
      type: 'mode',
      mode: 'hazard',
      question: ENV.PRIVATIC_QUESTION,
    });
  });

  it('describeNow is one-shot and must not look like a mode change', async () => {
    const { session, engine } = makeSession();
    const { events } = recorder(session);
    await settle();
    await session.describeNow('hazard');

    expect(engine.describeNow).toHaveBeenCalledWith('hazard');
    // Regression: mirroring the one-shot mode into session state made the next
    // tick quietly stay in hazard mode. Only `setMode` may change the mode.
    expect(session.state().mode).toBe('guide');
    expect(engine.setMode).not.toHaveBeenCalled();
    expect(events.filter((e) => e.type === 'mode')).toHaveLength(0);
  });

  it('describeNow without a mode uses the standing one', async () => {
    const { session, engine } = makeSession();
    await session.describeNow();
    expect(engine.describeNow).toHaveBeenCalledWith(undefined);
  });

  it('setQuestion updates the question and broadcasts it with the mode', async () => {
    const { session, engine } = makeSession();
    const { events } = recorder(session);
    await settle();
    await session.setQuestion('  Is the door open?  ');
    expect(engine.setQuestion).toHaveBeenCalledWith('Is the door open?');
    // `state.settings.question` is what the server started with; the live
    // question is the top-level field the HUD reads.
    expect(session.state().settings.question).toBe(ENV.PRIVATIC_QUESTION);
    expect(session.state().question).toBe('Is the door open?');
    expect(events.at(-1)).toEqual({
      type: 'mode',
      mode: 'guide',
      question: 'Is the door open?',
    });
  });

  it('setMode can change the question in the same command', async () => {
    const { session, engine } = makeSession();
    await session.setMode('read', 'What does the sign say?');
    expect(engine.setQuestion).toHaveBeenCalledWith('What does the sign say?');
    expect(session.state().question).toBe('What does the sign say?');
  });

  it('stopping reports running:false so the HUD can grey itself out', async () => {
    const { session } = makeSession();
    const { events } = recorder(session);
    await settle();
    await session.setRunning(false);
    expect(session.stats().running).toBe(false);
    const last = events.at(-1);
    expect(last?.type).toBe('stats');
  });

  it('health is reported to tabs and cached for the next one', async () => {
    const { session } = makeSession();
    await session.refreshHealth(true);
    const { events } = recorder(session);
    expect(events.map((e) => e.type)).toEqual(['state', 'health']);
  });
});

describe('WebSession spoken language', () => {
  it('lists one row per language the model can answer in', () => {
    const { session } = makeSession();
    const { languages } = session.state();
    expect(languages.length).toBeGreaterThan(0);
    expect(languages[0]).toMatchObject({ supports: true, known: true });
  });

  it('tells subscribed tabs the language and the answer language changed', async () => {
    const { session, engine } = makeSession();
    const { events, stop } = recorder(session);
    await settle();
    events.length = 0;

    await session.setLanguage('de');
    expect(engine.setLanguage).toHaveBeenCalledWith('de');
    expect(session.state().language).toBe('de');
    // `settings.language` is what the process started with; the live value is `state.language`.
    expect(session.state().settings.language).not.toBe('de');
    expect(events.filter((e) => e.type === 'language')).toEqual([
      { type: 'language', language: 'de' },
    ]);
    stop();
  });

  it('does nothing when asked for the language already in use', async () => {
    const { session, engine } = makeSession();
    const current = session.state().language;
    const { events, stop } = recorder(session);
    await settle();
    events.length = 0;

    await session.setLanguage(current);
    expect(engine.setLanguage).not.toHaveBeenCalled();
    expect(events.filter((e) => e.type === 'language')).toEqual([]);
    stop();
  });

  it('rejects a language it does not support', async () => {
    const { session } = makeSession();
    await expect(session.setLanguage('xx' as 'en')).rejects.toThrow(
      'unsupported language: xx',
    );
  });
});

describe('WebSession: the conference models', () => {
  it('follows the conversation until the room has its own, without stopping it', async () => {
    const { session } = makeSession();
    const room = session.sessionFor(undefined, undefined);
    expect(room).not.toBeNull();

    await session.setTalkModels('hear:1b', 'answer:1b');
    expect(room?.settings.transcribeModel).toBe('hear:1b');
    expect(session.runtime().session.speechModel).toBe('hear:1b');

    await session.setConferenceModels('', 'room:2b');
    await session.setTalkModels('hear:2b', 'answer:2b');
    expect(room?.settings.transcribeModel).toBe('hear:2b');
    expect(room?.settings.translateModel).toBe('room:2b');
    // The same object, so the audio it has queued survives the change.
    expect(session.sessionFor(undefined, undefined)).toBe(room);
    expect(session.runtime().session).toMatchObject({
      speechChoice: '',
      textChoice: 'room:2b',
      textModel: 'room:2b',
    });
  });

  it('takes the vowel mark switch into the room that is running', async () => {
    const { session } = makeSession();
    const room = session.sessionFor(undefined, undefined);

    await session.setTashkeel(false);
    expect(room?.settings.tashkeel).toBe(false);
  });
});

describe('WebSession: the model that names the language', () => {
  // The defaults give a turn two models — the answer model also names the
  // language, and the voweller is the second. A fourth name is what has to be
  // refused, so the three the defaults did not already pay for are made
  // different here.
  const THREE = {
    PRIVATIC_TALK_SPEECH_MODEL: 'hear:1b',
    PRIVATIC_TALK_TEXT_MODEL: 'answer:4b',
    PRIVATIC_TASHKEEL: '1',
    PRIVATIC_TASHKEEL_MODEL: 'voweller:8b',
  };

  it('refuses a name that would push a turn past the cap', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, THREE);
    try {
      const { session } = makeSession();
      expect(session.runtime().talk.modelCap).toBe(MAX_TURN_MODELS);
      await expect(session.setTalkLanguageModel('tiny:0.5b')).rejects.toThrow(
        new RegExp(`${MAX_TURN_MODELS} models at most`),
      );
      expect(session.runtime().talk.languageModel).toBe('');
    } finally {
      for (const key of Object.keys(THREE)) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });

  it('takes a name that replaces one the turn already paid for', async () => {
    // Without the voweller the same fourth name costs nothing extra: it is a
    // rename, not another model.
    const saved = { ...process.env };
    Object.assign(process.env, THREE, { PRIVATIC_TASHKEEL: '0' });
    try {
      const { session } = makeSession();
      await session.setTalkLanguageModel(' tiny:0.5b ');
      expect(session.runtime().talk.languageModel).toBe('tiny:0.5b');
      // Blank is a real value: it hands the job back to the answer model.
      await session.setTalkLanguageModel('');
      expect(session.runtime().talk.languageModel).toBe('');
    } finally {
      for (const key of Object.keys(THREE)) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });
});

/**
 * An engine that only has to hand over its handlers, so a test can be the engine.
 */
function emitter() {
  const handlers = new Map<string, ((...args: never[]) => void)[]>();
  return {
    // Like node:events, one `on` per line and every handler runs: a listener
    // added twice is a write that happens twice.
    on(name: string, handler: (...args: never[]) => void): void {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    fire(name: string, ...args: unknown[]): void {
      for (const handler of handlers.get(name) ?? [])
        handler(...(args as never[]));
    },
    // A session that holds an engine shuts it down on close.
    pause: (): void => {},
    stop: async (): Promise<void> => {},
  };
}

/** The browser events one engine event produced, with no record open. */
async function relayed(
  event: string,
  ...args: unknown[]
): Promise<ServerEvent[]> {
  const { session } = makeSession();
  const engine = emitter();
  session.relay(engine as unknown as Engine);
  const { events, stop } = recorder(session);
  // Subscribing sends the snapshot; only what follows the fire was caused here.
  const from = events.length;
  engine.fire(event, ...args);
  const sent = events.slice(from);
  stop();
  await session.close();
  return sent;
}

const types = (events: ServerEvent[]): string[] => events.map((e) => e.type);

describe('what the engine tells an open page', () => {
  it('sends the sentence and the counters that came with it', async () => {
    const events = await relayed('description', {
      text: 'A wooden door, open.',
      mode: 'guide',
      frameSeq: 4,
      capturedAt: 1700000000000,
      spokenAt: 1700000001000,
      latencyMs: 900,
      model: 'qwen3-vl:2b-instruct',
      priority: 'normal',
    });
    expect(types(events)).toEqual(['caption', 'stats']);
    expect((events[0] as { caption: { text: string } }).caption.text).toBe(
      'A wooden door, open.',
    );
  });

  it('says a frame found nothing worth saying, and still counts it', async () => {
    const events = await relayed('silent', {
      mode: 'find',
      frameSeq: 5,
      reason: 'no-result',
      latencyMs: 700,
    });
    expect(types(events)).toEqual(['silent', 'stats']);
    expect(events[0]).toEqual({
      type: 'silent',
      silent: {
        mode: 'find',
        frameSeq: 5,
        reason: 'no-result',
        latencyMs: 700,
      },
    });
  });

  it('carries a refused answer to the page with what was said instead', async () => {
    const refused = {
      mode: 'guide',
      frameSeq: 4,
      raw: 'الْكُرْسِيُّ沙发上 أَمَامَكَ.',
      outcome: 'retried',
      spoken: 'الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ.',
      repairMs: 12,
    };
    const events = await relayed('discarded', refused);
    expect(types(events)).toEqual(['discarded']);
    expect(events[0]).toEqual({ type: 'discarded', discarded: refused });
  });

  it('re-sends the counters for an analysis that spoke nothing', async () => {
    const events = await relayed('analysis', storedRecord(7));
    expect(types(events)).toEqual(['stats']);
  });

  it('turns an engine failure into a line the page can show', async () => {
    const events = await relayed('error', new Error('capture failed'), 9);
    expect(types(events)).toEqual(['log', 'stats']);
    expect(events[0]).toEqual({
      type: 'log',
      level: 'error',
      text: 'frame 9: capture failed',
    });
  });

  it('names a model that cannot read images', async () => {
    const events = await relayed('vision-unsupported', 'llama3:8b');
    expect(types(events)).toEqual(['log']);
    expect((events[0] as { text: string }).text).toContain('llama3:8b');
  });
});

describe('WebSession: the rules a person may rewrite', () => {
  function promptOf(session: WebSession, kind: 'translate' | 'rewrite') {
    return session.runtime().prompts.find((entry) => entry.kind === kind);
  }

  it('ignores an environment value, since only the page stores a rule', async () => {
    const saved = process.env.PRIVATIC_TRANSLATE_PROMPT;
    process.env.PRIVATIC_TRANSLATE_PROMPT = 'Written by a variable.';
    try {
      const { session } = makeSession();
      expect(promptOf(session, 'translate')).toMatchObject({
        edited: false,
        value: TRANSLATE_SYSTEM_DEFAULT,
      });
    } finally {
      if (saved === undefined) delete process.env.PRIVATIC_TRANSLATE_PROMPT;
      else process.env.PRIVATIC_TRANSLATE_PROMPT = saved;
    }
  });

  it('marks a saved rule as edited and seeds the box with it', async () => {
    const { session } = makeSession();
    await session.setTranslatePrompt('Answer in one short sentence.');
    const entry = promptOf(session, 'translate');
    expect(entry?.edited).toBe(true);
    expect(entry?.value).toBe('Answer in one short sentence.');
    // The built-in stays with the DTO so the page can show what was replaced.
    expect(entry?.builtIn).toBe(TRANSLATE_SYSTEM_DEFAULT);
  });

  it('hands a rule back to the built-in when the text is empty', async () => {
    const { session } = makeSession();
    await session.setRewritePrompt('One clause only.');
    expect(promptOf(session, 'rewrite')?.edited).toBe(true);
    await session.setRewritePrompt('   ');
    expect(promptOf(session, 'rewrite')).toMatchObject({
      edited: false,
      value: REWRITE_SYSTEM_DEFAULT,
    });
  });

  it('tells every subscribed tab the new text', async () => {
    const { session } = makeSession();
    const { events, stop } = recorder(session);
    await settle();
    events.length = 0;
    await session.setTranslatePrompt('Be literal.');
    await settle();
    const stats = events.filter((e) => e.type === 'stats');
    expect(stats.length).toBeGreaterThan(0);
    const last = stats[stats.length - 1] as {
      stats: { runtime: { prompts: { kind: string; value: string }[] } };
    };
    expect(
      last.stats.runtime.prompts.find((entry) => entry.kind === 'translate')
        ?.value,
    ).toBe('Be literal.');
    stop();
  });

  it('offers only the rules this server can use', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      PRIVATIC_TALK: '0',
      PRIVATIC_CONFERENCE: '0',
    });
    try {
      const { session } = makeSession();
      expect(session.runtime().prompts).toEqual([]);
      await expect(session.setTranslatePrompt('x')).rejects.toThrow(
        /no conversation/,
      );
      await expect(session.setRewritePrompt('x')).rejects.toThrow(
        /switched off/,
      );
    } finally {
      for (const key of ['PRIVATIC_TALK', 'PRIVATIC_CONFERENCE']) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });
});
