/**
 * The Arabic text pass. The gate matters more than the marks: an accepted
 * answer must be the same sentence, so every test below pins what the pass is
 * allowed to change and what makes it throw the answer away.
 */
import { describe, expect, it } from 'vitest';
import {
  addTashkeel as runTashkeel,
  needsTashkeel,
  TASHKEEL_TIMEOUT_MS,
  vowelWords,
  wordNeedsTashkeel,
} from '../src/vision/tashkeel.js';
import type { OllamaVision } from '../src/vision/ollama.js';

/** Text pass with a canned behaviour instead of a model. */
function stubVision(answer: (prompt: string) => string | Promise<string>): {
  vision: OllamaVision;
  prompts: string[];
} {
  const prompts: string[] = [];
  const vision = {
    model: 'fake-text:test',
    async textPass(opts: { prompt: string }): Promise<string> {
      prompts.push(opts.prompt);
      return answer(opts.prompt);
    },
  };
  return { vision: vision as unknown as OllamaVision, prompts };
}

const PLAIN = 'على المكتب كوب أحمر';
const VOWELED = 'عَلَى الْمَكْتَبِ كُوبٌ أَحْمَرُ';

function addTashkeel(caption: string, vision: OllamaVision, model: string) {
  return runTashkeel(caption, vision, model, undefined, {
    engines: ['llm'],
    preferred: 'llm',
  });
}

describe('vowelWords', () => {
  it('keeps the voweled word when its letters are the same', () => {
    expect(vowelWords(PLAIN, VOWELED)).toEqual(words(VOWELED));
  });

  it('keeps the caption word when the model changed a letter inside it', () => {
    // The measured failure: a consonant swapped in the middle of one word.
    const wrong = 'فِي الْمَنْتَعْفِ صَوْتٌ';
    const out = vowelWords('في المنتصف صوت', wrong);
    expect(out[1]).toBe('المنتصف');
    expect(out[0]).toBe('فِي');
  });

  it('keeps the caption word when a digit is rewritten', () => {
    // The measured corruption: `3` coming back as `٣٠`.
    expect(vowelWords('انتظر 3 ثوان', 'انْتَظِرْ ٣٠ ثَوَانٍ')[1]).toBe('3');
  });

  it('accepts a digit written in the other digit system', () => {
    // A different spelling of the same number is not a changed instruction.
    expect(vowelWords('انتظر ٣ ثوان', 'انْتَظِرْ 3 ثَوَانٍ')[1]).toBe('3');
  });

  it('takes the marks an answer adds and refuses the marks it would lose', () => {
    // One sentence, both directions: the first word gains a vowel, the second
    // would lose the one the caption already carried.
    const half = 'في المكتبِ';
    expect(vowelWords(half, 'فِي المكتب')).toEqual(['فِي', 'المكتبِ']);
  });

  it('takes the model word when it marks a letter the caption left bare', () => {
    expect(vowelWords('الشخص فِي المقدمة', 'الشَّخْصُ فِي المَقْدِّمَةِ')[2]).toBe(
      'المَقْدِّمَةِ',
    );
  });

  it('rejects the whole answer when a word count differs', () => {
    expect(vowelWords(PLAIN, 'عَلَى الْمَكْتَبِ كُوبٌ')).toEqual([]);
    expect(vowelWords(PLAIN, `${VOWELED} جَدِيدٌ`)).toEqual([]);
  });

  it('keeps the caption punctuation on the accepted word', () => {
    expect(vowelWords('هذا كل شيء.', 'هَذَا كُلُّ شَيْءٍ.')).toEqual([
      'هَذَا',
      'كُلُّ',
      'شَيْءٍ.',
    ]);
  });

  it('does not repeat the rest of a word with punctuation inside it', () => {
    expect(vowelWords('في 9:15.', 'فِي 9:15.')).toEqual(['فِي', '9:15.']);
  });
});

describe('needsTashkeel', () => {
  it('reads a caption that already carries every mark', () => {
    expect(needsTashkeel(VOWELED)).toBe(false);
    expect(needsTashkeel(PLAIN)).toBe(true);
    expect(needsTashkeel('')).toBe(false);
  });

  it('reads a half-voweled caption, the case a whole-sentence check misses', () => {
    // The model wrote some marks and skipped others. This caption reaching the
    // pass is the whole point of counting letters instead of marks.
    expect(
      needsTashkeel('الشخصُ فِي المَقْدِمَة، إِلَى يَسَارِهِ كَرْسِيٌّ أَحْمَر، وَخَلْفِهِ بَابٌ خَشْبِي.'),
    ).toBe(true);
  });

  it('does not ask for a word whose bare letters are correct', () => {
    // Alef, hamza carriers, a long vowel at the end, the word's last letter and
    // the definite article's lam are all written without a mark.
    expect(wordNeedsTashkeel('الْمَقْدِّمَةُ')).toBe(false);
    expect(wordNeedsTashkeel('وَالنَّافِذَةُ')).toBe(false);
    expect(wordNeedsTashkeel('كَرْسِيٌّ')).toBe(false);
    expect(wordNeedsTashkeel('خَشْبِيٌّ.')).toBe(false);
    expect(wordNeedsTashkeel('المَقْدِمَة')).toBe(true);
    expect(wordNeedsTashkeel('كرسي')).toBe(true);
    expect(wordNeedsTashkeel('كوب')).toBe(true);
  });
});

describe('addTashkeel', () => {
  it('returns the voweled sentence and asks about the caption', async () => {
    const { vision, prompts } = stubVision(() => VOWELED);
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(VOWELED);
    expect(prompts).toEqual([PLAIN]);
  });

  it('gives the pass the cold-start budget', async () => {
    // Ollama unloads the voweller after its keep-alive, and a request that has
    // to load it first measured 3.1–4.3 s. A ceiling below that aborts in
    // silence and the first caption of a session is spoken without marks.
    const ceilings: number[] = [];
    const vision = {
      model: 'fake-text:test',
      async textPass(opts: { timeoutMs: number }): Promise<string> {
        ceilings.push(opts.timeoutMs);
        return VOWELED;
      },
    } as unknown as OllamaVision;
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(VOWELED);
    expect(ceilings).toEqual([TASHKEEL_TIMEOUT_MS]);
    expect(TASHKEEL_TIMEOUT_MS).toBeGreaterThanOrEqual(5_000);
  });

  it('leaves a caption that already has every mark alone', async () => {
    const { vision, prompts } = stubVision(() => VOWELED);
    expect(await addTashkeel(VOWELED, vision, 'text-model')).toBe(VOWELED);
    expect(prompts).toEqual([]);
  });

  it('asks about a caption that carries marks in some words only', async () => {
    // The report this pass exists for: a caption the vision model voweled
    // halfway used to be returned untouched, marks and all.
    const half = 'الشخصُ فِي المَقْدِمَة';
    const full = 'الشَّخْصُ فِي المَقْدِّمَةِ';
    const { vision, prompts } = stubVision(() => full);
    expect(
      (await addTashkeel(half, vision, 'text-model')).normalize('NFD'),
    ).toBe(full.normalize('NFD'));
    expect(prompts).toEqual([half]);
  });

  it('keeps the words of a half-voweled caption the answer changed letters in', async () => {
    // Per-word, not all-or-nothing: a voweled word the model rewrote as another
    // word loses, while the words it only voweled are taken.
    const half = 'الشخصُ فِي المَقْدِمَة';
    const { vision } = stubVision(() => 'الشَّخْصُ فِي المَقَادِيمِ');
    expect(
      (await addTashkeel(half, vision, 'text-model')).normalize('NFD'),
    ).toBe('الشَّخْصُ فِي المَقْدِمَة'.normalize('NFD'));
  });

  it('keeps a half-voweled caption when the answer strips its marks', async () => {
    // The caption is already better than this answer, so the whole answer loses.
    const half = 'الشخصُ فِي المَقْدِمَة';
    const { vision } = stubVision(() => 'الشخص في المقدمة');
    expect(await addTashkeel(half, vision, 'text-model')).toBe(half);
  });

  it('leaves an empty caption alone', async () => {
    const { vision, prompts } = stubVision(() => VOWELED);
    expect(await addTashkeel('   ', vision, 'text-model')).toBe('   ');
    expect(prompts).toEqual([]);
  });

  it('keeps the caption when the model is missing or unreachable', async () => {
    const vision = {
      model: 'fake',
      textPass: async () => {
        throw new Error('model "qwen3-vl:4b-instruct" not found');
      },
    } as unknown as OllamaVision;
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(PLAIN);
  });

  it('keeps the caption when the model answers with nothing', async () => {
    const { vision } = stubVision(() => '   ');
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(PLAIN);
  });

  it('keeps the caption when the model translated instead of vowelling', async () => {
    const { vision } = stubVision(() => 'There is a red cup on the table');
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(PLAIN);
  });

  it('keeps the caption when only a few words come back as the same word', async () => {
    const { vision } = stubVision(() => 'عَلَى مَكْتَبٍ آخَرَ قِطَّةٌ صَغِيرَةٌ');
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(PLAIN);
  });

  it('keeps the caption when the model wrapped the answer in brackets', async () => {
    const { vision } = stubVision(() => `[${VOWELED}]`);
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(PLAIN);
  });

  it('joins an answer the model split over lines', async () => {
    const { vision } = stubVision(() => `عَلَى الْمَكْتَبِ\nكُوبٌ أَحْمَرُ`);
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(VOWELED);
  });

  it('drops a tatweel the model inserted', async () => {
    const { vision } = stubVision(() => 'عَلَى الْمَكْــتَبِ كُوبٌ أَحْمَرُ');
    expect(await addTashkeel(PLAIN, vision, 'text-model')).toBe(VOWELED);
  });

  it('keeps the caption spacing, digits and existing marks', async () => {
    const { vision } = stubVision(() => 'عَلَى الْمَكْتَبِ: ٣ كُوبٌ');
    expect(await addTashkeel('على  المكتب: 3 كوب', vision, 'text-model')).toBe(
      'عَلَى  الْمَكْتَبِ: 3 كُوبٌ',
    );
    const conflicting = stubVision(() => 'كُتِبَ الْوَلَدُ').vision;
    expect(await addTashkeel('كَتب الولد', conflicting, 'text-model')).toBe(
      'كَتِبَ الْوَلَدُ',
    );
  });
});

function words(text: string): string[] {
  return text.split(/\s+/u).filter(Boolean);
}
