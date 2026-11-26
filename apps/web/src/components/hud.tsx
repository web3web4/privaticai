/**
 * The HUD: layout only.
 *
 * Every panel below is presentational and takes plain data; all state and all
 * commands come from {@link useHud}. That split is what makes a second surface
 * (kiosk view, phone layout) a layout file rather than a rewrite.
 */
'use client';

import { CaptionCard } from './caption-card';
import { Controls } from './controls';
import { FrameView } from './frame-view';
import { HealthPanel } from './health-panel';
import { sourceLabel, tagline } from './labels';
import { ModeBar } from './mode-bar';
import { StatsStrip } from './stats-strip';
import type { Hud as HudState } from './use-hud';

export function Hud({ hud }: { hud: HudState }) {
  return (
    <div className="hud">
      <header className="hud-head">
        <div>
          <h1 className="brand">PrivaticEye</h1>
          <p className="tagline">
            {hud.state
              ? tagline([
                  // `stats.source` is the live source id and arrives with every
                  // event; `settings.source` is the configured kind, used until
                  // the engine has opened something.
                  sourceLabel(hud.stats, hud.state.settings.source),
                  hud.state.settings.model,
                  'your voice',
                ])
              : 'Connecting…'}
          </p>
        </div>
        <Controls hud={hud} />
      </header>

      <ModeBar
        modes={hud.modes}
        current={hud.state?.mode}
        disabled={!hud.connected}
        onSelect={hud.setMode}
      />

      {hud.notices.length ? (
        <div className="notices" role="alert">
          <ul>
            {hud.notices.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <main className="hud-body">
        <FrameView seq={hud.frameSeq} stats={hud.stats} connected={hud.connected} />
        <div className="hud-side">
          <CaptionCard
            caption={hud.caption}
            silent={hud.silent}
            mode={hud.currentMode}
            running={hud.stats?.running ?? false}
            model={hud.state?.settings.model ?? ''}
          />
          <StatsStrip
            stats={hud.stats}
            health={hud.health}
            connected={hud.connected}
            intervalSec={hud.state?.settings.intervalSec}
          />
        </div>
      </main>

      <details className="hud-details">
        <summary>Details</summary>
        <HealthPanel health={hud.health} onRecheck={hud.recheckHealth} />
        <p className="keys muted">
          Keys: mode letters from the buttons above, <kbd>Tab</kbd> next mode,{' '}
          <kbd>space</kbd> describe now, <kbd>m</kbd> voice on/off.
        </p>
      </details>
    </div>
  );
}
