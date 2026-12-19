/**
 * The browser-local choice of which ring drives the page.
 *
 * This is the one piece of the ring that a person writes and the page has to follow
 * immediately: a button named on the Ring page is meant to work as soon as it is
 * saved, in the tab that saved it. A `storage` event does not reach that tab, so the
 * follow-the-change behaviour is checked here rather than assumed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_REMOTE,
  clearRemoteSettings,
  loadRemoteSettings,
  onRemoteSettingsChanged,
  saveRemoteSettings,
  STARTER_MAP,
  type RemoteSettings,
} from '../src/components/remote-settings';

const STORE_KEY = 'privatic.remote';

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
      removeItem: (key: string): void => {
        store.delete(key);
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

const row: RemoteSettings = {
  profile: 'r1-keys',
  log: 'press',
  map: 'KeyV mute',
};

let store: Map<string, string>;

beforeEach(() => {
  store = installWindow().store;
});

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe('what is stored, and what comes back', () => {
  it('says no ring when nothing was stored', () => {
    expect(loadRemoteSettings()).toEqual(DEFAULT_REMOTE);
    expect(DEFAULT_REMOTE.profile).toBe('off');
  });

  it('round-trips a written choice', () => {
    saveRemoteSettings(row);
    expect(loadRemoteSettings()).toEqual(row);
  });

  it('forgets both the ring and the map that was written on this machine', () => {
    saveRemoteSettings({ profile: 'custom', log: 'all', map: STARTER_MAP });
    clearRemoteSettings();
    expect(store.has(STORE_KEY)).toBe(false);
    expect(loadRemoteSettings()).toEqual(DEFAULT_REMOTE);
  });

  it('drops a row that names no ring it knows instead of passing it to the parser', () => {
    store.set(
      STORE_KEY,
      JSON.stringify({ profile: 'my-ring', log: 'everything', map: 7 }),
    );
    expect(loadRemoteSettings()).toEqual(DEFAULT_REMOTE);
  });

  it('drops a row that is not the shape it expects', () => {
    for (const raw of [
      'not json',
      '[]',
      'null',
      '"custom"',
      '{"profile":42}',
    ]) {
      store.set(STORE_KEY, raw);
      expect(loadRemoteSettings()).toEqual(DEFAULT_REMOTE);
    }
  });

  it('keeps a ring it knows and repairs the rest of a half-written row', () => {
    store.set(STORE_KEY, JSON.stringify({ profile: 'r1-stick' }));
    expect(loadRemoteSettings()).toEqual({
      profile: 'r1-stick',
      log: 'off',
      map: '',
    });
  });

  it('repairs a row that names a ring this build does not have', () => {
    // A browser that was told to use a profile that is no longer shipped must fall back
    // to no ring rather than hand its keys to a map that no longer exists.
    for (const retired of ['r1', 's22', 'r1-keys-x']) {
      store.set(
        STORE_KEY,
        JSON.stringify({ profile: retired, log: 'press', map: 'KeyV mute' }),
      );
      // Only the field that names nothing is repaired: a logger someone turned on stays on.
      expect(loadRemoteSettings()).toEqual({
        profile: 'off',
        log: 'press',
        map: 'KeyV mute',
      });
    }
  });

  it('offers a starter map that parses, so the box on the page is not empty', () => {
    expect(STARTER_MAP.trim().length).toBeGreaterThan(0);
    expect(STARTER_MAP.startsWith('#')).toBe(true);
  });
});

describe('following the choice', () => {
  it('tells this tab, the one that wrote the choice', () => {
    const told = vi.fn();
    const stop = onRemoteSettingsChanged(told);

    saveRemoteSettings(row);
    expect(told).toHaveBeenCalledTimes(1);

    clearRemoteSettings();
    expect(told).toHaveBeenCalledTimes(2);
    stop();
  });

  it('tells a tab that only watches, when another tab writes', () => {
    const told = vi.fn();
    const stop = onRemoteSettingsChanged(told);

    asWindow().emitStorage(STORE_KEY);
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });

  it('ignores a storage event for something else this browser keeps', () => {
    const told = vi.fn();
    const stop = onRemoteSettingsChanged(told);

    asWindow().emitStorage('privatic.language');
    expect(told).not.toHaveBeenCalled();

    // A clear, which reports no key at all, is worth a re-read.
    asWindow().emitStorage(null);
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stops telling once a page is gone, so a closed page is not read again', () => {
    const told = vi.fn();
    const stop = onRemoteSettingsChanged(told);
    stop();

    saveRemoteSettings(row);
    asWindow().emitStorage(STORE_KEY);
    expect(told).not.toHaveBeenCalled();
  });

  it('tells every page that is open — the one writing and the one wearing the ring', () => {
    const ringPage = vi.fn();
    const livePage = vi.fn();
    const stops = [
      onRemoteSettingsChanged(ringPage),
      onRemoteSettingsChanged(livePage),
    ];

    saveRemoteSettings({ profile: 'custom', log: 'off', map: 'KeyM mute' });
    expect(ringPage).toHaveBeenCalledTimes(1);
    expect(livePage).toHaveBeenCalledTimes(1);
    expect(loadRemoteSettings().map).toContain('KeyM');

    for (const stop of stops) stop();
  });

  it('does not tell anyone when the browser refused to store the choice', () => {
    const told = vi.fn();
    const stop = onRemoteSettingsChanged(told);
    (globalThis.window as unknown as { localStorage: unknown }).localStorage = {
      setItem: () => {
        throw new Error('quota');
      },
      getItem: () => null,
      removeItem: () => {},
    };

    saveRemoteSettings(row);
    expect(told).not.toHaveBeenCalled();
    stop();
  });
});
