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
      className="panel px-panel py-4"
      aria-label="Environment check"
    >
      <header className="mb-2 flex items-center justify-between gap-4">
        <h2 className="m-0 text-body font-bold uppercase tracking-label text-muted">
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
          <ul className="stack mt-2 mb-0 list-none gap-1.5 p-0">
            {health.items.map((item, i) => (
              <li
                key={`${item.group}-${i}`}
                className="grid grid-cols-[5.5rem_6rem_minmax(0,1fr)] items-baseline gap-x-2.5 border-t border-line py-1.5"
              >
                <span
                  className={
                    'text-micro font-bold uppercase tracking-label ' +
                    STATUS_CLASS[item.status]
                  }
                >
                  {STATUS_LABEL[item.status]}
                </span>
                <span className="text-micro text-muted">{item.group}</span>
                {/* A path like /opt/homebrew/bin/ffmpeg is one unbreakable
                    token to a browser, and it is wider than a phone. */}
                <span className="break-words">
                  {item.text}
                  {item.hint ? (
                    <span className="text-muted"> — {item.hint}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          {health.notes.length ? (
            <ul className="mt-2 mb-0 list-disc pl-5 text-meta text-muted">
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
