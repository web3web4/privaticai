/**
 * What the system saw, in the HUD.
 *
 * The newest row is the last picture processed: its image, the words the engine
 * returned, and why there may be no words. Older rows sit under it so an early
 * output can be compared with a recent one without leaving the screen. The full
 * record, including the exact prompt, lives on `/history`.
 */
'use client';

import Link from 'next/link';
import type { HistoryEntryDto } from '../shared/protocol';
import { entryTime, outcomeLabel } from './labels';
import { useRecentHistory } from './use-history';

/** Same 16:9 thumb the full page uses, so the two agree. */
const THUMB_STYLE = { width: 148, height: 83 } as const;

export function HistoryPanel({ stored }: { stored: number | null }) {
  const { entries, error, loaded } = useRecentHistory(stored);
  const newest = entries[0];
  const older = entries.slice(1);

  return (
    <details id="history" className="rounded-card border border-line bg-panel px-[1.1rem] py-4">
      <summary className="min-h-11 cursor-pointer text-[1.05rem] font-bold">
        Recorded{' '}
        <span className="font-normal text-muted">
          {stored === null ? '(off)' : `(${stored} ${stored === 1 ? 'item' : 'items'})`}
        </span>
      </summary>

      {stored === null ? (
        <p className="mt-3 text-muted">
          Recording is off.{' '}
          <Link href="/settings" className="text-accent underline">
            Turn it on
          </Link>{' '}
          to keep every analysed frame in a local SQLite file.
        </p>
      ) : error ? (
        <p role="alert" className="mt-3 text-[1.05rem] text-error">
          {error}
        </p>
      ) : !loaded && !newest ? (
        <p className="mt-3 text-muted">Loading the record…</p>
      ) : !newest ? (
        <p className="mt-3 text-muted">
          Nothing recorded yet. Rows appear here as soon as a frame is analysed.
        </p>
      ) : (
        <>
          <NewestRow entry={newest} />
          {older.length > 0 ? <OlderRows entries={older} /> : null}
          <p className="mt-4">
            <Link
              href="/history"
              className="inline-block min-h-11 font-bold text-accent underline underline-offset-4"
            >
              Open the full record
            </Link>
          </p>
        </>
      )}
    </details>
  );
}

/** The last picture processed, shown at full size with its words. */
function NewestRow({ entry }: { entry: HistoryEntryDto }) {
  return (
    <div className="mt-3 flex flex-col gap-3 border-b border-line pb-4 sm:flex-row">
      <HistoryImage entry={entry} />
      <div className="min-w-0 flex-1">
        <RowMeta entry={entry} />
        <p aria-live="polite" className="mt-2 text-[1.15rem] leading-[1.4] break-words">
          {entry.text || entry.error || outcomeLabel(entry.outcome)}
        </p>
      </div>
    </div>
  );
}

/** Everything before the newest row: thumbnail, one line of text each. */
function OlderRows({ entries }: { entries: HistoryEntryDto[] }) {
  return (
    <ul className="mt-1 flex list-none flex-col gap-1 p-0">
      {entries.map((entry) => (
        <li
          key={entry.id}
          className="flex flex-col gap-2 border-b border-line py-3 last:border-b-0 sm:flex-row"
        >
          <HistoryImage entry={entry} />
          <div className="min-w-0 flex-1">
            <RowMeta entry={entry} />
            <p className="mt-1 text-[1.05rem] leading-[1.35] break-words [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] [overflow:hidden]">
              {entry.text || entry.error || outcomeLabel(entry.outcome)}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function HistoryImage({ entry }: { entry: HistoryEntryDto }) {
  // A row can be stored without a picture, and `/api/history/<id>/image`
  // answers those with no content. Asking for one would only flash a broken
  // image, so the gap is shown instead.
  if (!entry.hasImage) {
    return (
      <div
        className="grid shrink-0 self-start place-items-center rounded-control border border-line bg-raised text-[0.8rem] text-muted"
        style={THUMB_STYLE}
      >
        no picture
      </div>
    );
  }
  return (
    <img
      src={`/api/history/${entry.id}/image`}
      width={THUMB_STYLE.width}
      height={THUMB_STYLE.height}
      alt=""
      loading="lazy"
      className="shrink-0 self-start rounded-control border border-line bg-raised object-cover"
      style={THUMB_STYLE}
    />
  );
}

function RowMeta({ entry }: { entry: HistoryEntryDto }) {
  return (
    <p className="flex flex-wrap gap-x-2 gap-y-1 text-[0.95rem] text-muted">
      <span className="font-mono">{entryTime(entry)}</span>
      <span className="rounded-full bg-raised px-[0.7em] py-[0.1em] font-bold">{entry.mode}</span>
      <span className="rounded-full bg-raised px-[0.7em] py-[0.1em]">
        {outcomeLabel(entry.outcome)}
      </span>
      {entry.latencyMs > 0 ? <span>{entry.latencyMs} ms</span> : null}
    </p>
  );
}
