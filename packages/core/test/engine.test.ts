/**
 * The engine owns *when* the model is asked, so it is tested with a fake clock,
 * a fake FrameSource and a fake vision model — never ffmpeg, Ollama or the
 * speakers. These are the regression tests for the live-feed timing rules:
 * cadence, single-flight, backoff, dedup and the "every analysed frame is
 * archived even when nothing is spoken" contract the web HUD depends on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine } from '../src/pipeline/engine.js';
import { MODES, resolvePrompt, systemPrompt } from '../src/vision/prompts.js';
import { setLogSink } from '../src/logger.js';
import { TASHKEEL_MODEL } from '../src/vision/tashkeel.js';
import type { SilentInfo } from '../src/pipeline/engine.js';
import type {
  AnalysisRecord,
  AssistMode,
  Description,
  DiscardedInfo,
  Frame,
  FrameSource,
} from '../src/types.js';
import type { OllamaVision } from '../src/vision/ollama.js';

/** One canned answer for the fake model: text, an error, or both effects. */
interface Reply {
  text?: string;
  error?: Error;
  /** Fake-clock time this "model call" burns, so latencyMs is observable. */
  advanceMs?: number;
}

class FakeVision {
  readonly model = 'fake-vl:test';
  /** Every request the engine made, in order. */
  readonly calls: { system: string; prompt: string; jpeg: Buffer }[] = [];
  /** Text-pass requests (the Arabic mark pass); null makes the pass fail. */
  textAnswer: string | null = '';
  readonly textCalls: { prompt: string; model: string }[] = [];
  /** Queued answers; when the queue is empty the model falls back to `text`. */
  readonly replies: Reply[] = [];
  text = 'A red mug sits on the desk';
  /** Set to make *every* call fail — handy for backoff sequences. */
  fail: Error | null = null;
  /** When true, calls hang until `release()` — used for single-flight tests. */
  hold = false;
  /** Every `updateVision` target, so a test can see the engine repointed itself. */
  readonly updates: unknown[] = [];
  private resolvers: (() => void)[] = [];

  update(cfg: unknown): void {
    this.updates.push(cfg);
  }

  async describe(opts: {
    system: string;
    prompt: string;
    jpeg: Buffer;
  }): Promise<{ text: string; latencyMs: number }> {
    this.calls.push(opts);
    const reply = this.replies.shift();
    if (this.hold) {
      await new Promise<void>((resolve) => this.resolvers.push(resolve));
    } else {
      await Promise.resolve();
    }
    if (reply?.advanceMs) vi.setSystemTime(Date.now() + reply.advanceMs);
    const err = reply?.error ?? this.fail;
    if (err) throw err;
    return { text: reply?.text ?? this.text, latencyMs: reply?.advanceMs ?? 0 };
  }

  async textPass(opts: { prompt: string; model: string }): Promise<string> {
    this.textCalls.push({ prompt: opts.prompt, model: opts.model });
    if (this.textAnswer === null) throw new Error('text model unavailable');
    await Promise.resolve();
    return this.textAnswer;
  }

  release(): void {
    const pending = this.resolvers;
    this.resolvers = [];
    for (const r of pending) r();
  }
}

class FakeSource implements FrameSource {
  readonly id = 'fake:test';
  frame: Frame | null = null;
  /** Real sources expose this to explain a black screen; the engine never reads it. */
  lastErrorMessage?: string;

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  latest(): Frame | null {
    return this.frame;
  }

  async waitForFirstFrame(): Promise<Frame | null> {
    return this.frame;
  }

  /** Publish a new frame; `seq` increases like a real capture loop. */
  push(seq: number): Frame {
    this.frame = {
      jpeg: Buffer.from(`jpeg-${seq}`),
      capturedAt: Date.now(),
      source: this.id,
      seq,
    };
    return this.frame;
  }
}

/** Everything an event consumer sees; asserted instead of spying on `emit`. */
function listen(engine: Engine) {
  const descriptions: Description[] = [];
  const silents: SilentInfo[] = [];
  const discarded: DiscardedInfo[] = [];
  const errors: { err: Error; frameSeq: number }[] = [];
  const unsupported: string[] = [];
  const records: AnalysisRecord[] = [];
  engine.on('description', (d) => descriptions.push(d));
  engine.on('silent', (info) => silents.push(info));
  engine.on('discarded', (info) => discarded.push(info));
  engine.on('error', (err, frameSeq) => errors.push({ err, frameSeq }));
  engine.on('vision-unsupported', (model) => unsupported.push(model));
  engine.on('analysis', (r) => records.push(r));
  return { descriptions, silents, discarded, errors, unsupported, records };
}

type EngineOpts = Partial<ConstructorParameters<typeof Engine>[2]>;

function makeEngine(
  source: FakeSource,
  vision: FakeVision,
  opts: EngineOpts = {},
) {
  const engine = new Engine(source, vision as unknown as OllamaVision, {
    mode: 'guide',
    language: 'en',
    analyzeIntervalSec: 1,
    // Most tests care about repeats and cadence, not the speech throttle, so
    // the 2.5s gap is off by default and enabled explicitly where relevant.
    minSpeechGapMs: 0,
    ...opts,
  });
  return { engine, events: listen(engine) };
}

/** Advance the fake clock *and* drain the microtasks between timer callbacks. */
async function runFor(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

/**
 * Which mode a request belonged to, recovered from its system prompt. If this
 * ever returns 'unknown' the prompt table changed shape and the assertion that
 * failed is still readable.
 */
function modeOf(call: { system: string } | undefined): AssistMode | 'unknown' {
  if (!call) return 'unknown';
  return (
    (Object.keys(MODES) as AssistMode[]).find(
      (m) => systemPrompt(m, 'en') === call.system,
    ) ?? 'unknown'
  );
}

let previousSink: ReturnType<typeof setLogSink>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  // setMode logs at info level; keep the test output about assertions only.
  previousSink = setLogSink(() => {});
});

afterEach(() => {
  setLogSink(previousSink ?? null);
  vi.useRealTimers();
});

describe('Engine lifecycle', () => {
  it('starts synchronously, analyses at once, and ignores a second start()', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine } = makeEngine(source, vision);

    expect(engine.start()).toBeUndefined();
    engine.start(); // idempotent: must not add a second cadence
    await runFor(0);
    expect(vision.calls).toHaveLength(1);

    await runFor(4_000);
    expect(vision.calls).toHaveLength(1);

    expect(engine.stop()).toBeUndefined();
    engine.stop(); // idempotent: no throw when there is no timer
    await runFor(5_000);
    expect(vision.calls).toHaveLength(1);
  });

  it('runs exactly one analysis per tick and skips an unchanged frame', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision);

    engine.start();
    await runFor(3_000); // frames never change -> three ticks, one analysis
    expect(vision.calls).toHaveLength(1);
    expect(engine.stats.analyses).toBe(1);
    expect(events.descriptions).toHaveLength(1);

    source.push(2);
    await runFor(1_000);
    expect(vision.calls).toHaveLength(2);
    expect(engine.stats.analyses).toBe(2);
    engine.stop();
  });

  it('does nothing while the source has no frame yet', async () => {
    const source = new FakeSource();
    const vision = new FakeVision();
    const { engine } = makeEngine(source, vision);

    engine.start();
    await runFor(3_000);
    expect(vision.calls).toHaveLength(0);
    expect(engine.stats.analyses).toBe(0);
    engine.stop();
  });

  it('never runs two analyses at once, and then takes the newest frame', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.hold = true;
    const { engine, events } = makeEngine(source, vision);

    engine.start();
    await runFor(0);
    expect(vision.calls).toHaveLength(1);

    // Model still busy: ticks and new frames must not queue extra work.
    source.push(2);
    await runFor(5_000);
    expect(vision.calls).toHaveLength(1);
    expect(events.descriptions).toHaveLength(0);

    vision.hold = false;
    vision.release();
    await runFor(0);
    expect(events.descriptions).toHaveLength(1);

    await runFor(1_000);
    expect(vision.calls).toHaveLength(2);
    expect(vision.calls[1]!.jpeg.toString()).toBe('jpeg-2');
    engine.stop();
  });
});

describe('Engine.describeNow', () => {
  it('analysed outside the cadence, while stopped, and on the same frame', async () => {
    const source = new FakeSource();
    source.push(7);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision);

    await engine.describeNow(); // never started: still analysed, still no timer
    expect(vision.calls).toHaveLength(1);
    expect(events.descriptions).toHaveLength(1);

    // Same seq as last time: the "nothing new" guard is for the cadence only,
    // an explicit request always runs.
    await engine.describeNow();
    expect(vision.calls).toHaveLength(2);
    expect(engine.stats.analyses).toBe(2);
  });

  it('waits for a running analysis instead of dropping the request', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.hold = true;
    const { engine } = makeEngine(source, vision);

    const first = engine.describeNow();
    await runFor(0);
    // A newer request replaces one that is still waiting.
    const replaced = engine.describeNow('read');
    const latest = engine.describeNow('hazard');
    await runFor(0);
    expect(vision.calls).toHaveLength(1);

    vision.hold = false;
    vision.release();
    await Promise.all([first, replaced, latest]);
    expect(vision.calls.map(modeOf)).toEqual(['guide', 'hazard']);
  });

  it('mode override does not change the engine mode', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, { mode: 'guide' });

    await engine.describeNow('read');
    expect(engine.mode).toBe('guide');
    expect(vision.calls[0]!.system).toBe(systemPrompt('read', 'en'));
    expect(vision.calls[0]!.prompt).toBe(resolvePrompt('read', '', 'en'));
    expect(events.descriptions[0]!.mode).toBe('read');

    // The standing loop keeps using the configured mode.
    source.push(2);
    engine.start();
    await runFor(1_000);
    expect(vision.calls).toHaveLength(2);
    expect(modeOf(vision.calls[1])).toBe('guide');
    engine.stop();
  });

  it('mode override picks up that mode speech priority', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.replies.push(
      { text: 'A chair directly in your path' },
      { text: 'A red mug on the counter' },
    );
    const { engine, events } = makeEngine(source, vision, { mode: 'guide' });

    await engine.describeNow('hazard');
    expect(events.descriptions[0]!.priority).toBe('high');
    await engine.describeNow();
    expect(events.descriptions[1]!.priority).toBe('normal');
    expect(events.descriptions[1]!.mode).toBe('guide');
  });
});

describe('Engine.setMode / setQuestion', () => {
  it('setMode with the current mode is a no-op that keeps dedup memory', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, { mode: 'find' });

    await engine.describeNow();
    engine.setMode('find'); // unchanged
    source.push(2);
    await engine.describeNow();
    expect(events.descriptions).toHaveLength(1); // still deduped
    expect(engine.mode).toBe('find');
  });

  it('setMode to another mode resets the deduper so the scene is re-announced', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, { mode: 'guide' });

    await engine.describeNow();
    source.push(2);
    await engine.describeNow();
    expect(events.descriptions).toHaveLength(1);

    engine.setMode('person');
    expect(engine.mode).toBe('person');
    source.push(3);
    await engine.describeNow();
    expect(events.descriptions).toHaveLength(2);
    expect(events.descriptions[1]!.mode).toBe('person');
    expect(events.descriptions[1]!.text).toBe(events.descriptions[0]!.text);
  });

  it('setQuestion feeds the ask-mode prompt on the next analysis', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine } = makeEngine(source, vision, { mode: 'ask' });

    await engine.describeNow();
    expect(vision.calls[0]!.prompt).toBe(resolvePrompt('ask', '', 'en')); // standing fallback

    engine.setQuestion('Is the kettle switched on?');
    source.push(2);
    await engine.describeNow();
    expect(vision.calls[1]!.prompt).toBe('Is the kettle switched on?');
  });
});

describe('Engine.setLanguage', () => {
  it('the current language is a no-op that keeps dedup memory', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, { language: 'de' });

    await engine.describeNow();
    engine.setLanguage('de'); // unchanged
    source.push(2);
    await engine.describeNow();
    expect(events.descriptions).toHaveLength(1); // still deduped
    expect(engine.language).toBe('de');
  });

  it('another language resets the deduper and re-announces the scene', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, { language: 'en' });

    await engine.describeNow();
    source.push(2);
    await engine.describeNow();
    expect(events.descriptions).toHaveLength(1);

    engine.setLanguage('de');
    expect(engine.language).toBe('de');
    source.push(3);
    await engine.describeNow();
    expect(events.descriptions).toHaveLength(2);
    expect(events.descriptions[1]!.text).toBe(events.descriptions[0]!.text);
  });

  it('every request after the change carries the translated prompt', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine } = makeEngine(source, vision, {
      mode: 'guide',
      language: 'en',
    });

    await engine.describeNow();
    engine.setLanguage('tr');
    source.push(2);
    await engine.describeNow('ask');

    expect(vision.calls[0]!.system).toBe(systemPrompt('guide', 'en'));
    expect(vision.calls[1]!.system).toBe(systemPrompt('ask', 'tr'));
    expect(vision.calls[1]!.prompt).toBe(resolvePrompt('ask', '', 'tr'));
  });

  it('the word for "none" is language-aware, so a silent-capable mode stays silent', async () => {
    const vision = new FakeVision();
    vision.text = 'Nichts.';
    const deSource = new FakeSource();
    deSource.push(1);
    const de = makeEngine(deSource, vision, { mode: 'find', language: 'de' });
    await de.engine.describeNow();
    expect(de.events.silents).toHaveLength(1);
    expect(de.events.descriptions).toHaveLength(0);

    const enSource = new FakeSource();
    enSource.push(1);
    const en = makeEngine(enSource, vision, { mode: 'find', language: 'en' });
    await en.engine.describeNow();
    expect(en.events.descriptions).toHaveLength(1);
    expect(en.events.descriptions[0]!.text).toBe('Nichts.');
  });
});

describe('Engine.description event', () => {
  it('carries normalised text plus frame, model and timing metadata', async () => {
    const source = new FakeSource();
    const frame = source.push(11);
    const vision = new FakeVision();
    vision.text = '  "i see a red MUG on the desk."\n';
    const { engine, events } = makeEngine(source, vision, { mode: 'guide' });

    const startedAt = Date.now();
    await engine.describeNow();

    const d = events.descriptions[0]!;
    expect(d.text, 'markdown, quotes and "I see" framing are stripped').toBe(
      'A red MUG on the desk.',
    );
    expect(d.frameSeq).toBe(11);
    expect(d.capturedAt).toBe(frame.capturedAt);
    expect(d.spokenAt).toBe(startedAt);
    expect(d.latencyMs).toBe(0);
    expect(d.model).toBe('fake-vl:test');
    expect(d.mode).toBe('guide');
    expect(d.priority).toBe('normal');
    expect(d.spoken).toBe(true);
  });

  it('reports the model call duration as latencyMs', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.replies.push({
      text: 'A doorway ahead at 2 oclock',
      advanceMs: 900,
    });
    const { engine, events } = makeEngine(source, vision);

    await engine.describeNow();
    expect(events.descriptions[0]!.latencyMs).toBe(900);
  });
});

describe('Engine.silent event', () => {
  it('reason "no-result" when a silent-capable mode answers "none"', async () => {
    const source = new FakeSource();
    source.push(4);
    const vision = new FakeVision();
    vision.replies.push({ text: 'none' });
    const { engine, events } = makeEngine(source, vision, { mode: 'find' });

    await engine.describeNow();
    expect(events.descriptions).toHaveLength(0);
    expect(events.silents).toHaveLength(1);

    const info = events.silents[0]!;
    expect(info.reason).toBe('no-result');
    expect(info.mode).toBe('find');
    expect(info.frameSeq).toBe(4);
    expect(info.latencyMs).toBe(0);
    expect(engine.stats.noResult).toBe(1);
    expect(engine.stats.descriptions).toBe(0);
  });

  it('reason "no-result" even in guide mode, which may not be silent', async () => {
    // The model can give up on a dark frame in any mode, and the word "none"
    // must never be spoken at a blind user.
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.replies.push({ text: 'Nothing' });
    const { engine, events } = makeEngine(source, vision, { mode: 'guide' });

    await engine.describeNow();
    expect(events.silents[0]!.reason).toBe('no-result');
    expect(events.descriptions).toHaveLength(0);
  });

  it('reason "empty" when the answer normalises to nothing at all', async () => {
    // Markdown-only output: ollama hands it over non-empty, normalize() strips
    // it to ''. A soft failure, shown differently from "nothing here".
    const source = new FakeSource();
    source.push(9);
    const vision = new FakeVision();
    vision.replies.push({ text: '**', advanceMs: 40 });
    const { engine, events } = makeEngine(source, vision, { mode: 'guide' });

    await engine.describeNow();
    expect(events.silents).toHaveLength(1);
    expect(events.silents[0]!.reason).toBe('empty');
    expect(events.silents[0]!.mode).toBe('guide');
    expect(events.silents[0]!.frameSeq).toBe(9);
    expect(events.silents[0]!.latencyMs).toBe(40);
    expect(engine.stats.empty).toBe(1);
    expect(engine.stats.noResult).toBe(0);
  });

  it('a real answer after a silence is described again', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.replies.push({ text: 'none' });
    const { engine, events } = makeEngine(source, vision, { mode: 'person' });

    await engine.describeNow();
    source.push(2);
    await engine.describeNow();
    expect(events.silents).toHaveLength(1);
    expect(events.descriptions).toHaveLength(1);
    expect(events.descriptions[0]!.frameSeq).toBe(2);
  });
});

describe('Engine.errors and backoff', () => {
  it('emits error with the frame seq and waits 2s before retrying', async () => {
    const source = new FakeSource();
    source.push(12);
    const vision = new FakeVision();
    vision.fail = new Error('Ollama 500: cuda out of memory');
    const { engine, events } = makeEngine(source, vision);

    engine.start();
    await runFor(0);
    expect(events.errors).toHaveLength(1);
    expect(events.errors[0]!.err.message).toBe(
      'Ollama 500: cuda out of memory',
    );
    expect(events.errors[0]!.frameSeq).toBe(12);

    source.push(13);
    await runFor(1_000); // inside the backoff window
    expect(vision.calls).toHaveLength(1);

    await runFor(1_000); // 2s after the failure
    expect(vision.calls).toHaveLength(2);
    engine.stop();
  });

  it('grows the backoff on repeated failures and clears it after a success', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.fail = new Error('Ollama 500: busy');
    const { engine, events } = makeEngine(source, vision);

    engine.start();
    await runFor(0); // failure 1 -> wait 2s
    expect(events.errors).toHaveLength(1);

    source.push(2);
    await runFor(1_000);
    expect(vision.calls).toHaveLength(1);
    await runFor(1_000); // failure 2 -> wait 4s
    expect(vision.calls).toHaveLength(2);
    expect(events.errors).toHaveLength(2);

    source.push(3);
    await runFor(2_000); // 2s is no longer enough
    expect(vision.calls).toHaveLength(2);
    await runFor(2_000); // 4s after failure 2 -> 8s now
    expect(vision.calls).toHaveLength(3);
    expect(events.errors).toHaveLength(3);

    vision.fail = null; // recovered
    source.push(4);
    await runFor(4_000); // still cooling
    expect(vision.calls).toHaveLength(3);
    await runFor(4_000); // 8s after failure 3
    expect(vision.calls).toHaveLength(4);
    expect(events.errors, 'the recovery adds no error').toHaveLength(3);
    engine.stop();
  });

  it('reports a missing model once and waits 30s before trying again', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.fail = new Error(
      'pull model first: 404 model "qwen3-vl:9b" not found',
    );
    const { engine, events } = makeEngine(source, vision);

    engine.start();
    await runFor(0);
    expect(events.errors).toHaveLength(1);
    expect(events.errors[0]!.err.message).toContain('404');

    source.push(2);
    await runFor(29_000); // a model that has to be pulled will not appear sooner
    expect(vision.calls).toHaveLength(1);
    expect(events.errors).toHaveLength(1);

    source.push(3);
    await runFor(1_000);
    expect(vision.calls).toHaveLength(2);
    expect(
      events.errors,
      'the same missing model is not reported twice',
    ).toHaveLength(1);
    engine.stop();
  });

  it('emits vision-unsupported once when the model rejects images', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.fail = new Error(
      '400 Bad Request: the model does not support images',
    );
    const { engine, events } = makeEngine(source, vision);

    engine.start();
    await runFor(1_000);
    await runFor(1_000);

    expect(events.unsupported).toEqual(['fake-vl:test']);
    expect(events.errors, 'not spammed as ordinary errors').toHaveLength(0);
    engine.stop();
  });

  it('resumes on its own when the model is switched to one that can see', async () => {
    // A parked loop is only recoverable if pointing the run at a working model
    // clears the park. Without this the run keeps pulling frames forever and
    // never speaks again, which is indistinguishable from a crash.
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.fail = new Error(
      '400 Bad Request: the model does not support images',
    );
    const { engine, events } = makeEngine(source, vision);

    engine.start();
    await runFor(1_000);
    expect(vision.calls).toHaveLength(1);

    vision.fail = null;
    vision.text = 'A doorway ahead';
    engine.updateVision({
      url: 'http://127.0.0.1:11434',
      model: 'another-vl:test',
    } as never);
    expect(vision.updates).toHaveLength(1);

    source.push(2);
    await runFor(3_000);
    expect(vision.calls, 'the scheduled tick runs again').toHaveLength(2);
    expect(events.descriptions).toHaveLength(1);
    engine.stop();
  });

  it('stops polling a model that cannot see images, and still answers a key-press', async () => {
    // Regression: the loop used to keep analysing (and re-archiving) a frame
    // every cycle forever, and a 30s backoff was armed as if it were a blip.
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.fail = new Error(
      '400 Bad Request: the model does not support images',
    );
    const saved: number[] = [];
    const { engine, events } = makeEngine(source, vision, {
      frameSink: (frame) => {
        saved.push(frame.seq);
      },
    });

    engine.start();
    await runFor(1_000);
    await runFor(1_000);
    expect(events.unsupported).toEqual(['fake-vl:test']);
    expect(vision.calls).toHaveLength(1);
    expect(
      events.errors,
      'parked, not backed off as a retryable failure',
    ).toHaveLength(0);

    source.push(2);
    await runFor(10_000);
    expect(
      vision.calls,
      'a model that cannot see is not re-queried every cycle',
    ).toHaveLength(1);
    expect(saved, 'and its frames are not archived either').toEqual([1]);

    // Make the model work again and ask by hand: the forced path still lives.
    vision.fail = null;
    await engine.describeNow();
    expect(vision.calls, 'describeNow can still recover the loop').toHaveLength(
      2,
    );
    expect(events.descriptions).toHaveLength(1);

    // The recovery has to outlive the key-press. The first version of this fix
    // cleared the backoff but not the park, so every later tick stayed parked.
    vision.text = 'A green chair stands by the window';
    source.push(3);
    await runFor(4_000);
    expect(vision.calls, 'a success un-parks the scheduled loop').toHaveLength(
      3,
    );
    expect(events.descriptions).toHaveLength(2);
    engine.stop();
  });

  it('keeps the loop alive after the source stalls, leaving the diagnostic for the host', async () => {
    // The engine reports vision failures; the *source* explains a black screen.
    // Hosts (CLI/web) read `lastErrorMessage`, so it must survive our polling.
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.fail = new Error(
      'Ollama not reachable at http://127.0.0.1:11434: fetch failed',
    );
    const { engine, events } = makeEngine(source, vision);

    engine.start();
    await runFor(0);
    source.lastErrorMessage = 'avfoundation: input stream ended';
    expect(engine.stats.analyses).toBe(1);

    // Stalled source: the same frame is re-offered, so nothing is re-analysed.
    await runFor(60_000);
    expect(vision.calls).toHaveLength(1);
    expect(source.lastErrorMessage).toBe('avfoundation: input stream ended');

    source.push(2);
    vision.fail = null;
    await runFor(4_000); // past the backoff window opened by the failure
    expect(vision.calls).toHaveLength(2);
    expect(events.descriptions).toHaveLength(1);
    engine.stop();
  });
});

describe('Engine.dedup', () => {
  it('suppresses a re-described scene without emitting silent', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, {
      dedupWindowMs: 20_000,
    });

    engine.start();
    await runFor(1_000);
    source.push(2);
    await runFor(1_000);
    source.push(3);
    await runFor(1_000);

    expect(vision.calls, 'the model is still asked every tick').toHaveLength(3);
    expect(events.descriptions).toHaveLength(1);
    expect(events.silents, 'dedup is not a "nothing to say"').toHaveLength(0);
    expect(engine.stats).toMatchObject({ analyses: 3, descriptions: 1 });
    engine.stop();
  });

  it('speaks again once the dedup window has expired', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, {
      dedupWindowMs: 5_000,
    });

    await engine.describeNow();
    vi.setSystemTime(Date.now() + 6_000);
    source.push(2);
    await engine.describeNow();
    expect(events.descriptions).toHaveLength(2);
  });

  it('dedup:false sends every answer through', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, { dedup: false });

    await engine.describeNow();
    source.push(2);
    await engine.describeNow();
    expect(events.descriptions).toHaveLength(2);
  });

  it('hazard mode only drops exact repeats, so moving-obstacle wording survives', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.replies.push(
      { text: 'A box blocks your path ahead' },
      { text: 'There is a box in front of you' }, // reworded, must be kept
      { text: 'There is a box in front of you' }, // exact repeat, must be dropped
    );
    const { engine, events } = makeEngine(source, vision, {
      mode: 'hazard',
      dedupWindowMs: 20_000,
    });

    await engine.describeNow();
    source.push(2);
    await engine.describeNow();
    source.push(3);
    await engine.describeNow();

    expect(events.descriptions.map((d) => d.text)).toEqual([
      'A box blocks your path ahead',
      'A box in front of you',
    ]);
  });

  it('throttles utterances closer together than the minimum speech gap', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.replies.push(
      { text: 'A red mug on the desk' },
      { text: 'A blue bicycle by the wall' }, // too soon to speak
      { text: 'A blue bicycle by the wall' }, // after the gap
    );
    const { engine, events } = makeEngine(source, vision, {
      minSpeechGapMs: 2_500,
    });

    await engine.describeNow();
    vi.setSystemTime(Date.now() + 1_000);
    source.push(2);
    await engine.describeNow();
    expect(events.descriptions).toHaveLength(1);

    vi.setSystemTime(Date.now() + 2_000);
    source.push(3);
    await engine.describeNow();
    expect(events.descriptions.map((d) => d.frameSeq)).toEqual([1, 3]);
  });
});

describe('Engine.hazardCheckEvery', () => {
  it('runs the hazard check every Nth analysis and labels each request', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, {
      mode: 'guide',
      hazardCheckEvery: 2,
    });

    engine.start();
    await runFor(1_000); // analysis 1: guide only
    expect(vision.calls.map((c) => modeOf(c))).toEqual(['guide']);

    vision.replies.push({ text: 'A step down just ahead of you' });
    source.push(2);
    await runFor(1_000); // analysis 2: hazard pass first, then guide
    expect(vision.calls.map((c) => modeOf(c))).toEqual([
      'guide',
      'hazard',
      'guide',
    ]);
    expect(vision.calls[1]!.prompt).toBe(resolvePrompt('hazard', '', 'en'));

    // The hazard warning preempts the scene description and is urgent; the
    // second guide answer repeats the first and is deduped.
    expect(events.descriptions.map((d) => [d.mode, d.priority])).toEqual([
      ['guide', 'normal'],
      ['hazard', 'high'],
    ]);
    engine.stop();
  });

  it('does not announce a hazard pass that found nothing', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.replies.push({ text: 'none' }); // the hazard answer
    const { engine, events } = makeEngine(source, vision, {
      mode: 'guide',
      hazardCheckEvery: 1,
    });

    await engine.describeNow();
    expect(events.silents, '"no hazard" stays off the record').toHaveLength(0);
    expect(events.descriptions).toHaveLength(1); // the scene is still described
    expect(engine.stats.noResult).toBe(1);
  });

  it('does not double-check when the engine already runs in hazard mode', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine } = makeEngine(source, vision, {
      mode: 'hazard',
      hazardCheckEvery: 1,
    });

    engine.start();
    await runFor(0);
    source.push(2);
    await runFor(1_000);
    expect(vision.calls).toHaveLength(2);
    expect(
      vision.calls.every((c) => c.system === systemPrompt('hazard', 'en')),
    ).toBe(true);
    engine.stop();
  });

  it('skips the extra hazard pass when the caller overrode the mode', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine } = makeEngine(source, vision, {
      mode: 'guide',
      hazardCheckEvery: 1,
    });

    await engine.describeNow('read');
    expect(vision.calls).toHaveLength(1);
    expect(vision.calls[0]!.system).toBe(systemPrompt('read', 'en'));
  });

  it('does not double-fail on a schedule, but a key-press still gets answered', async () => {
    // Regression: the hazard pass opens a backoff window. The scheduled path
    // must skip the mode analysis (one error, not two), while an explicitly
    // requested analysis must still run — silence on a key-press is worse.
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.replies.push({
      error: new Error('Ollama not reachable: fetch failed'),
    });
    const { engine, events } = makeEngine(source, vision, {
      mode: 'guide',
      hazardCheckEvery: 1,
    });

    engine.start();
    await runFor(0);
    expect(vision.calls.map((c) => modeOf(c))).toEqual(['hazard']);
    expect(events.errors).toHaveLength(1);

    await engine.describeNow();
    expect(
      vision.calls.map((c) => modeOf(c)),
      'the forced tick still reaches the standing mode',
    ).toContain('guide');
    engine.stop();
  });
});

describe('Engine.frameSink', () => {
  it('receives every analysed frame, including deduped and silent ones', async () => {
    // The web HUD draws the frame behind each caption, so archival must not
    // follow narration: deduped and silent frames still reach the sink.
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const saved: number[] = [];
    const { engine, events } = makeEngine(source, vision, {
      frameSink: (frame) => {
        saved.push(frame.seq);
      },
    });

    engine.start();
    await runFor(1_000);
    source.push(2); // same sentence -> deduped, still saved
    await runFor(1_000);
    vision.replies.push({ text: 'none' });
    source.push(3); // nothing to say -> still saved
    await runFor(1_000);

    expect(saved).toEqual([1, 2, 3]);
    expect(events.descriptions).toHaveLength(1);
    expect(events.silents).toHaveLength(1);
    expect(engine.stats.saved).toBe(3);
    engine.stop();
  });

  it('counts only frames the sink accepted and survives a failing sink', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const attempts: number[] = [];
    const { engine } = makeEngine(source, vision, {
      dedup: false,
      frameSink: async (frame) => {
        attempts.push(frame.seq);
        await Promise.resolve();
        if (frame.seq === 2) throw new Error('ENOSPC: no space left on device');
      },
    });

    await engine.describeNow();
    await runFor(0);
    source.push(2);
    await engine.describeNow();
    await runFor(0);
    expect(attempts).toEqual([1, 2]);
    expect(engine.stats.saved, 'the failed frame is not counted').toBe(1);

    source.push(3); // a broken sink must not stop the loop
    await engine.describeNow();
    await runFor(0);
    expect(engine.stats.analyses).toBe(3);
    expect(engine.stats.saved).toBe(2);
  });

  it('a slow sink never delays an analysis', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    let sinkDone = 0;
    const { engine, events } = makeEngine(source, vision, {
      frameSink: async () => {
        // A fake-clock delay: it only finishes once the clock is advanced.
        await new Promise((r) => setTimeout(r, 250));
        sinkDone++;
      },
    });

    await engine.describeNow();
    expect(events.descriptions).toHaveLength(1);
    expect(sinkDone, 'the description did not wait for the sink').toBe(0);
    expect(engine.stats.saved).toBe(0);

    await runFor(250);
    expect(sinkDone).toBe(1);
    expect(engine.stats.saved).toBe(1);
  });
});

describe('Engine.stats', () => {
  it('counts analyses, descriptions, saved frames, no-results and empties', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine } = makeEngine(source, vision, {
      mode: 'read',
      dedupWindowMs: 20_000,
      frameSink: () => {},
    });

    vision.replies.push(
      { text: 'STOP painted on a red octagon' }, // described
      { text: 'STOP painted on a red octagon' }, // deduped
      { text: 'none' }, // no-result
      { text: '>' }, // normalises to '' -> empty
    );
    await engine.describeNow();
    source.push(2);
    await engine.describeNow();
    source.push(3);
    await engine.describeNow();
    source.push(4);
    await engine.describeNow();
    await runFor(0);

    expect(engine.stats).toEqual({
      analyses: 4,
      descriptions: 1,
      saved: 4,
      noResult: 1,
      empty: 1,
    });
  });
});

describe('Engine.analysis', () => {
  it('emits one record per analysis with the prompt text the model saw', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, {
      mode: 'read',
      question: 'What is on the label?',
    });

    await engine.describeNow();
    await runFor(0);

    expect(events.records).toHaveLength(1);
    const rec = events.records[0]!;
    expect(rec).toMatchObject({
      outcome: 'description',
      mode: 'read',
      question: 'What is on the label?',
      model: 'fake-vl:test',
      language: 'en',
      source: 'fake:test',
      frameSeq: 1,
      text: vision.text,
      error: '',
    });
    // The record must reproduce the request exactly, not a paraphrase of it.
    expect(rec.system).toBe(vision.calls[0]!.system);
    expect(rec.prompt).toBe(vision.calls[0]!.prompt);
    expect(rec.prompt).toBe(
      resolvePrompt('read', 'What is on the label?', 'en'),
    );
    expect(rec.system).toBe(systemPrompt('read', 'en'));
    expect(Buffer.compare(rec.image, source.latest()!.jpeg)).toBe(0);
    expect(rec.spokenAt).toBeGreaterThan(0);
    expect(rec.capturedAt).toBe(source.latest()!.capturedAt);
  });

  it('records every outcome, including the ones that stay silent', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, {
      mode: 'read',
      dedupWindowMs: 20_000,
    });

    vision.replies.push(
      { text: 'STOP painted on a red octagon', advanceMs: 120 }, // description
      { text: 'STOP painted on a red octagon' }, // deduped
      { text: 'none' }, // no-result
      { text: '>' }, // empty
      { error: new Error('model not found') }, // error
    );
    for (const seq of [1, 2, 3, 4, 5]) {
      source.push(seq);
      await engine.describeNow();
    }
    await runFor(0);

    expect(events.records.map((r) => r.outcome)).toEqual([
      'description',
      'deduped',
      'no-result',
      'empty',
      'error',
    ]);
    const [first, deduped, noResult, empty, failed] = events.records;
    expect(first!.latencyMs).toBe(120);
    expect(first!.spokenAt).toBeGreaterThan(0);
    expect(deduped!.spokenAt).toBe(0);
    expect(deduped!.text).toBe('STOP painted on a red octagon');
    expect(noResult!.text).toBe('None');
    expect(empty!.text).toBe('');
    expect(failed!.text).toBe('');
    expect(failed!.error).toBe('model not found');
    // A failure still carries the image and the input, which is the point of
    // keeping it: the bad case is what you inspect.
    expect(failed!.image.length).toBeGreaterThan(0);
    expect(failed!.system).toBe(systemPrompt('read', 'en'));
  });

  it('records the hazard pass that no other event reports', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.replies.push({ text: 'none' }); // the hazard answer
    const { engine, events } = makeEngine(source, vision, {
      mode: 'guide',
      hazardCheckEvery: 1,
    });

    await engine.describeNow();
    await runFor(0);

    expect(events.silents).toHaveLength(0);
    expect(events.records.map((r) => [r.mode, r.outcome])).toEqual([
      ['hazard', 'no-result'],
      ['guide', 'description'],
    ]);
  });

  it('records the language the prompts were rendered in', async () => {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    const { engine, events } = makeEngine(source, vision, {
      mode: 'guide',
      language: 'de',
    });

    await engine.describeNow();
    engine.setLanguage('tr');
    source.push(2);
    await engine.describeNow();
    await runFor(0);

    expect(events.records.map((r) => r.language)).toEqual(['de', 'tr']);
    expect(events.records[1]!.system).toBe(systemPrompt('guide', 'tr'));
  });
});

describe('Engine Arabic tashkeel pass', () => {
  const PLAIN = 'على المكتب كوب أحمر';
  const VOWELED = 'عَلَى الْمَكْتَبِ كُوبٌ أَحْمَرُ';

  function arabic(over: EngineOpts = {}) {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.text = PLAIN;
    vision.textAnswer = VOWELED;
    const { engine, events } = makeEngine(source, vision, {
      language: 'ar',
      tashkeelSelection: { engines: ['llm'], preferred: 'llm' },
      ...over,
    });
    return { engine, events, vision };
  }

  it('speaks the voweled sentence and reports the total latency', async () => {
    const { engine, events, vision } = arabic();
    await engine.describeNow();
    expect(vision.textCalls).toEqual([
      { prompt: PLAIN, model: TASHKEEL_MODEL },
    ]);
    expect(events.descriptions[0]!.text).toBe(VOWELED);
    expect(events.records[0]!.text).toBe(VOWELED);
  });

  it('lists the vision call and the vowel pass with the model each asked', async () => {
    const { engine, events } = arabic();
    await engine.describeNow();
    const steps = events.descriptions[0]!.steps;
    expect(steps.map((s) => s.step)).toEqual(['look', 'vowelling']);
    expect(steps[1]!.model).toBe(TASHKEEL_MODEL);
    expect(events.records[0]!.steps).toEqual(steps);
  });

  it('asks the model the host named', async () => {
    const { engine, vision } = arabic({ tashkeelModel: 'other-text-model' });
    await engine.describeNow();
    expect(vision.textCalls[0]!.model).toBe('other-text-model');
  });

  it('asks the newly chosen model from the next sentence on', async () => {
    const { engine, vision } = arabic();
    await engine.describeNow();
    engine.setTashkeelModel('aya-expanse:8b');
    await engine.describeNow();
    expect(vision.textCalls.map((c) => c.model)).toEqual([
      TASHKEEL_MODEL,
      'aya-expanse:8b',
    ]);
  });

  it('stops and resumes when the host flips the pass at runtime', async () => {
    // dedup off: the same sentence three times would otherwise be announced once.
    const { engine, events, vision } = arabic({ dedup: false });
    await engine.describeNow();
    engine.setTashkeel(false);
    await engine.describeNow();
    engine.setTashkeel(true);
    await engine.describeNow();
    expect(vision.textCalls).toHaveLength(2);
    expect(events.descriptions.map((d) => d.text)).toEqual([
      VOWELED,
      PLAIN,
      VOWELED,
    ]);
  });

  it('never asks for another language', async () => {
    const { engine, events, vision } = arabic({ language: 'en' });
    vision.text = 'A red mug sits on the desk';
    await engine.describeNow();
    expect(vision.textCalls).toEqual([]);
    expect(events.descriptions[0]!.text).toBe('A red mug sits on the desk');
  });

  it('never asks when the host turned the pass off', async () => {
    const { engine, events, vision } = arabic({ tashkeel: false });
    await engine.describeNow();
    expect(vision.textCalls).toEqual([]);
    expect(events.descriptions[0]!.text).toBe(PLAIN);
  });

  it('never asks a hazard warning, which must be spoken immediately', async () => {
    const { engine, events, vision } = arabic({ mode: 'hazard' });
    await engine.describeNow();
    expect(vision.textCalls).toEqual([]);
    expect(events.descriptions[0]!.text).toBe(PLAIN);
  });

  it('never asks again when the vision model already voweled', async () => {
    const { engine, events, vision } = arabic();
    vision.text = VOWELED;
    await engine.describeNow();
    expect(vision.textCalls).toEqual([]);
    expect(events.descriptions[0]!.text).toBe(VOWELED);
  });

  it('speaks the plain caption when the pass fails', async () => {
    const { engine, events, vision } = arabic();
    vision.textAnswer = null;
    await engine.describeNow();
    expect(events.errors).toEqual([]);
    expect(events.descriptions[0]!.text).toBe(PLAIN);
  });

  it('does not pay for the pass on a caption it will not speak', async () => {
    const { engine, events, vision } = arabic();
    vision.replies.push({ text: 'لا شيء' });
    await engine.describeNow();
    expect(vision.textCalls).toEqual([]);
    expect(events.silents).toHaveLength(1);
  });
});

describe('Engine mixed-script answers', () => {
  /** One clean clause, then a clause whose noun came out in another script. */
  const MIXED = 'الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ، وَالْ沙发上 يَمِينُهُ';
  /** What pruning leaves: the clean clause, closed as a sentence. */
  const PRUNED = 'الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ.';
  const CLEAN = 'الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ وَالْبَابُ مَفْتُوحٌ';
  /**
   * Every clause carries a foreign noun, so nothing can be saved from it. The
   * nouns are CJK: Latin is allowed inside an Arabic answer, so `red` would be
   * a clean answer, not a contaminated one.
   */
  const ALL_FOREIGN = 'الْكُرْسِيُّ 椅子 وَالطَّاوِلَة 桌子';

  function mixed(over: EngineOpts = {}) {
    const source = new FakeSource();
    source.push(1);
    const vision = new FakeVision();
    vision.text = MIXED;
    const { engine, events } = makeEngine(source, vision, {
      language: 'ar',
      // Both are off so a test says what the repair produced and nothing else.
      tashkeel: false,
      dedup: false,
      ...over,
    });
    return { engine, events, vision, source };
  }

  it('speaks a second answer about the same frame instead of the mixed one', async () => {
    const { engine, events, vision } = mixed();
    vision.replies.push({ text: MIXED }, { text: CLEAN });
    await engine.describeNow();
    expect(vision.calls).toHaveLength(2);
    expect(events.descriptions.map((d) => d.text)).toEqual([CLEAN]);
    expect(events.discarded).toHaveLength(1);
    expect(events.discarded[0]).toMatchObject({
      outcome: 'retried',
      spoken: CLEAN,
      raw: MIXED,
    });
    expect(events.silents).toEqual([]);
  });

  it('sends the retry the same frame and prompts, so it sees the same scene', async () => {
    const { engine, vision } = mixed();
    vision.replies.push({ text: MIXED }, { text: CLEAN });
    await engine.describeNow();
    const sent = vision.calls.map(({ system, prompt, jpeg }) => ({
      system,
      prompt,
      jpeg,
    }));
    expect(sent[1]).toEqual(sent[0]);
  });

  it('drops the mixed clause when the second answer is mixed too', async () => {
    const { engine, events } = mixed();
    await engine.describeNow();
    expect(events.descriptions.map((d) => d.text)).toEqual([PRUNED]);
    expect(events.discarded[0]).toMatchObject({
      outcome: 'pruned',
      spoken: PRUNED,
    });
  });

  it('says nothing when no clause is clean', async () => {
    const { engine, events, vision } = mixed();
    vision.text = ALL_FOREIGN;
    await engine.describeNow();
    expect(events.descriptions).toEqual([]);
    expect(events.silents.map((s) => s.reason)).toEqual(['empty']);
    expect(events.discarded[0]).toMatchObject({
      outcome: 'rejected',
      spoken: null,
    });
    // The record is the only place the rejected answer survives.
    expect(events.records[0]).toMatchObject({
      outcome: 'empty',
      text: ALL_FOREIGN,
    });
  });

  it('waits for the next frame in hazard mode, which neither retries nor trims', async () => {
    const { engine, events, vision } = mixed({ mode: 'hazard' });
    await engine.describeNow();
    expect(vision.calls).toHaveLength(1);
    expect(events.descriptions).toEqual([]);
    expect(events.discarded[0]).toMatchObject({
      outcome: 'rejected',
      mode: 'hazard',
    });
  });

  it('will not trim an answer that is the one thing that was asked', async () => {
    // `find` answers a location: half an answer can point at nothing.
    const { engine, events } = mixed({ mode: 'find' });
    await engine.describeNow();
    expect(events.descriptions).toEqual([]);
    expect(events.discarded[0]).toMatchObject({ outcome: 'rejected' });
  });

  it('reports no repair for a slow model, whose second answer would be late too', async () => {
    const { engine, events, vision } = mixed();
    vision.replies.push({ text: MIXED, advanceMs: 9_000 });
    await engine.describeNow();
    expect(vision.calls).toHaveLength(1);
    expect(events.descriptions.map((d) => d.text)).toEqual([PRUNED]);
    expect(events.discarded[0]).toMatchObject({ outcome: 'pruned' });
  });

  it('treats a failed retry as a mixed answer, not as an engine error', async () => {
    const { engine, events, vision } = mixed();
    vision.replies.push(
      { text: MIXED },
      { error: new Error('model went away') },
    );
    await engine.describeNow();
    expect(events.errors).toEqual([]);
    expect(events.descriptions.map((d) => d.text)).toEqual([PRUNED]);
  });

  it('reports one mixed answer once while the scene is unchanged', async () => {
    const { engine, events, vision } = mixed();
    await engine.describeNow();
    await engine.describeNow();
    expect(events.discarded).toHaveLength(1);
    vision.text = ALL_FOREIGN;
    await engine.describeNow();
    expect(events.discarded.map((d) => d.outcome)).toEqual([
      'pruned',
      'rejected',
    ]);
  });

  it('reads visible text in any script, because that is what was asked for', async () => {
    const { engine, events, vision } = mixed({ mode: 'read' });
    vision.text = 'MEXIT 出口 عَلَى الْبَابِ';
    await engine.describeNow();
    expect(events.descriptions.map((d) => d.text)).toEqual([
      'MEXIT 出口 عَلَى الْبَابِ',
    ]);
    expect(events.discarded).toEqual([]);
  });

  it('counts the retry in the latency the host is shown', async () => {
    const { engine, events, vision } = mixed();
    vision.replies.push({ text: MIXED }, { text: CLEAN, advanceMs: 400 });
    await engine.describeNow();
    expect(events.descriptions[0]!.latencyMs).toBe(400);
    expect(events.discarded[0]!.repairMs).toBe(400);
  });
});
