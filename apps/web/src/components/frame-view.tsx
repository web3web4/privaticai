/**
 * The last picture processed.
 *
 * A plain `<img>` pointed at `/api/frame.jpg`; the `key` changes with the frame
 * sequence so React re-mounts it and the browser refetches. The route answers
 * 204 before the first analysed frame, which leaves the box empty rather than
 * showing a broken-image icon.
 */
'use client';

import Link from 'next/link';
import { sourceLabel } from './labels';
import type { StatsDto } from '../shared/protocol';

interface Props {
  seq: number | null;
  stats: StatsDto | null;
  connected: boolean;
  /** Rows in the record, or null when recording is off. */
  stored: number | null;
}

export function FrameView({ seq, stats, connected, stored }: Props) {
  const source = sourceLabel(stats);

  return (
    <figure className="m-0 overflow-hidden rounded-card border border-line bg-panel">
      {/* A snapshot refreshed by SSE is not a Next image-optimisation case. */}
      {seq ? (
        <img
          key={seq}
          className="block h-auto w-full"
          src={`/api/frame.jpg?seq=${seq}`}
          alt="Most recent camera frame as described by the model"
        />
      ) : (
        <div
          className="grid min-h-[240px] place-items-center p-8 text-center text-muted"
          role="status"
        >
          {connected ? 'Waiting for the first frame…' : 'Connecting to the server…'}
        </div>
      )}
      <figcaption className="flex flex-wrap items-center gap-3 border-t border-line px-3 py-2">
        <span className="text-[0.85rem] font-bold">Last picture processed</span>
        <span className="font-mono text-[0.75rem] text-muted">{source}</span>
        {seq ? <span className="font-mono text-[0.75rem] text-muted">frame #{seq}</span> : null}
        {stats?.runtime && stats.runtime.sourceKind !== 'demo' ? (
          <span className="flex items-center gap-[0.4em] rounded-full border border-current px-[0.6em] py-[0.1em] text-[0.72rem] text-accent">
            <span className="h-[0.45rem] w-[0.45rem] rounded-full bg-current" aria-hidden="true" />
            camera
          </span>
        ) : null}
        {stats?.runtime?.recording ? (
          <span className="rounded-full border border-current px-[0.6em] py-[0.1em] text-[0.72rem] text-muted">
            recording
          </span>
        ) : null}
        {stats && !stats.running ? (
          <span className="rounded-full border border-current px-[0.6em] py-[0.1em] text-[0.72rem] text-warn">
            paused
          </span>
        ) : null}
        {stats?.sourceError ? (
          <span
            className="rounded-full border border-current px-[0.6em] py-[0.1em] text-[0.72rem] text-error"
            title={stats.sourceError}
          >
            capture problem
          </span>
        ) : null}
        {stored !== null ? (
          <Link
            href="/history"
            className="ml-auto inline-flex min-h-11 items-center text-[0.9rem] font-bold text-accent underline underline-offset-4"
          >
            Full record ({stored})
          </Link>
        ) : null}
      </figcaption>
    </figure>
  );
}
