/**
 * The answer that was not spoken.
 *
 * The model sometimes writes one sentence in two scripts. The engine refuses to
 * speak that, and this box is where it stays visible: a leak is only fixable
 * while someone can still read it. Only the refused text is `aria-hidden` — a
 * screen reader skips it exactly as the voice did — while the outcome and the
 * sentence that was spoken in its place stay readable, because the voice did say
 * those.
 */
'use client';

import { modeLabel } from './status';
import type { DiscardedDto, ModeDto } from '../shared/protocol';

interface Props {
  discarded: DiscardedDto | null;
  /** The server's mode list, so the mode is named the way every other screen names it. */
  modes: ModeDto[];
  /** Language of the answer: its code, for `lang`, and its direction, for `dir`. */
  language: string;
  rtl: boolean;
}

const OUTCOME: Record<DiscardedDto['outcome'], string> = {
  retried: 'A second look at the same frame answered it.',
  pruned: 'The clause with the foreign letters was dropped.',
  rejected: 'Nothing was spoken for this frame.',
};

export function DiscardedCard({ discarded, modes, language, rtl }: Props) {
  if (!discarded) return null;

  return (
    <section className="rounded-card border border-line bg-panel px-[1.1rem] py-3">
      <header className="mb-1.5 flex flex-wrap items-baseline gap-x-2.5">
        <span className="text-[0.8rem] font-bold uppercase tracking-[0.08em] text-warn">
          Not spoken
        </span>
        <span className="text-[0.8rem] text-muted">
          {OUTCOME[discarded.outcome]}
        </span>
      </header>

      <p
        className="m-0 text-[0.95rem] break-words text-muted line-through"
        lang={language}
        dir={rtl ? 'rtl' : 'ltr'}
        aria-hidden="true"
      >
        {discarded.raw}
      </p>

      {discarded.spoken !== null ? (
        <p
          className="mt-2 mb-0 text-[0.95rem] break-words"
          lang={language}
          dir={rtl ? 'rtl' : 'ltr'}
        >
          {discarded.spoken}
        </p>
      ) : null}

      <p className="mt-2 mb-0 font-mono text-[0.8rem] text-muted">
        {modeLabel(discarded.mode, modes)} · frame #{discarded.frameSeq} ·
        repair {Math.round(discarded.repairMs)} ms
      </p>
    </section>
  );
}
