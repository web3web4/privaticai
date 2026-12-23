/**
 * The rewrite rules, one per rule.
 *
 * These are the rules that decide whether a sentence is spoken to a room of
 * Standard Arabic readers, so the interesting cases are the ones a
 * translation check would get wrong: an answer identical to the input is the
 * correct answer here, and an answer that is not written in Arabic letters is
 * the one failure a language comparison cannot see.
 */
import { describe, expect, it } from 'vitest';
import {
  checkRewrite,
  isVarietyId,
  MAX_REWRITE_RATIO,
  needsRewrite,
  REWRITE_SYSTEM_DEFAULT,
  rewriteSystem,
  VARIETIES,
  VARIETY_ORDER,
  varietyById,
} from '../src/conversation/variety.js';

const EG = VARIETIES['ar-eg'];
const AR = VARIETIES.ar;
const EN = VARIETIES.en;

describe('the variety table', () => {
  it('lists every variety exactly once, and every id is a key', () => {
    expect([...VARIETY_ORDER].sort()).toEqual(Object.keys(VARIETIES).sort());
    for (const id of VARIETY_ORDER) {
      expect(varietyById(id)?.id).toBe(id);
      expect(isVarietyId(id)).toBe(true);
    }
  });

  it('names a standard variety as its own standard', () => {
    for (const variety of Object.values(VARIETIES)) {
      expect(varietyById(variety.standard)).not.toBeNull();
      const standard = varietyById(variety.standard);
      expect(standard?.standard).toBe(standard?.id);
      expect(needsRewrite(variety)).toBe(variety.standard !== variety.id);
    }
  });

  it('carries a dialect only where the dialect is a different written form', () => {
    // An accent is not a different language: a rewrite of German into German
    // would rewrite nothing and still cost a model call.
    expect(needsRewrite(VARIETIES.de)).toBe(false);
    expect(needsRewrite(VARIETIES.tr)).toBe(false);
    expect(needsRewrite(VARIETIES.en)).toBe(false);
    expect(needsRewrite(EG)).toBe(true);
    expect(EG.language).toBe(AR.language);
  });

  it('refuses an id it does not know', () => {
    expect(isVarietyId('ar-sa')).toBe(false);
    expect(isVarietyId('')).toBe(false);
    expect(isVarietyId(undefined)).toBe(false);
    expect(varietyById('ar-sa')).toBeNull();
    expect(varietyById('toString')).toBeNull();
  });
});

describe('the rewrite instruction', () => {
  it('names both varieties and forbids answering', () => {
    const system = rewriteSystem(EG, AR);
    expect(system).toContain(EG.promptName);
    expect(system).toContain(AR.promptName);
    expect(system).toContain('already in the target variety');
    expect(system).toContain('Output only the rewritten sentence');
  });

  it('uses the built-in rules for an override that is empty or blank', () => {
    expect(rewriteSystem(EG, AR, '')).toBe(rewriteSystem(EG, AR));
    expect(rewriteSystem(EG, AR, '  \t ')).toBe(
      REWRITE_SYSTEM_DEFAULT.replaceAll('{{from}}', EG.promptName).replaceAll(
        '{{to}}',
        AR.promptName,
      ),
    );
  });

  it('fills an edited rule where it wrote the placeholders', () => {
    const system = rewriteSystem(
      EG,
      AR,
      'Write {{from}} as {{to}} and change nothing else.',
    );
    expect(system).toBe(
      `Write ${EG.promptName} as ${AR.promptName} and change nothing else.`,
    );
  });

  it('adds the two varieties back to an edited rule that named neither', () => {
    const system = rewriteSystem(EG, AR, 'Keep it to one clause.');
    expect(system).toContain('Keep it to one clause.');
    expect(system).toContain(
      `Translate from ${EG.promptName} into ${AR.promptName}.`,
    );
  });

  it('keeps a refused or off-target answer refused under edited rules', () => {
    // Editing the instruction must not loosen the check that follows it: the
    // sentence is dropped for the same reasons whoever wrote the rules.
    const edited = 'Rewrite {{from}} as {{to}}.';
    expect(checkRewrite('رايح السوق', 'I cannot do that', EG, AR).rule).toBe(
      'refused',
    );
    expect(
      checkRewrite('رايح السوق', 'I am going to the market', EG, AR).rule,
    ).toBe('wrong-script');
    expect(rewriteSystem(EG, AR, edited)).toContain(AR.promptName);
  });
});

describe('checking one rewrite', () => {
  it('accepts a sentence that was already standard', () => {
    const said = 'ذهب المتحدث إلى المنصة';
    const result = checkRewrite(said, said, EG, AR);

    // The rule a translation check gets wrong: unchanged is a good answer here.
    expect(result.outcome).toBe('ok');
    expect(result.text).not.toBeNull();
    expect(result.changed).toBe(false);
    expect(result.rule).toBeUndefined();
  });

  it('accepts a sentence that only gained its vowel marks', () => {
    const result = checkRewrite(
      'ذهب المتحدث الى المنصة',
      'ذَهَبَ الْمُتَحَدِّثُ إِلَى الْمَنْصَةِ',
      EG,
      AR,
    );

    expect(result.outcome).toBe('ok');
    expect(result.changed).toBe(false);
  });

  it('accepts a real rewrite and reports that it changed', () => {
    const result = checkRewrite(
      'الرئيس ده كان لازم يتكلم من بدري',
      'كان على هذا الرئيس أن يتكلم منذ وقت مبكر',
      EG,
      AR,
    );

    expect(result.outcome).toBe('ok');
    expect(result.changed).toBe(true);
  });

  it('refuses an answer with nothing a voice could say', () => {
    for (const answer of ['', '   ', '...', '---', '"', '٭']) {
      const result = checkRewrite('كلام', answer, EG, AR);
      expect(result.outcome, answer).toBe('none');
      expect(result.text).toBeNull();
      expect(result.rule).toBe('nothing-to-say');
    }
  });

  it('refuses a model reporting that it cannot do the job', () => {
    for (const answer of [
      'لا أستطيع إعادة صياغة هذه الجملة',
      'لا يمكنني ذلك',
      'لا أستطيع',
    ]) {
      const result = checkRewrite('كلام كلام', answer, EG, AR);
      expect(result.outcome, answer).toBe('none');
      expect(result.text).toBeNull();
      expect(result.rule).toBe('refused');
    }
    // The same report in a language the target is not written in: refused too, by
    // the script rule first. Either way, nothing of it is ever spoken.
    expect(
      checkRewrite('كلام كلام', 'Bunu yeniden yazamıyorum', EG, AR).text,
    ).toBeNull();
    expect(
      checkRewrite('text', 'I cannot rewrite this', EN, AR).text,
    ).toBeNull();
  });

  it('refuses an answer written in another script', () => {
    // Both Arabic varieties are written in Arabic letters, so no language
    // comparison can catch this: the only signal is the script itself.
    const transliteration = 'dhahaba al-mutahaddith ila al-mansata';
    const result = checkRewrite(
      'ذهب المتحدث الى المنصة',
      transliteration,
      EG,
      AR,
    );

    expect(result.outcome).toBe('language-mismatch');
    expect(result.text).toBeNull();
    expect(result.rule).toBe('wrong-script');
  });

  it('refuses an answer that glosses a word in another script', () => {
    const result = checkRewrite(
      'ذهب المتحدث الى المنصة',
      'ذهب المتحدث إلى المنصة (the podium)',
      EG,
      AR,
    );

    expect(result.rule).toBe('wrong-script');
    expect(result.text).toBeNull();
  });

  it('refuses an answer several times the length it was given', () => {
    const source = 'شكرا لكم';
    const answer =
      'أتوجه إليكم جميعا بخالص الشكر والتقدير على هذا التعاون المبارك'.repeat(
        3,
      );
    const result = checkRewrite(source, answer, EG, AR);

    expect(result.outcome).toBe('too-much');
    expect(result.rule).toBe('too-much');
    expect(result.text).toBeNull();
  });

  it('allows a rewrite as long as the rule allows', () => {
    const source = 'كلام جيد';
    const letters = 'ك'.repeat('كلامجيد'.length * MAX_REWRITE_RATIO);
    expect(checkRewrite(source, letters, EG, AR).outcome).toBe('ok');
  });

  it('does not apply the length rule to a one-letter source', () => {
    // A single letter cannot be rewritten without gaining letters, so the ratio
    // would refuse every such answer.
    const result = checkRewrite(
      'O',
      'Oh, das stimmt durchaus',
      EN,
      VARIETIES.de,
    );
    expect(result.outcome).toBe('ok');
  });

  it('strips a label the model puts in front of the sentence', () => {
    const result = checkRewrite(
      'ذهب المتحدث الى المنصة',
      'Rewrite: ذهب المتحدث إلى المنصة',
      EG,
      AR,
    );

    expect(result.outcome).toBe('ok');
    expect(result.text).toBe('ذهب المتحدث إلى المنصة');
  });

  it('checks a Latin-script pair against Latin letters', () => {
    const result = checkRewrite(
      'The speaker took the stage early',
      'Der Redner betrat früh die Bühne',
      EN,
      VARIETIES.de,
    );
    expect(result.outcome).toBe('ok');
    expect(result.changed).toBe(true);
  });
});
