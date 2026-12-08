/**
 * SQLite-backed store of analysed frames.
 *
 * The database is the inspection record for the whole system: the image, the
 * exact input that produced it, and the text that came back. Nothing here
 * knows about cameras, models or hosts — the caller hands in an
 * {@link AnalysisRecord} and gets rows back.
 */
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AnalysisRecord } from '@web3web4/privatic-core/types';

/** Where the file lives and how much of it to keep. */
export interface HistoryOptions {
  /** Path of the database file. Its parent directory is created if missing. */
  path: string;
  /** Newest rows kept; older ones are deleted on write. Default 2000. */
  maxRows?: number;
  /**
   * Turn the original bytes into a small image for display. Injected by the
   * host (core's `encodeWebp`) so this package needs no image library; omit
   * it and rows store the original only.
   */
  encodeDisplay?: (jpeg: Buffer) => Promise<Buffer | null>;
}

/** One stored analysis without the image bytes. */
export interface HistoryEntry {
  id: number;
  capturedAt: number;
  spokenAt: number;
  source: string;
  mode: string;
  question: string;
  model: string;
  language: string;
  outcome: string;
  text: string;
  error: string;
  latencyMs: number;
  /** True when a display image is stored for this row. */
  hasDisplay: boolean;
  /** True when the original frame is stored for this row. */
  hasImage: boolean;
}

/** One stored analysis with everything, for the detail view. */
export interface HistoryDetail extends HistoryEntry {
  system: string;
  prompt: string;
}

/** Filter for {@link HistoryStore.list}. */
export interface HistoryQuery {
  limit?: number;
  /** Only rows older than this id — how the list pages backwards. */
  before?: number;
  mode?: string;
  outcome?: string;
}

/** Why a store could not be opened, in terms a host can print. */
export interface HistoryFailure {
  reason: string;
}

export interface HistoryStore {
  readonly path: string;
  /** Insert one record and trim to `maxRows`. Rejects only on a real write failure. */
  record(record: AnalysisRecord): Promise<void>;
  /** Newest first. Metadata only — no image bytes. */
  list(query?: HistoryQuery): Promise<HistoryEntry[]>;
  /** Full row including prompts, or null for an unknown id. */
  get(id: number): Promise<HistoryDetail | null>;
  /** Stored image for a row: the display copy when present, else the original. */
  image(id: number): Promise<{ body: Buffer; mime: string } | null>;
  /**
   * Rows matching `mode`/`outcome`. `before` is a paging cursor, not a filter,
   * so it is ignored: the count answers "how many match" and stays stable
   * while the list pages backwards.
   */
  total(query?: HistoryQuery): Promise<number>;
  /** Every row, whatever it holds. */
  count(): Promise<number>;
  /** Delete every row. The file itself stays; removing it is the user's choice. */
  clear(): Promise<void>;
  close(): void;
}

/** Default number of rows kept. */
export const DEFAULT_MAX_ROWS = 2000;

/** Rows returned by `list` when the caller does not ask for a page size. */
export const DEFAULT_LIST_LIMIT = 50;

/** `~/.privatic/history.db` — where the record lives unless told otherwise. */
export function defaultHistoryPath(): string {
  return join(homedir(), '.privatic', 'history.db');
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  captured_at   INTEGER NOT NULL,
  spoken_at     INTEGER NOT NULL,
  source        TEXT    NOT NULL,
  mode          TEXT    NOT NULL,
  question      TEXT    NOT NULL,
  model         TEXT    NOT NULL,
  language      TEXT    NOT NULL,
  system_prompt TEXT    NOT NULL,
  prompt        TEXT    NOT NULL,
  outcome       TEXT    NOT NULL,
  text          TEXT    NOT NULL,
  error         TEXT    NOT NULL,
  latency_ms    INTEGER NOT NULL,
  image         BLOB,
  display       BLOB
);
CREATE INDEX IF NOT EXISTS records_captured_at ON records (captured_at DESC);
CREATE INDEX IF NOT EXISTS records_mode ON records (mode);
CREATE INDEX IF NOT EXISTS records_outcome ON records (outcome);
`;

/**
 * Minimal view of the parts of `node:sqlite` we use. Declared locally so the
 * package compiles on a `@types/node` without the module and so a runtime
 * without it is a value we can test for, not a type error.
 */
interface SqliteStatement {
  run(...params: SqliteValue[]): unknown;
  get(...params: SqliteValue[]): Record<string, unknown> | undefined;
  all(...params: SqliteValue[]): Record<string, unknown>[];
}
interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}
type SqliteValue = string | number | bigint | null | Uint8Array;

/** Dynamic so a Node without `node:sqlite` fails here and nowhere else. */
async function openDatabase(path: string): Promise<SqliteDatabase | HistoryFailure> {
  let mod: { DatabaseSync: new (path: string) => SqliteDatabase };
  try {
    mod = (await import('node:sqlite')) as unknown as typeof mod;
  } catch {
    return { reason: 'node:sqlite is unavailable on this Node build' };
  }
  try {
    const db = new mod.DatabaseSync(path);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec(SCHEMA);
    return db;
  } catch (err) {
    return { reason: `could not open ${(err as Error).message}` };
  }
}

function num(row: Record<string, unknown>, key: string): number {
  const v = row[key];
  return typeof v === 'bigint' ? Number(v) : typeof v === 'number' ? v : 0;
}

function str(row: Record<string, unknown>, key: string): string {
  const v = row[key];
  return typeof v === 'string' ? v : '';
}

function blob(row: Record<string, unknown>, key: string): Buffer | null {
  const v = row[key];
  if (v == null) return null;
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof Uint8Array) return Buffer.from(v);
  return null;
}

const LIST_COLUMNS = `id, captured_at, spoken_at, source, mode, question, model, language,
  outcome, text, error, latency_ms, image IS NOT NULL AS has_image,
  display IS NOT NULL AS has_display`;

/**
 * Shared WHERE builder for `list` and `total`. `before` is a paging cursor, so
 * only `list` asks for it; a total that moved while you paged would be useless.
 */
function filters(query: HistoryQuery, withBefore: boolean): { sql: string; params: SqliteValue[] } {
  const where: string[] = [];
  const params: SqliteValue[] = [];
  if (withBefore && query.before && query.before > 0) {
    where.push('id < ?');
    params.push(query.before);
  }
  if (query.mode) {
    where.push('mode = ?');
    params.push(query.mode);
  }
  if (query.outcome) {
    where.push('outcome = ?');
    params.push(query.outcome);
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

function toEntry(row: Record<string, unknown>): HistoryEntry {
  return {
    id: num(row, 'id'),
    capturedAt: num(row, 'captured_at'),
    spokenAt: num(row, 'spoken_at'),
    source: str(row, 'source'),
    mode: str(row, 'mode'),
    question: str(row, 'question'),
    model: str(row, 'model'),
    language: str(row, 'language'),
    outcome: str(row, 'outcome'),
    text: str(row, 'text'),
    error: str(row, 'error'),
    latencyMs: num(row, 'latency_ms'),
    hasDisplay: num(row, 'has_display') !== 0,
    hasImage: num(row, 'has_image') !== 0,
  };
}

class SqliteHistory implements HistoryStore {
  readonly path: string;
  private readonly maxRows: number;
  private readonly encodeDisplay?: (jpeg: Buffer) => Promise<Buffer | null>;
  private readonly db: SqliteDatabase;
  private closed = false;
  /** Serialises writes so a trim can never interleave with another insert. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    path: string,
    maxRows: number,
    encodeDisplay: ((jpeg: Buffer) => Promise<Buffer | null>) | undefined,
    db: SqliteDatabase,
  ) {
    this.path = path;
    this.maxRows = maxRows;
    this.encodeDisplay = encodeDisplay;
    this.db = db;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('history store is closed');
  }

  /** Runs `fn` after every earlier write, and never breaks the chain on failure. */
  private serial<T>(fn: () => T): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async record(record: AnalysisRecord): Promise<void> {
    this.assertOpen();
    // Encoding is async and must happen outside the transaction, which sqlite
    // cannot pause for.
    let display: Uint8Array | null = null;
    if (this.encodeDisplay) {
      try {
        const encoded = await this.encodeDisplay(record.image);
        display = encoded ? new Uint8Array(encoded) : null;
      } catch {
        display = null;
      }
    }
    const image = new Uint8Array(record.image);
    await this.serial(() => {
      // A record emitted just before shutdown is dropped rather than thrown:
      // close() is synchronous and cannot drain, and losing one row at exit is
      // not worth an error message in the terminal.
      if (this.closed) return;
      this.db
        .prepare(
          `INSERT INTO records (captured_at, spoken_at, source, mode, question, model, language,
             system_prompt, prompt, outcome, text, error, latency_ms, image, display)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          record.capturedAt,
          record.spokenAt,
          record.source,
          record.mode,
          record.question,
          record.model,
          record.language,
          record.system,
          record.prompt,
          record.outcome,
          record.text,
          record.error,
          record.latencyMs,
          image,
          display,
        );
      this.db
        .prepare(
          `DELETE FROM records WHERE id NOT IN
             (SELECT id FROM records ORDER BY id DESC LIMIT ?)`,
        )
        .run(this.maxRows);
    });
  }

  async list(query: HistoryQuery = {}): Promise<HistoryEntry[]> {
    this.assertOpen();
    const filter = filters(query, true);
    const limit = Math.max(1, Math.min(500, query.limit ?? DEFAULT_LIST_LIMIT));
    const params = [...filter.params, limit];
    const rows = this.serial(() =>
      this.db
        .prepare(
          `SELECT ${LIST_COLUMNS} FROM records
             ${filter.sql}
             ORDER BY id DESC LIMIT ?`,
        )
        .all(...params),
    );
    return (await rows).map(toEntry);
  }

  async get(id: number): Promise<HistoryDetail | null> {
    this.assertOpen();
    const row = await this.serial(() =>
      this.db
        .prepare(`SELECT ${LIST_COLUMNS}, system_prompt, prompt FROM records WHERE id = ?`)
        .get(id),
    );
    if (!row) return null;
    return { ...toEntry(row), system: str(row, 'system_prompt'), prompt: str(row, 'prompt') };
  }

  async image(id: number): Promise<{ body: Buffer; mime: string } | null> {
    this.assertOpen();
    const row = await this.serial(() =>
      this.db.prepare('SELECT image, display FROM records WHERE id = ?').get(id),
    );
    if (!row) return null;
    const display = blob(row, 'display');
    if (display) return { body: display, mime: 'image/webp' };
    const image = blob(row, 'image');
    return image ? { body: image, mime: 'image/jpeg' } : null;
  }

  async count(): Promise<number> {
    this.assertOpen();
    const row = await this.serial(() => this.db.prepare('SELECT COUNT(*) AS n FROM records').get());
    return row ? num(row, 'n') : 0;
  }

  async total(query: HistoryQuery = {}): Promise<number> {
    this.assertOpen();
    const filter = filters(query, false);
    const row = await this.serial(() =>
      this.db.prepare(`SELECT COUNT(*) AS n FROM records ${filter.sql}`).get(...filter.params),
    );
    return row ? num(row, 'n') : 0;
  }

  async clear(): Promise<void> {
    this.assertOpen();
    await this.serial(() => this.db.exec('DELETE FROM records'));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}

/**
 * Open (creating if needed) the history database.
 *
 * Returns null plus a reason instead of throwing: recording is an opt-in
 * extra, and a Node build without `node:sqlite` or an unwritable path should
 * cost the user a warning, not the run.
 */
export async function openHistory(
  options: HistoryOptions,
): Promise<{ store: HistoryStore } | { failure: HistoryFailure }> {
  const dir = dirname(options.path);
  try {
    await mkdir(dir, { recursive: true });
  } catch (err) {
    return { failure: { reason: `could not create ${dir}: ${(err as Error).message}` } };
  }
  const db = await openDatabase(options.path);
  if ('reason' in db) return { failure: db };
  return {
    store: new SqliteHistory(
      options.path,
      Math.max(1, options.maxRows ?? DEFAULT_MAX_ROWS),
      options.encodeDisplay,
      db,
    ),
  };
}
