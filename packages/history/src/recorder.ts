/**
 * SQLite-backed store of analysed frames, spoken conversation turns and
 * conference captions.
 *
 * The database is the inspection record for the whole system: the image, the
 * exact input that produced it, and the text that came back, plus one row per
 * turn of a conversation and one per caption of a session. Nothing here knows
 * about cameras, models or hosts — the caller hands in an {@link AnalysisRecord},
 * a {@link ConversationTurn} or a {@link CaptionRecord} and gets rows back.
 *
 * The three tables are kept apart on purpose. A frame row carries its image and
 * is trimmed against `maxRows`; a turn row and a caption row are text only and
 * are trimmed against `maxTurns` and `maxCaptions`, so a long conversation can
 * never evict an analysis and a lecture can never evict a conversation.
 */
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type {
  AnalysisRecord,
  CaptionOutcome,
  CaptionRecord,
  ConversationTurn,
  PipelineStep,
  SpokenLanguage,
  StepTiming,
  TurnOutcome,
  TashkeelEngine,
  VowellerOutcome,
} from '@web3web4/privatic-core/types';

/** Where the file lives and how much of it to keep. */
export interface HistoryOptions {
  /** Path of the database file. Its parent directory is created if missing. */
  path: string;
  /** Newest rows kept; older ones are deleted on write. Default 2000. */
  maxRows?: number;
  /**
   * Newest turns kept; older ones are deleted on write. Default 2000. It caps
   * `turns` only — the tables never trim each other.
   */
  maxTurns?: number;
  /**
   * Newest captions kept; older ones are deleted on write. Default 2000. It
   * caps `captions` only. A conference produces one caption per segment per
   * channel, so it grows faster than `turns` — hence its own cap.
   */
  maxCaptions?: number;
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
  steps: StepTiming[];
}

/** Filter for {@link HistoryStore.list}. */
export interface HistoryQuery {
  limit?: number;
  /** Only rows older than this id — how the list pages backwards. */
  before?: number;
  mode?: string;
  outcome?: string;
}

/** What the record file holds right now, all three tables. */
export interface HistoryStats {
  /** Frame analyses. */
  records: number;
  /** Conversation turns. */
  turns: number;
  /** Conference captions. */
  captions: number;
  /**
   * Turns by outcome. `refused` is the model answering badly — not a sentence,
   * mixed scripts, a commentary instead of a translation; `failed` is a call
   * that did not answer.
   */
  turnOutcomes: { ok: number; silent: number; refused: number; failed: number };
}

/** Filter for {@link HistoryStore.listTurns}. */
export interface TurnQuery {
  limit?: number;
  /** Rows to skip — how the list pages backwards. Not a filter, so no `total`. */
  offset?: number;
  outcome?: TurnOutcome;
  /** Only turns said at or after this time (ms since epoch). */
  sinceMs?: number;
}

/** Filter for {@link HistoryStore.listCaptions}. Shaped like {@link TurnQuery}. */
export interface CaptionQuery {
  limit?: number;
  /** Rows to skip — how the list pages backwards. Not a filter, so no `total`. */
  offset?: number;
  outcome?: CaptionOutcome;
  /** Only captions in this channel. */
  channel?: string;
  /** Only captions said at or after this time (ms since epoch). */
  sinceMs?: number;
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
  // The turn methods are the conversation record. All of them are safe on a
  // closed store — a write answers false, a read answers empty — where the frame
  // methods above throw: a conversation keeps going when its record goes away.
  // They are synchronous, because a turn is already in hand when it is recorded.
  /** Insert one turn and trim `turns` to `maxTurns`. Never touches `records`. */
  recordTurn(turn: ConversationTurn): boolean;
  /**
   * Turns newest `said_at` first (`seq` breaks a tie). `offset` pages the list,
   * so `total` ignores it and the count stays stable while the caller pages.
   */
  listTurns(query?: TurnQuery): { rows: ConversationTurn[]; total: number };
  /** Every turn, whatever its outcome. */
  countTurns(): number;
  /** What both tables hold right now. */
  stats(): HistoryStats;
  /** Delete every turn and leave the frames alone. */
  clearTurns(): { ok: boolean; error?: string; removed: number };
  // The caption methods are the conference record, with the same contract as the
  // turn methods: synchronous, and safe on a closed store.
  /** Insert one caption and trim `captions` to `maxCaptions`. */
  recordCaption(caption: CaptionRecord): boolean;
  /** Captions newest `said_at` first. `offset` pages, so `total` ignores it. */
  listCaptions(query?: CaptionQuery): { rows: CaptionRecord[]; total: number };
  /** Every caption, whatever its outcome. */
  countCaptions(): number;
  /** Delete every caption and leave the frames and the turns alone. */
  clearCaptions(): { ok: boolean; error?: string; removed: number };
  /** Delete every turn and every frame: the one operation that empties the file. */
  clearAll(): boolean;
  close(): void;
}

/** Default number of rows kept. */
export const DEFAULT_MAX_ROWS = 2000;

/**
 * Default number of turns kept.
 *
 * A second of 16 kHz speech is about 32 KB, but a turn stores only its text, so
 * 2000 of them are a few hundred kilobytes. No audio and no image lives in
 * `turns`, which is the whole reason it is a table of its own.
 */
export const DEFAULT_MAX_TURNS = 2000;

/**
 * Default number of captions kept.
 *
 * A conference produces one caption per segment per channel, so an hour of talk
 * with three channels is thousands of rows. Like `turns`, a caption row stores
 * only text: no audio and no image, which is why it can be capped this high.
 */
export const DEFAULT_MAX_CAPTIONS = 2000;

/** Rows returned by `list` when the caller does not ask for a page size. */
export const DEFAULT_LIST_LIMIT = 50;

/** `assertOpen` throws this; the turn methods return it instead. */
const CLOSED = 'history store is closed';

/** `~/.privatic/history.db` — where the record lives unless told otherwise. */
export function defaultHistoryPath(): string {
  return join(homedir(), '.privatic', 'history.db');
}

/**
 * DDL for the whole file, run on every open. Every statement is `IF NOT
 * EXISTS`, so opening a file written by an earlier build adds only what it is
 * missing.
 *
 * `user_version` is the revision the file is on: 1 is the frame table, 2 adds
 * the conversation turns, 3 adds the session captions, 4 adds two columns to
 * them, 5 adds the step times to all three, and the audio length and ready time
 * to turns and captions. `addMissingColumns` puts the later columns into an
 * older file.
 */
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
  display       BLOB,
  steps         TEXT
);
CREATE INDEX IF NOT EXISTS records_captured_at ON records (captured_at DESC);
CREATE INDEX IF NOT EXISTS records_mode ON records (mode);
CREATE INDEX IF NOT EXISTS records_outcome ON records (outcome);
CREATE TABLE IF NOT EXISTS turns (
  seq              INTEGER PRIMARY KEY,
  said_at          INTEGER NOT NULL,
  speaker          TEXT    NOT NULL,
  text             TEXT    NOT NULL DEFAULT '',
  translation      TEXT,
  heard            TEXT    NOT NULL,
  answer           TEXT    NOT NULL,
  latency_ms       INTEGER NOT NULL DEFAULT 0,
  transcribe_model TEXT    NOT NULL DEFAULT '',
  translate_model  TEXT    NOT NULL DEFAULT '',
  speak            INTEGER NOT NULL DEFAULT 1,
  outcome          TEXT    NOT NULL,
  via              TEXT    NOT NULL DEFAULT 'voice',
  steps            TEXT,
  audio_ms         INTEGER,
  ready_at         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_turns_time ON turns (said_at DESC);
CREATE TABLE IF NOT EXISTS captions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  seq              INTEGER NOT NULL,
  said_at          INTEGER NOT NULL,
  segment          INTEGER NOT NULL,
  channel          TEXT    NOT NULL,
  variety          TEXT    NOT NULL,
  room_variety     TEXT    NOT NULL,
  source           TEXT    NOT NULL,
  text             TEXT    NOT NULL,
  rewritten        INTEGER NOT NULL DEFAULT 0,
  outcome          TEXT    NOT NULL,
  rule             TEXT,
  latency_ms       INTEGER NOT NULL DEFAULT 0,
  transcribe_model TEXT    NOT NULL DEFAULT '',
  translate_model  TEXT    NOT NULL DEFAULT '',
  untranslated     TEXT,
  warning          TEXT,
  steps            TEXT,
  audio_ms         INTEGER,
  ready_at         INTEGER,
  shared_steps     TEXT,
  standard_rule    TEXT
);
CREATE INDEX IF NOT EXISTS idx_captions_time ON captions (said_at DESC);
CREATE INDEX IF NOT EXISTS idx_captions_channel ON captions (channel);
PRAGMA user_version = 5;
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
async function openDatabase(
  path: string,
): Promise<SqliteDatabase | HistoryFailure> {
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
    addMissingColumns(db);
    return db;
  } catch (err) {
    return { reason: `could not open ${(err as Error).message}` };
  }
}

/** Columns a table made by an earlier revision lacks. All are nullable. */
const LATER_COLUMNS = {
  records: ['steps TEXT'],
  turns: ['steps TEXT', 'audio_ms INTEGER', 'ready_at INTEGER'],
  captions: [
    'untranslated TEXT',
    'warning TEXT',
    'steps TEXT',
    'audio_ms INTEGER',
    'ready_at INTEGER',
    'shared_steps TEXT',
    'standard_rule TEXT',
  ],
};

function addMissingColumns(db: SqliteDatabase): void {
  for (const [table, columns] of Object.entries(LATER_COLUMNS)) {
    const held = new Set(
      db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((row) => row.name),
    );
    for (const column of columns) {
      if (!held.has(column.split(' ')[0]))
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
    }
  }
}

/** Every step name, checked against the type so a new one cannot be forgotten. */
const PIPELINE_STEPS: Record<PipelineStep, true> = {
  'end-of-speech': true,
  upload: true,
  decode: true,
  queue: true,
  look: true,
  repair: true,
  hear: true,
  language: true,
  rewrite: true,
  answer: true,
  vowelling: true,
  'speech-start': true,
};

const VOWELLERS: Record<TashkeelEngine, true> = {
  ichkil: true,
  catt: true,
  kuwain: true,
  llm: true,
};

const VOWELLER_OUTCOMES: Record<VowellerOutcome, true> = {
  contributed: true,
  'not-installed': true,
  loading: true,
  'load-failed': true,
  'not-ready': true,
  'too-long': true,
  'timed-out': true,
  busy: true,
  rejected: true,
  'request-failed': true,
};

function isVowellerAttempt(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'engine' in value &&
    typeof value.engine === 'string' &&
    Object.hasOwn(VOWELLERS, value.engine) &&
    'outcome' in value &&
    typeof value.outcome === 'string' &&
    Object.hasOwn(VOWELLER_OUTCOMES, value.outcome)
  );
}

function isStepTiming(value: unknown): value is StepTiming {
  return (
    typeof value === 'object' &&
    value !== null &&
    'step' in value &&
    typeof value.step === 'string' &&
    Object.hasOwn(PIPELINE_STEPS, value.step) &&
    'ms' in value &&
    typeof value.ms === 'number' &&
    (!('loadMs' in value) || typeof value.loadMs === 'number') &&
    (!('model' in value) || typeof value.model === 'string') &&
    (!('vowellers' in value) ||
      (Array.isArray(value.vowellers) &&
        value.vowellers.every(isVowellerAttempt)))
  );
}

/** A row without step times, or with a value that is not a list of them, has none. */
function steps(row: Record<string, unknown>, key = 'steps'): StepTiming[] {
  const v = row[key];
  if (typeof v !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(v);
    return Array.isArray(parsed) ? parsed.filter(isStepTiming) : [];
  } catch {
    return [];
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

/** A column that is `string | null`, where `str` would flatten null to ''. */
function textOrNull(row: Record<string, unknown>, key: string): string | null {
  const v = row[key];
  return typeof v === 'string' ? v : null;
}

/** The audio length and ready time, absent where the row has none. */
function audioAndReady(row: Record<string, unknown>): {
  audioMs?: number;
  readyAt?: number;
} {
  return {
    ...(row['audio_ms'] == null ? {} : { audioMs: num(row, 'audio_ms') }),
    ...(row['ready_at'] == null ? {} : { readyAt: num(row, 'ready_at') }),
  };
}

const LIST_COLUMNS = `id, captured_at, spoken_at, source, mode, question, model, language,
  outcome, text, error, latency_ms, image IS NOT NULL AS has_image,
  display IS NOT NULL AS has_display`;

/**
 * Shared WHERE builder for `list` and `total`. `before` is a paging cursor, so
 * only `list` asks for it; a total that moved while you paged would be useless.
 */
function filters(
  query: HistoryQuery,
  withBefore: boolean,
): { sql: string; params: SqliteValue[] } {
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

const TURN_COLUMNS = `seq, said_at, speaker, text, translation, heard, answer, latency_ms,
  transcribe_model, translate_model, speak, outcome, via, steps, audio_ms, ready_at`;

const CAPTION_COLUMNS = `seq, said_at, segment, channel, variety, room_variety, source, text,
  rewritten, outcome, rule, latency_ms, transcribe_model, translate_model, untranslated, warning,
  steps, shared_steps, standard_rule, audio_ms, ready_at`;

/**
 * Shared WHERE builder for the rows and the total of `listCaptions`. `limit` and
 * `offset` page the list and are not filters, so the total they do not see
 * stays the same from one page to the next.
 */
function captionFilters(query: CaptionQuery): {
  sql: string;
  params: SqliteValue[];
} {
  const where: string[] = [];
  const params: SqliteValue[] = [];
  if (query.outcome) {
    where.push('outcome = ?');
    params.push(query.outcome);
  }
  if (query.channel) {
    where.push('channel = ?');
    params.push(query.channel);
  }
  // An explicit `undefined` check, not truthiness: `sinceMs: 0` is a filter.
  if (query.sinceMs !== undefined) {
    where.push('said_at >= ?');
    params.push(query.sinceMs);
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

/**
 * `outcome` is a union in `types.ts` and plain text in SQLite. It is cast, not
 * checked: `recordCaption` is the only writer and it types it.
 */
function toCaption(row: Record<string, unknown>): CaptionRecord {
  const rule = textOrNull(row, 'rule');
  const standardRule = textOrNull(row, 'standard_rule');
  const untranslated = textOrNull(row, 'untranslated');
  const warning = textOrNull(row, 'warning');
  return {
    seq: num(row, 'seq'),
    segment: num(row, 'segment'),
    saidAt: num(row, 'said_at'),
    channel: str(row, 'channel'),
    variety: str(row, 'variety'),
    roomVariety: str(row, 'room_variety'),
    source: str(row, 'source'),
    text: str(row, 'text'),
    rewritten: num(row, 'rewritten') !== 0,
    outcome: str(row, 'outcome') as CaptionOutcome,
    ...(rule === null ? {} : { rule }),
    ...(untranslated === null ? {} : { untranslated }),
    ...(warning === null ? {} : { warning }),
    latencyMs: num(row, 'latency_ms'),
    steps: steps(row),
    sharedSteps: steps(row, 'shared_steps'),
    ...(standardRule === null ? {} : { standardRule }),
    ...audioAndReady(row),
    transcribeModel: str(row, 'transcribe_model'),
    translateModel: str(row, 'translate_model'),
  };
}

/**
 * Shared WHERE builder for the rows and the total of `listTurns`. `limit` and
 * `offset` page the list and are not filters, so the total they do not see
 * stays the same from one page to the next.
 */
function turnFilters(query: TurnQuery): { sql: string; params: SqliteValue[] } {
  const where: string[] = [];
  const params: SqliteValue[] = [];
  if (query.outcome) {
    where.push('outcome = ?');
    params.push(query.outcome);
  }
  // An explicit `undefined` check, not truthiness: `sinceMs: 0` is a filter.
  if (query.sinceMs !== undefined) {
    where.push('said_at >= ?');
    params.push(query.sinceMs);
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

/**
 * `heard`, `answer` and `outcome` are a union in `types.ts` and plain text in
 * SQLite. They are cast, not checked: `recordTurn` is the only writer and it
 * types all three.
 */
function toTurn(row: Record<string, unknown>): ConversationTurn {
  return {
    seq: num(row, 'seq'),
    saidAt: num(row, 'said_at'),
    speaker: str(row, 'speaker'),
    text: str(row, 'text'),
    translation: textOrNull(row, 'translation'),
    heard: str(row, 'heard') as SpokenLanguage,
    answer: str(row, 'answer') as SpokenLanguage,
    latencyMs: num(row, 'latency_ms'),
    steps: steps(row),
    ...audioAndReady(row),
    transcribeModel: str(row, 'transcribe_model'),
    translateModel: str(row, 'translate_model'),
    speak: num(row, 'speak') !== 0,
    outcome: str(row, 'outcome') as TurnOutcome,
    via: str(row, 'via') === 'text' ? 'text' : 'voice',
  };
}

/** All three tables in one read; an empty table counts as zero. */
const STATS_SQL = `
  SELECT
    (SELECT COUNT(*) FROM records) AS records,
    (SELECT COUNT(*) FROM captions) AS captions,
    COUNT(*) AS turns,
    SUM(outcome = 'ok') AS ok,
    SUM(outcome = 'silent') AS silent,
    SUM(outcome IN ('none', 'language-mismatch', 'too-much')) AS refused,
    SUM(outcome IN ('timeout', 'error')) AS failed
  FROM turns
`;

class SqliteHistory implements HistoryStore {
  readonly path: string;
  private readonly maxRows: number;
  private readonly maxTurns: number;
  private readonly maxCaptions: number;
  private readonly encodeDisplay?: (jpeg: Buffer) => Promise<Buffer | null>;
  private readonly db: SqliteDatabase;
  private closed = false;
  /** Serialises writes so a trim can never interleave with another insert. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    path: string,
    maxRows: number,
    maxTurns: number,
    maxCaptions: number,
    encodeDisplay: ((jpeg: Buffer) => Promise<Buffer | null>) | undefined,
    db: SqliteDatabase,
  ) {
    this.path = path;
    this.maxRows = maxRows;
    this.maxTurns = maxTurns;
    this.maxCaptions = maxCaptions;
    this.encodeDisplay = encodeDisplay;
    this.db = db;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error(CLOSED);
  }

  /** Runs `fn` after every earlier write, and never breaks the chain on failure. */
  private serial<T>(fn: () => T): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * One synchronous write in one transaction. `IMMEDIATE` takes the write lock
   * up front because both hosts open the same file, and a row and the trim that
   * follows it have to land together. A failure is rolled back and answered with
   * false: the record is an opt-in extra, so a broken write must never stop the
   * run it is recording.
   */
  private transact(write: () => void): boolean {
    if (this.closed) return false;
    try {
      this.db.exec('BEGIN IMMEDIATE');
      write();
      this.db.exec('COMMIT');
      return true;
    } catch {
      // The rollback matters more than the error: an open transaction would lock
      // the file against every write that comes after it.
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Already unwound.
      }
      return false;
    }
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
             system_prompt, prompt, outcome, text, error, latency_ms, image, display, steps)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          JSON.stringify(record.steps),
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
        .prepare(
          `SELECT ${LIST_COLUMNS}, system_prompt, prompt, steps FROM records WHERE id = ?`,
        )
        .get(id),
    );
    if (!row) return null;
    return {
      ...toEntry(row),
      system: str(row, 'system_prompt'),
      prompt: str(row, 'prompt'),
      steps: steps(row),
    };
  }

  async image(id: number): Promise<{ body: Buffer; mime: string } | null> {
    this.assertOpen();
    const row = await this.serial(() =>
      this.db
        .prepare('SELECT image, display FROM records WHERE id = ?')
        .get(id),
    );
    if (!row) return null;
    const display = blob(row, 'display');
    if (display) return { body: display, mime: 'image/webp' };
    const image = blob(row, 'image');
    return image ? { body: image, mime: 'image/jpeg' } : null;
  }

  async count(): Promise<number> {
    this.assertOpen();
    const row = await this.serial(() =>
      this.db.prepare('SELECT COUNT(*) AS n FROM records').get(),
    );
    return row ? num(row, 'n') : 0;
  }

  async total(query: HistoryQuery = {}): Promise<number> {
    this.assertOpen();
    const filter = filters(query, false);
    const row = await this.serial(() =>
      this.db
        .prepare(`SELECT COUNT(*) AS n FROM records ${filter.sql}`)
        .get(...filter.params),
    );
    return row ? num(row, 'n') : 0;
  }

  async clear(): Promise<void> {
    this.assertOpen();
    await this.serial(() => this.db.exec('DELETE FROM records'));
  }

  recordTurn(turn: ConversationTurn): boolean {
    return this.transact(() => {
      this.db
        .prepare(
          `INSERT INTO turns (seq, said_at, speaker, text, translation, heard, answer, latency_ms,
             transcribe_model, translate_model, speak, outcome, via, steps, audio_ms, ready_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          turn.seq,
          turn.saidAt,
          turn.speaker,
          turn.text,
          turn.translation,
          turn.heard,
          turn.answer,
          turn.latencyMs,
          turn.transcribeModel,
          turn.translateModel,
          turn.speak ? 1 : 0,
          turn.outcome,
          turn.via,
          JSON.stringify(turn.steps),
          turn.audioMs ?? null,
          turn.readyAt ?? null,
        );
      // Trimmed here, on every insert, and never once per session: a host can
      // lose its timer or die mid-conversation, and a cap only a running timer
      // enforces is not a cap. `records` is a separate table and is left alone,
      // because a long conversation must not evict frame analyses along with the
      // images they hold.
      this.db
        .prepare(
          `DELETE FROM turns WHERE seq NOT IN
             (SELECT seq FROM turns ORDER BY said_at DESC, seq DESC LIMIT ?)`,
        )
        .run(this.maxTurns);
    });
  }

  listTurns(query: TurnQuery = {}): {
    rows: ConversationTurn[];
    total: number;
  } {
    if (this.closed) return { rows: [], total: 0 };
    const filter = turnFilters(query);
    const limit = Math.max(1, Math.min(500, query.limit ?? DEFAULT_LIST_LIMIT));
    const offset = Math.max(0, query.offset ?? 0);
    const rows = this.db
      .prepare(
        `SELECT ${TURN_COLUMNS} FROM turns
           ${filter.sql}
           ORDER BY said_at DESC, seq DESC LIMIT ? OFFSET ?`,
      )
      .all(...filter.params, limit, offset)
      .map(toTurn);
    const total = this.db
      .prepare(`SELECT COUNT(*) AS n FROM turns ${filter.sql}`)
      .get(...filter.params);
    return { rows, total: total ? num(total, 'n') : 0 };
  }

  countTurns(): number {
    if (this.closed) return 0;
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM turns').get();
    return row ? num(row, 'n') : 0;
  }

  recordCaption(caption: CaptionRecord): boolean {
    return this.transact(() => {
      this.db
        .prepare(
          `INSERT INTO captions (seq, said_at, segment, channel, variety, room_variety, source, text,
             rewritten, outcome, rule, latency_ms, transcribe_model, translate_model,
             untranslated, warning, steps, shared_steps, standard_rule, audio_ms, ready_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          caption.seq,
          caption.saidAt,
          caption.segment,
          caption.channel,
          caption.variety,
          caption.roomVariety,
          caption.source,
          caption.text,
          caption.rewritten ? 1 : 0,
          caption.outcome,
          caption.rule ?? null,
          caption.latencyMs,
          caption.transcribeModel,
          caption.translateModel,
          caption.untranslated ?? null,
          caption.warning ?? null,
          JSON.stringify(caption.steps),
          JSON.stringify(caption.sharedSteps),
          caption.standardRule ?? null,
          caption.audioMs ?? null,
          caption.readyAt ?? null,
        );
      this.db
        .prepare(
          `DELETE FROM captions WHERE id NOT IN
             (SELECT id FROM captions ORDER BY said_at DESC, id DESC LIMIT ?)`,
        )
        .run(this.maxCaptions);
    });
  }

  listCaptions(query: CaptionQuery = {}): {
    rows: CaptionRecord[];
    total: number;
  } {
    if (this.closed) return { rows: [], total: 0 };
    const filter = captionFilters(query);
    const limit = Math.max(1, Math.min(500, query.limit ?? DEFAULT_LIST_LIMIT));
    const offset = Math.max(0, query.offset ?? 0);
    const rows = this.db
      .prepare(
        `SELECT ${CAPTION_COLUMNS} FROM captions
           ${filter.sql}
           ORDER BY said_at DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...filter.params, limit, offset)
      .map(toCaption);
    const total = this.db
      .prepare(`SELECT COUNT(*) AS n FROM captions ${filter.sql}`)
      .get(...filter.params);
    return { rows, total: total ? num(total, 'n') : 0 };
  }

  countCaptions(): number {
    if (this.closed) return 0;
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM captions').get();
    return row ? num(row, 'n') : 0;
  }

  clearCaptions(): { ok: boolean; error?: string; removed: number } {
    if (this.closed) return { ok: false, error: CLOSED, removed: 0 };
    try {
      const kept = this.db.prepare('SELECT COUNT(*) AS n FROM captions').get();
      this.db.exec('DELETE FROM captions');
      return { ok: true, removed: kept ? num(kept, 'n') : 0 };
    } catch (err) {
      return { ok: false, error: (err as Error).message, removed: 0 };
    }
  }

  stats(): HistoryStats {
    if (this.closed) {
      return {
        records: 0,
        turns: 0,
        captions: 0,
        turnOutcomes: { ok: 0, silent: 0, refused: 0, failed: 0 },
      };
    }
    const row = this.db.prepare(STATS_SQL).get() ?? {};
    return {
      records: num(row, 'records'),
      turns: num(row, 'turns'),
      captions: num(row, 'captions'),
      turnOutcomes: {
        ok: num(row, 'ok'),
        silent: num(row, 'silent'),
        refused: num(row, 'refused'),
        failed: num(row, 'failed'),
      },
    };
  }

  clearTurns(): { ok: boolean; error?: string; removed: number } {
    if (this.closed) return { ok: false, error: CLOSED, removed: 0 };
    try {
      const kept = this.db.prepare('SELECT COUNT(*) AS n FROM turns').get();
      this.db.exec('DELETE FROM turns');
      return { ok: true, removed: kept ? num(kept, 'n') : 0 };
    } catch (err) {
      return { ok: false, error: (err as Error).message, removed: 0 };
    }
  }

  /**
   * The synchronous wipe, so a host that records frames asynchronously has to
   * flush those writes first: a write still in flight would land after the file
   * is empty and leave one row behind.
   */
  clearAll(): boolean {
    return this.transact(() => {
      this.db.exec('DELETE FROM records');
      this.db.exec('DELETE FROM turns');
      this.db.exec('DELETE FROM captions');
    });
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
    return {
      failure: { reason: `could not create ${dir}: ${(err as Error).message}` },
    };
  }
  const db = await openDatabase(options.path);
  if ('reason' in db) return { failure: db };
  return {
    store: new SqliteHistory(
      options.path,
      Math.max(1, options.maxRows ?? DEFAULT_MAX_ROWS),
      Math.max(1, options.maxTurns ?? DEFAULT_MAX_TURNS),
      Math.max(1, options.maxCaptions ?? DEFAULT_MAX_CAPTIONS),
      options.encodeDisplay,
      db,
    ),
  };
}
