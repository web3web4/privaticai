/**
 * One exchange: what was said, and what it came back as.
 *
 * The two lines are shown in the order they happened, each marked with the
 * language it is in, because two people read this page and only one of them reads
 * each line. Direction follows the line rather than the page: an exchange between
 * Arabic and English has to be legible both ways.
 *
 * An exchange that produced nothing says so plainly. An empty box would read as a
 * sentence nobody spoke, which is the one thing this page must never suggest.
 */
import type { ConversationTurn } from '@web3web4/privatic-core/types';
import {
  clockTime,
  turnLines,
  turnOutcomeLabel,
  type LanguageDirections,
} from './labels';
import { Pill } from './ui';

export function ExchangeCard({
  turn,
  directions,
}: {
  turn: ConversationTurn;
  directions: LanguageDirections;
}) {
  const lines = turnLines(turn, directions);

  return (
    <article className="rounded-card border border-line bg-bg p-[0.9rem]">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-[0.75rem] text-muted">
        <span>
          {turn.speaker === 'me' ? 'You' : 'They'} ·{' '}
          {turn.via === 'voice' ? 'spoken' : 'typed'} · {clockTime(turn.saidAt)}
        </span>
        <Pill tone={turn.speak ? 'ok' : 'warn'}>
          {turnOutcomeLabel(turn.outcome)}
        </Pill>
      </div>

      {lines.length === 0 ? (
        <p className="m-0 text-[0.85rem] text-muted">
          Nothing to pass on — {turnOutcomeLabel(turn.outcome)}.
        </p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {lines.map((line) => (
            <li
              key={line.role}
              dir={line.dir}
              className={
                line.role === 'means'
                  ? 'text-[1.05rem] font-[600]'
                  : 'text-[0.9rem]'
              }
            >
              <span className="mr-2 align-middle rounded-[6px] border border-line px-[0.4em] text-[0.68rem] font-[600] uppercase text-muted">
                {line.language}
              </span>
              {line.text}
            </li>
          ))}
        </ol>
      )}

      <p className="mt-2 mb-0 text-[0.72rem] text-muted">
        {turn.latencyMs < 100
          ? 'under 0.1 s'
          : `${(turn.latencyMs / 1000).toFixed(1)} s`}{' '}
        · {turn.transcribeModel} → {turn.translateModel}
      </p>
    </article>
  );
}
