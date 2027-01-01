/**
 * A spoken question from the ring: what the server does with what it heard.
 * ffmpeg and the speech model are stood in for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Engine } from '@web3web4/privatic-core';
import { WebSession } from '../src/server/session.js';

const heard = vi.hoisted(() => ({ text: '' }));

vi.mock('@web3web4/privatic-core', async (actual) => ({
  ...(await actual<typeof import('@web3web4/privatic-core')>()),
  findFfmpeg: async () => ({ ffmpeg: 'ffmpeg' }),
  decodeToWav16kMono: async () => ({ wav: Buffer.from('wav') }),
}));

vi.mock('../src/server/speech-engine.js', async (actual) => ({
  ...(await actual<typeof import('../src/server/speech-engine.js')>()),
  HostTranscriber: class {
    async transcribe() {
      return heard.text;
    }
  },
}));

beforeEach(() => {
  vi.stubEnv('PRIVATIC_SETTINGS_DB', 'off');
  vi.stubEnv('PRIVATIC_SOURCE', 'demo');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function makeSession() {
  const session = new WebSession();
  const engine = { setMode: vi.fn(), setQuestion: vi.fn() };
  vi.spyOn(session, 'ensure').mockResolvedValue(engine as unknown as Engine);
  return { session, engine };
}

describe('WebSession: a spoken question', () => {
  it('becomes the standing question of the ask mode', async () => {
    heard.text = ' Is the door open? ';
    const { session, engine } = makeSession();
    await expect(session.hearQuestion(Buffer.from('a'))).resolves.toEqual({
      state: 'question',
      question: 'Is the door open?',
    });
    expect(engine.setMode).toHaveBeenCalledWith('ask');
    expect(engine.setQuestion).toHaveBeenCalledWith('Is the door open?');
  });

  it('asks nothing when only a sound was heard', async () => {
    heard.text = '(door slams) ...';
    const { session, engine } = makeSession();
    await expect(session.hearQuestion(Buffer.from('a'))).resolves.toEqual({
      state: 'silent',
    });
    expect(engine.setMode).not.toHaveBeenCalled();
  });
});
