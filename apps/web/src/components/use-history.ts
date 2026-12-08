/**
 * Client-side access to the stored record.
 *
 * Two shapes are needed: the newest handful for the HUD panel, and a
 * filterable, pageable list for `/history`. Both reload when `stored` moves —
 * the server re-sends the row count after every write, which is the one signal
 * that a row is readable (the id is assigned inside the store's write queue, so
 * no per-frame event could name it in time).
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { HistoryEntryDto, HistoryPageDto } from '../shared/protocol';
import { fetchHistoryPage } from './history-api';

const PANEL_LIMIT = 8;

export interface HistoryFilters {
  mode: string;
  outcome: string;
}

export const NO_FILTERS: HistoryFilters = { mode: '', outcome: '' };

/** Newest rows, refreshed whenever the server's stored count moves. */
export function useRecentHistory(stored: number | null) {
  const [entries, setEntries] = useState<HistoryEntryDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Null until the first answer, so "off" and "empty" are not guessed. */
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    const result = await fetchHistoryPage({ limit: PANEL_LIMIT });
    if (result.page) {
      setEntries(result.page.entries);
      setError(null);
    } else {
      setEntries([]);
      setError(result.error);
    }
    setLoaded(true);
  }, []);

  const storedRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (stored === null) return;
    if (storedRef.current === stored) return;
    storedRef.current = stored;
    void reload();
  }, [stored, reload]);

  return { entries, error, loaded, reload };
}

/** The full list: one page at a time, newest first, with mode/outcome filters. */
export function useHistoryBrowser({ mode, outcome }: HistoryFilters) {
  const [page, setPage] = useState<HistoryPageDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** Ids to page from, newest last; length - 1 is which page we are on. */
  const [cursors, setCursors] = useState<(number | null)[]>([null]);

  // A changed filter set invalidates every older cursor.
  const key = `${mode}|${outcome}`;
  const keyRef = useRef(key);
  useEffect(() => {
    if (keyRef.current === key) return;
    keyRef.current = key;
    setCursors([null]);
  }, [key]);

  const index = cursors.length - 1;
  const cursor = cursors[index] ?? null;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchHistoryPage({
      limit: PANEL_LIMIT,
      before: cursor,
      mode,
      outcome,
    }).then((result) => {
      if (cancelled) return;
      setPage(result.page);
      setError(result.error);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, outcome, cursor]);

  const next = useCallback(() => {
    if (page?.next) setCursors((prev) => [...prev, page.next]);
  }, [page?.next]);

  const previous = useCallback(() => {
    setCursors((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }, []);

  return {
    page,
    error,
    loading,
    /** 1-based page number for the "page 2 of 5" label. */
    pageNumber: index + 1,
    pageTotal: page ? Math.max(1, Math.ceil(page.total / PANEL_LIMIT)) : 1,
    canGoBack: index > 0,
    canGoForward: Boolean(page?.next),
    next,
    previous,
  };
}
