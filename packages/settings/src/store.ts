/**
 * Stored settings: every preference the user can change at runtime, kept in one
 * local SQLite file that both hosts share.
 *
 * The web host writes a row the moment it accepts a change; the CLI reads the
 * rows at startup. Environment variables and `.env.local` are what a machine
 * uses until someone chooses something, so a stored value always beats them,
 * and clearing the table hands control back to the environment.
 *
 * The token is deliberately not a key: it stays in the browser's session
 * storage and never reaches disk.
 *
 * Zero dependencies. `node:sqlite` like the record (D14, D32), so the store
 * costs nothing to ship and a mobile port has one table to reimplement.
 */

import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname } from 'node:path';

import type { DatabaseSync } from 'node:sqlite';

import { HISTORY_LIMIT_MAX, MAX_PROMPT } from './limits.js';

/** Why the store could not be opened, in one line the host can print. */
export interface SettingsFailure {
  reason: string;
}

export interface SettingsOptions {
  /** Database file. Default: ~/.privatic/settings.db */
  path?: string;
}

/** Every setting that can be stored. Values are kept as text, like the record. */
export interface Settings {
  /** 'demo' | 'webcam' | 'file' */
  sourceKind: string;
  /** camera index / name, or a folder path. '' = pick automatically. */
  device: string;
  /** seconds between analyses */
  intervalSec: string;
  /** analyses between hazard checks. 0 = every frame. */
  hazardCheckEvery: string;
  /** '1' / '0' */
  dedup: string;
  /** vision model name */
  visionModel: string;
  /** Ollama base URL */
  ollamaUrl: string;
  /** '1' / '0' */
  tashkeel: string;
  /** text model that writes the Arabic with tashkeel */
  tashkeelModel: string;
  /** selected engines and preferred engine, as `ichkil,catt:catt` */
  tashkeelSelection: string;
  /** assist mode key, e.g. 'guide' */
  mode: string;
  /** the question for the ask mode */
  question: string;
  /** BCP-47 tag, e.g. 'ar' */
  language: string;
  /** '1' / '0' — should a new browser speak by default */
  speak: string;
  /** '1' / '0' */
  recording: string;
  /** rows the record keeps */
  historyLimit: string;
  /** '1' / '0' — a spoken conversation between two languages */
  talkEnabled: string;
  /** BCP-47 tag: the language of the person who opened the page */
  talkMyLanguage: string;
  /** BCP-47 tag: the language of the other person */
  talkTheirLanguage: string;
  /** model that turns the microphone into words */
  talkSpeechModel: string;
  /** model that writes the sentence in the other language */
  talkTextModel: string;
  /** model that names the language spoken; empty = the one that answers */
  talkLanguageModel: string;
  /** '1' / '0' — read the other person's sentence aloud */
  talkSpeakTheirs: string;
  /** rules for an answer, in place of the built-in ones; shared by the conversation and a session */
  translatePrompt: string;
  /** the variety declared for the room: 'en' | 'de' | 'tr' | 'ar' | 'ar-eg' */
  conferenceVariety: string;
  /** channels on show, as `variety` for the room's words or `variety!` for its standard form */
  conferenceChannels: string;
  /** '1' / '0' — should a new browser speak its captions */
  conferenceSpeak: string;
  /** rules for the dialect rewrite, in place of the built-in ones */
  rewritePrompt: string;
  /** names and terms of the talk, one a line, given to the translator */
  conferenceGlossary: string;
  /** '1' / '0' — keep the audio and text of a conference in a folder */
  conferenceKeepAudio: string;
  /** model that hears the room; empty = the conversation's */
  conferenceSpeechModel: string;
  /** model that answers each channel; empty = the conversation's */
  conferenceTextModel: string;
}

export type SettingsKey = keyof Settings;

export const SETTINGS_KEYS = [
  'sourceKind',
  'device',
  'intervalSec',
  'hazardCheckEvery',
  'dedup',
  'visionModel',
  'ollamaUrl',
  'tashkeel',
  'tashkeelModel',
  'tashkeelSelection',
  'mode',
  'question',
  'language',
  'speak',
  'recording',
  'historyLimit',
  'talkEnabled',
  'talkMyLanguage',
  'talkTheirLanguage',
  'talkSpeechModel',
  'talkTextModel',
  'talkLanguageModel',
  'talkSpeakTheirs',
  'translatePrompt',
  'conferenceVariety',
  'conferenceChannels',
  'conferenceSpeak',
  'rewritePrompt',
  'conferenceGlossary',
  'conferenceKeepAudio',
  'conferenceSpeechModel',
  'conferenceTextModel',
] as const satisfies readonly SettingsKey[];

export type StoredSettings = Partial<Settings>;

export interface SettingsStore {
  readonly path: string;
  /** Value for one key, or null when nothing is stored. */
  get(key: SettingsKey): Promise<string | null>;
  /** Every stored row, newest first. Unknown keys are included. */
  all(): Promise<Array<{ key: string; value: string; updatedAt: number }>>;
  /**
   * Every stored row as typed settings. A value that fails its schema is left
   * out and named in `invalid`, so one hand-edited row cannot stop a start.
   */
  load(): Promise<{ values: StoredSettings; invalid: string[] }>;
  set(key: SettingsKey, value: string): Promise<void>;
  remove(key: SettingsKey): Promise<void>;
  /** Forget every stored value; the environment decides again. */
  clear(): Promise<void>;
  close(): void;
}

/** Where the store lives unless `PRIVATIC_SETTINGS_DB` says otherwise. */
export function defaultSettingsPath(): string {
  const fromEnv = (process.env['PRIVATIC_SETTINGS_DB'] ?? '').trim();
  if (fromEnv && fromEnv !== 'off' && fromEnv !== '0') return fromEnv;
  return `${homedir()}/.privatic/settings.db`;
}

/**
 * `PRIVATIC_SETTINGS=0` ignores the store completely: no read, no write. A
 * one-off run on the environment values, or a way out of a bad choice made in
 * the UI.
 */
export function settingsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['PRIVATIC_SETTINGS'] !== '0';
}

/**
 * The file this process should use, or `null` when the store is switched off.
 *
 * `PRIVATIC_SETTINGS_DB=off` is how a test suite avoids the real home
 * directory; `PRIVATIC_SETTINGS=0` switches the store off for every host.
 */
export function settingsPath(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (!settingsEnabled(env)) return null;
  const fromEnv = (env['PRIVATIC_SETTINGS_DB'] ?? '').trim();
  if (fromEnv === 'off' || fromEnv === '0') return null;
  return defaultSettingsPath();
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

const MAX_TOKEN = 64;
const MAX_QUESTION = 400;
const MAX_SENTENCE = 500;
const MIN_INTERVAL = 0.2;
const MAX_INTERVAL = 3600;

/**
 * One rule per key: the type and the range, nothing else. Which sources, modes
 * and models actually exist depends on this machine's hardware and Ollama, and
 * the host that applies the value checks that — a store row must never be able
 * to break a start.
 */
type Parser = (raw: string) => string | undefined;

const text =
  (max: number, { allowEmpty = false } = {}): Parser =>
  (raw) => {
    const v = raw.trim();
    if (!v) return allowEmpty ? '' : undefined;
    return v.length <= max ? v : undefined;
  };

const bool: Parser = (raw) => {
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'true') return '1';
  if (v === '0' || v === 'false') return '0';
  return undefined;
};

const int =
  (min: number, max: number): Parser =>
  (raw) => {
    const n = Number(raw.trim());
    if (!Number.isInteger(n) || n < min || n > max) return undefined;
    return String(n);
  };

const float =
  (min: number, max: number): Parser =>
  (raw) => {
    const n = Number(raw.trim());
    if (!Number.isFinite(n) || n < min || n > max) return undefined;
    return String(n);
  };

const url: Parser = (raw) => {
  const v = raw.trim().replace(/\/$/, '');
  if (!v || v.length > MAX_TOKEN * 4) return undefined;
  return /^https?:\/\/\S+$/.test(v) ? v : undefined;
};

const tashkeelSelection: Parser = (raw) => {
  const parts = raw.trim().toLowerCase().split(':');
  if (parts.length !== 2) return undefined;
  const names = (parts[0] ?? '').split(',').map((name) => name.trim());
  const preferred = (parts[1] ?? '').trim();
  const valid = ['ichkil', 'catt', 'kuwain', 'llm'];
  if (
    !names.length ||
    names.some((name) => !valid.includes(name)) ||
    new Set(names).size !== names.length ||
    !names.includes(preferred)
  )
    return undefined;
  return `${names.join(',')}:${preferred}`;
};

const tag: Parser = (raw) => {
  const v = raw.trim();
  if (!v || v.length > MAX_TOKEN) return undefined;
  return /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(v) ? v : undefined;
};

const settingsSchema: Record<SettingsKey, Parser> = {
  sourceKind: text(MAX_TOKEN),
  device: text(MAX_SENTENCE, { allowEmpty: true }),
  intervalSec: float(MIN_INTERVAL, MAX_INTERVAL),
  hazardCheckEvery: int(0, 1000),
  dedup: bool,
  visionModel: text(MAX_TOKEN),
  ollamaUrl: url,
  tashkeel: bool,
  tashkeelModel: text(MAX_TOKEN),
  tashkeelSelection,
  mode: text(MAX_TOKEN),
  question: text(MAX_QUESTION, { allowEmpty: true }),
  language: tag,
  speak: bool,
  recording: bool,
  historyLimit: int(1, HISTORY_LIMIT_MAX),
  talkEnabled: bool,
  talkMyLanguage: tag,
  talkTheirLanguage: tag,
  talkSpeechModel: text(MAX_TOKEN),
  talkTextModel: text(MAX_TOKEN),
  // Empty is a real value here: it means the model that answers also names the
  // language, which is the default and what costs one model per turn.
  talkLanguageModel: text(MAX_TOKEN, { allowEmpty: true }),
  talkSpeakTheirs: bool,
  // Empty is the honest "use the rules this build ships with", so a page can
  // clear its own edit without deleting the row behind the user's back.
  translatePrompt: text(MAX_PROMPT, { allowEmpty: true }),
  // Which varieties exist and which channels are usable is this build's
  // business, not the store's: the host that applies them checks both, exactly
  // as it checks a source or a mode.
  conferenceVariety: text(MAX_TOKEN),
  conferenceChannels: text(MAX_SENTENCE, { allowEmpty: true }),
  conferenceSpeak: bool,
  rewritePrompt: text(MAX_PROMPT, { allowEmpty: true }),
  conferenceGlossary: text(MAX_PROMPT, { allowEmpty: true }),
  conferenceKeepAudio: bool,
  conferenceSpeechModel: text(MAX_TOKEN, { allowEmpty: true }),
  conferenceTextModel: text(MAX_TOKEN, { allowEmpty: true }),
};

/** Stored booleans are '1' / '0'; hosts want a real boolean or nothing. */
export function storedBool(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  return value === '1';
}

interface Row {
  [column: string]: unknown;
}

function str(row: Row, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : String(value ?? '');
}

function num(row: Row, key: string): number {
  const value = row[key];
  return typeof value === 'number' ? value : Number(value ?? 0);
}

/** True when SQLite reports a lock/permission problem rather than a bad value. */
function isBusy(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /BUSY|LOCKED|CANTOPEN|PERM/i.test(message);
}

/**
 * Open the database, or explain the failure. `node:sqlite` stays a dynamic
 * import so a runtime without it still typechecks and reaches one value.
 */
async function openDatabase(
  path: string,
): Promise<DatabaseSync | { reason: string }> {
  let Database: typeof DatabaseSync;
  try {
    ({ DatabaseSync: Database } = await import('node:sqlite'));
  } catch {
    return {
      reason:
        'this Node build has no node:sqlite; settings stay in the environment',
    };
  }
  try {
    const db = new Database(path);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec(SCHEMA);
    return db;
  } catch (err) {
    return { reason: `could not open ${path}: ${(err as Error).message}` };
  }
}

class SqliteSettings implements SettingsStore {
  readonly path: string;
  private readonly db: DatabaseSync;
  private readonly statements = new Map<
    string,
    ReturnType<DatabaseSync['prepare']>
  >();
  private tail: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(path: string, db: DatabaseSync) {
    this.path = path;
    this.db = db;
  }

  /**
   * Two hosts share this file, so writes are serialised through one queue and a
   * locked database is reported, never thrown at a live request.
   */
  private async serial<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      if (this.closed) throw new Error('settings store is closed');
      try {
        return await fn();
      } catch (err) {
        if (isBusy(err)) {
          throw new Error(
            `the settings file is busy, so this change was kept for this run only (${this.path})`,
          );
        }
        throw err;
      }
    };
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => undefined);
    return result;
  }

  private prepare(sql: string): ReturnType<DatabaseSync['prepare']> {
    const cached = this.statements.get(sql);
    if (cached) return cached;
    const statement = this.db.prepare(sql);
    this.statements.set(sql, statement);
    return statement;
  }

  async get(key: SettingsKey): Promise<string | null> {
    const row = await this.serial(() =>
      this.prepare('SELECT value FROM settings WHERE key = ?').get(key),
    );
    return row ? str(row as Row, 'value') : null;
  }

  async all(): Promise<
    Array<{ key: string; value: string; updatedAt: number }>
  > {
    const rows = await this.serial(() =>
      this.prepare(
        'SELECT key, value, updated_at FROM settings ORDER BY updated_at DESC',
      ).all(),
    );
    return (rows as Row[]).map((row) => ({
      key: str(row, 'key'),
      value: str(row, 'value'),
      updatedAt: num(row, 'updated_at'),
    }));
  }

  async load(): Promise<{ values: StoredSettings; invalid: string[] }> {
    const rows = await this.all();
    const values: StoredSettings = {};
    const invalid: string[] = [];
    for (const row of rows) {
      const key = row.key as SettingsKey;
      if (!SETTINGS_KEYS.includes(key)) continue;
      const parsed = settingsSchema[key](row.value);
      if (parsed === undefined) {
        invalid.push(key);
        continue;
      }
      values[key] = parsed;
    }
    return { values, invalid };
  }

  async set(key: SettingsKey, value: string): Promise<void> {
    await this.serial(() => {
      this.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).run(key, value, Date.now());
    });
  }

  async remove(key: SettingsKey): Promise<void> {
    await this.serial(() =>
      this.prepare('DELETE FROM settings WHERE key = ?').run(key),
    );
  }

  async clear(): Promise<void> {
    await this.serial(() => this.prepare('DELETE FROM settings').run());
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.statements.clear();
    this.db.close();
  }
}

/**
 * Open (creating if needed) the settings database.
 *
 * Returns a reason instead of throwing: a store that cannot open must cost the
 * user a warning line and an environment-default run, never the session.
 */
export async function openSettings(
  options: SettingsOptions = {},
): Promise<{ store: SettingsStore } | { failure: SettingsFailure }> {
  const path =
    options.path && options.path.trim()
      ? options.path.trim()
      : defaultSettingsPath();
  try {
    await mkdir(dirname(path), { recursive: true });
  } catch (err) {
    return {
      failure: {
        reason: `could not create ${dirname(path)}: ${(err as Error).message}`,
      },
    };
  }
  const db = await openDatabase(path);
  if ('reason' in db) return { failure: db };
  return { store: new SqliteSettings(path, db) };
}
