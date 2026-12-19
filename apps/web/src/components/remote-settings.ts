/**
 * Which ring this browser drives the page with.
 *
 * The choice lives in `localStorage`, not in the server's settings database,
 * for two reasons. Key events arrive at whichever tab has focus, so the mapping
 * is a property of the machine holding the ring, not of the engine — and two
 * tabs of this page can be open on two machines at once, a phone wearing the
 * ring and a laptop that is not. A row in the shared settings file would let the
 * laptop change the mapping of the phone that is actually wearing it.
 *
 * Everything is validated on the way out: a hand-edited value that names no
 * profile is dropped rather than passed to the parser.
 */
import {
  isRemoteProfileId,
  REMOTE_LOG_LEVELS,
  REMOTE_MAP_STARTER,
  type RemoteLogLevel,
  type RemoteProfileId,
} from '@web3web4/privatic-remote';

export interface RemoteSettings {
  /** `off` leaves every key to the page's own shortcuts, as if no ring existed. */
  profile: RemoteProfileId | 'off';
  /** What the on-page key logger prints while a map is being written. */
  log: RemoteLogLevel;
  /** The button map for `profile: 'custom'`, edited on the Ring page. */
  map: string;
}

export const DEFAULT_REMOTE: RemoteSettings = {
  profile: 'off',
  log: 'off',
  map: '',
};

const STORE_KEY = 'privatic.remote';

/** The stored row, read defensively: this is a value a person can paste into. */
export function loadRemoteSettings(): RemoteSettings {
  const raw = read();
  if (raw === null) return DEFAULT_REMOTE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return DEFAULT_REMOTE;
    const row = parsed as Partial<RemoteSettings>;
    return {
      profile: isRemoteProfileId(row.profile) ? row.profile : 'off',
      log: REMOTE_LOG_LEVELS.includes(row.log as RemoteLogLevel)
        ? (row.log as RemoteLogLevel)
        : 'off',
      map: typeof row.map === 'string' ? row.map : '',
    };
  } catch {
    return DEFAULT_REMOTE;
  }
}

export function saveRemoteSettings(settings: RemoteSettings): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  } catch {
    // Private mode or a full quota: the choice simply does not persist, and the
    // page keeps working with whatever it loaded.
    return;
  }
  tell();
}

/** Back to "no ring", which also forgets a map written on this machine. */
export function clearRemoteSettings(): void {
  try {
    window.localStorage.removeItem(STORE_KEY);
  } catch {
    // Nothing stored to forget.
    return;
  }
  tell();
}

/** Who is reading the choice in this tab right now. */
const readers = new Set<() => void>();

/**
 * Follow the choice wherever it changes.
 *
 * A `storage` event only reaches the *other* tabs of this browser, so a page that
 * writes the choice itself would go on driving the page with the ring it just
 * replaced — and the Ring page is exactly where the choice is written and a button
 * is named. Both ways are therefore needed: the event for the other tabs, and this
 * list for the one that pressed the button.
 */
export function onRemoteSettingsChanged(handler: () => void): () => void {
  readers.add(handler);
  const onStorage = (event: StorageEvent): void => {
    if (event.key === null || event.key === STORE_KEY) handler();
  };
  if (typeof window !== 'undefined')
    window.addEventListener('storage', onStorage);
  return () => {
    readers.delete(handler);
    if (typeof window !== 'undefined')
      window.removeEventListener('storage', onStorage);
  };
}

function tell(): void {
  // A reader that unsubscribes while the others are being told must not be told,
  // and one added by a reader must still get its turn.
  for (const reader of [...readers]) reader();
}

/** The text to start a new map from, so the Ring page is not a blank box. */
export const STARTER_MAP = REMOTE_MAP_STARTER;

function read(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(STORE_KEY);
  } catch {
    // Private mode: treat it as unstored.
    return null;
  }
}
