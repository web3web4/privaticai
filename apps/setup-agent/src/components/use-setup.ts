'use client';

import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { viewSchema, type SetupView } from '../lib/domain';

const errorSchema = z.object({ error: z.string() });
const POLL_MS = 3000;

/** The server's view of the setup, refreshed while the page is open. */
export function useSetup(path: string, code?: string) {
  const [view, setView] = useState<SetupView | null>(null);
  // A refresh must not hide why a command was refused.
  const [loadError, setLoadError] = useState('');
  const [sendError, setSendError] = useState('');
  const [busy, setBusy] = useState(false);

  const call = useCallback(
    async (body?: object): Promise<boolean> => {
      const setError = body ? setSendError : setLoadError;
      try {
        const response = await fetch(path, {
          method: body ? 'POST' : 'GET',
          headers: {
            'content-type': 'application/json',
            ...(code ? { 'x-consultant-code': code } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        const data: unknown = await response.json();
        if (!response.ok) {
          const failure = errorSchema.safeParse(data);
          setError(failure.success ? failure.data.error : 'Request failed.');
          return false;
        }
        setView(viewSchema.parse(data));
        setError('');
        return true;
      } catch {
        setError('The setup agent did not answer.');
        return false;
      }
    },
    [path, code],
  );

  useEffect(() => {
    const first = setTimeout(() => void call(), 0);
    const timer = setInterval(() => void call(), POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [call]);

  const send = useCallback(
    async (body: object): Promise<boolean> => {
      setBusy(true);
      try {
        return await call(body);
      } finally {
        setBusy(false);
      }
    },
    [call],
  );

  return {
    view,
    error: sendError || loadError,
    busy: busy || Boolean(view?.running),
    send,
  };
}
