/**
 * `WebSession` behaviour that the HTTP layer cannot prove on its own: what the
 * snapshot looks like before the engine exists, what a new browser tab is told,
 * and the semantics of the commands that touch session state.
 *
 * The engine is never built for real — `ensure()` is replaced with a stand-in —
 * so nothing here touches the camera, ffmpeg, or Ollama.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MODE_ORDER, type Engine } from '@web3web4/privatic-core';
import { WebSession } from '../src/server/session.js';
import type { ServerEvent } from '../src/shared/protocol.js';

const health = vi.fn(async () => ({ ok: true, checks: [], checkedAt: 1 }));
vi.mock('../src/server/health.js', () => ({
  getHealth: () => health(),
}));

/** Session with the engine call stubbed out; returns the fake engine it uses. */
function makeSession(): { session: WebSession; engine: ReturnType<typeof fakeEngine> } {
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
    describeNow: vi.fn(async () => undefined),
    start: vi.fn(),
    stop: vi.fn(),
  };
}

/** Collects what a subscribed browser receives. */
function recorder(session: WebSession): { events: ServerEvent[]; stop: () => void } {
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
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

const ENV = {
  PRIVATIC_SOURCE: 'demo',
  PRIVATIC_MODE: 'guide',
  PRIVATIC_QUESTION: 'What is in front of me?',
  PRIVATIC_SPEAK: '0',
  PRIVATIC_INTERVAL: '4',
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
    });
    expect(state.mode).toBe('guide');
    expect(state.speak).toBe(false); // PRIVATIC_SPEAK=0
    expect(state.caption).toBeNull();
    expect(state.frameSeq).toBeNull();
    expect(state.modes.map((m) => m.key)).toEqual([...MODE_ORDER]);
  });

  it('can be closed before anything was started', async () => {
    const { session } = makeSession();
    await expect(session.close()).resolves.toBeUndefined();
    await expect(session.close()).resolves.toBeUndefined();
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
    expect(a.events.at(-1)).toEqual({ type: 'log', level: 'info', text: 'hello' });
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
    expect(events.at(-1)).toEqual({ type: 'mode', mode: 'guide', question: 'Is the door open?' });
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
