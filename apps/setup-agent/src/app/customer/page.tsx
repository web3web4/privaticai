'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Facts } from '../../components/facts';
import { useSetup } from '../../components/use-setup';
import { QUESTIONS, choicesFor, isReadField } from '../../lib/domain';
import { THIS_COMPUTER, recommendationLabel } from '../../lib/market';

export default function CustomerPage() {
  const { view, error, busy, send } = useSetup('/api/customer');
  const [text, setText] = useState('');

  const step = view?.step;
  const proposal = view?.proposal;
  const approved = proposal?.status === 'approved' && proposal.kind === 'setup';

  return (
    <main>
      <h1>Set up your local AI</h1>
      <p className="muted">
        Your words stay on this computer. <Link href="/">Back</Link>
      </p>
      {error && (
        <p
          className="error"
          role="alert"
        >
          {error}
        </p>
      )}
      {!view && <p>Loading…</p>}
      {view?.notice && <p className="notice">{view.notice}</p>}

      {view && step?.type === 'ask' && (
        <section className="card">
          <h2>{QUESTIONS[step.field]}</h2>
          <p className="muted">
            {!isReadField(step.field)
              ? 'Choose one answer.'
              : view.modelActive
                ? `Answer in your own words. The local model ${view.model} reads them.`
                : 'The local model is not available. Answer with the buttons.'}
          </p>
          {view.modelActive && isReadField(step.field) && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void send({ action: 'message', text }).then((sent) => {
                  if (sent) setText('');
                });
              }}
            >
              <textarea
                aria-label="Your words"
                value={text}
                maxLength={1000}
                rows={3}
                onChange={(event) => setText(event.target.value)}
              />
              <button disabled={busy || !text.trim()}>
                {busy ? 'Reading…' : 'Send'}
              </button>
            </form>
          )}
          <fieldset disabled={busy}>
            {view.modelActive && isReadField(step.field) && (
              <legend className="muted">Or choose an answer:</legend>
            )}
            {choicesFor(step.field, view.answers).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() =>
                  void send({ action: 'answer', field: step.field, value })
                }
              >
                {label}
              </button>
            ))}
          </fieldset>
        </section>
      )}

      {view && Object.keys(view.answers).length > 0 && (
        <section className="card">
          <h2>What I understood</h2>
          <Facts
            answers={view.answers}
            disabled={busy}
            onChange={(field, value) =>
              void send({ action: 'answer', field, value })
            }
          />
          {step?.type === 'confirm' && (
            <button
              disabled={busy}
              onClick={() => void send({ action: 'confirm' })}
            >
              This is right. Continue.
            </button>
          )}
          {step?.type === 'done' && (
            <p className="muted">
              A changed answer starts the consultant review again.
            </p>
          )}
        </section>
      )}

      {view?.underReview && (
        <section className="card">
          <h2>Waiting for the consultant</h2>
          <p>A person reviews your request before anything happens.</p>
        </section>
      )}

      {view && proposal && proposal.status !== 'pending' && (
        <section className="card">
          <h2>
            {approved ? 'Approved proposal' : 'Reply from the consultant'}
          </h2>
          {approved && (
            <>
              <p>{proposal.useCase}</p>
              <p>Model: {proposal.model}</p>
              <p>This computer: {proposal.hardware}</p>
              <p>Recommended: {recommendationLabel(proposal.recommendation)}</p>
              <p>Hardware price: {proposal.price}</p>
              <p>Service fee: {proposal.fee}</p>
              {proposal.links.map((link) => (
                <p key={link.option}>
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    See listings for this computer
                  </a>
                </p>
              ))}
            </>
          )}
          {proposal.note && <p>Consultant: {proposal.note}</p>}
        </section>
      )}

      {view && approved && (
        <section className="card">
          <h2>Approve each step</h2>
          {proposal.recommendation !== THIS_COMPUTER && (
            <p className="notice">
              These steps set up this computer. The agent cannot set up a
              computer you have not bought yet, and it cannot set up a PC.
            </p>
          )}
          {view.actions.map((action) => (
            <article
              className="step"
              key={action.id}
            >
              <h3>{action.label}</h3>
              <p>
                Runs: <code>{action.command}</code>
              </p>
              <p>
                Download size: {action.size}. Source: {action.source}.
              </p>
              {action.skip && <p className="notice">{action.skip}</p>}
              {action.blocked && <p className="notice">{action.blocked}</p>}
              <button
                disabled={busy || action.blocked !== null}
                onClick={() =>
                  void send({ action: 'run', actionId: action.id })
                }
              >
                {view.running === action.id
                  ? 'Working…'
                  : action.skip
                    ? 'Confirm (nothing runs)'
                    : 'Approve and run'}
              </button>
              {view.running === action.id && view.progress && (
                <p role="status">{view.progress}</p>
              )}
              {action.result && (
                <p className={action.result.ok ? 'success' : 'error'}>
                  {action.result.ok ? 'Done' : 'Failed'} in{' '}
                  {(action.result.durationMs / 1000).toFixed(1)} s.{' '}
                  {action.result.detail}
                </p>
              )}
            </article>
          ))}
        </section>
      )}

      {view && (
        <button
          disabled={busy}
          onClick={() => void send({ action: 'reset' })}
        >
          Start again
        </button>
      )}
    </main>
  );
}
