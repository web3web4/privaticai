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
import { clockTime } from './labels';
import { StepTimes } from './step-times';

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
      className="panel border-l-4 border-l-accent px-panel py-4"
      aria-label="Description"
    >
      <header className="mb-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="text-micro font-bold uppercase tracking-heading text-accent">
          {mode?.label ?? '…'}
        </span>
        <span className="text-micro text-muted">{mode?.hint ?? ''}</span>
      </header>

      <p
        className={
          caption
            ? 'm-0 text-caption leading-caption font-caption hud:text-caption-wide'
            : 'm-0 text-lead text-muted'
        }
        aria-live="polite"
        lang={language}
        dir={rtl ? 'rtl' : 'ltr'}
      >
        {text}
      </p>

      {caption ? (
        <div className="mt-3 mb-0 font-mono text-micro text-muted">
          {model} · {clockTime(caption.spokenAt)} · frame #{caption.frameSeq} ·{' '}
          {caption.priority === 'high'
            ? 'high priority'
            : `${caption.priority} priority`}{' '}
          ·{' '}
          <StepTimes
            latencyMs={caption.latencyMs}
            steps={caption.steps}
          />
        </div>
      ) : null}
    </section>
  );
}
