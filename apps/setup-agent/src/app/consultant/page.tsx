'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Facts } from '../../components/facts';
import { useSetup } from '../../components/use-setup';
import type { Proposal, ProposalEdits } from '../../lib/domain';
import { HARDWARE, THIS_COMPUTER, recommendationLabel } from '../../lib/market';

export default function ConsultantPage() {
  const [entry, setEntry] = useState('');
  const [code, setCode] = useState('');
  const { view, error, busy, send } = useSetup('/api/consultant', code);

  return (
    <main>
      <h1>Consultant review</h1>
      <p className="muted">
        <Link href="/">Back</Link>
      </p>
      <form
        className="card"
        onSubmit={(event) => {
          event.preventDefault();
          setCode(entry);
        }}
      >
        <label>
          Consultant code
          <input
            type="password"
            value={entry}
            autoComplete="off"
            onChange={(event) => setEntry(event.target.value)}
          />
        </label>
        <button>Open</button>
      </form>
      {error && (
        <p
          className="error"
          role="alert"
        >
          {error}
        </p>
      )}
      {view && (
        <>
          <section className="card">
            <h2>Customer request</h2>
            <Facts answers={view.answers} />
          </section>
          {view.proposal ? (
            // A decision can rewrite the fields, so the form starts again.
            <Review
              key={`${view.proposal.id}:${view.proposal.status}:${view.proposal.price}`}
              proposal={view.proposal}
              busy={busy}
              send={send}
            />
          ) : (
            <p>No request is waiting. This page refreshes by itself.</p>
          )}
          <p className="muted">
            Consultant decisions so far: {view.consultantDecisions}
          </p>
        </>
      )}
    </main>
  );
}

const FIELD_LABELS = {
  useCase: 'Use case',
  hardware: 'This computer',
  price: 'Hardware price',
  fee: 'Service fee',
} as const;

const nameOf = (id: string) =>
  HARDWARE.find((option) => option.id === id)?.label;

const PRICE = /^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;

/** Prices separated by spaces. A comma only groups thousands. */
function readPrices(text: string): number[] | null {
  const parts = text.split(/\s+/).filter(Boolean);
  return parts.every((part) => PRICE.test(part) && parseFloat(part) > 0)
    ? parts.map((part) => Number(part.replaceAll(',', '')))
    : null;
}

function Review({
  proposal,
  busy,
  send,
}: Readonly<{
  proposal: Proposal;
  busy: boolean;
  send: (body: object) => Promise<boolean>;
}>) {
  const [edits, setEdits] = useState<ProposalEdits>({
    useCase: proposal.useCase,
    hardware: proposal.hardware,
    recommendation: proposal.recommendation,
    price: proposal.price,
    fee: proposal.fee,
  });
  const [note, setNote] = useState('');
  const [priceList, setPriceList] = useState('');
  const prices = readPrices(priceList);
  const handoff = proposal.kind === 'handoff';
  const decide = (decision: 'approve' | 'reject') =>
    void send({
      proposalId: proposal.id,
      decision,
      note,
      ...(decision === 'approve' ? { edits, prices: prices ?? [] } : {}),
    });

  return (
    <section className="card">
      <h2>{handoff ? 'Handed to you' : 'Proposal'}</h2>
      <p>Status: {proposal.status}</p>
      {handoff && <p>Computer: {proposal.hardware}</p>}
      <ul>
        {proposal.checks.map((check) => (
          <li key={check}>{check}</li>
        ))}
      </ul>
      {!handoff && (
        <>
          <label>
            Recommended computer
            <select
              value={edits.recommendation}
              onChange={(event) =>
                setEdits({ ...edits, recommendation: event.target.value })
              }
            >
              {[THIS_COMPUTER, ...HARDWARE.map((option) => option.id)].map(
                (id) => (
                  <option
                    key={id}
                    value={id}
                  >
                    {recommendationLabel(id)}
                  </option>
                ),
              )}
            </select>
          </label>
          {proposal.links.length > 0 && (
            <>
              <ul>
                {proposal.links.map((link) => (
                  <li key={link.option}>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Listings: {nameOf(link.option)}
                    </a>
                  </li>
                ))}
              </ul>
              <label>
                Prices you found for the recommended computer, separated by
                spaces
                <input
                  value={priceList}
                  inputMode="decimal"
                  aria-invalid={prices === null}
                  onChange={(event) => setPriceList(event.target.value)}
                />
              </label>
              {prices === null && (
                <p className="error">
                  Write numbers only, with spaces between them.
                </p>
              )}
            </>
          )}
          {(['useCase', 'hardware', 'price', 'fee'] as const).map((field) => (
            <label key={field}>
              {FIELD_LABELS[field]}
              <input
                value={edits[field]}
                maxLength={500}
                onChange={(event) =>
                  setEdits({ ...edits, [field]: event.target.value })
                }
              />
            </label>
          ))}
        </>
      )}
      <label>
        {handoff ? 'Reply to the customer' : 'Note for the customer'}
        <textarea
          value={note}
          rows={2}
          maxLength={1000}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {!handoff && (
        <button
          disabled={busy || prices === null}
          onClick={() => decide('approve')}
        >
          Approve
        </button>
      )}
      <button
        disabled={busy || !note.trim()}
        onClick={() => decide('reject')}
      >
        {handoff ? 'Send reply' : 'Reject with this note'}
      </button>
    </section>
  );
}
