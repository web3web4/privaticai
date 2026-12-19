/**
 * The two vowelling engines and the choice between them.
 *
 * `ichkil` is mocked: the real one needs ~185 MB of ONNX Runtime and a 22 MB
 * model download, and neither belongs in a unit test. Everything the mock can
 * do is behaviour the real package was measured doing — answer in milliseconds,
 * truncate past its window, and rewrite spelling it "normalises".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OllamaVision } from '../src/vision/ollama.js';
import type { TashkeelEngine } from '../src/types.js';

type FakeSession = ReturnType<typeof fakeDiacritizer>;

const ichkil = vi.hoisted(() => ({
  create: vi.fn(async (): Promise<FakeSession | undefined> => undefined),
  calls: [] as string[],
  maxSeqLen: 1024,
}));

vi.mock('ichkil', () => ({
  Diacritizer: {
    create: (): Promise<FakeSession> =>
      ichkil.create().then((session) => {
        if (!session) throw new Error("Cannot find package 'ichkil'");
        return session;
      }),
  },
}));

const PLAIN = 'على المكتب كوب أحمر';
const VOWELED = 'عَلَى الْمَكْتَبِ كُوبٌ أَحْمَرُ';

/** A session whose marks come from `answer`; records what it was shown. */
function fakeDiacritizer(answer: (text: string) => string) {
  return {
    get maxSeqLen() {
      return ichkil.maxSeqLen;
    },
    async diacritize(text: string): Promise<string> {
      ichkil.calls.push(text);
      return answer(text);
    },
    async release(): Promise<void> {},
  };
}

function healthy(answer: (text: string) => string = (t) => t) {
  ichkil.create.mockResolvedValue(fakeDiacritizer(answer));
}

function textModel(answer: string): {
  vision: OllamaVision;
  prompts: string[];
} {
  const prompts: string[] = [];
  const vision = {
    model: 'fake-text:test',
    async textPass(opts: { prompt: string }): Promise<string> {
      prompts.push(opts.prompt);
      return answer;
    },
  };
  return { vision: vision as unknown as OllamaVision, prompts };
}

/** The real Ichkil is a character labeler, so it rewrites nothing. */
const LOCAL_VOWELLER = {
  async install(answer: (text: string) => string = () => VOWELED) {
    healthy(answer);
    const { warmTashkeelEngine } =
      await import('../src/vision/ichkilTashkeel.js');
    await warmTashkeelEngine();
  },
};

async function engine() {
  return import('../src/vision/ichkilTashkeel.js');
}

beforeEach(() => {
  ichkil.calls = [];
  ichkil.maxSeqLen = 1024;
  ichkil.create.mockReset();
});

afterEach(async () => {
  const mod = await engine();
  await mod.closeTashkeelEngine();
  mod.forgetTashkeelEngine();
});

describe('the local voweller', () => {
  it('is only loaded when a host asks for it', async () => {
    const mod = await engine();
    mod.forgetTashkeelEngine();
    const before = mod.localTashkeelStatus();
    expect(before.ready).toBe(false);
    expect(before.loading).toBe(false);
    // Reading the status is what a host does when it reads the status.
    expect(ichkil.create).not.toHaveBeenCalled();
    expect(await mod.vowelLocally(PLAIN)).toBeNull();
    expect(ichkil.create).not.toHaveBeenCalled();
  });

  it('proves the model with one word before reporting ready', async () => {
    healthy((t) => t);
    const mod = await engine();
    expect(await mod.warmTashkeelEngine()).toBe(true);
    expect(ichkil.calls).lengthOf(1);
    const status = mod.localTashkeelStatus();
    expect(status).toMatchObject({
      installed: true,
      ready: true,
      failed: false,
      loading: false,
    });
    expect(status.detail).toBe('');
  });

  it('keeps the caption words and takes only the marks', async () => {
    // The model normalises spelling too (alef wasla, farsi yeh), so its own
    // spacing and punctuation must never reach a voice.
    await LOCAL_VOWELLER.install(() => `${VOWELED} `);
    const mod = await engine();
    expect(await mod.vowelLocally(PLAIN)).toBe(VOWELED);
  });

  it('keeps the caption word the answer replaced and voweles the rest', async () => {
    await LOCAL_VOWELLER.install(() => 'عَلَى الْمَكْتَبِ قِطَّةٌ أَحْمَرُ');
    const mod = await engine();
    expect(await mod.vowelLocally(PLAIN)).toBe('عَلَى الْمَكْتَبِ كوب أَحْمَرُ');
  });

  it('refuses a caption longer than the model window', async () => {
    // Ichkil truncates instead of failing, which would silently lose the end.
    ichkil.maxSeqLen = 8;
    await LOCAL_VOWELLER.install();
    const mod = await engine();
    expect(await mod.vowelLocally(PLAIN)).toBeNull();
    expect(ichkil.calls).toEqual(['\u0631\u062C\u0644']);
  });

  it('reports a failed load instead of retrying it forever', async () => {
    ichkil.create.mockRejectedValue(new Error('onnxruntime missing'));
    const mod = await engine();
    expect(await mod.warmTashkeelEngine()).toBe(false);
    const status = mod.localTashkeelStatus();
    expect(status.failed).toBe(true);
    expect(status.detail).toContain('onnxruntime');
    expect(await mod.vowelLocally(PLAIN)).toBeNull();
    expect(ichkil.create).toHaveBeenCalledTimes(1);
  });
});

describe('engine choice', () => {
  it('lists the engines a host may choose', async () => {
    const { isTashkeelEngine, TASHKEEL_ENGINES } =
      await import('../src/vision/tashkeel.js');
    expect([...TASHKEEL_ENGINES]).toEqual(['ichkil', 'llm']);
    expect(TASHKEEL_ENGINES.map(isTashkeelEngine)).toEqual([true, true]);
    expect(isTashkeelEngine('off')).toBe(false);
    expect(isTashkeelEngine(undefined)).toBe(false);
    expect(isTashkeelEngine('ICHKIL')).toBe(false);
  });

  it('does not ask the text model when the local one answered', async () => {
    await LOCAL_VOWELLER.install();
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const { vision, prompts } = textModel(VOWELED);
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(VOWELED);
    expect(prompts).toEqual([]);
  });

  it('asks the text model first when the host names it', async () => {
    await LOCAL_VOWELLER.install();
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const { vision, prompts } = textModel(VOWELED);
    expect(await addTashkeel(PLAIN, vision, 'text-model', 8_000, 'llm')).toBe(
      VOWELED,
    );
    expect(prompts).toEqual([PLAIN]);
  });

  it('falls back to the text model when the local engine is not installed', async () => {
    ichkil.create.mockRejectedValue(new Error('Cannot find package ichkil'));
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const mod = await engine();
    await mod.warmTashkeelEngine();
    const { vision, prompts } = textModel(VOWELED);
    expect(
      await addTashkeel(PLAIN, vision, 'text-model', 8_000, 'ichkil'),
    ).toBe(VOWELED);
    expect(prompts).toEqual([PLAIN]);
  });

  it('tries the local engine when the text model rewrote the sentence', async () => {
    await LOCAL_VOWELLER.install();
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const { vision } = textModel('There is a red cup on the table');
    expect(await addTashkeel(PLAIN, vision, 'text-model', 8_000, 'llm')).toBe(
      VOWELED,
    );
  });

  it('speaks the caption plain when both engines fail', async () => {
    ichkil.create.mockRejectedValue(new Error('nope'));
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const mod = await engine();
    await mod.warmTashkeelEngine();
    const { vision } = textModel('');
    const first: TashkeelEngine = 'ichkil';
    expect(await addTashkeel(PLAIN, vision, 'text-model', 8_000, first)).toBe(
      PLAIN,
    );
  });

  it('never spends a call on a caption that already carries every mark', async () => {
    await LOCAL_VOWELLER.install();
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const { vision, prompts } = textModel(VOWELED);
    expect(await addTashkeel(VOWELED, vision, 'text-model')).toBe(VOWELED);
    expect(prompts).toEqual([]);
    expect(ichkil.calls).toEqual(['\u0631\u062C\u0644']);
  });
});
