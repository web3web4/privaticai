/** Tiny leveled logger with timestamps and colour. No deps. */

import { paint, type AnsiName } from './terminal.js';

export type Level = 'debug' | 'info' | 'warn' | 'error';
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const levelColor: Record<Level, AnsiName> = { debug: 'cyan', info: 'green', warn: 'yellow', error: 'red' };
let threshold = order[(process.env.LOG_LEVEL as Level) ?? 'info'] ?? 20;

export function setLogLevel(l: Level) {
  threshold = order[l];
}

function stamp() {
  return new Date().toISOString().slice(11, 23);
}

function emit(level: Level, tag: string, args: unknown[]) {
  if (order[level] < threshold) return;
  const head = `${paint('grey', stamp())} ${paint(levelColor[level], tag)}`;
  console.log(head, ...args);
}

export function createLogger(ns: string) {
  return {
    debug: (...a: unknown[]) => emit('debug', `[${ns}]`, a),
    info: (...a: unknown[]) => emit('info', `[${ns}]`, a),
    warn: (...a: unknown[]) => emit('warn', `[${ns}]`, a),
    error: (...a: unknown[]) => emit('error', `[${ns}]`, a),
  };
}

export type Logger = ReturnType<typeof createLogger>;
