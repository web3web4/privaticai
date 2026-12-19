/**
 * Wiring between the CLI and the SQLite record of analysed frames.
 *
 * Recording is opt-in: the database keeps camera images, so nothing is stored
 * until `--record` (or `--history-db`) is passed. A store that cannot be
 * opened is a warning, never a failed run — the assistive loop matters more
 * than the inspection record.
 */
import { encodeWebp } from '@web3web4/privatic-core';
import {
  defaultHistoryPath,
  openHistory,
  type HistoryEntry,
  type HistoryStore,
} from '@web3web4/privatic-history';
import type { Config } from './config.js';

/** Display copy width in pixels; the original frame is stored untouched too. */
const DISPLAY_WIDTH = 960;
const DISPLAY_QUALITY = 70;

export type HistoryOpen =
  { ok: true; store: HistoryStore } | { ok: false; reason: string };

/** Where the record lives for this run. */
export function historyPath(cfg: Config): string {
  return cfg.historyDb || defaultHistoryPath();
}

/** Open the record file, or explain why it stayed closed. */
export async function openHistoryStore(cfg: Config): Promise<HistoryOpen> {
  const opened = await openHistory({
    path: historyPath(cfg),
    maxRows: cfg.historyLimit,
    encodeDisplay: (jpeg) => encodeWebp(jpeg, DISPLAY_WIDTH, DISPLAY_QUALITY),
  });
  if ('failure' in opened) return { ok: false, reason: opened.failure.reason };
  return { ok: true, store: opened.store };
}

/** `privatic --history-list [n]`: newest rows first, one line each. */
export async function printHistoryList(
  cfg: Config,
  limit: number,
): Promise<string> {
  const opened = await openHistoryStore(cfg);
  if (!opened.ok) return `History: ${opened.reason}\n`;
  try {
    const rows = await opened.store.list({ limit });
    const total = await opened.store.count();
    if (!rows.length) return `History ${opened.store.path} is empty.\n`;
    const out = [`Stored analyses — ${total} in ${opened.store.path}`];
    for (const row of rows) out.push(formatEntry(row));
    out.push('');
    return out.join('\n');
  } finally {
    opened.store.close();
  }
}

/** `privatic --history-clear`: delete every row, keep the file. */
export async function clearHistoryDb(cfg: Config): Promise<string> {
  const opened = await openHistoryStore(cfg);
  if (!opened.ok) return `History: ${opened.reason}\n`;
  try {
    const before = await opened.store.count();
    await opened.store.clear();
    return `Deleted ${before} stored ${before === 1 ? 'record' : 'records'} from ${opened.store.path}.\n`;
  } finally {
    opened.store.close();
  }
}

const OUTCOME_LABEL: Record<string, string> = {
  description: '',
  'no-result': 'nothing to report',
  empty: 'no usable answer',
  deduped: 'same as before',
  error: 'failed',
};

function formatEntry(row: HistoryEntry): string {
  const time = new Date(row.capturedAt).toLocaleString([], { hour12: false });
  const label = OUTCOME_LABEL[row.outcome] ?? row.outcome;
  const body = row.outcome === 'error' ? row.error || 'failed' : row.text;
  const outcome = label ? ` ${label}` : '';
  return (
    `  ${String(row.id).padStart(5)}  ${time}  ${row.mode.padEnd(7)} ` +
    `${(row.latencyMs / 1000).toFixed(1).padStart(5)}s${outcome}  ${body}`
  );
}
