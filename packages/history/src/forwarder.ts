/**
 * The host-side half of recording.
 *
 * Storing an analysis must never delay or break the loop that produces it, so
 * writes are fired and forgotten. Two things follow, and both are handled here
 * rather than in each host: an in-flight write has to be awaited before the
 * process counts or closes, and a store that fails (a full disk, a killed
 * SQLite build) has to say so once instead of on every frame.
 */
import type { AnalysisRecord } from '@web3web4/privatic-core/types';
import type { HistoryStore } from './recorder.js';

/** Forwards analyses to the store; `flush` waits for writes still in flight. */
export interface AnalysisForwarder {
  (record: AnalysisRecord): void;
  flush(): Promise<void>;
}

/**
 * Send every analysis to `store` without blocking the caller.
 *
 * The first failure is reported through `onFailure` and stops the forwarding;
 * recording is never retried mid-run, because the reason is almost always
 * permanent and the HUD has more important things to say.
 */
export function forwardAnalyses(
  store: HistoryStore,
  onFailure: (message: string) => void,
): AnalysisForwarder {
  const inflight = new Set<Promise<void>>();
  let broken = false;
  const forward = (record: AnalysisRecord): void => {
    if (broken) return;
    const write = store
      .record(record)
      .then(() => undefined)
      .catch((err: unknown) => {
        // Several writes can be in flight at once; the first failure is the
        // one the host hears.
        if (broken) return;
        broken = true;
        onFailure(`history stopped: ${(err as Error).message}`);
      })
      .finally(() => {
        inflight.delete(write);
      });
    inflight.add(write);
  };
  return Object.assign(forward, {
    flush: (): Promise<void> =>
      Promise.allSettled([...inflight]).then(() => undefined),
  });
}
