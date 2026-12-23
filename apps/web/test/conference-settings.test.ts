/**
 * The browser-local choice of what this person does with the room.
 *
 * One session is read by several people at once, so this choice never reaches the
 * server's settings database. The tests below are the two halves of that: the
 * value is repaired rather than trusted on the way in, and the tab that wrote it
 * is told about it — a `storage` event reaches only the other tabs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CONFERENCE,
  hasStoredConference,
  loadConferenceSettings,
  onConferenceSettingsChanged,
  saveConferenceSettings,
} from '../src/components/conference-settings';

const STORE_KEY = 'privatic.conference';

/** A `window` small enough for these cases: one store and one kind of event. */
function installWindow(): { store: Map<string, string> } {
  const store = new Map<string, string>();
  const storageListeners = new Set<(event: { key: string | null }) => void>();
  const fake = {
    localStorage: {
      getItem: (key: string) =>
        store.has(key) ? (store.get(key) as string) : null,
      setItem: (key: string, value: string): void => {
        store.set(key, value);
      },
    },
    addEventListener: (
      _type: string,
      listener: (event: { key: string | null }) => void,
    ): void => {
      storageListeners.add(listener);
    },
    removeEventListener: (
      _type: string,
      listener: (event: { key: string | null }) => void,
    ): void => {
      storageListeners.delete(listener);
    },
    /** Fires a `storage` event the way another tab's write would. */
    emitStorage: (key: string | null): void => {
      for (const listener of [...storageListeners]) listener({ key });
    },
  };
  (globalThis as { window?: unknown }).window = fake;
  return { store };
}

const asWindow = () =>
  globalThis.window as unknown as { emitStorage(key: string | null): void };

let store: Map<string, string>;

beforeEach(() => {
  store = installWindow().store;
});

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe('what is stored, and what comes back', () => {
  it('follows nothing and stays quiet when nothing was stored', () => {
    expect(loadConferenceSettings()).toEqual(DEFAULT_CONFERENCE);
    expect(DEFAULT_CONFERENCE).toEqual({ channel: '', speak: false });
  });

  it('round-trips a written choice', () => {
    saveConferenceSettings({ channel: 'de!', speak: true });
    expect(loadConferenceSettings()).toEqual({ channel: 'de!', speak: true });
  });

  it('knows the difference between a default and a stored choice', () => {
    // The server's first-run default may only be applied to a browser that has
    // never chosen; after that a reconnect must not overwrite the person.
    expect(hasStoredConference()).toBe(false);
    saveConferenceSettings({ channel: '', speak: false });
    expect(hasStoredConference()).toBe(true);
  });

  it('repairs a row that is not the shape it expects', () => {
    for (const raw of ['not json', '[]', 'null', '"de!"', '{"speak":"yes"}']) {
      store.set(STORE_KEY, raw);
      expect(loadConferenceSettings()).toEqual(DEFAULT_CONFERENCE);
    }
  });

  it('keeps the part of a half-written row that is usable', () => {
    store.set(STORE_KEY, JSON.stringify({ channel: 'ar-eg!' }));
    expect(loadConferenceSettings()).toEqual({
      channel: 'ar-eg!',
      speak: false,
    });
  });

  it('keeps a channel this session no longer offers instead of guessing', () => {
    // A phone that followed a channel from yesterday's session must not be
    // switched to a language nobody chose for it.
    store.set(STORE_KEY, JSON.stringify({ channel: 'ja!', speak: true }));
    expect(loadConferenceSettings()).toEqual({ channel: 'ja!', speak: true });
  });

  it('falls back to the default when the browser refuses to store', () => {
    (globalThis.window as unknown as { localStorage: unknown }).localStorage = {
      getItem: () => {
        throw new Error('private mode');
      },
      setItem: () => {
        throw new Error('private mode');
      },
    };
    expect(hasStoredConference()).toBe(false);
    expect(loadConferenceSettings()).toEqual(DEFAULT_CONFERENCE);
    expect(() =>
      saveConferenceSettings({ channel: 'de!', speak: true }),
    ).not.toThrow();
  });
});

describe('following the choice', () => {
  it('tells this tab, the one that wrote the choice', () => {
    const told = vi.fn();
    const stop = onConferenceSettingsChanged(told);

    saveConferenceSettings({ channel: 'de!', speak: true });
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });

  it('tells a tab that only watches, when another tab writes', () => {
    const told = vi.fn();
    const stop = onConferenceSettingsChanged(told);

    asWindow().emitStorage(STORE_KEY);
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });

  it('ignores a storage event for something else this browser keeps', () => {
    const told = vi.fn();
    const stop = onConferenceSettingsChanged(told);

    asWindow().emitStorage('privatic.remote');
    expect(told).not.toHaveBeenCalled();

    // A clear, which reports no key at all, is worth a re-read.
    asWindow().emitStorage(null);
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stops telling once a page is gone', () => {
    const told = vi.fn();
    const stop = onConferenceSettingsChanged(told);
    stop();

    saveConferenceSettings({ channel: 'de!', speak: true });
    asWindow().emitStorage(STORE_KEY);
    expect(told).not.toHaveBeenCalled();
  });

  it('tells every open page, so a phone and a laptop agree', () => {
    const conferencePage = vi.fn();
    const livePage = vi.fn();
    const stops = [
      onConferenceSettingsChanged(conferencePage),
      onConferenceSettingsChanged(livePage),
    ];

    saveConferenceSettings({ channel: 'tr!', speak: true });
    expect(conferencePage).toHaveBeenCalledTimes(1);
    expect(livePage).toHaveBeenCalledTimes(1);
    expect(loadConferenceSettings().channel).toBe('tr!');

    for (const stop of stops) stop();
  });

  it('does not tell anyone when the browser refused to store the choice', () => {
    const told = vi.fn();
    const stop = onConferenceSettingsChanged(told);
    (globalThis.window as unknown as { localStorage: unknown }).localStorage = {
      setItem: () => {
        throw new Error('quota');
      },
      getItem: () => null,
    };

    saveConferenceSettings({ channel: 'de!', speak: true });
    expect(told).not.toHaveBeenCalled();
    stop();
  });
});
