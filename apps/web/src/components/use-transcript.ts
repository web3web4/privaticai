/**
 * The conversation as one list.
 *
 * Two sources make it: the exchanges this page has watched happen, and the ones
 * the server has kept. They are not the same set — nothing is kept while the
 * record is switched off, and a page that has been open all morning has seen more
 * than the last page load returned — so both are held and the newer of the two
 * wins per exchange.
 *
 * A witnessed turn is not refetched. The server writes the row after it answers,
 * so a page that reloaded the list on every press would race its own write and
 * sometimes show the exchange twice or not at all.
 */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ConversationTurn } from '@web3web4/privatic-core/types';

/** A pageful of exchanges. The transcript is short enough not to need paging. */
const PAGE = 100;

export function useTranscript(live: ConversationTurn | null) {
  const [stored, setStored] = useState<ConversationTurn[]>([]);
  const [total, setTotal] = useState(0);
  /** Null until the first answer, so "nothing said" and "cannot look" are different. */
  const [error, setError] = useState<string | null>(null);
  /** What this page has watched, newest first. */
  const [witnessed, setWitnessed] = useState<ConversationTurn[]>([]);

  const reload = useCallback(async () => {
    try {
      const response = await fetch(`/api/turns?limit=${PAGE}`);
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(
          typeof payload === 'object' && payload && 'error' in payload
            ? String((payload as { error: unknown }).error)
            : 'The server would not say what it has kept.',
        );
        return;
      }
      const body = payload as { turns?: unknown; total?: unknown } | null;
      setStored(
        Array.isArray(body?.turns) ? (body.turns as ConversationTurn[]) : [],
      );
      setTotal(typeof body?.total === 'number' ? body.total : 0);
      setError(null);
    } catch {
      setError('The server could not be reached.');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // The same exchange is pushed again when a page re-renders it, and again with
  // its voice start counted in; only a new object is new.
  const lastLive = useRef<ConversationTurn | null>(null);
  useEffect(() => {
    if (!live || live === lastLive.current) return;
    lastLive.current = live;
    setWitnessed((prev) =>
      [live, ...prev.filter((turn) => turn.seq !== live.seq)].slice(0, PAGE),
    );
  }, [live]);

  const turns = useMemo(() => {
    const bySeq = new Map<number, ConversationTurn>();
    for (const turn of stored) bySeq.set(turn.seq, turn);
    // A witnessed turn wins over the stored row of the same exchange only when it
    // is newer; the stored row is the one that survived the write.
    for (const turn of witnessed) {
      const known = bySeq.get(turn.seq);
      if (!known || known.saidAt <= turn.saidAt) bySeq.set(turn.seq, turn);
    }
    return [...bySeq.values()].sort((a, b) => b.saidAt - a.saidAt);
  }, [stored, witnessed]);

  return { turns, total: Math.max(total, witnessed.length), error, reload };
}
