/**
 * The sentence.
 *
 * The single most important element on the page: what the model saw, in one
 * sentence, in large type. The `aria-live` region is rendered once and never
 * unmounted — screen readers only announce changes inside a region that already
 * existed, so the text is swapped rather than the node.
 */
'use client';

import type { CaptionDto, ModeDto } from '../shared/protocol';

interface Props {
  caption: CaptionDto | null;
  /** Why the engine stayed quiet, if it did. */
  silent: string | null;
  mode: ModeDto | undefined;
  running: boolean;
  model: string;
  /** Language of the caption: its code, for `lang`, and its direction, for `dir`. */
  language: string;
  rtl: boolean;
}

export function CaptionCard({
  caption,
  silent,
  mode,
  running,
  model,
  language,
  rtl,
}: Props) {
  const text = caption
    ? caption.text
    : (silent ?? (running ? 'Analysing the first frame…' : 'Paused.'));

  return (
    <section
      className="rounded-card border border-line border-l-4 border-l-accent bg-panel px-[1.1rem] py-4"
      aria-label="Description"
    >
      <header className="mb-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="text-[0.8rem] font-bold uppercase tracking-[0.08em] text-accent">
          {mode?.label ?? '…'}
        </span>
        <span className="text-[0.8rem] text-muted">{mode?.hint ?? ''}</span>
      </header>

      <p
        className={
          caption
            ? 'm-0 text-[1.7rem] leading-[1.3] font-[550] hud:text-[1.9rem]'
            : 'm-0 text-[1.15rem] text-muted'
        }
        aria-live="polite"
        lang={language}
        dir={rtl ? 'rtl' : 'ltr'}
      >
        {text}
      </p>

      {caption ? (
        <p className="mt-[0.7rem] mb-0 font-mono text-[0.8rem] text-muted">
          {model} · {Math.round(caption.latencyMs)} ms · frame #
          {caption.frameSeq} ·{' '}
          {caption.priority === 'high'
            ? 'high priority'
            : `${caption.priority} priority`}
        </p>
      ) : null}
    </section>
  );
}
