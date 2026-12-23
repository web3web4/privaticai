/**
 * The host-side half of recording.
 *
 * Storing an analysis must never delay or break the loop that produces it, so
 * writes are fired and forgotten. Two things follow, and both are handled here
 * rather than in each host: an in-flight write has to be awaited before the
 * process counts or closes, and a store that fails (a full disk, a killed
 * SQLite build) has to say so once instead of on every frame.
 */
import type {
  AnalysisRecord,
  CaptionRecord,
} from '@web3web4/privatic-core/types';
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

/** Forwards captions to the store; reports the first failure only once. */
export interface CaptionWriter {
  (caption: CaptionRecord): void;
}

/**
 * Send every caption to the store without ever stopping the session.
 *
 * A caption write is synchronous — the row is text only — so nothing is in
 * flight and there is nothing to flush. What this adds over calling
 * `recordCaption` directly is the same rule the analysis forwarder follows:
 * a conference writes a caption per segment per channel, and a store that
 * broke (a full disk, a killed SQLite build) would otherwise warn on every
 * one of them. The first failure is reported; the rest are silence, because
 * the record is an opt-in extra and the captions keep coming.
 */
export function forwardCaptions(
  store: HistoryStore,
  onFailure: (message: string) => void,
): CaptionWriter {
  let broken = false;
  return (caption: CaptionRecord): void => {
    if (broken) return;
    try {
      if (!store.recordCaption(caption)) throw new Error('store is closed');
    } catch (err) {
      broken = true;
      onFailure(`captions stopped: ${(err as Error).message}`);
    }
  };
}
