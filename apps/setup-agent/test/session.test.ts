import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readBenchmark,
  readCaptions,
  spokenSentence,
} from '../src/lib/actions';
import { MODEL } from '../src/lib/catalog';
import type { HardwareProfile, SetupView } from '../src/lib/domain';
import {
  createSession,
  customerCommandSchema,
  type Session,
  type SessionDeps,
} from '../src/lib/session';

const hardware: HardwareProfile = {
  macOS: true,
  chip: 'Apple M4',
  memoryBytes: 16 * 1024 ** 3,
  freeBytes: 100 * 1024 ** 3,
  ollamaInstalled: true,
  ollamaReachable: true,
  modelInstalled: true,
  captionsModelInstalled: true,
  privaticEyeInstalled: false,
  brew: true,
};

let dir: string;
let deps: SessionDeps;
let session: Session;
const runAction = vi.fn(async () => ({ ok: true, detail: 'ran' }));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'setup-session-'));
  runAction.mockClear();
  deps = {
    dir,
    detectHardware: async () => hardware,
    readMessage: async () => ({
      need: { quote: 'read my letters', value: 'describe-surroundings' },
      data: { quote: 'invented words', value: 'local-only' },
    }),
    runAction,
  };
  session = createSession(deps);
});

afterEach(() => rm(dir, { recursive: true, force: true }));

async function choose(field: string, value: string): Promise<SetupView> {
  return session.customer(
    customerCommandSchema.parse({ action: 'answer', field, value }),
  );
}

/** Answers everything and confirms, which puts a proposal up for review. */
async function request(
  data = 'local-only',
  purchase = 'this-computer',
  market = 'ebay-us',
  need = 'describe-surroundings',
): Promise<string> {
  await choose('need', need);
  await choose('users', '1');
  await choose('budget', 'no-figure');
  await choose('data', data);
  await choose('purchase', purchase);
  if (purchase !== 'this-computer') await choose('market', market);
  await session.customer({ action: 'confirm' });
  const proposal = (await session.view('consultant')).proposal;
  if (!proposal) throw new Error('no proposal');
  return proposal.id;
}

const approve = (proposalId: string) =>
  session.consultant({ proposalId, decision: 'approve', note: '' });

async function verify(): Promise<void> {
  await session.customer({ action: 'run', actionId: 'verify-privaticeye' });
  await session.settled();
}

describe('setup session', () => {
  it('keeps only what the customer really wrote, then asks for the rest', async () => {
    const view = await session.customer({
      action: 'message',
      text: 'Please read my letters to me.',
    });
    expect(view.answers.need?.source).toBe('model');
    expect(view.answers.data).toBeUndefined();
    expect(view.step).toEqual({ type: 'ask', field: 'users' });
  });

  it('works with buttons when the model fails', async () => {
    deps.readMessage = async () => {
      throw new Error('down');
    };
    const view = await session.customer({ action: 'message', text: 'Hello' });
    expect(view.notice).toMatch(/buttons/);
    expect((await choose('need', 'not-sure')).step.type).toBe('confirm');
  });

  it('hides an unreviewed draft from the customer', async () => {
    await request();
    const view = await session.view('customer');
    expect(view.proposal).toBeNull();
    expect(view.underReview).toBe(true);
    await expect(verify()).rejects.toThrow(/consultant/);
  });

  it('hands unclear privacy to a person and runs nothing', async () => {
    const id = await request('not-sure');
    await expect(approve(id)).rejects.toThrow(/scope/);
    await expect(verify()).rejects.toThrow(/consultant/);
    expect(runAction).not.toHaveBeenCalled();
  });

  it('runs a step only while the proposal is approved', async () => {
    const id = await request();
    await approve(id);
    await verify();
    expect(runAction).toHaveBeenCalledTimes(1);

    await session.consultant({
      proposalId: id,
      decision: 'reject',
      note: 'Stop.',
    });
    await expect(verify()).rejects.toThrow(/consultant/);
    expect(runAction).toHaveBeenCalledTimes(1);
  });

  it('ends the approval when an answer changes', async () => {
    const id = await request();
    await approve(id);
    const view = await choose('users', '2-10');
    expect(view.proposal).toBeNull();
    await expect(approve(id)).rejects.toThrow(/changed/);
    await expect(verify()).rejects.toThrow(/consultant/);
  });

  it('skips what is installed and does not run it', async () => {
    await approve(await request());
    const view = await session.customer({
      action: 'run',
      actionId: 'pull-model',
    });
    expect(
      view.actions.find((a) => a.id === 'pull-model')?.result?.skipped,
    ).toBe(true);
    expect(runAction).not.toHaveBeenCalled();
  });

  it('runs only the steps of the approved setup', async () => {
    await approve(
      await request('local-only', 'this-computer', '', 'live-captions'),
    );
    const view = await session.view('customer');
    expect(view.actions.map((action) => action.id)).toEqual([
      'install-ollama',
      'pull-captions-model',
      'install-privaticeye',
      'check-captions',
    ]);
    await expect(verify()).rejects.toThrow(/not part of/);
    expect(runAction).not.toHaveBeenCalled();
    await session.customer({ action: 'run', actionId: 'check-captions' });
    await session.settled();
    expect(runAction).toHaveBeenCalledTimes(1);
  });

  it('refuses a second command while a step runs', async () => {
    await approve(await request());
    let finish: (() => void) | undefined;
    deps.runAction = (_id, report) =>
      new Promise((resolve) => {
        report('half way');
        finish = () => resolve({ ok: true, detail: 'ran' });
      });

    const view = await session.customer({
      action: 'run',
      actionId: 'verify-privaticeye',
    });
    expect(view.running).toBe('verify-privaticeye');
    expect(view.progress).toBe('half way');
    await expect(verify()).rejects.toThrow(/still working/);

    finish?.();
    await session.settled();
    const done = await session.view('customer');
    expect(done.running).toBeNull();
    expect(
      done.actions.find((a) => a.id === 'verify-privaticeye')?.result?.ok,
    ).toBe(true);
  });

  it('never lets a later message replace a fact', async () => {
    await choose('need', 'describe-surroundings');
    deps.readMessage = async () => ({
      need: { quote: 'build a website', value: 'something-else' },
    });
    const view = await session.customer({
      action: 'message',
      text: 'Please do not build a website for me.',
    });
    expect(view.answers.need?.value).toBe('describe-surroundings');
  });

  it('takes no message when no question is open', async () => {
    const id = await request();
    await approve(id);
    await expect(
      session.customer({ action: 'message', text: 'Thank you.' }),
    ).rejects.toThrow(/No question/);
    expect((await session.view('customer')).proposal?.status).toBe('approved');
  });

  it('prices a computer on the market the customer chose', async () => {
    const id = await request('local-only', 'used');
    await session.consultant({
      proposalId: id,
      decision: 'approve',
      note: '',
      prices: [2000, 2600, 2200],
    });
    const proposal = (await session.view('customer')).proposal;
    expect(proposal?.price).toMatch(/^2,200 USD.*eBay, United States/);
    expect(proposal?.links).toHaveLength(1);
  });

  it('drops a market that does not sell what is now wanted', async () => {
    await choose('purchase', 'used');
    await expect(choose('market', 'amazon-ae')).rejects.toThrow(/sell/);
    await choose('market', 'ebay-us');
    const view = await choose('purchase', 'new');
    expect(view.answers.market).toBeUndefined();
  });

  it('takes no typed answer to a button question', async () => {
    await choose('need', 'describe-surroundings');
    await choose('users', '1');
    await choose('budget', 'no-figure');
    await choose('data', 'local-only');
    await expect(
      session.customer({ action: 'message', text: 'A used one.' }),
    ).rejects.toThrow(/button/);
  });

  it('shows the customer only the note of a rejected draft', async () => {
    const id = await request();
    await session.consultant({
      proposalId: id,
      decision: 'reject',
      note: 'Not now.',
    });
    expect((await session.view('customer')).proposal).toMatchObject({
      note: 'Not now.',
      price: '',
      checks: [],
    });
  });

  it('survives a restart and keeps customer words out of the log', async () => {
    await session.customer({
      action: 'message',
      text: 'Please read my letters to me.',
    });
    const restarted = createSession(deps);
    expect((await restarted.view('customer')).answers.need?.value).toBe(
      'describe-surroundings',
    );
    const log = await readFile(join(dir, 'execution.jsonl'), 'utf8');
    expect(log).toContain('message-read');
    expect(log).not.toContain('letters');
  });

  it('keeps a stored setup it cannot read', async () => {
    await writeFile(join(dir, 'state.json'), '{"broken', 'utf8');
    const damaged = createSession(deps);
    await expect(damaged.view('customer')).rejects.toThrow(/cannot be read/);
    await expect(damaged.customer({ action: 'reset' })).rejects.toThrow();
    expect(await readFile(join(dir, 'state.json'), 'utf8')).toBe('{"broken');
  });

  it('rejects an answer that is not a choice', () => {
    const input = { action: 'answer', field: 'users', value: 'many' };
    expect(customerCommandSchema.safeParse(input).success).toBe(false);
  });
});

describe('results of the fixed commands', () => {
  const report = (result: object) =>
    JSON.stringify({ date: 'today', results: { [MODEL]: result } });

  it('reports a failed benchmark as a failure', () => {
    expect(readBenchmark(report({ failed: 'no memory' }))).toMatchObject({
      ok: false,
    });
    expect(
      readBenchmark(report({ secondsPerFrame: 3.14, memoryBytes: null })),
    ).toMatchObject({ ok: true });
  });

  it('fails captions that a reader could not follow', () => {
    const talk = {
      words: 80,
      wordErrors: 2,
      parts: 8,
      translated: 8,
      secondsPerCaption: 1.3,
      memoryBytes: null,
      sample: { heard: 'Hello.', caption: 'مرحبا.' },
      failure: null,
    };
    const read = (changes: object) =>
      readCaptions(JSON.stringify({ ...talk, ...changes }));
    expect(read({})).toMatchObject({
      ok: true,
      detail: expect.stringMatching(/2 of 80 words wrong.*synthetic voice/),
    });
    expect(read({ wordErrors: 40 }).ok).toBe(false);
    expect(read({ translated: 4 }).ok).toBe(false);
    expect(read({ sample: null, failure: 'model not found' })).toEqual({
      ok: false,
      detail: 'No caption arrived. model not found',
    });
  });

  it('needs a sentence from the check, not only an exit code', () => {
    const output = '08:00 [hud] A red box is on the floor. [guide 3.4s]\n';
    expect(spokenSentence(output).detail).toContain('A red box');
    expect(spokenSentence('08:00 [hud] starting…').ok).toBe(false);
    const silent = '08:00 [hud] nothing to report (guide)  [guide 3.4s]\n';
    expect(spokenSentence(silent).ok).toBe(false);
  });
});
