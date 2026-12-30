/**
 * The browser speech policy.
 *
 * There is no jsdom here: `speech.ts` only touches `window.speechSynthesis`,
 * `window.localStorage` and `SpeechSynthesisUtterance`, so hand-written stubs
 * keep the suite in the fast node environment. What matters is the policy -- a
 * hazard warning must cut through a sentence already being read out, an ordinary
 * caption must not, and nothing may be spoken before the user opts in.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  speak,
  captionSpeech,
  stopSpeaking,
  speechSupported,
  listVoices,
  onVoicesChanged,
  loadSpeechSettings,
  saveSpeechSettings,
  speakableLanguages,
  languageTag,
  hasStoredSpeechSettings,
  turnSpeech,
  DEFAULT_SPEECH,
  type SpeechSettings,
  type WebVoice,
} from '../src/components/speech.js';
import type {
  ConversationTurn,
  CaptionRecord,
  SpokenLanguage,
  VarietyId,
} from '@web3web4/privatic-core/types';

interface StubUtterance {
  text: string;
  rate: number;
  pitch: number;
  lang: string;
  voice: unknown | null;
}

interface StubSpeech {
  calls: { method: string; text?: string }[];
  voices: StubVoice[];
  cancel: () => void;
  speak: (u: StubUtterance) => void;
  getVoices: () => StubVoice[];
  addEventListener: (type: string, handler: () => void) => void;
  removeEventListener: (type: string, handler: () => void) => void;
}

/** Enough of a `SpeechSynthesisVoice` for the policy under test. */
type StubVoice = WebVoice;

interface StubStorage {
  map: Map<string, string>;
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
}

interface StubWindow {
  speechSynthesis: StubSpeech;
  localStorage: StubStorage;
}

let win: StubWindow | undefined;
let lastUtterance: StubUtterance | undefined;

function settingsWith(overrides: Partial<SpeechSettings> = {}): SpeechSettings {
  return { ...DEFAULT_SPEECH, speak: true, ...overrides };
}

function installWindow(
  options: { voices?: StubVoice[]; speech?: boolean } = {},
): void {
  const calls: StubSpeech['calls'] = [];
  const storage: StubStorage = {
    map: new Map(),
    getItem: (k) => storage.map.get(k) ?? null,
    setItem: (k, v) => void storage.map.set(k, v),
  };
  win = {
    localStorage: storage,
    speechSynthesis: {
      calls,
      voices: options.voices ?? [],
      cancel: () => calls.push({ method: 'cancel' }),
      speak: (u) => calls.push({ method: 'speak', text: u.text }),
      getVoices: () => options.voices ?? [],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  };
  if (options.speech === false) {
    delete (win as { speechSynthesis?: StubSpeech }).speechSynthesis;
  }
  // speech.ts reads `window` at call time, so a plain global stub is enough.
  (globalThis as { window?: unknown }).window = win;
  (
    globalThis as { SpeechSynthesisUtterance?: unknown }
  ).SpeechSynthesisUtterance = class {
    text: string;
    rate = 1;
    pitch = 1;
    lang = '';
    voice: unknown | null = null;
    constructor(text: string) {
      this.text = text;
      lastUtterance = this;
    }
  };
}

function calls(): StubSpeech['calls'] {
  return win?.speechSynthesis?.calls ?? [];
}

function clearWindow(): void {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { SpeechSynthesisUtterance?: unknown })
    .SpeechSynthesisUtterance;
  win = undefined;
  lastUtterance = undefined;
}

afterEach(clearWindow);

/* --------------------------------------------------------------- capability */

describe('speechSupported', () => {
  it('is false without a browser, so the visual HUD still works', () => {
    clearWindow();
    expect(speechSupported()).toBe(false);
    expect(listVoices()).toEqual([]);
    expect(() => stopSpeaking()).not.toThrow();
  });

  it('is false on a browser without the API', () => {
    installWindow({ speech: false });
    expect(speechSupported()).toBe(false);
  });

  it('is true when the API exists', () => {
    installWindow();
    expect(speechSupported()).toBe(true);
  });
});

/* -------------------------------------------------------- interrupt policy */

describe('speak', () => {
  it('stays silent until the user opts in', () => {
    installWindow();
    speak('A desk.', 'normal', DEFAULT_SPEECH, 'en');
    expect(calls()).toEqual([]);
  });

  it('never queues an empty caption', () => {
    installWindow();
    speak('', 'normal', settingsWith(), 'en');
    speak('   ', 'high', settingsWith(), 'en');
    expect(calls()).toEqual([]);
  });

  it('does nothing on a browser without the API', () => {
    installWindow({ speech: false });
    expect(() => speak('hello', 'normal', settingsWith(), 'en')).not.toThrow();
  });

  it('queues an ordinary caption without interrupting', () => {
    installWindow();
    speak('A desk with a laptop.', 'normal', settingsWith(), 'en');
    speak('Someone is standing there.', 'low', settingsWith(), 'en');
    expect(calls().map((c) => c.method)).toEqual(['speak', 'speak']);
    expect(calls().map((c) => c.text)).toEqual([
      'A desk with a laptop.',
      'Someone is standing there.',
    ]);
  });

  it('interrupts for a high priority hazard warning, even the first one', () => {
    installWindow();
    speak('Something is close.', 'high', settingsWith(), 'en');
    expect(calls().map((c) => c.method)).toEqual(['cancel', 'speak']);
  });

  it('applies the stored rate and pitch', () => {
    installWindow();
    speak('x', 'normal', settingsWith({ rate: 1.4, pitch: 0.6 }), 'en');
    expect(lastUtterance).toMatchObject({ rate: 1.4, pitch: 0.6 });
  });

  it('uses the defaults when nothing was changed', () => {
    installWindow();
    speak('x', 'normal', settingsWith(), 'en');
    expect(lastUtterance).toMatchObject({
      rate: DEFAULT_SPEECH.rate,
      pitch: DEFAULT_SPEECH.pitch,
    });
  });

  it('selects the stored voice by name and ignores an unknown one', () => {
    installWindow({
      voices: [
        { name: 'Ava', lang: 'fr-FR' },
        { name: 'Alex', lang: 'de-DE' },
      ],
    });
    speak('x', 'normal', settingsWith({ voices: { en: 'Alex' } }), 'en');
    expect(lastUtterance?.voice).toEqual({ name: 'Alex', lang: 'de-DE' });
    // Unknown name, and no voice speaks the caption's language: stay unset.
    speak('y', 'normal', settingsWith({ voices: { en: 'Nonexistent' } }), 'en');
    expect(lastUtterance?.voice).toBeNull();
  });

  it('picks a voice that speaks the caption language when none was chosen', () => {
    installWindow({
      voices: [
        { name: 'Ava', lang: 'en-US' },
        { name: 'Yelda', lang: 'tr-TR' },
      ],
    });
    speak('Bir masa var.', 'normal', settingsWith(), 'tr');
    expect(lastUtterance?.voice).toEqual({ name: 'Yelda', lang: 'tr-TR' });
    expect(lastUtterance?.lang).toBe('tr-TR');
  });

  it('matches a voice on its primary subtag when the region differs', () => {
    installWindow({ voices: [{ name: 'Anna', lang: 'de_DE' }] });
    speak('Ein Tisch.', 'normal', settingsWith(), 'de');
    expect(lastUtterance?.voice).toEqual({ name: 'Anna', lang: 'de_DE' });
  });

  it('labels the utterance with the language tag when no voice matches', () => {
    installWindow();
    speak('مكتب.', 'normal', settingsWith(), 'ar');
    expect(lastUtterance?.voice).toBeNull();
    expect(lastUtterance?.lang).toBe('ar-SA');
  });

  it('keeps the voice chosen for one language out of the others', () => {
    installWindow({
      voices: [
        { name: 'Ava', lang: 'en-US' },
        { name: 'Zoe', lang: 'en-GB' },
        { name: 'Anna', lang: 'de-DE' },
      ],
    });
    const settings = settingsWith({ voices: { en: 'Zoe' } });
    speak('A desk.', 'normal', settings, 'en');
    expect(lastUtterance?.voice).toEqual({ name: 'Zoe', lang: 'en-GB' });
    speak('Ein Tisch.', 'normal', settings, 'de');
    expect(lastUtterance?.voice).toEqual({ name: 'Anna', lang: 'de-DE' });
  });
});

describe('languageTag', () => {
  it('gives every supported language a BCP-47 tag', () => {
    expect(languageTag('en')).toBe('en-US');
    expect(languageTag('de')).toBe('de-DE');
    expect(languageTag('ar')).toBe('ar-SA');
    expect(languageTag('tr')).toBe('tr-TR');
  });
});

describe('speakableLanguages', () => {
  const options = (codes: [string, boolean][]) =>
    codes.map(([code, supports]) => ({
      code: code as 'en' | 'de' | 'ar' | 'tr',
      name: code,
      nativeName: code,
      tag: `${code}-XX`,
      rtl: false,
      voice: '',
      supports,
      known: true,
    }));

  it('keeps only languages the model supports and this browser can speak', () => {
    const voices = [
      { name: 'Anna', lang: 'de-DE' },
      { name: 'Ava', lang: 'en-US' },
    ];
    const speakable = speakableLanguages(
      options([
        ['en', true],
        ['de', true],
        ['ar', true],
        ['tr', false],
      ]),
      voices,
    );
    expect([...speakable].sort()).toEqual(['de', 'en']);
  });

  it('is empty when the browser has no voices', () => {
    expect(speakableLanguages(options([['en', true]]), []).size).toBe(0);
  });

  it('is empty when no voice speaks a supported language', () => {
    const speakable = speakableLanguages(options([['en', true]]), [
      { name: 'X', lang: 'ja-JP' },
    ]);
    expect(speakable.size).toBe(0);
  });
});

describe('stopSpeaking', () => {
  it('cancels everything queued', () => {
    installWindow();
    stopSpeaking();
    expect(calls()).toEqual([{ method: 'cancel' }]);
  });
});

describe('listVoices', () => {
  it('returns what the platform offers', () => {
    installWindow({ voices: [{ name: 'Ava', lang: 'en-US' }] });
    expect(listVoices()).toEqual([{ name: 'Ava', lang: 'en-US' }]);
  });
});

describe('onVoicesChanged', () => {
  it('is a no-op without the API and still returns an unsubscriber', () => {
    clearWindow();
    const unsubscribe = onVoicesChanged(() => {});
    expect(() => unsubscribe()).not.toThrow();
  });

  it('subscribes and unsubscribes', () => {
    const seen: string[] = [];
    installWindow();
    win!.speechSynthesis.addEventListener = (type) => seen.push(`+${type}`);
    win!.speechSynthesis.removeEventListener = (type) => seen.push(`-${type}`);
    const unsubscribe = onVoicesChanged(() => {});
    unsubscribe();
    expect(seen).toEqual(['+voiceschanged', '-voiceschanged']);
  });
});

/* ------------------------------------------------------------- persistence */

describe('speech settings persistence', () => {
  it('defaults to silent so the app never talks before a gesture', () => {
    clearWindow();
    expect(loadSpeechSettings()).toEqual(DEFAULT_SPEECH);
    expect(DEFAULT_SPEECH.speak).toBe(false);
  });

  it('round-trips through localStorage', () => {
    installWindow();
    const settings = settingsWith({ rate: 1.2, voices: { en: 'Ava' } });
    saveSpeechSettings(settings);
    expect(loadSpeechSettings()).toEqual(settings);
  });

  it('falls back to defaults on corrupt storage', () => {
    installWindow();
    win!.localStorage.map.set('privatic.speech', '{oops');
    expect(loadSpeechSettings()).toEqual(DEFAULT_SPEECH);
    win!.localStorage.map.set('privatic.speech', '[1,2]');
    expect(loadSpeechSettings()).toEqual(DEFAULT_SPEECH);
  });

  it('fills in fields saved by an older version', () => {
    installWindow();
    win!.localStorage.map.set(
      'privatic.speech',
      JSON.stringify({ speak: true }),
    );
    expect(loadSpeechSettings()).toEqual({ ...DEFAULT_SPEECH, speak: true });
  });

  it('survives a storage that refuses writes (private mode)', () => {
    installWindow();
    win!.localStorage.setItem = () => {
      throw new Error('QuotaExceeded');
    };
    expect(() => saveSpeechSettings(settingsWith())).not.toThrow();
  });
});

describe('hasStoredSpeechSettings', () => {
  it('is false before this browser has ever chosen', () => {
    installWindow();
    expect(hasStoredSpeechSettings()).toBe(false);
  });

  it('is true once a choice has been saved, even a silent one', () => {
    installWindow();
    saveSpeechSettings({ ...DEFAULT_SPEECH, speak: false });
    expect(hasStoredSpeechSettings()).toBe(true);
  });

  it('counts corrupt storage as a saved choice, so the server cannot loop', () => {
    installWindow();
    win!.localStorage.map.set('privatic.speech', '{oops');
    expect(hasStoredSpeechSettings()).toBe(true);
  });

  it('is false with no browser at all', () => {
    clearWindow();
    expect(hasStoredSpeechSettings()).toBe(false);
  });

  it('is false when storage throws on read', () => {
    installWindow();
    win!.localStorage.getItem = () => {
      throw new Error('disabled');
    };
    expect(hasStoredSpeechSettings()).toBe(false);
  });
});

/**
 * Which lines of an exchange reach a voice.
 *
 * Two sentences in two languages, said one after the other, is the whole feature
 * — so the order and the language of each line are the accessibility contract,
 * and a turn that produced nothing must be silent rather than a voice reading an
 * empty string.
 */
describe('what an exchange says out loud', () => {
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

  it('says your sentence first, then theirs', () => {
    const lines = turnSpeech(turn(), true);
    expect(lines.map((line) => line.text)).toEqual([
      'أين الباب؟',
      'Where is the door?',
    ]);
  });

  it('names the language each line is spoken in, so a voice can be chosen per line', () => {
    expect(turnSpeech(turn(), true).map((line) => line.language)).toEqual([
      'ar',
      'en',
    ]);
  });

  it('says only your sentence when theirs is switched off', () => {
    const lines = turnSpeech(turn(), false);
    expect(lines.map((line) => line.text)).toEqual(['أين الباب؟']);
  });

  it('says nothing at all for a turn the engine refused to speak', () => {
    // The switch on the page is not the only thing that can silence a turn: a
    // press that arrived while the machine was busy is not news to anybody.
    expect(turnSpeech(turn({ speak: false }), true)).toEqual([]);
  });

  it('never hands a voice an empty sentence', () => {
    // A blank line would be answered by the end of the speech queue, which is how
    // "nothing" gets mistaken for "it finished reading".
    const lines = turnSpeech(
      turn({ text: '   ', translation: null, outcome: 'silent' }),
      true,
    );
    expect(lines).toEqual([]);
  });

  it('stops after your sentence when no answer came back', () => {
    const lines = turnSpeech(
      turn({ translation: null, outcome: 'none' }),
      true,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]?.text).toBe('أين الباب؟');
  });
});

// `captionSpeech` reads the two fields the server sends per variety, nothing more.
const varieties: { id: VarietyId; language: SpokenLanguage }[] = [
  { id: 'en', language: 'en' },
  { id: 'de', language: 'de' },
  { id: 'ar', language: 'ar' },
  { id: 'ar-eg', language: 'ar' },
];

const caption: CaptionRecord = {
  seq: 3,
  segment: 7,
  saidAt: 1000,
  channel: 'ar!',
  variety: 'ar-eg',
  roomVariety: 'ar-eg',
  source: 'قال المتحدث: أهلاً',
  text: 'يقول المتحدث: أهلاً',
  rewritten: true,
  outcome: 'ok',
  latencyMs: 900,
  steps: [],
  sharedSteps: [],
  transcribeModel: 'a',
  translateModel: 'b',
};

describe('captionSpeech', () => {
  it('reads a caption belonging to my channel', () => {
    expect(
      captionSpeech(caption, { channel: 'ar!', speak: true }, varieties),
    ).toEqual({
      text: caption.text,
      language: 'ar',
    });
  });

  it("stays silent for another listener's channel", () => {
    expect(
      captionSpeech(
        { ...caption, channel: 'de!' },
        { channel: 'ar!', speak: true },
        varieties,
      ),
    ).toBeNull();
  });

  it('stays silent while my device is muted', () => {
    expect(
      captionSpeech(caption, { channel: 'ar!', speak: false }, varieties),
    ).toBeNull();
  });

  it('never reads a caption that has no words', () => {
    expect(
      captionSpeech(
        { ...caption, text: '   ' },
        { channel: 'ar!', speak: true },
        varieties,
      ),
    ).toBeNull();
  });

  it('never reads a warning in place of a caption', () => {
    expect(
      captionSpeech(
        { ...caption, outcome: 'source-only', text: 'قال المتحدث: أهلاً' },
        { channel: 'ar!', speak: true },
        varieties,
      ),
    ).toBeNull();
  });

  it('picks the voice language of the channel, not of the room', () => {
    const german: CaptionRecord = {
      ...caption,
      channel: 'de!',
      variety: 'de',
      text: 'Der Redner sagt: Hallo',
    };
    expect(
      captionSpeech(german, { channel: 'de!', speak: true }, varieties),
    ).toEqual({
      text: 'Der Redner sagt: Hallo',
      language: 'de',
    });
  });

  it('stays silent when the table has no voice for the channel', () => {
    expect(
      captionSpeech(caption, { channel: 'ar!', speak: true }, []),
    ).toBeNull();
  });
});
