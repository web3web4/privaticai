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
    <div className="mode-bar" role="group" aria-label="Assist mode">
      {modes.map((mode) => (
        <button
          key={mode.key}
          type="button"
          className={mode.key === current ? 'mode is-current' : 'mode'}
          aria-pressed={mode.key === current}
          disabled={disabled}
          title={`${mode.hint} (key ${mode.keyHint})`}
          onClick={() => onSelect(mode.key)}
        >
          <span className="mode-label">{mode.label}</span>
          <kbd>{mode.keyHint}</kbd>
        </button>
      ))}
    </div>
  );
}
