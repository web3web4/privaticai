/**
 * What this browser does with the room: which channel it follows, and whether it
 * speaks that channel.
 *
 * Both belong to the browser, not to the server's settings database. One session
 * is read by several people at once — a row of phones in one room — and a row in
 * the shared file would let one listener change what every other listener hears.
 * `remote-settings.ts` makes the same argument about the ring.
 *
 * `speak` follows the rule every speech control in this app follows: the server's
 * first-run default reaches a browser that has never chosen, and from the moment
 * the person at this browser touches the switch the choice here wins — over the
 * server, and after a reconnect. Hence `hasStoredConference`.
 */
export interface ConferenceSettings {
  /**
   * Channel id this browser follows, or `''` to read every channel. An id this
   * session does not offer is not an error: it matches nothing, and the picker
   * shows it as such rather than silently switching the person to a language they
   * did not choose.
   */
  channel: string;
  /** Whether the followed channel is read out here. */
  speak: boolean;
}

export const DEFAULT_CONFERENCE: ConferenceSettings = {
  channel: '',
  speak: false,
};

const STORE_KEY = 'privatic.conference';

/** The stored row, read defensively: this is a value a person can paste into. */
export function loadConferenceSettings(): ConferenceSettings {
  const raw = read();
  if (raw === null) return DEFAULT_CONFERENCE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return DEFAULT_CONFERENCE;
    const row = parsed as Partial<ConferenceSettings>;
    return {
      channel: typeof row.channel === 'string' ? row.channel : '',
      speak: row.speak === true,
    };
  } catch {
    return DEFAULT_CONFERENCE;
  }
}

export function saveConferenceSettings(settings: ConferenceSettings): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  } catch {
    // Private mode or a full quota: the choice simply does not persist, and the
    // page keeps working with whatever it loaded.
    return;
  }
  tell();
}

/**
 * True when this browser holds its own choice.
 *
 * Until then the server's first-run default is applied and stored, which is how a
 * machine nobody configured still gets the behaviour its operator asked for.
 */
export function hasStoredConference(): boolean {
  return read() !== null;
}

/** Who is reading the choice in this tab right now. */
const readers = new Set<() => void>();

/**
 * Follow the choice wherever it changes.
 *
 * A `storage` event reaches only the *other* tabs of this browser, so a page that
 * writes the choice itself would go on showing what it chose before. A listener
 * with the conference page open twice — a phone and a laptop — has to see one
 * follow the other.
 */
export function onConferenceSettingsChanged(handler: () => void): () => void {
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

function read(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(STORE_KEY);
  } catch {
    // Private mode: treat it as unstored.
    return null;
  }
}
