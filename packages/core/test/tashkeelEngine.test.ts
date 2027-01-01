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
import type { TashkeelEngine, TashkeelSelection } from '../src/types.js';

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
const select = (...engines: TashkeelEngine[]): TashkeelSelection => ({
  engines,
  preferred: engines[0] ?? 'ichkil',
});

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
    expect(await mod.vowelLocally(PLAIN)).toMatchObject({
      outcome: expect.stringMatching(/^(not-installed|not-ready)$/),
    });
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
    expect(await mod.vowelLocally(PLAIN)).toEqual({
      outcome: 'contributed',
      text: VOWELED,
    });
  });

  it('keeps the caption word the answer replaced and voweles the rest', async () => {
    await LOCAL_VOWELLER.install(() => 'عَلَى الْمَكْتَبِ قِطَّةٌ أَحْمَرُ');
    const mod = await engine();
    expect(await mod.vowelLocally(PLAIN)).toEqual({
      outcome: 'contributed',
      text: 'عَلَى الْمَكْتَبِ كوب أَحْمَرُ',
    });
  });

  it('rejects an answer when all added marks belong to replaced words', async () => {
    await LOCAL_VOWELLER.install(() => 'على المكتب قِطَّةٌ زَرْقَاءُ');
    const mod = await engine();
    expect(await mod.vowelLocally(PLAIN)).toEqual({ outcome: 'rejected' });
  });

  it('refuses a caption longer than the model window', async () => {
    // Ichkil truncates instead of failing, which would silently lose the end.
    ichkil.maxSeqLen = 8;
    await LOCAL_VOWELLER.install();
    const mod = await engine();
    expect(await mod.vowelLocally(PLAIN)).toEqual({ outcome: 'too-long' });
    expect(ichkil.calls).toEqual(['\u0631\u062C\u0644']);
  });

  it('reports a failed load instead of retrying it forever', async () => {
    ichkil.create.mockRejectedValue(new Error('onnxruntime missing'));
    const mod = await engine();
    expect(await mod.warmTashkeelEngine()).toBe(false);
    const status = mod.localTashkeelStatus();
    expect(status.failed).toBe(true);
    expect(status.detail).toContain('onnxruntime');
    expect(await mod.vowelLocally(PLAIN)).toMatchObject({
      outcome: expect.stringMatching(/^(not-installed|load-failed)$/),
    });
    expect(ichkil.create).toHaveBeenCalledTimes(1);
  });

  it('releases a session that finishes loading after deselection', async () => {
    let finish = (_value: FakeSession): void => {
      throw new Error('load was not started');
    };
    const loading = new Promise<FakeSession>((resolve) => {
      finish = resolve;
    });
    const old = fakeDiacritizer(() => VOWELED);
    const release = vi.spyOn(old, 'release');
    ichkil.create.mockReturnValueOnce(loading);
    const mod = await engine();
    const warming = mod.warmTashkeelEngine();
    await vi.waitFor(() => expect(ichkil.create).toHaveBeenCalledTimes(1));
    const closing = mod.closeTashkeelEngine();
    finish(old);
    expect(await warming).toBe(false);
    await closing;
    expect(release).toHaveBeenCalledTimes(1);
    expect(mod.localTashkeelStatus().ready).toBe(false);
    await mod.vowelLocally(PLAIN);
    expect(ichkil.create).toHaveBeenCalledTimes(1);
  });

  it('keeps the new session when an earlier load finishes after reselection', async () => {
    let finish = (_value: FakeSession): void => {
      throw new Error('load was not started');
    };
    const loading = new Promise<FakeSession>((resolve) => {
      finish = resolve;
    });
    const old = fakeDiacritizer(() => PLAIN);
    const releaseOld = vi.spyOn(old, 'release');
    const current = fakeDiacritizer(() => VOWELED);
    const releaseCurrent = vi.spyOn(current, 'release');
    ichkil.create.mockReturnValueOnce(loading).mockResolvedValueOnce(current);
    const mod = await engine();
    const first = mod.warmTashkeelEngine();
    await vi.waitFor(() => expect(ichkil.create).toHaveBeenCalledTimes(1));
    const closing = mod.closeTashkeelEngine();
    expect(await mod.warmTashkeelEngine()).toBe(true);
    finish(old);
    expect(await first).toBe(false);
    await closing;
    expect(releaseOld).toHaveBeenCalledTimes(1);
    expect(releaseCurrent).not.toHaveBeenCalled();
    expect(await mod.vowelLocally(PLAIN)).toEqual({
      outcome: 'contributed',
      text: VOWELED,
    });
  });
});

describe('engine choice', () => {
  it('lists the engines a host may choose', async () => {
    const { isTashkeelEngine, TASHKEEL_ENGINES } =
      await import('../src/types.js');
    expect([...TASHKEEL_ENGINES]).toEqual(['ichkil', 'catt', 'kuwain', 'llm']);
    expect(TASHKEEL_ENGINES.map(isTashkeelEngine)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(isTashkeelEngine('off')).toBe(false);
    expect(isTashkeelEngine(undefined)).toBe(false);
    expect(isTashkeelEngine('ICHKIL')).toBe(false);
  });

  it('validates a non-empty selection with a selected preferred engine', async () => {
    const { parseTashkeelSelection, isTashkeelSelection } =
      await import('../src/types.js');
    expect(parseTashkeelSelection('ICHKIL, catt : catt')).toEqual({
      engines: ['ichkil', 'catt'],
      preferred: 'catt',
    });
    for (const invalid of [
      '',
      'ichkil',
      'ichkil:llm',
      'ichkil,ichkil:ichkil',
      'unknown:unknown',
    ]) {
      expect(parseTashkeelSelection(invalid)).toBeNull();
    }
    expect(isTashkeelSelection({ engines: [], preferred: 'ichkil' })).toBe(
      false,
    );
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
    expect(
      await addTashkeel(PLAIN, vision, 'text-model', 8_000, select('llm')),
    ).toBe(VOWELED);
    expect(prompts).toEqual([PLAIN]);
  });

  it('does not ask an unselected text model when the local engine is missing', async () => {
    ichkil.create.mockRejectedValue(new Error('Cannot find package ichkil'));
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const mod = await engine();
    await mod.warmTashkeelEngine();
    const { vision, prompts } = textModel(VOWELED);
    expect(
      await addTashkeel(PLAIN, vision, 'text-model', 8_000, select('ichkil')),
    ).toBe(PLAIN);
    expect(prompts).toEqual([]);
  });

  it('does not ask an unselected local engine when the text model rewrote the sentence', async () => {
    await LOCAL_VOWELLER.install();
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const { vision } = textModel('There is a red cup on the table');
    expect(
      await addTashkeel(PLAIN, vision, 'text-model', 8_000, select('llm')),
    ).toBe(PLAIN);
  });

  it('records a rejected text-model answer for this caption', async () => {
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const { stepMeter } = await import('../src/timing.js');
    const { vision } = textModel('There is a red cup on the table');
    const meter = stepMeter('vowelling');
    expect(
      await addTashkeel(
        PLAIN,
        vision,
        'text-model',
        8_000,
        select('llm'),
        meter,
      ),
    ).toBe(PLAIN);
    const steps: import('../src/types.js').StepTiming[] = [];
    meter.into(steps);
    expect(steps[0]?.vowellers).toEqual([
      { engine: 'llm', outcome: 'rejected' },
    ]);
  });

  it('speaks the caption plain when both engines fail', async () => {
    ichkil.create.mockRejectedValue(new Error('nope'));
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const mod = await engine();
    await mod.warmTashkeelEngine();
    const { vision } = textModel('');
    const first = select('ichkil');
    expect(await addTashkeel(PLAIN, vision, 'text-model', 8_000, first)).toBe(
      PLAIN,
    );
  });

  it('uses the one engine that answers as the consensus', async () => {
    await LOCAL_VOWELLER.install();
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const { vision, prompts } = textModel('');
    expect(
      await addTashkeel(
        PLAIN,
        vision,
        'text-model',
        8_000,
        select('ichkil', 'catt', 'kuwain'),
      ),
    ).toBe(VOWELED);
    expect(prompts).toEqual([]);
  });

  it('records each consensus attempt when only one engine contributes', async () => {
    const { localVoweller } = await import('../src/vision/tashkeelEngines.js');
    const { stepMeter } = await import('../src/timing.js');
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const local = vi
      .spyOn(localVoweller('ichkil'), 'vowel')
      .mockResolvedValue({ outcome: 'contributed', text: VOWELED });
    const catt = vi
      .spyOn(localVoweller('catt'), 'vowel')
      .mockResolvedValue({ outcome: 'loading' });
    const kuwain = vi
      .spyOn(localVoweller('kuwain'), 'vowel')
      .mockResolvedValue({ outcome: 'rejected' });
    try {
      const meter = stepMeter('vowelling');
      const { vision } = textModel('');
      expect(
        await addTashkeel(
          PLAIN,
          vision,
          'text-model',
          8_000,
          select('ichkil', 'catt', 'kuwain'),
          meter,
        ),
      ).toBe(VOWELED);
      const steps: import('../src/types.js').StepTiming[] = [];
      meter.into(steps);
      expect(steps[0]?.vowellers).toEqual([
        { engine: 'ichkil', outcome: 'contributed' },
        { engine: 'catt', outcome: 'loading' },
        { engine: 'kuwain', outcome: 'rejected' },
      ]);
    } finally {
      local.mockRestore();
      catt.mockRestore();
      kuwain.mockRestore();
    }
  });

  it('records consensus outcomes even when no local engine answers', async () => {
    const { localVoweller } = await import('../src/vision/tashkeelEngines.js');
    const { stepMeter } = await import('../src/timing.js');
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const mocks = [
      vi.spyOn(localVoweller('ichkil'), 'vowel').mockResolvedValue({
        outcome: 'not-installed',
      }),
      vi.spyOn(localVoweller('catt'), 'vowel').mockResolvedValue({
        outcome: 'timed-out',
      }),
      vi.spyOn(localVoweller('kuwain'), 'vowel').mockResolvedValue({
        outcome: 'rejected',
      }),
    ];
    try {
      const meter = stepMeter('vowelling');
      const { vision } = textModel('');
      expect(
        await addTashkeel(
          PLAIN,
          vision,
          'text-model',
          8_000,
          select('ichkil', 'catt', 'kuwain'),
          meter,
        ),
      ).toBe(PLAIN);
      const steps: import('../src/types.js').StepTiming[] = [];
      meter.into(steps);
      expect(steps[0]?.vowellers).toEqual([
        { engine: 'ichkil', outcome: 'not-installed' },
        { engine: 'catt', outcome: 'timed-out' },
        { engine: 'kuwain', outcome: 'rejected' },
      ]);
    } finally {
      for (const mock of mocks) mock.mockRestore();
    }
  });

  it('uses the preferred engine when four selected engines tie', async () => {
    const { localVoweller } = await import('../src/vision/tashkeelEngines.js');
    const { stepMeter } = await import('../src/timing.js');
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const mocks = [
      vi
        .spyOn(localVoweller('ichkil'), 'vowel')
        .mockResolvedValue({ outcome: 'contributed', text: 'كَتَبَ' }),
      vi
        .spyOn(localVoweller('catt'), 'vowel')
        .mockResolvedValue({ outcome: 'contributed', text: 'كُتِبُ' }),
      vi
        .spyOn(localVoweller('kuwain'), 'vowel')
        .mockResolvedValue({ outcome: 'contributed', text: 'كَتِبُ' }),
    ];
    try {
      const { vision, prompts } = textModel('كُتَبُ');
      const meter = stepMeter('vowelling');
      const selection = {
        engines: ['ichkil', 'catt', 'kuwain', 'llm'],
        preferred: 'llm',
      } as const;
      expect(
        await addTashkeel('كتب', vision, 'text-model', 8_000, selection, meter),
      ).toBe('كُتَبُ');
      expect(prompts).toEqual(['كتب']);
      const steps: import('../src/types.js').StepTiming[] = [];
      meter.into(steps);
      expect(steps[0]?.vowellers).toEqual(
        selection.engines.map((engine) => ({ engine, outcome: 'contributed' })),
      );
    } finally {
      for (const mock of mocks) mock.mockRestore();
    }
  });

  it('keeps disputed marks when the preferred engine did not answer', async () => {
    const { localVoweller } = await import('../src/vision/tashkeelEngines.js');
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const mocks = [
      vi
        .spyOn(localVoweller('ichkil'), 'vowel')
        .mockResolvedValue({ outcome: 'contributed', text: 'كَتَبَ' }),
      vi
        .spyOn(localVoweller('catt'), 'vowel')
        .mockResolvedValue({ outcome: 'contributed', text: 'كُتِبُ' }),
      vi
        .spyOn(localVoweller('kuwain'), 'vowel')
        .mockResolvedValue({ outcome: 'timed-out' }),
    ];
    try {
      const { vision, prompts } = textModel('كَتَبَ');
      const selection = {
        engines: ['ichkil', 'catt', 'kuwain'],
        preferred: 'kuwain',
      } as const;
      expect(
        await addTashkeel('كتب', vision, 'text-model', 8_000, selection),
      ).toBe('كتب');
      expect(prompts).toEqual([]);
    } finally {
      for (const mock of mocks) mock.mockRestore();
    }
  });

  it('keeps the caption when no selected engine can answer', async () => {
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const { vision, prompts } = textModel(VOWELED);
    expect(
      await addTashkeel(
        PLAIN,
        vision,
        'text-model',
        8_000,
        select('ichkil', 'catt', 'kuwain'),
      ),
    ).toBe(PLAIN);
    expect(prompts).toEqual([]);
  });

  it('does not load a local engine when the text model is the choice', async () => {
    healthy(() => VOWELED);
    const { addTashkeel } = await import('../src/vision/tashkeel.js');
    const { vision } = textModel('');
    expect(
      await addTashkeel(PLAIN, vision, 'text-model', 8_000, select('llm')),
    ).toBe(PLAIN);
    expect(ichkil.create).not.toHaveBeenCalled();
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
