/**
 * CLI log sink.
 *
 * The library emits structured `LogRecord`s and knows nothing about terminals;
 * this module is where the terminal opinion lives. Installing the sink once at
 * startup routes every library and CLI log line through the same coloured
 * renderer, so `packages/core` stays free of ANSI and of `process`.
 */

import {
  setLogSink,
  setLogLevel as setCoreLogLevel,
  type Level,
  type LogRecord,
} from '@web3web4/privatic-core';
import { paint, type AnsiName } from './terminal.js';

export type { Level, Logger } from '@web3web4/privatic-core';

const LEVELS: Level[] = ['debug', 'info', 'warn', 'error'];

const levelColor: Record<Level, AnsiName> = {
  debug: 'cyan',
  info: 'green',
  warn: 'yellow',
  error: 'red',
};

function render(record: LogRecord): void {
  const stamp = new Date().toISOString().slice(11, 23);
  const head = `${paint('grey', stamp)} ${paint(levelColor[record.level], `[${record.ns}]`)}`;
  console.log(head, ...record.args);
}

function asLevel(value: string | undefined): Level | null {
  return LEVELS.includes(value as Level) ? (value as Level) : null;
}

/**
 * Route library logs to the terminal and set verbosity.
 * Precedence: explicit `level` argument, then `LOG_LEVEL`, then `info`.
 */
export function installCliLogger(level?: string): void {
  setCoreLogLevel(asLevel(level) ?? asLevel(process.env.LOG_LEVEL) ?? 'info');
  setLogSink(render);
}
