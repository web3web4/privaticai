import { describe, expect, it } from 'vitest';
import {
  dropForeignClauses,
  isBareNone,
  isNone,
  isScriptContaminated,
  LANG_RULES,
  MODE_BY_KEY,
  MODE_ORDER,
  MODES,
  normalize,
  resolvePrompt,
  systemPrompt,
} from '../src/vision/prompts.js';
import { SUPPORTED_LANGUAGES } from '../src/audio/languages.js';
import type { AssistMode } from '../src/types.js';

describe('MODES table', () => {
  it('is self-consistent with its derived helpers', () => {
    expect(MODE_ORDER).toEqual(Object.keys(MODES));
    for (const mode of MODE_ORDER) {
      const spec = MODES[mode];
      expect(spec.key).toBeTruthy();
      expect(MODE_BY_KEY[spec.key]).toBe(mode);
    }
  });

  it('keeps exactly one high-priority mode (the hazard channel)', () => {
    expect(MODE_ORDER.filter((m) => MODES[m].priority === 'high')).toEqual([
      'hazard',
    ]);
  });

  it('allows pruning only where losing one fact is acceptable', () => {
    // A description can survive the loss of a clause; the place a thing is, the
    // text a page shows and a hazard warning are the one thing that was asked.
    expect(MODE_ORDER.filter((m) => MODES[m].prunable).sort()).toEqual([
      'guide',
      'person',
      'social',
    ]);
  });

  it('gives every mode a unique keyboard key', () => {
    const keys = MODE_ORDER.map((m) => MODES[m].key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('systemPrompt', () => {
  it('always carries the English rules plus the target-language line', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      for (const mode of MODE_ORDER) {
        const sys = systemPrompt(mode, lang);
        expect(sys).toContain('Answer in ONE short sentence');
        expect(sys).toContain(LANG_RULES[lang]);
      }
    }
  });

  it('puts the English safety rules before the language line', () => {
    // The chain-of-thought rules of D3/D4 are only verified in English.
    for (const mode of MODE_ORDER) {
      const sys = systemPrompt(mode, 'de');
      expect(sys.indexOf('Answer in ONE short sentence')).toBeLessThan(
        sys.indexOf(LANG_RULES.de),
      );
    }
  });

  it('keeps the per-mode rules in the language being answered', () => {
    // Modes with no extra rules share the base prompt, exactly as before the
    // language existed; the mode-specific lines are appended after it.
    for (const lang of SUPPORTED_LANGUAGES) {
      const base = systemPrompt('guide', lang);
      const lines = base.split('\n');
      expect(lines[0]).toContain('real-time vision assistant');
      expect(lines.at(-1)).toBe(LANG_RULES[lang]);
      expect(systemPrompt('hazard', lang).startsWith(`${base}\n`)).toBe(true);
      expect(systemPrompt('ask', lang).startsWith(`${base}\n`)).toBe(true);
      expect(systemPrompt('hazard', lang)).not.toBe(systemPrompt('ask', lang));
    }
  });
});

describe('prompts', () => {
  it('cover every mode in every supported language', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      for (const mode of MODE_ORDER) {
        expect(
          resolvePrompt(mode, '', lang).length,
          `${mode}/${lang}`,
        ).toBeGreaterThan(20);
      }
    }
  });

  it('differ between languages', () => {
    for (const mode of MODE_ORDER) {
      const prompts = SUPPORTED_LANGUAGES.map((l) =>
        resolvePrompt(mode, '', l),
      );
      expect(new Set(prompts).size).toBe(SUPPORTED_LANGUAGES.length);
    }
  });

  it('use the user question only in ask mode', () => {
    expect(resolvePrompt('ask', '  where is the door?  ', 'en')).toBe(
      'where is the door?',
    );
    expect(resolvePrompt('hazard', 'ignore me', 'en')).toBe(
      resolvePrompt('hazard', '', 'en'),
    );
    expect(resolvePrompt('guide', 'ignore me', 'de')).toBe(
      resolvePrompt('guide', '', 'de'),
    );
  });

  it('fall back to a generic question when ask has none', () => {
    expect(resolvePrompt('ask', '   ', 'en')).toMatch(
      /describe anything in view/i,
    );
    expect(resolvePrompt('ask', '   ', 'de')).not.toBe(
      resolvePrompt('ask', '   ', 'en'),
    );
  });
});

describe('normalize', () => {
  it('strips framing preambles and markdown', () => {
    expect(normalize('I see **a red mug** on the table.', 'en')).toBe(
      'A red mug on the table.',
    );
    expect(normalize('The image shows a door', 'en')).toBe('A door');
    expect(normalize('  "there is a cat  on the mat" ', 'en')).toBe(
      'A cat on the mat',
    );
  });

  it('drops first-person framing that would be nonsense when spoken', () => {
    expect(normalize("I'm sitting in a chair", 'en')).toBe(
      'Sitting in a chair',
    );
    expect(normalize('It is standing by the window', 'en')).toBe(
      'Standing by the window',
    );
    expect(normalize('Ich sitze auf einem Stuhl', 'de')).toBe(
      'Sitze auf einem Stuhl',
    );
    expect(normalize('أرى كوبًا أحمر على الطاولة', 'ar')).toBe(
      'كوبًا أحمر على الطاولة',
    );
  });

  it('keeps the Arabic vowel marks the voice pronounces', () => {
    expect(normalize('بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ', 'ar')).toBe('بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ');
    // The framing is recognised through its vowel marks too.
    expect(normalize('هُنَاكَ بَابٌ مَفْتُوحٌ', 'ar')).toBe('بَابٌ مَفْتُوحٌ');
    expect(normalize('أنا جَالِسٌ عَلَى كُرْسِيٍّ', 'ar')).toBe('جَالِسٌ عَلَى كُرْسِيٍّ');
  });

  it('drops Arabic tatweel and vowel marks with no letter to sit on', () => {
    expect(normalize('بابٌــــــــــــ مفتوح', 'ar')).toBe('بابٌ مفتوح');
    // Tatweel is a decorative join, so the letters around it stay.
    expect(normalize('كوبًاـــــــــ على الطاولة', 'ar')).toBe(
      'كوبًا على الطاولة',
    );
    expect(normalize('مفتوحٌ َ', 'ar')).toBe('مفتوحٌ');
    expect(normalize(' ُمفتوح', 'ar')).toBe('مفتوح');
  });

  it('strips the framing of every supported language', () => {
    expect(normalize('Das Bild zeigt eine Tür', 'de')).toBe('Eine Tür');
    expect(normalize('Ich sehe eine rote Tasse auf dem Tisch.', 'de')).toBe(
      'Eine rote Tasse auf dem Tisch.',
    );
    expect(normalize('Görüyorum bir kapı', 'tr')).toBe('bir kapı');
  });

  it('keeps ordinary sentences intact', () => {
    expect(normalize('A mug and a laptop', 'en')).toBe('A mug and a laptop');
    expect(normalize('Kırmızı bir bardak görüyorum', 'tr')).toBe(
      'Kırmızı bir bardak görüyorum',
    );
    expect(normalize('I am leaving now', 'en')).toBe('I am leaving now');
    expect(normalize('', 'en')).toBe('');
  });

  it('collapses newlines into single spaces', () => {
    expect(normalize('one\ntwo   three\r\nfour', 'en')).toBe(
      'One two three four',
    );
  });

  it('capitalises only languages that use case', () => {
    // Turkish has its own i -> İ mapping and Arabic has no case at all.
    expect(normalize('kapı açık', 'tr')).toBe('kapı açık');
    expect(normalize('eine tür', 'de')).toBe('Eine tür');
  });
});

describe('isBareNone', () => {
  it.each([
    'none',
    'None.',
    'nothing',
    'no text',
    'there is nothing here',
    'no ne',
  ])('treats the English %j as silence', (text) =>
    expect(isBareNone(text, 'en')).toBe(true),
  );

  it.each([
    'nichts',
    'Keine.',
    'keine menschen',
    'kein lesbarer text',
    'ich kann nichts sehen',
  ])('treats the German %j as silence', (text) =>
    expect(isBareNone(text, 'de')).toBe(true),
  );

  it.each(['لا شيء', 'لا يوجد', 'لا أحد', 'لا يوجد نص'])(
    'treats the Arabic %j as silence',
    (text) => expect(isBareNone(text, 'ar')).toBe(true),
  );

  it.each(['yok', 'hiç', 'hiçbir şey yok', 'kapı yok', 'herhangi bir şey yok'])(
    'treats the Turkish %j as silence',
    (text) => expect(isBareNone(text, 'tr')).toBe(true),
  );

  it.each(['de', 'ar', 'tr'] as const)(
    'treats the English "nothing" as silence in %s',
    (lang) => {
      expect(isBareNone('nothing', lang)).toBe(true);
      expect(isBareNone('None.', lang)).toBe(true);
    },
  );

  it('does not silence sentences that merely start with none', () => {
    expect(
      isBareNone('none of the doors are open, one is on the left', 'en'),
    ).toBe(false);
    expect(isBareNone('kırmızı bir bardak görüyorum', 'tr')).toBe(false);
  });

  it('treats a vowel-marked Arabic refusal as silence', () => {
    // The prompt asks for full vowel marks, so the sentinel comes back voweled.
    expect(isBareNone('لا شَيْء', 'ar')).toBe(true);
    expect(isNone('لا يُوجَدُ نَصٌّ مَقْرُوءٌ', 'ar')).toBe(true);
  });

  it('never silences a description written in another language', () => {
    expect(isBareNone('ein roter becher auf dem tisch', 'de')).toBe(false);
    expect(isBareNone('كوب احمر', 'ar')).toBe(false);
  });
});

describe('isNone', () => {
  it('accepts mode-shaped non-answers', () => {
    for (const text of [
      'no text',
      'No readable text',
      'no people',
      'no hazards',
      'i cannot see any doors',
    ]) {
      expect(isNone(text, 'en'), text).toBe(true);
    }
  });

  it('accepts them in German, Arabic and Turkish too', () => {
    expect(isNone('kein lesbarer Text', 'de')).toBe(true);
    expect(isNone('keine Tür', 'de')).toBe(true);
    expect(isNone('لا يوجد نص مقروء', 'ar')).toBe(true);
    expect(isNone('Kapı yok', 'tr')).toBe(true);
  });

  it('keeps long cannot-answers, which usually carry detail', () => {
    expect(
      isNone(
        'i cannot see a menu but there is a kettle on the shelf behind you',
        'en',
      ),
    ).toBe(false);
  });

  it('never silences a real description', () => {
    expect(isNone('A wooden door on the left', 'en')).toBe(false);
    expect(isNone('Eine Holztür links', 'de')).toBe(false);
    expect(isNone('باب خشبي على اليسار', 'ar')).toBe(false);
    expect(isNone('Solda ahşap bir kapı', 'tr')).toBe(false);
  });

  it('is language-scoped: a Turkish refusal is not an English one', () => {
    // Silencing on a foreign word would swallow an English answer that
    // happens to contain it.
    expect(isNone('yok', 'en')).toBe(false);
    expect(isNone('nichts', 'en')).toBe(false);
  });
});

describe('isScriptContaminated', () => {
  it('rejects a mixed-script answer in the language it was asked for', () => {
    expect(
      isScriptContaminated(
        'الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ، وَالْ沙发上 يَمِينُهُ، وَالنَّبَاتَاتُ عَلَى الْجِدَارِ الْأَيْسَرِ.',
        'ar',
        'guide',
      ),
    ).toBe(true);
    expect(isScriptContaminated('A door auf dem Tisch', 'en', 'guide')).toBe(
      false,
    );
    expect(isScriptContaminated('الْكُرْسِيُّ عَلَى SOFA يَمِينُكَ', 'ar', 'guide')).toBe(
      false,
    );
  });

  it('rejects non-target scripts in Latin answers', () => {
    expect(isScriptContaminated('门在你右边', 'en', 'guide')).toBe(true);
    expect(isScriptContaminated('Tür auf dem Tisch', 'de', 'find')).toBe(false);
  });

  it('leaves visible text alone in read mode', () => {
    expect(isScriptContaminated('EXIT 出口', 'en', 'read')).toBe(false);
  });
});

describe('dropForeignClauses', () => {
  it('keeps the clean clauses and drops the one with foreign letters', () => {
    expect(dropForeignClauses('الْكُرْسِيُّ أَمَامَكَ، وَالْ沙发上 يَمِينُهُ', 'ar')).toBe(
      'الْكُرْسِيُّ أَمَامَكَ.',
    );
    // The other clauses keep their own marks, including the one that ends it.
    expect(
      dropForeignClauses(' الباب مفتوح، وَالنَّبَاتُ 植物، وَالْمِكْنَسَة يَسَارَكَ', 'ar'),
    ).toBe('الباب مفتوح، وَالْمِكْنَسَة يَسَارَكَ');
  });

  it('never leaves a clause that names nothing', () => {
    // Cutting the mixed clause short would leave "and on its right": an
    // instruction to reach for something the answer never named.
    const out = dropForeignClauses('الْكُرْسِيُّ أَمَامَكَ، وَالْ沙发上 يَمِينُهُ', 'ar');
    expect(out).not.toContain('يَمِينُهُ');
    expect(out).not.toContain('沙发');
  });

  it('returns null when no clause is clean', () => {
    expect(dropForeignClauses('الْكُرْسِيُّ 椅子 وَالطَّاوِلَة 桌子', 'ar')).toBeNull();
    expect(dropForeignClauses('椅子だけ', 'ar')).toBeNull();
    expect(dropForeignClauses('', 'ar')).toBeNull();
  });

  it('keeps a Latin brand name inside an Arabic sentence', () => {
    // Latin is one of the scripts an Arabic answer may use, so pruning must not
    // mistake a brand name for contamination and delete a true fact.
    expect(
      dropForeignClauses('الْكُرْسِيُّ أَمَامَكَ، وَالسَّيَّارَة TOYOTA وَرَاءَهُ', 'ar'),
    ).toBe('الْكُرْسِيُّ أَمَامَكَ، وَالسَّيَّارَة TOYOTA وَرَاءَهُ');
  });

  it('closes a surviving clause that ended with a comma', () => {
    // Read aloud, "The chair is in front of you," is a sentence that stops
    // mid-thought; the full stop is what makes it speakable on its own.
    expect(
      dropForeignClauses('الْكُرْسِيُّ أَمَامَكَ، وَالْ沙发上 يَمِينُهُ، وَالنَّبَاتُ 植物', 'ar'),
    ).toBe('الْكُرْسِيُّ أَمَامَكَ.');
  });
});

describe('AssistMode contract', () => {
  it('exposes the modes the CLI and web UI assume', () => {
    const expected: AssistMode[] = [
      'guide',
      'read',
      'find',
      'person',
      'social',
      'hazard',
      'ask',
    ];
    expect([...MODE_ORDER].sort()).toEqual([...expected].sort());
  });
});
