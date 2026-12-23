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
  lineOrder,
  speakerLabel,
  turnLines,
  turnOutcomeLabel,
  type LanguageDirections,
} from './labels';
import { Pill } from './ui';

export function ExchangeCard({
  turn,
  directions,
  myLanguage,
  farFirst = false,
}: {
  turn: ConversationTurn;
  directions: LanguageDirections;
  /** Which language the person reading this page speaks, so "You" means them. */
  myLanguage?: string;
  /**
   * Lead with the sentence in the other person's language rather than the order
   * they happened, for a page handed across a table. `/talk` keeps the order,
   * because there it is a transcript.
   */
  farFirst?: boolean;
}) {
  const lines = lineOrder(turnLines(turn, directions), myLanguage, farFirst);
  /*
   * On the page that leads with the other person's sentence, that sentence is
   * also the one shown larger, whichever of the two lines it is — the page is
   * held up for the words the reader cannot sound out. Where the order is the
   * one they happened in, the translation stays the larger line.
   */
  const bigRole =
    farFirst && myLanguage
      ? (lines.find((line) => line.language !== myLanguage)?.role ?? 'means')
      : 'means';

  return (
    <article className="rounded-card border border-line bg-bg p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-micro text-muted">
        <span>
          {speakerLabel(turn.heard, myLanguage)} ·{' '}
          {turn.via === 'voice' ? 'spoken' : 'typed'} · {clockTime(turn.saidAt)}
        </span>
        <Pill tone={turn.speak ? 'ok' : 'warn'}>
          {turnOutcomeLabel(turn.outcome)}
        </Pill>
      </div>

      {lines.length === 0 ? (
        <p className="m-0 text-meta text-muted">
          Nothing to pass on — {turnOutcomeLabel(turn.outcome)}.
        </p>
      ) : (
        <ol className="stack m-0 list-none gap-2 p-0">
          {lines.map((line) => (
            <li
              key={line.role}
              dir={line.dir}
              className={
                line.role === bigRole ? 'text-lead font-semibold' : 'text-meta'
              }
            >
              <span className="mr-2 align-middle rounded-chip border border-line px-[0.4em] text-micro font-semibold uppercase text-muted">
                {line.language}
              </span>
              {line.text}
            </li>
          ))}
        </ol>
      )}

      <p className="mt-2 mb-0 text-micro text-muted">
        {turn.latencyMs < 100
          ? 'under 0.1 s'
          : `${(turn.latencyMs / 1000).toFixed(1)} s`}{' '}
        · {turn.transcribeModel} → {turn.translateModel}
      </p>
    </article>
  );
}
