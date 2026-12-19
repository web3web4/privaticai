/**
 * The newest rows of the record, on the live page.
 *
 * This is the proof behind the sentence: the last picture processed, the words the
 * engine returned for it, and why there may have been no words. The full record,
 * with the exact prompt each row was asked with, is on `/record`.
 */
'use client';

import Link from 'next/link';
import type { HistoryEntryDto } from '../shared/protocol';
import {
  entryTime,
  outcomeLabel,
  rowTextTag,
  type LanguageDirections,
} from './labels';
import { Section } from './ui';
import { useRecentHistory } from './use-history';

/** Same 16:9 thumb the full page uses, so the two agree. */
const THUMB_STYLE = { width: 148, height: 83 } as const;

export function HistoryPanel({
  stored,
  directions,
}: {
  stored: number | null;
  directions: LanguageDirections;
}) {
  const { entries, error, loaded } = useRecentHistory(stored);
  const newest = entries[0];
  const older = entries.slice(1);

  return (
    <Section
      title="Latest in the record"
      description="What was kept, in case the sentence you heard needs checking. The exact prompt is on the record page."
      aside={
        <Link
          href="/record"
          className="inline-flex min-h-11 items-center text-[0.85rem] font-bold text-accent underline underline-offset-4"
        >
          {stored === null ? 'Recording is off' : `${stored} kept`}
        </Link>
      }
    >
      {stored === null ? (
        <p className="m-0 text-[0.85rem] text-muted">
          Nothing is being written. Turn “Write every analysis” on under{' '}
          <Link
            href="/record"
            className="text-accent underline"
          >
            Record
          </Link>{' '}
          to keep every picture, prompt and answer in a local SQLite file.
        </p>
      ) : error ? (
        <p
          role="alert"
          className="m-0 text-[1.05rem] text-error"
        >
          {error}
        </p>
      ) : !loaded && !newest ? (
        <p className="m-0 text-[0.85rem] text-muted">Loading the record…</p>
      ) : !newest ? (
        <p className="m-0 text-[0.85rem] text-muted">
          Nothing recorded yet. Rows appear here as soon as a frame is analysed.
        </p>
      ) : (
        <>
          <NewestRow
            entry={newest}
            directions={directions}
          />
          {older.length > 0 ? (
            <OlderRows
              entries={older}
              directions={directions}
            />
          ) : null}
        </>
      )}
    </Section>
  );
}

/** The last picture processed, shown at full size with its words. */
function NewestRow({
  entry,
  directions,
}: {
  entry: HistoryEntryDto;
  directions: LanguageDirections;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row">
      <HistoryImage entry={entry} />
      <div className="min-w-0 flex-1">
        <RowMeta entry={entry} />
        {/* Not a live region: this row is the sentence the caption just
            announced, and a second region would have the screen reader say it
            twice. */}
        <p
          className="mt-2 text-[1.15rem] leading-[1.4] break-words"
          {...rowTextTag(entry.language, directions)}
        >
          {entry.text || entry.error || outcomeLabel(entry.outcome)}
        </p>
      </div>
    </div>
  );
}

/** Everything before the newest row: thumbnail, one line of text each. */
function OlderRows({
  entries,
  directions,
}: {
  entries: HistoryEntryDto[];
  directions: LanguageDirections;
}) {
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
            <p
              className="mt-1 text-[1.05rem] leading-[1.35] break-words [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] [overflow:hidden]"
              {...rowTextTag(entry.language, directions)}
            >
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
        className="grid shrink-0 self-start place-items-center rounded-card border border-line bg-raised text-[0.8rem] text-muted"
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
      className="shrink-0 self-start rounded-card border border-line bg-raised object-cover"
      style={THUMB_STYLE}
    />
  );
}

function RowMeta({ entry }: { entry: HistoryEntryDto }) {
  return (
    <p className="flex flex-wrap gap-x-2 gap-y-1 text-[0.95rem] text-muted">
      <span className="font-mono">{entryTime(entry)}</span>
      <span className="rounded-full bg-raised px-[0.7em] py-[0.1em] font-bold">
        {entry.mode}
      </span>
      <span className="rounded-full bg-raised px-[0.7em] py-[0.1em]">
        {outcomeLabel(entry.outcome)}
      </span>
      {entry.latencyMs > 0 ? <span>{entry.latencyMs} ms</span> : null}
    </p>
  );
}
