/**
 * The conversation inside `WebSession`: who may start a turn, what a turn does to
 * the open tabs, and what it leaves in the record.
 *
 * The models are replaced by one that answers on demand. Everything between the
 * request and the row in the file is the session's own wiring, and that is where a
 * turn can quietly go wrong: broadcast to tabs but never written, written but
 * never broadcast, or started twice by two tabs that both saw a press.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConversationTurn } from '@web3web4/privatic-core/types';
import { WebSession } from '../src/server/session.js';
import { HostTranscriber, SpeechEngine } from '../src/server/speech-engine.js';
import type { ServerEvent } from '../src/shared/protocol.js';

/** Everything the fake conversation records, and the behaviour the test chooses. */
const talk = vi.hoisted(() => {
  type Handler = (...args: unknown[]) => void;
  const state = {
    /** The settings of each conversation built, in order. */
    built: [] as unknown[],
    /** What was handed to `say()`, in order. */
    said: [] as { audio?: Buffer; text?: string }[],
    handlers: new Map<string, Set<Handler>>(),
    /** What a press does. A test replaces it and emits on the fake. */
    say: async (_input: { audio?: Buffer; text?: string }) => {},
  };
  class FakeConversation {
    constructor(settings: unknown) {
      state.built.push(settings);
    }
    on(event: string, fn: Handler): this {
      const set = state.handlers.get(event) ?? new Set<Handler>();
      set.add(fn);
      state.handlers.set(event, set);
      return this;
    }
    async say(input: { audio?: Buffer; text?: string }): Promise<void> {
      state.said.push(input);
      await state.say(input);
    }
    emit(event: string, ...args: unknown[]): void {
      for (const fn of state.handlers.get(event) ?? []) fn(...args);
    }
  }
  return { state, FakeConversation };
});

const select = vi.hoisted(() => vi.fn());

vi.mock('@web3web4/privatic-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@web3web4/privatic-core')>()),
  Conversation: talk.FakeConversation,
  // The real one loads a model, which a test never does.
  selectTashkeelEngine: select,
}));

async function sqliteAvailable(): Promise<boolean> {
  try {
    await import('node:sqlite');
    return true;
  } catch {
    return false;
  }
}
const SQLITE = await sqliteAvailable();

const turn = (over: Partial<ConversationTurn> = {}): ConversationTurn => ({
  seq: 1,
  saidAt: 1_700_000_000_000,
  speaker: 'me',
  text: 'أين الباب؟',
  translation: 'Where is the door?',
  heard: 'ar',
  answer: 'en',
  latencyMs: 900,
  steps: [],
  transcribeModel: 'gemma4:e4b',
  translateModel: 'gemma4:e4b',
  speak: true,
  outcome: 'ok',
  via: 'voice',
  ...over,
});

/** The write to the record is fire-and-forget, so a read has to be given a beat. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

function subscribe(session: WebSession): {
  events: ServerEvent[];
  stop: () => void;
} {
  const events: ServerEvent[] = [];
  const stop = session.subscribe((event) => events.push(event));
  // The first tab starts a health check that answers a moment later; nobody here
  // cares, and dropping the listener would hide the events that matter.
  return { events, stop };
}

const saved = { ...process.env };
let dir = '';

beforeEach(() => {
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  talk.state.built.length = 0;
  talk.state.said.length = 0;
  talk.state.handlers.clear();
  talk.state.say = async () => {};
  process.env.PRIVATIC_SETTINGS_DB = 'off';
  process.env.PRIVATIC_SOURCE = 'demo';
  process.env.PRIVATIC_MODE = 'guide';
  process.env.PRIVATIC_SPEAK = '0';
  process.env.PRIVATIC_TALK = '1';
  process.env.PRIVATIC_TALK_MY = 'ar';
  process.env.PRIVATIC_TALK_THEIR = 'en';
  // Nothing is kept unless the test asks, exactly as on a machine.
  delete process.env.PRIVATIC_RECORD;
  delete process.env.PRIVATIC_HISTORY_DB;
});

afterEach(async () => {
  process.env = { ...saved };
  vi.useRealTimers();
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = '';
  await settle();
});

describe('who may start a turn', () => {
  it('refuses a press before anyone switches the conversation on', async () => {
    const session = new WebSession();
    const result = await session.talkTurn({ text: 'Where is the door?' });
    expect(result).toEqual({
      state: 'refused',
      reason: expect.stringContaining('this page'),
    });
    // A refusal never reaches a model.
    expect(talk.state.said).toEqual([]);
    await session.close();
  });

  it('refuses every press when the server was started without a conversation', async () => {
    process.env.PRIVATIC_TALK = '0';
    const session = new WebSession();
    expect(session.runtime().talk.allowed).toBe(false);
    // The page cannot open a microphone that this process refuses to offer.
    await expect(session.setTalk(true)).rejects.toThrow(/PRIVATIC_TALK/);
    expect(
      await session.talkTurn({ text: 'Where is the door?' }),
    ).toMatchObject({
      state: 'refused',
      reason: expect.stringContaining('server'),
    });
    await session.close();
  });

  it('refuses a pair that is one language twice', async () => {
    delete process.env.PRIVATIC_TALK_MY;
    delete process.env.PRIVATIC_TALK_THEIR;
    const session = new WebSession();
    // Both default to the machine's own language, and nothing is guessed.
    expect(session.runtime().talk).toMatchObject({ my: 'en', their: 'en' });
    await session.setTalk(true);
    expect(await session.talkTurn({ text: 'Hello?' })).toMatchObject({
      state: 'refused',
      reason: expect.stringContaining('same'),
    });
    expect(talk.state.built).toEqual([]);
    await session.close();
  });

  it('will not accept a pair of one language from a page', async () => {
    const session = new WebSession();
    await expect(session.setTalkPair('ar', 'ar')).rejects.toThrow(
      /two different/,
    );
    await session.close();
  });

  it('keeps one press from being answered twice at once', async () => {
    let finish = () => {};
    talk.state.say = () => new Promise<void>((resolve) => (finish = resolve));
    const session = new WebSession();
    await session.setTalk(true);
    const first = session.talkTurn({ text: 'Where is the door?' });
    const second = await session.talkTurn({ text: 'And now?' });
    expect(second).toEqual({ state: 'busy' });
    // The press that was refused is not a second sentence in the conversation.
    expect(talk.state.said).toHaveLength(1);
    finish();
    await expect(first).resolves.toMatchObject({ state: 'failed' });
    await session.close();
  });
});

describe('a speech model this app runs', () => {
  it('is told both languages of the pair', async () => {
    const start = vi
      .spyOn(SpeechEngine.prototype, 'url')
      .mockResolvedValue('http://127.0.0.1:9999');
    process.env.PRIVATIC_TALK_SPEECH_MODEL = 'cohere-transcribe-2.0';
    const session = new WebSession();
    await session.setTalk(true);
    // Loaded at once, so the first sentence does not wait for it.
    expect(start).toHaveBeenCalled();
    await session.talkTurn({ text: 'Where is the door?' });

    const [built] = talk.state.built as { speech: unknown }[];
    expect(built?.speech).toBeInstanceOf(HostTranscriber);
    expect((built?.speech as { cfg: unknown }).cfg).toMatchObject({
      candidates: ['ar', 'en'],
    });
    start.mockRestore();
    await session.close();
  });
});

describe('what a turn does to the machine', () => {
  it('answers a typed sentence and tells every open tab', async () => {
    const spoken = turn();
    talk.state.say = async () => {
      talk.state.handlers.get('turn')?.forEach((fn) => fn(spoken));
    };
    const session = new WebSession();
    const { events, stop } = subscribe(session);
    await session.setTalk(true);

    const result = await session.talkTurn({ text: 'أين الباب؟' });
    expect(result).toEqual({ state: 'turn', turn: spoken });
    expect(events.filter((event) => event.type === 'turn')).toEqual([
      { type: 'turn', turn: spoken },
    ]);
    // The two sentences are not in the POST body, so this is the only copy.
    expect(talk.state.said).toEqual([{ text: 'أين الباب؟' }]);
    stop();
    await session.close();
  });

  it('loads the local voweller for a conversation with Arabic', async () => {
    select.mockClear();
    const session = new WebSession();
    await session.setTalk(true);
    expect(select).toHaveBeenCalledWith({
      engines: ['ichkil'],
      preferred: 'ichkil',
    });
    await session.close();
  });

  it('takes back the early words when no turn follows them', async () => {
    talk.state.say = async () => {
      talk.state.handlers
        .get('heard')
        ?.forEach((fn) => fn({ seq: 1, text: 'أين الباب؟' }));
    };
    const session = new WebSession();
    const { events, stop } = subscribe(session);
    await session.setTalk(true);
    await session.talkTurn({ text: 'أين الباب؟' });

    expect(events.filter((event) => event.type === 'heard')).toEqual([
      { type: 'heard', heard: { seq: 1, text: 'أين الباب؟' } },
      { type: 'heard', heard: null },
    ]);
    stop();
    await session.close();
  });

  it('builds the conversation from the pair and the two models in force', async () => {
    talk.state.say = async () => {
      talk.state.handlers.get('turn')?.forEach((fn) => fn(turn()));
    };
    const session = new WebSession();
    await session.setTalk(true);
    await session.talkTurn({ text: 'Where is the door?' });
    const built = talk.state.built[0] as { settings: Record<string, unknown> };
    expect(built.settings).toMatchObject({
      languages: ['ar', 'en'],
      transcribeModel: session.settings.talkSpeechModel,
      translateModel: session.settings.talkTextModel,
    });
    await session.close();
  });

  it('says the machine heard no words, and does not call that a failure', async () => {
    talk.state.say = async () => {
      talk.state.handlers.get('silent')?.forEach((fn) =>
        fn({
          seq: 1,
          reason: 'silent',
          heard: 'ar',
          answer: 'en',
          latencyMs: 40,
          via: 'voice',
        }),
      );
    };
    const session = new WebSession();
    await session.setTalk(true);
    expect(await session.talkTurn({ text: '   ' })).toEqual({
      state: 'silent',
    });
    await session.close();
  });

  it('names the stage of the turn that failed', async () => {
    talk.state.say = async () => {
      talk.state.handlers.get('error')?.forEach((fn) =>
        fn(new Error('model does not take audio'), {
          seq: 1,
          stage: 'transcribe',
          step: 'hear',
          heard: 'ar',
          answer: 'en',
          via: 'voice',
        }),
      );
    };
    const session = new WebSession();
    await session.setTalk(true);
    expect(await session.talkTurn({ text: 'Where is the door?' })).toEqual({
      state: 'failed',
      reason: expect.stringContaining('hear the words'),
    });
    await session.close();
  });

  it('keeps the last exchange for a tab that opens afterwards', async () => {
    const spoken = turn();
    talk.state.say = async () => {
      talk.state.handlers.get('turn')?.forEach((fn) => fn(spoken));
    };
    const session = new WebSession();
    await session.setTalk(true);
    await session.talkTurn({ text: 'أين الباب؟' });

    const { events, stop } = subscribe(session);
    const state = events.find((event) => event.type === 'state');
    expect(state?.type === 'state' ? state.state.lastTurn : null).toEqual(
      spoken,
    );
    stop();
    await session.close();
  });
});

describe('the conversation in the record', () => {
  it('answers null while nothing is recorded', async () => {
    const session = new WebSession();
    expect(await session.listTurns({})).toBeNull();
    await expect(session.clearTurns()).rejects.toThrow(/recording is off/);
    await session.close();
  });

  it.skipIf(!SQLITE)('writes what was said and reads it back', async () => {
    dir = await mkdtemp(join(tmpdir(), 'privatic-web-talk-'));
    process.env.PRIVATIC_RECORD = '1';
    process.env.PRIVATIC_HISTORY_DB = join(dir, 'history.db');
    const spoken = turn();
    talk.state.say = async () => {
      talk.state.handlers.get('turn')?.forEach((fn) => fn(spoken));
    };

    const session = new WebSession();
    await session.setTalk(true);
    await session.talkTurn({ text: 'أين الباب؟' });
    await settle();

    const page = await session.listTurns({});
    expect(page?.total).toBe(1);
    expect(page?.turns[0]).toMatchObject({
      seq: 1,
      text: 'أين الباب؟',
      outcome: 'ok',
    });
    await session.close();
  });

  it.skipIf(!SQLITE)(
    'erases the conversation and leaves the pictures alone',
    async () => {
      dir = await mkdtemp(join(tmpdir(), 'privatic-web-talk-clear-'));
      process.env.PRIVATIC_RECORD = '1';
      process.env.PRIVATIC_HISTORY_DB = join(dir, 'history.db');
      const spoken = turn();
      talk.state.say = async () => {
        talk.state.handlers.get('turn')?.forEach((fn) => fn(spoken));
      };

      const session = new WebSession();
      await session.setTalk(true);
      await session.talkTurn({ text: 'أين الباب؟' });
      await settle();
      expect((await session.listTurns({}))?.total).toBe(1);

      await expect(session.clearTurns()).resolves.toEqual({ count: 1 });
      expect((await session.listTurns({}))?.total).toBe(0);
      // The frames are a separate table: erasing what was said keeps the record of
      // what was seen, which is what the Record page owns.
      expect((await session.historyList({}))?.total).toBe(0);
      await session.close();
    },
  );

  it.skipIf(!SQLITE)(
    'keeps talking when the record cannot be written',
    async () => {
      dir = await mkdtemp(join(tmpdir(), 'privatic-web-talk-broken-'));
      process.env.PRIVATIC_RECORD = '1';
      // A directory is not a database: opening the record fails on every turn.
      process.env.PRIVATIC_HISTORY_DB = dir;
      const spoken = turn();
      talk.state.say = async () => {
        talk.state.handlers.get('turn')?.forEach((fn) => fn(spoken));
      };

      const session = new WebSession();
      await session.setTalk(true);
      // A broken record is one warning line, never a sentence the person does not get.
      await expect(session.talkTurn({ text: 'أين الباب؟' })).resolves.toEqual({
        state: 'turn',
        turn: spoken,
      });
      await settle();
      await session.close();
    },
  );
});
