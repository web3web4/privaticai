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
}

export function CaptionCard({ caption, silent, mode, running, model }: Props) {
  const text = caption
    ? caption.text
    : (silent ?? (running ? 'Analysing the first frame…' : 'Paused.'));

  return (
    <section className="caption" aria-label="Description">
      <header className="caption-head">
        <span className="caption-mode">{mode?.label ?? '…'}</span>
        <span className="caption-hint">{mode?.hint ?? ''}</span>
      </header>

      <p className={caption ? 'caption-text' : 'caption-silent'} aria-live="polite">
        {text}
      </p>

      {caption ? (
        <p className="caption-meta mono">
          {model} · {Math.round(caption.latencyMs)} ms · frame #{caption.frameSeq} ·{' '}
          {caption.priority === 'high' ? 'high priority' : `${caption.priority} priority`}
        </p>
      ) : null}
    </section>
  );
}
