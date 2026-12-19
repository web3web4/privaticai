/**
 * The browser-side connection rules.
 *
 * These run in Node, so a hand-written `Storage` stand-in replaces the
 * browser's. What needs proving is the policy: how an address is normalised,
 * when the settings form has to warn, and — the part that guards a secret —
 * which stored credentials are handed back.
 */
import { describe, it, expect } from 'vitest';
import {
  STORAGE_KEY,
  connectionAdvice,
  needsSecurePage,
  normalizeEndpoint,
  readStoredConnection,
  writeStoredConnection,
  type StoredConnection,
} from '../src/shared/connection.js';

const ORIGIN = 'https://app.privaticeye.com';

/** Minimal `Storage`: enough for the two functions under test. */
function fakeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  } as unknown as Storage;
}

function stored(connection: Partial<StoredConnection>): Storage {
  return fakeStorage({
    [STORAGE_KEY]: JSON.stringify({
      url: 'http://127.0.0.1:11434',
      ...connection,
    }),
  });
}

/* ---------------------------------------------------------- normalizeEndpoint */

describe('normalizeEndpoint', () => {
  it('drops the space and trailing slashes a paste usually brings', () => {
    expect(normalizeEndpoint('  https://gpu.lan:11434///  ')).toBe(
      'https://gpu.lan:11434',
    );
  });

  it('keeps a path, which is how a proxied endpoint is addressed', () => {
    expect(normalizeEndpoint('https://tunnel.example/ollama/')).toBe(
      'https://tunnel.example/ollama',
    );
  });
});

/* ------------------------------------------------------------ needsSecurePage */

describe('needsSecurePage', () => {
  it('warns only for an https endpoint from an insecure page', () => {
    expect(needsSecurePage('https://gpu.lan:11434', false)).toBe(true);
    expect(needsSecurePage('https://gpu.lan:11434', true)).toBe(false);
    expect(needsSecurePage('http://gpu.lan:11434', false)).toBe(false);
  });

  it('treats the local case as local, where a tunnel still terminates here', () => {
    for (const url of [
      'https://localhost:11434',
      'https://ollama.localhost:11434',
      'https://gpu.local:11434',
      'https://127.0.0.1:11434',
      'https://10.0.0.7:11434',
      'https://192.168.1.20:11434',
      'https://172.16.0.3:11434',
      'https://[::1]:11434',
    ]) {
      expect(needsSecurePage(url, false)).toBe(false);
    }
  });

  it('stays quiet about an address it cannot parse', () => {
    expect(needsSecurePage('not a url', false)).toBe(false);
  });

  it('names the mixed-content problem in the advice', () => {
    const advice = connectionAdvice('https://gpu.lan:11434', false);
    expect(advice).toContain('https');
    expect(connectionAdvice('https://gpu.lan:11434', true)).toBeNull();
    expect(connectionAdvice('http://127.0.0.1:11434', false)).toBeNull();
  });
});

/* ------------------------------------------------  read/writeStoredConnection */

describe('readStoredConnection', () => {
  it('returns nothing when there is no saved connection', () => {
    expect(readStoredConnection(fakeStorage(), ORIGIN)).toBeNull();
    expect(readStoredConnection(undefined, ORIGIN)).toBeNull();
  });

  it('ignores anything unparseable instead of breaking the page', () => {
    for (const raw of ['not json', '[]', '"a string"', '{}', '{"url":"  "}']) {
      expect(
        readStoredConnection(fakeStorage({ [STORAGE_KEY]: raw }), ORIGIN),
      ).toBeNull();
    }
  });

  it('reads back an address saved by this page along with its credential', () => {
    const storage = stored({ authorization: 'Bearer sk-abc', origin: ORIGIN });
    expect(readStoredConnection(storage, ORIGIN)).toEqual({
      url: 'http://127.0.0.1:11434',
      authorization: 'Bearer sk-abc',
      origin: ORIGIN,
    });
  });

  it('withholds a credential saved by a different page', () => {
    const storage = stored({
      authorization: 'Bearer sk-abc',
      origin: 'https://evil.example',
    });
    const read = readStoredConnection(storage, ORIGIN);
    expect(read?.url).toBe('http://127.0.0.1:11434');
    expect(read?.authorization).toBeUndefined();
  });

  it('withholds a credential written before records carried an origin', () => {
    const storage = fakeStorage({
      [STORAGE_KEY]: JSON.stringify({
        url: 'http://127.0.0.1:11434',
        authorization: 'sk-abc',
      }),
    });
    expect(
      readStoredConnection(storage, ORIGIN)?.authorization,
    ).toBeUndefined();
  });

  it('survives a storage backend that refuses to be read', () => {
    const throwing = fakeStorage();
    throwing.getItem = () => {
      throw new Error('blocked');
    };
    expect(readStoredConnection(throwing, ORIGIN)).toBeNull();
  });
});

describe('writeStoredConnection', () => {
  it('stamps the record with the page that saved it', () => {
    const storage = fakeStorage();
    writeStoredConnection(storage, {
      url: 'https://gpu.lan:11434',
      origin: ORIGIN,
    });
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!)).toEqual({
      url: 'https://gpu.lan:11434',
      origin: ORIGIN,
    });
  });

  it('round-trips through a real Storage object', () => {
    const storage = fakeStorage();
    writeStoredConnection(storage, {
      url: 'https://gpu.lan:11434',
      authorization: 'Bearer sk-abc',
      origin: ORIGIN,
    });
    expect(readStoredConnection(storage, ORIGIN)).toEqual({
      url: 'https://gpu.lan:11434',
      authorization: 'Bearer sk-abc',
      origin: ORIGIN,
    });
  });

  it('clears the record when the last address and credential are gone', () => {
    const storage = stored({ authorization: 'sk-abc', origin: ORIGIN });
    writeStoredConnection(storage, { url: '  ', authorization: '' });
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('shrugs off a backend that refuses to be written', () => {
    const throwing = fakeStorage();
    throwing.setItem = () => {
      throw new Error('quota');
    };
    expect(() =>
      writeStoredConnection(throwing, {
        url: 'http://127.0.0.1:11434',
        origin: ORIGIN,
      }),
    ).not.toThrow();
  });
});
