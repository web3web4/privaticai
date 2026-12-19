/**
 * The log sink is the one place a value can leave the process by accident, so
 * secret scrubbing belongs here rather than in each caller that remembers it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addLogSecret,
  clearLogSecrets,
  createLogger,
  logTimestamp,
  setLogSink,
  type LogRecord,
  type LogSink,
} from '../src/logger.js';

let records: LogRecord[];
let previousSink: LogSink | null;

beforeEach(() => {
  records = [];
  previousSink = setLogSink((r) => records.push(r));
});

afterEach(() => {
  setLogSink(previousSink);
  clearLogSecrets();
});

describe('log secrets', () => {
  it('scrubs a registered value out of a logged string', () => {
    addLogSecret('sk-against-my-lan-9f2');
    createLogger('vision').warn(
      'proxy rejected sk-against-my-lan-9f2 for /api/tags',
    );
    expect(records[0]?.args).toEqual([
      'proxy rejected [redacted] for /api/tags',
    ]);
  });

  it('scrubs the value wherever it appears, including inside an Error', () => {
    addLogSecret('tok3n-value');
    createLogger('vision').error(new Error('401 Unauthorized: tok3n-value'));
    const thrown = records[0]?.args[0];
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('401 Unauthorized: [redacted]');
  });

  it('leaves records alone when nothing is registered', () => {
    createLogger('engine').info('interval -> 3s');
    expect(records[0]?.args).toEqual(['interval -> 3s']);
  });

  it('ignores values too short to be a credential', () => {
    addLogSecret('ab');
    createLogger('engine').info('ab cd ab');
    expect(records[0]?.args).toEqual(['ab cd ab']);
  });

  it('stops scrubbing once the secret is cleared', () => {
    addLogSecret('one-time-token');
    clearLogSecrets();
    createLogger('vision').warn('one-time-token');
    expect(records[0]?.args).toEqual(['one-time-token']);
  });
});

/**
 * The stamp is what a person compares with the clock on the wall, so it is
 * local time. These set `TZ` instead of assuming the machine's zone.
 */
describe('log timestamp', () => {
  const originalZone = process.env.TZ;

  afterEach(() => {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  it('is HH:MM:SS.mmm with zero padding', () => {
    process.env.TZ = 'UTC';
    expect(logTimestamp(new Date(2026, 5, 1, 7, 5, 3, 42))).toBe(
      '07:05:03.042',
    );
    expect(logTimestamp(new Date(2026, 5, 1, 23, 59, 59, 999))).toBe(
      '23:59:59.999',
    );
  });

  it('follows the process time zone', () => {
    // One instant, two zones: the wall clock differs, the stamp must too.
    const instant = new Date('2026-06-01T00:00:00.500Z');
    process.env.TZ = 'UTC';
    const utc = logTimestamp(instant);
    process.env.TZ = 'Asia/Riyadh';
    expect(logTimestamp(instant)).toBe('03:00:00.500');
    process.env.TZ = 'America/Los_Angeles';
    expect(logTimestamp(instant)).toBe('17:00:00.500');
    expect(utc).toBe('00:00:00.500');
  });

  it('stamps the current time when given no date', () => {
    process.env.TZ = 'UTC';
    expect(logTimestamp()).toMatch(/^\d{2}:\d{2}:\d{2}\.\d{3}$/);
  });
});
