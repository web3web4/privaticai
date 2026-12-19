/**
 * Counters and connection state — the "is it actually working?" strip.
 */
'use client';

import type { HealthDto, StatsDto } from '../shared/protocol';

interface Props {
  stats: StatsDto | null;
  health: HealthDto | null;
  connected: boolean;
  intervalSec: number | undefined;
}

function Cell({
  label,
  value,
  title,
}: {
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <div
      className="bg-panel px-[0.7rem] py-[0.55rem]"
      title={title}
    >
      <dt className="text-[0.78rem] uppercase tracking-[0.06em] text-muted">
        {label}
      </dt>
      <dd className="mt-[0.15rem] mb-0 font-[600] [font-variant-numeric:tabular-nums]">
        {value}
      </dd>
    </div>
  );
}

export function StatsStrip({ stats, health, connected, intervalSec }: Props) {
  const link = !connected ? 'offline' : stats?.running ? 'live' : 'paused';
  const latency =
    stats?.lastLatencyMs != null
      ? `${Math.round(stats.lastLatencyMs)} ms`
      : '—';
  const runtime = stats?.runtime;
  const source = runtime ? runtime.sourceKind : '—';

  return (
    <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-px overflow-hidden rounded-card border border-line bg-line">
      <Cell
        label="Link"
        value={link}
        title={
          connected ? 'Event stream connected' : 'Reconnecting to the server'
        }
      />
      <Cell
        label="Analyses"
        value={String(stats?.analyses ?? 0)}
      />
      <Cell
        label="Spoken"
        value={String(stats?.descriptions ?? 0)}
        title="Frames that produced a sentence"
      />
      <Cell
        label="Nothing new"
        value={String(stats?.noResult ?? 0)}
        title="Understood, but reported as nothing worth saying"
      />
      <Cell
        label="Failed"
        value={String(stats?.empty ?? 0)}
        title="Model calls that produced no usable text"
      />
      <Cell
        label="Last model call"
        value={latency}
      />
      <Cell
        label="Source"
        value={source}
        title={
          runtime
            ? `${runtime.sourceKind} - ${runtime.device || 'no device'}`
            : undefined
        }
      />
      <Cell
        label="Record"
        value={runtime ? (runtime.recording ? 'on' : 'off') : '—'}
        title="Every picture and its result is kept in the local record"
      />
      <Cell
        label="Every"
        value={intervalSec ? `${intervalSec} s` : '—'}
        title="Analysis interval"
      />
      <Cell
        label="Health"
        value={
          health
            ? health.ok
              ? 'ready'
              : `${health.problems} problem(s)`
            : 'unknown'
        }
        title={
          health
            ? new Date(health.checkedAt).toLocaleTimeString()
            : 'Not checked yet'
        }
      />
    </dl>
  );
}
