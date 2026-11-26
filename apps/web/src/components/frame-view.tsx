/**
 * The live picture.
 *
 * A plain `<img>` pointed at `/api/frame.jpg`; the `key` changes with the frame
 * sequence so React re-mounts it and the browser refetches. The route answers
 * 204 before the first analysed frame, which leaves the box empty rather than
 * showing a broken-image icon.
 */
'use client';

import { sourceLabel } from './labels';
import type { StatsDto } from '../shared/protocol';

interface Props {
  seq: number | null;
  stats: StatsDto | null;
  connected: boolean;
}

export function FrameView({ seq, stats, connected }: Props) {
  const source = sourceLabel(stats);

  return (
    <figure className="frame">
      {/* A snapshot refreshed by SSE is not a Next image-optimisation case. */}
      {seq ? (
        <img
          key={seq}
          src={`/api/frame.jpg?seq=${seq}`}
          alt="Most recent camera frame as described by the model"
        />
      ) : (
        <div className="frame-empty" role="status">
          {connected ? 'Waiting for the first frame…' : 'Connecting to the server…'}
        </div>
      )}
      <figcaption>
        <span className="mono">{source}</span>
        {seq ? <span className="mono">frame #{seq}</span> : null}
        {stats && !stats.running ? <span className="badge badge-warn">paused</span> : null}
        {stats?.sourceError ? (
          <span className="badge badge-error" title={stats.sourceError}>
            capture problem
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}
