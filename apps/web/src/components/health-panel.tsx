/**
 * What the environment check found.
 *
 * Reuses core's doctor report (ffmpeg, Ollama, vision model, cameras) with the
 * server-side speech group replaced by a note about browser speech, so a
 * browser user is not told to fix the server's `/usr/bin/say`.
 */
'use client';

import type { HealthDto } from '../shared/protocol';

interface Props {
  health: HealthDto | null;
  onRecheck: () => void;
}

const STATUS_LABEL: Record<HealthDto['items'][number]['status'], string> = {
  ok: 'ok',
  warn: 'check',
  problem: 'problem',
};

const STATUS_CLASS: Record<HealthDto['items'][number]['status'], string> = {
  ok: 'text-ok',
  warn: 'text-warn',
  problem: 'text-error',
};

export function HealthPanel({ health, onRecheck }: Props) {
  return (
    <section
      className="rounded-card border border-line bg-panel px-[1.1rem] py-4"
      aria-label="Environment check"
    >
      <header className="mb-2 flex items-center justify-between gap-4">
        <h2 className="m-0 text-[1rem] font-bold uppercase tracking-[0.06em] text-muted">
          Environment
        </h2>
        <button
          type="button"
          onClick={onRecheck}
        >
          Re-check
        </button>
      </header>

      {!health ? (
        <p className="m-0 text-muted">Not checked yet.</p>
      ) : (
        <>
          <p className="m-0 text-muted">
            {health.ok
              ? 'Ready.'
              : `${health.problems} problem${health.problems === 1 ? '' : 's'} found.`}{' '}
            Checked {new Date(health.checkedAt).toLocaleTimeString()}
            {health.cached ? ' (cached)' : ''}.
          </p>
          <ul className="mt-2 mb-0 flex list-none flex-col gap-[0.35rem] p-0">
            {health.items.map((item, i) => (
              <li
                key={`${item.group}-${i}`}
                className="grid grid-cols-[5.5rem_6rem_1fr] items-baseline gap-x-[0.6rem] border-t border-line py-[0.35rem]"
              >
                <span
                  className={
                    'text-[0.78rem] font-bold uppercase tracking-[0.06em] ' +
                    STATUS_CLASS[item.status]
                  }
                >
                  {STATUS_LABEL[item.status]}
                </span>
                <span className="text-[0.8rem] text-muted">{item.group}</span>
                <span>
                  {item.text}
                  {item.hint ? (
                    <span className="text-muted"> — {item.hint}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          {health.notes.length ? (
            <ul className="mt-2 mb-0 list-disc pl-[1.2rem] text-[0.85rem] text-muted">
              {health.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
