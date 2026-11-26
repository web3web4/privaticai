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

export function HealthPanel({ health, onRecheck }: Props) {
  return (
    <section className="panel" aria-label="Environment check">
      <header className="panel-head">
        <h2>Environment</h2>
        <button type="button" onClick={onRecheck}>
          Re-check
        </button>
      </header>

      {!health ? (
        <p className="muted">Not checked yet.</p>
      ) : (
        <>
          <p className="muted">
            {health.ok
              ? 'Ready.'
              : `${health.problems} problem${health.problems === 1 ? '' : 's'} found.`}{' '}
            Checked {new Date(health.checkedAt).toLocaleTimeString()}
            {health.cached ? ' (cached)' : ''}.
          </p>
          <ul className="health-list">
            {health.items.map((item, i) => (
              <li key={`${item.group}-${i}`} className={`health-${item.status}`}>
                <span className="health-status">{STATUS_LABEL[item.status]}</span>
                <span className="health-group">{item.group}</span>
                <span className="health-text">
                  {item.text}
                  {item.hint ? <span className="health-hint"> — {item.hint}</span> : null}
                </span>
              </li>
            ))}
          </ul>
          {health.notes.length ? (
            <ul className="note-list">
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
