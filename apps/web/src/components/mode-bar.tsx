/**
 * Mode picker: the web equivalent of the CLI's single-key mode switching.
 *
 * Labels and hints come from core's `MODES` table through the server, so adding
 * a mode in the library adds a button here with no web-app change.
 */
'use client';

import type { AssistMode } from '@web3web4/privatic-core/types';
import type { ModeDto } from '../shared/protocol';

interface Props {
  modes: ModeDto[];
  current: AssistMode | undefined;
  disabled: boolean;
  onSelect: (mode: AssistMode) => void;
}

export function ModeBar({ modes, current, disabled, onSelect }: Props) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Assist mode">
      {modes.map((mode) => (
        <button
          key={mode.key}
          type="button"
          className={
            'flex items-center gap-[0.5em] ' +
            (mode.key === current ? 'border-accent bg-[rgba(77,163,255,0.16)] font-[650]' : '')
          }
          aria-pressed={mode.key === current}
          disabled={disabled}
          title={`${mode.hint} (key ${mode.keyHint})`}
          onClick={() => onSelect(mode.key)}
        >
          <span>{mode.label}</span>
          <kbd className="opacity-80">{mode.keyHint}</kbd>
        </button>
      ))}
    </div>
  );
}
