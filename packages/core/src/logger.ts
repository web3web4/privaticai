/**
 * Leveled logging for the library.
 *
 * The library never decides *how* logging looks: it emits structured records
 * through a pluggable sink. The default sink prints plain timestamped lines to
 * the console, which is what a server (or the Next.js app) wants; the CLI
 * installs a coloured sink that owns ANSI. Nothing here touches `process` at
 * import time, so importing the library in a framework runtime is safe.
 */

export type Level = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  debug(...a: unknown[]): void;
  info(...a: unknown[]): void;
  warn(...a: unknown[]): void;
  error(...a: unknown[]): void;
}

/** One emitted log record. Sinks decide how (or whether) to render it. */
export interface LogRecord {
  level: Level;
  /** Short namespace, e.g. `engine`, `ffmpeg`, `vision`. */
  ns: string;
  args: unknown[];
}

export type LogSink = (record: LogRecord) => void;

const order: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

let threshold = 20;
let sink: LogSink | null = null;

/** Raise or lower the library's verbosity. Affects library loggers only. */
export function setLogLevel(l: Level): void {
  const n = order[l];
  if (n !== undefined) threshold = n;
}

export function getLogLevel(): Level {
  return (
    (Object.keys(order) as Level[]).find((k) => order[k] === threshold) ??
    'info'
  );
}

/**
 * Take over where library logs go. Pass `null` to restore the plain console
 * sink. Returns the previous sink so a caller can restore it exactly.
 */
export function setLogSink(next: LogSink | null): LogSink | null {
  const prev = sink;
  sink = next;
  return prev;
}

/**
 * `HH:MM:SS.mmm` on the machine's wall clock.
 *
 * A stamp people actually read, so it is local time: the HUD, the record and
 * a phone's clock all read local, and a log line in UTC is off by hours with
 * nothing on it to say so. Hosts render their own lines with this so every
 * stamp in one run agrees.
 */
export function logTimestamp(now: Date = new Date()): string {
  const pad = (n: number, width = 2): string => String(n).padStart(width, '0');
  return (
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}` +
    `.${pad(now.getMilliseconds(), 3)}`
  );
}

function consoleSink(record: LogRecord): void {
  console.log(
    `${logTimestamp()} [${record.level}] [${record.ns}]`,
    ...record.args,
  );
}

/**
 * Values that must never reach a log sink. A host registers the user's model
 * endpoint credential here; every record is scrubbed before the sink sees it,
 * so a token cannot escape through an error message that echoes a request.
 */
const secrets = new Set<string>();

/** Register a value to scrub from every log record. Empty values are ignored. */
export function addLogSecret(value: string): void {
  if (value.length >= 4) secrets.add(value);
}

export function clearLogSecrets(): void {
  secrets.clear();
}

function scrub(value: unknown): unknown {
  if (secrets.size === 0) return value;
  if (typeof value === 'string') {
    let out = value;
    for (const secret of secrets) out = out.split(secret).join('[redacted]');
    return out;
  }
  if (value instanceof Error) {
    const copy = new Error(scrub(value.message) as string);
    copy.name = value.name;
    return copy;
  }
  return value;
}

function emit(level: Level, ns: string, args: unknown[]): void {
  if (order[level] < threshold) return;
  (sink ?? consoleSink)({
    level,
    ns,
    args: secrets.size ? args.map(scrub) : args,
  });
}

export function createLogger(ns: string): Logger {
  return {
    debug: (...a: unknown[]) => emit('debug', ns, a),
    info: (...a: unknown[]) => emit('info', ns, a),
    warn: (...a: unknown[]) => emit('warn', ns, a),
    error: (...a: unknown[]) => emit('error', ns, a),
  };
}
