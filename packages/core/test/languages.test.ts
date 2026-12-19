import { describe, expect, it } from 'vitest';
import {
  LANGUAGE_TABLE,
  SUPPORTED_LANGUAGES,
  isSpokenLanguage,
  languageForLangTag,
  languageForVoice,
  languageInfo,
  languageOptions,
  modelLanguageSupport,
  selectableLanguages,
  voiceNameForLanguage,
  voiceNameForLanguages,
  type SpeechVoice,
} from '../src/audio/languages.js';

const macOSVoices: SpeechVoice[] = [
  { name: 'Alice', language: 'en-US' },
  { name: 'Anna', language: 'de-DE' },
  { name: 'Majed', language: 'ar-SA' },
  { name: 'Yelda', language: 'tr-TR' },
  { name: 'com.apple.speech.synthesis.voice.Zarvox' },
  { name: 'Tamil Voice', language: 'ta-IN' },
];

describe('language data', () => {
  it.each([
    ['en', 'en-US', false],
    ['de', 'de-DE', false],
    ['ar', 'ar-SA', true],
    ['tr', 'tr-TR', false],
  ] as const)('defines %s with tag %s and rtl=%s', (code, tag, rtl) => {
    expect(
      LANGUAGE_TABLE.find((language) => language.code === code),
    ).toMatchObject({
      code,
      tag,
      rtl,
    });
  });

  it('lists supported language codes in table order', () => {
    expect(SUPPORTED_LANGUAGES).toEqual(
      LANGUAGE_TABLE.map((language) => language.code),
    );
    expect(SUPPORTED_LANGUAGES).toEqual(['en', 'de', 'ar', 'tr']);
  });

  it.each([
    ['en', true],
    ['de', true],
    ['ar', true],
    ['tr', true],
    ['EN', false],
    ['de-DE', false],
    ['', false],
    [undefined, false],
    [null, false],
    [42, false],
    ['ta', false],
  ])('checks whether %s is a spoken language', (value, expected) => {
    expect(isSpokenLanguage(value)).toBe(expected);
  });

  it('returns the Arabic row and rejects an unsupported code', () => {
    expect(languageInfo('ar')).toBe(
      LANGUAGE_TABLE.find((language) => language.code === 'ar'),
    );
    expect(() => languageInfo('xx' as never)).toThrow(
      'unsupported language: xx',
    );
  });
});

describe('languageForLangTag', () => {
  it.each([
    ['de-DE', 'de'],
    ['de_DE', 'de'],
    ['de-AT', 'de'],
    ['DE_de', 'de'],
    [' en-GB ', 'en'],
    ['ta-TR', null],
    [undefined, null],
    ['', null],
    ['C', null],
    ['pt-BR', null],
  ])('maps %s to %s', (tag, expected) => {
    // Only the leading locale subtag is a language; matching a region would misread ta-TR as Turkish.
    expect(languageForLangTag(tag)).toBe(expected);
  });
});

describe('languageForVoice', () => {
  it.each([
    [{ name: 'Anna', language: undefined }, null],
    [{ name: 'com.apple.speech.synthesis.voice.Zarvox' }, null],
    [{ name: 'Microsoft Yelda - German (Germany)', language: 'de-DE' }, 'de'],
    [{ name: 'Zira (Microsoft)', language: 'tr-TR' }, 'tr'],
    [{ name: 'de-DE' }, 'de'],
  ])('finds the language for voice %j', (voice, expected) => {
    expect(languageForVoice(voice)).toBe(expected);
  });
});

describe('voiceNameForLanguage', () => {
  it('prefers the exact language tag over an earlier base-language match', () => {
    const voices: SpeechVoice[] = [
      { name: 'Austrian German', language: 'de-AT' },
      ...macOSVoices,
    ];
    expect(voiceNameForLanguage(voices, 'de')).toBe('Anna');
  });

  it('normalises case and underscore separators for exact tag matching', () => {
    expect(
      voiceNameForLanguage([{ name: 'Anna', language: 'DE_de' }], 'de'),
    ).toBe('Anna');
  });

  it('returns a matching voice and null when none speaks the requested language', () => {
    expect(voiceNameForLanguage(macOSVoices, 'tr')).toBe('Yelda');
    expect(
      voiceNameForLanguage([{ name: 'Alice', language: 'en-US' }], 'tr'),
    ).toBeNull();
  });

  it('returns null for an empty voice list', () => {
    expect(voiceNameForLanguage([], 'en')).toBeNull();
  });
});

describe('selectableLanguages', () => {
  it('returns installed languages in table order', () => {
    expect(selectableLanguages(macOSVoices)).toEqual(['en', 'de', 'ar', 'tr']);
  });

  it('returns only English when only English voices are installed', () => {
    expect(selectableLanguages([{ name: 'Alice', language: 'en-US' }])).toEqual(
      ['en'],
    );
  });

  it('returns no languages when the voice list is empty', () => {
    expect(selectableLanguages([])).toEqual([]);
  });

  it('ignores voices with unknown languages', () => {
    expect(
      selectableLanguages([{ name: 'Tamil Voice', language: 'ta-IN' }]),
    ).toEqual([]);
  });
});

describe('voiceNameForLanguages', () => {
  it('picks the voice for the first requested language that is installed', () => {
    expect(voiceNameForLanguages(macOSVoices, ['tr', 'de', 'en'])).toEqual({
      code: 'tr',
      voice: 'Yelda',
    });
    expect(voiceNameForLanguages(macOSVoices, ['ar', 'de'])).toEqual({
      code: 'ar',
      voice: 'Majed',
    });
  });

  it('returns null when none of the requested languages are installed', () => {
    expect(
      voiceNameForLanguages(
        [{ name: 'Alice', language: 'en-US' }],
        ['de', 'tr'],
      ),
    ).toBeNull();
  });

  it('works with an empty voice list', () => {
    expect(voiceNameForLanguages([], ['en', 'de'])).toBeNull();
  });
});

describe('modelLanguageSupport', () => {
  it('gives every supported language to the Qwen3-VL family', () => {
    const support = modelLanguageSupport('qwen3-vl:2b-instruct');
    expect(support.known).toBe(true);
    expect(support.languages).toEqual(['en', 'de', 'ar', 'tr']);
  });

  it('gives every supported language to MiniCPM-V', () => {
    const support = modelLanguageSupport('minicpm-v2.6');
    expect(support.known).toBe(true);
    expect(support.languages).toEqual(['en', 'de', 'ar', 'tr']);
  });

  it('keeps Llama vision English-only', () => {
    const support = modelLanguageSupport('llama3.2-vision:11b');
    expect(support.known).toBe(true);
    expect(support.languages).toEqual(['en']);
  });

  it('includes Arabic but not Turkish for a gemma-3-4b-it tag', () => {
    const support = modelLanguageSupport('gemma-3-4b-it');
    expect(support.known).toBe(true);
    expect(support.languages).toEqual(['en', 'de', 'ar']);
  });

  it('keeps PaliGemma English-only instead of matching the generic Gemma rule', () => {
    // PaliGemma has narrower capabilities, so its specific rule must win before the generic Gemma rule.
    const support = modelLanguageSupport('paligemma-3b-mix-224');
    expect(support.known).toBe(true);
    expect(support.languages).toEqual(['en']);
  });

  it('supports all four languages for qwen2.5-vl:7b', () => {
    const support = modelLanguageSupport('qwen2.5-vl:7b');
    expect(support.known).toBe(true);
    expect(support.languages).toEqual(['en', 'de', 'ar', 'tr']);
  });

  it.each(['magic-model:9', ''])(
    'lists every supported language for unknown model %j and marks it unknown',
    (model) => {
      expect(modelLanguageSupport(model)).toEqual({
        languages: ['en', 'de', 'ar', 'tr'],
        known: false,
      });
    },
  );
});

describe('languageOptions', () => {
  it('lists every supported language with the voice this machine speaks it with', () => {
    const options = languageOptions('qwen3-vl:2b-instruct', macOSVoices);
    expect(options.map((o) => o.code)).toEqual(['en', 'de', 'ar', 'tr']);
    expect(options.map((o) => o.voice)).toEqual([
      'Alice',
      'Anna',
      'Majed',
      'Yelda',
    ]);
    expect(options.every((o) => o.supports && o.known)).toBe(true);
  });

  it('leaves the voice empty for a language no installed voice can speak', () => {
    const options = languageOptions('qwen3-vl:2b-instruct', [
      { name: 'Anna', language: 'de-DE' },
      { name: 'Samantha', language: 'en-US' },
    ]);
    expect(options.map((o) => o.code)).toEqual(['en', 'de', 'ar', 'tr']);
    expect(options.map((o) => o.voice)).toEqual(['Samantha', 'Anna', '', '']);
  });

  it('carries the display fields a picker needs', () => {
    const ar = languageOptions('qwen3-vl:2b-instruct', macOSVoices).find(
      (o) => o.code === 'ar',
    );
    expect(ar).toMatchObject({
      name: 'Arabic',
      nativeName: 'العربية',
      tag: 'ar-SA',
      rtl: true,
    });
  });

  it('marks a language the model is known not to answer in', () => {
    const options = languageOptions('moondream:latest', macOSVoices);
    expect(options.map((o) => o.supports)).toEqual([true, false, false, false]);
    expect(options.every((o) => o.known)).toBe(true);
  });

  it('offers an unknown model family every language and marks it untested', () => {
    const options = languageOptions('some-future-vl:1', macOSVoices);
    expect(options.every((o) => o.supports)).toBe(true);
    expect(options.every((o) => o.known)).toBe(false);
  });

  it('keeps a language selectable when no installed voice speaks it', () => {
    const options = languageOptions('qwen3-vl:2b-instruct', []);
    expect(options.every((o) => o.supports && o.voice === '')).toBe(true);
  });

  it('treats every language as speakable when the host cannot probe voices', () => {
    const options = languageOptions('qwen3-vl:2b-instruct');
    expect(options.every((o) => o.voice === '' && o.supports)).toBe(true);
  });
});
