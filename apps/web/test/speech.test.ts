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
  stopSpeaking,
  speechSupported,
  listVoices,
  onVoicesChanged,
  loadSpeechSettings,
  saveSpeechSettings,
  hasStoredSpeechSettings,
  DEFAULT_SPEECH,
  type SpeechSettings,
} from '../src/components/speech.js';

interface StubUtterance {
  text: string;
  rate: number;
  pitch: number;
  voice: unknown | null;
}

interface StubSpeech {
  calls: { method: string; text?: string }[];
  voices: { name: string }[];
  cancel: () => void;
  speak: (u: StubUtterance) => void;
  getVoices: () => { name: string }[];
  addEventListener: (type: string, handler: () => void) => void;
  removeEventListener: (type: string, handler: () => void) => void;
}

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

function installWindow(options: { voices?: { name: string }[]; speech?: boolean } = {}): void {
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
  (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = class {
    text: string;
    rate = 1;
    pitch = 1;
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
  delete (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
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
    speak('A desk.', 'normal', DEFAULT_SPEECH);
    expect(calls()).toEqual([]);
  });

  it('never queues an empty caption', () => {
    installWindow();
    speak('', 'normal', settingsWith());
    speak('   ', 'high', settingsWith());
    expect(calls()).toEqual([]);
  });

  it('does nothing on a browser without the API', () => {
    installWindow({ speech: false });
    expect(() => speak('hello', 'normal', settingsWith())).not.toThrow();
  });

  it('queues an ordinary caption without interrupting', () => {
    installWindow();
    speak('A desk with a laptop.', 'normal', settingsWith());
    speak('Someone is standing there.', 'low', settingsWith());
    expect(calls().map((c) => c.method)).toEqual(['speak', 'speak']);
    expect(calls().map((c) => c.text)).toEqual([
      'A desk with a laptop.',
      'Someone is standing there.',
    ]);
  });

  it('interrupts for a high priority hazard warning, even the first one', () => {
    installWindow();
    speak('Something is close.', 'high', settingsWith());
    expect(calls().map((c) => c.method)).toEqual(['cancel', 'speak']);
  });

  it('applies the stored rate and pitch', () => {
    installWindow();
    speak('x', 'normal', settingsWith({ rate: 1.4, pitch: 0.6 }));
    expect(lastUtterance).toMatchObject({ rate: 1.4, pitch: 0.6 });
  });

  it('uses the defaults when nothing was changed', () => {
    installWindow();
    speak('x', 'normal', settingsWith());
    expect(lastUtterance).toMatchObject({
      rate: DEFAULT_SPEECH.rate,
      pitch: DEFAULT_SPEECH.pitch,
    });
  });

  it('selects the stored voice by name and ignores an unknown one', () => {
    installWindow({ voices: [{ name: 'Ava' }, { name: 'Alex' }] });
    speak('x', 'normal', settingsWith({ voice: 'Alex' }));
    expect(lastUtterance?.voice).toEqual({ name: 'Alex' });
    speak('y', 'normal', settingsWith({ voice: 'Nonexistent' }));
    expect(lastUtterance?.voice).toBeNull();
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
    installWindow({ voices: [{ name: 'Ava' }] });
    expect(listVoices()).toEqual([{ name: 'Ava' }]);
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
    const settings = settingsWith({ rate: 1.2, voice: 'Ava' });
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
    win!.localStorage.map.set('privatic.speech', JSON.stringify({ speak: true }));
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
