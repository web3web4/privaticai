import type { CaptionRecord, StepTiming } from '@web3web4/privatic-core/types';
import {
  clockTime,
  shownNote,
  spanLabel,
  stepDoer,
  stepLabel,
  stepName,
  stepTimeLabel,
  stepVowellers,
} from './labels';

/**
 * The timings of one output: the steps it took and when it was ready.
 *
 * Shown as a disclosure, so the short answer stays in the flow and the breakdown
 * costs a press. The summary gives the total and what closed the output; the
 * opened list leads with the same total, lists every step, and ends with when the
 * output was ready and how long the whole task took.
 */
export function StepTimes({
  latencyMs,
  steps,
  readyAt,
  sinceStartMs,
}: {
  /** What the host counted as this output's total, shown when no step was kept. */
  latencyMs?: number;
  steps: readonly StepTiming[];
  readyAt?: number;
  /**
   * How long the whole task took, from the speaker's pause until this output was
   * ready. It is longer than the step total whenever the output shared work with
   * its row, or the speaker's own pause is counted; the two are shown as one
   * number when a host has only the end-to-end figure.
   */
  sinceStartMs?: number;
}) {
  const total =
    steps.length > 0
      ? spanLabel(steps.reduce((sum, step) => sum + step.ms, 0))
      : latencyMs === undefined
        ? undefined
        : spanLabel(latencyMs);
  // One figure when the host has nothing else: the total and the whole task are
  // the same span.
  const sinceStart =
    sinceStartMs === undefined || sinceStartMs === latencyMs
      ? undefined
      : spanLabel(sinceStartMs);
  if (steps.length === 0) {
    // Still one plain figure when nothing was measured: a caption stays readable
    // before timings existed.
    if (total === undefined) {
      return (
        <span>
          {sinceStart ? `${sinceStart} since start` : 'timing unavailable'}
        </span>
      );
    }
    return (
      <span>
        {total}
        {sinceStart && ` · ${sinceStart} since start`}
      </span>
    );
  }
  const last = steps.at(-1);
  return (
    <details className="inline-block align-top">
      <summary className="cursor-pointer">
        {total}
        {last && ` · ${stepTimeLabel(last)}`}
        <span className="sr-only"> · details</span>
      </summary>
      <ul className="m-0 mt-1 list-disc space-y-1 pl-5 text-meta text-muted">
        <li className="font-medium">step total {total}</li>
        {steps.map((step, i) => (
          <li key={`${step.step}-${i}`}>
            {stepLabel(step)}
            {stepVowellers(step).map((outcome) => (
              <span
                className="block"
                key={outcome}
              >
                {outcome}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {(readyAt !== undefined || sinceStart) && (
        <div className="mt-1 text-meta text-muted">
          {readyAt !== undefined && (
            <p className="m-0">shown at {clockTime(readyAt)}</p>
          )}
          {sinceStart && <p className="m-0">{sinceStart} since start</p>}
        </div>
      )}
    </details>
  );
}

/**
 * The timings of one cell of the conference table. The label is the one figure
 * for the cell; opening it lists the steps, what did each, and when the caption
 * reached the screen.
 */
export function CellTimes({
  steps,
  arrived,
}: {
  steps: readonly StepTiming[];
  /** The caption this cell reached the screen with. */
  arrived: CaptionRecord;
}) {
  const shown = shownNote(arrived);
  if (steps.length === 0) {
    return shown ? <p className="m-0">{shown}</p> : null;
  }
  return (
    <details>
      <summary className="cursor-pointer tabular-nums">
        took {spanLabel(steps.reduce((sum, step) => sum + step.ms, 0))}
        <span className="sr-only"> · details</span>
      </summary>
      <ul className="m-0 mt-1 list-none space-y-1 p-0">
        {steps.map((step, i) => {
          const doer = stepDoer(step);
          return (
            <li
              key={`${step.step}-${i}`}
              className="flex items-start justify-between gap-2"
            >
              <span>
                {stepName(step)}
                {doer && <span className="block opacity-75">{doer}</span>}
                {stepVowellers(step).map((outcome) => (
                  <span
                    className="block opacity-75"
                    key={outcome}
                  >
                    {outcome}
                  </span>
                ))}
              </span>
              <span className="shrink-0 tabular-nums text-fg">
                {spanLabel(step.ms)}
              </span>
            </li>
          );
        })}
      </ul>
      {shown && (
        <p className="m-0 mt-2 border-t border-line/60 pt-1">{shown}</p>
      )}
    </details>
  );
}
