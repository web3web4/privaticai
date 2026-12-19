/**
 * The last picture processed.
 *
 * A plain `<img>` pointed at `/api/frame.jpg`; a new frame changes its `src`, so
 * the browser fetches it while the previous picture is still on screen. The
 * picture box reserves its height, so the rest of the HUD never moves. The route
 * answers 204 before the first analysed frame, which leaves the box empty rather
 * than showing a broken-image icon.
 */
'use client';

import { useState } from 'react';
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

/**
 * The shape assumed before a picture has decoded. The widest one a capture
 * device reports, so a first frame that is taller than this only has to make the
 * box taller once, and a 16:9 capture — the common case — never moves anything.
 */
const FIRST_PAINT_RATIO = '16 / 9';

export function FrameView({ seq, stats, connected, stored }: Props) {
  // The same fallback the status bar uses: the engine's own source id only
  // exists once a frame has been read, and the source it was told to open is
  // known before that.
  const source = sourceLabel(stats, stats?.runtime?.sourceKind);
  /** The ratio of the picture in the box, read from the first one that decoded. */
  const [ratio, setRatio] = useState(FIRST_PAINT_RATIO);

  return (
    <figure className="m-0 overflow-hidden rounded-card border border-line bg-panel">
      {/*
        One box with a height of its own, one <img> that only ever changes `src`.
        Keying the <img> by the frame sequence instead mounts a new element per
        frame: the picture is gone while the next one is fetched and decoded, and
        because the height came from the picture, the caption bar and everything
        below it rise by the full height of the frame and fall back again — twice
        per analysed frame. The `frame.jpg` URL changes every time, so that gap is
        never hidden by a cache hit. `object-contain` rather than `-cover`: the
        picture is what the model just described, and nothing of it may be cut.
        A snapshot refreshed by SSE is still not a Next image-optimisation case.
      */}
      <div
        className="relative grid w-full place-items-center"
        style={{ aspectRatio: ratio }}
      >
        {/*
          Rendered whether or not there is something to say: a live region is
          only announced when its text changes inside a region that already
          existed, so a region that arrives with its words is read by luck. It
          comes before the picture so the picture paints over it.
        */}
        <p
          className="m-0 p-8 text-center text-muted"
          role="status"
        >
          {seq
            ? ''
            : connected
              ? 'Waiting for the first frame…'
              : 'Connecting to the server…'}
        </p>
        {seq ? (
          <img
            className="absolute inset-0 h-full w-full object-contain"
            src={`/api/frame.jpg?seq=${seq}`}
            alt="Most recent camera frame as described by the model"
            onLoad={(event) => {
              const { naturalWidth: w, naturalHeight: h } = event.currentTarget;
              if (w && h) setRatio(`${w} / ${h}`);
            }}
          />
        ) : null}
      </div>
      <figcaption className="flex flex-wrap items-center gap-3 border-t border-line px-3 py-2">
        <span className="text-[0.85rem] font-bold">Last picture processed</span>
        <span className="font-mono text-[0.8rem] text-muted">{source}</span>
        {seq ? (
          <span className="font-mono text-[0.8rem] text-muted">
            frame #{seq}
          </span>
        ) : null}
        {stats?.runtime && stats.runtime.sourceKind !== 'demo' ? (
          <span className="flex items-center gap-[0.4em] rounded-full border border-current px-[0.6em] py-[0.1em] text-[0.78rem] text-accent">
            <span
              className="h-[0.45rem] w-[0.45rem] rounded-full bg-current"
              aria-hidden="true"
            />
            camera
          </span>
        ) : null}
        {stats?.runtime?.recording ? (
          <span className="rounded-full border border-current px-[0.6em] py-[0.1em] text-[0.78rem] text-muted">
            recording
          </span>
        ) : null}
        {stats && !stats.running ? (
          <span className="rounded-full border border-current px-[0.6em] py-[0.1em] text-[0.78rem] text-warn">
            paused
          </span>
        ) : null}
        {stats?.sourceError ? (
          <>
            <span className="rounded-full border border-current px-[0.6em] py-[0.1em] text-[0.78rem] text-error">
              capture problem
            </span>
            {/* The reason is the whole point of the chip, and a `title` is
                reachable by neither keyboard nor touch. */}
            <span className="text-[0.78rem] text-error">
              {stats.sourceError}
            </span>
          </>
        ) : null}
        {stored !== null ? (
          <Link
            href="/record"
            className="ml-auto inline-flex min-h-11 items-center text-[0.9rem] font-bold text-accent underline underline-offset-4"
          >
            Full record ({stored})
          </Link>
        ) : null}
      </figcaption>
    </figure>
  );
}
