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
import { HistoryPanel } from './history-panel';
import { Nav } from './nav';
import { sourceLabel, tagline } from './labels';
import { ModeBar } from './mode-bar';
import { StatsStrip } from './stats-strip';
import type { Hud as HudState } from './use-hud';

export function Hud({ hud }: { hud: HudState }) {
  return (
    <div className="mx-auto flex max-w-[1100px] flex-col gap-4 p-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 text-[1.5rem] font-bold tracking-[0.02em]">PrivaticEye</h1>
          <p className="mt-[0.15em] mb-0 text-[0.85rem] text-muted">
            {hud.state
              ? tagline([
                  // `stats.source` is the live source id and arrives with every
                  // event; `runtime.sourceKind` is what the server has been told
                  // to open, used until the engine has something.
                  sourceLabel(hud.stats, hud.runtime?.sourceKind),
                  hud.runtime?.model,
                  'your voice',
                ])
              : 'Connecting…'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Nav />
          <Controls hud={hud} />
        </div>
      </header>

      <ModeBar
        modes={hud.modes}
        current={hud.state?.mode}
        disabled={!hud.connected}
        onSelect={hud.setMode}
      />

      {hud.notices.length ? (
        <div
          className="m-0 rounded-card border border-error bg-[rgba(255,107,107,0.12)] px-3.5 py-1.5"
          role="alert"
        >
          <ul className="m-0 list-disc pl-[1.1rem]">
            {hud.notices.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <main className="grid gap-4 hud:grid-cols-[minmax(0,1.3fr)_minmax(320px,1fr)] hud:items-start">
        <FrameView
          seq={hud.frameSeq}
          stats={hud.stats}
          connected={hud.connected}
          stored={hud.stats?.stored ?? null}
        />
        <div className="flex min-w-0 flex-col gap-4">
          <CaptionCard
            caption={hud.caption}
            silent={hud.silent}
            mode={hud.currentMode}
            running={hud.stats?.running ?? false}
            model={hud.runtime?.model ?? ''}
            rtl={hud.languageRtl}
          />
          <StatsStrip
            stats={hud.stats}
            health={hud.health}
            connected={hud.connected}
            intervalSec={hud.runtime?.intervalSec}
          />
          <HistoryPanel stored={hud.stats?.stored ?? null} />
        </div>
      </main>

      <details className="mt-2 border-t border-line pt-4 [&_summary]:min-h-[44px] [&_summary]:cursor-pointer [&_summary]:text-muted">
        <summary>Details</summary>
        <HealthPanel health={hud.health} onRecheck={hud.recheckHealth} />
        <p className="mt-4 mb-0 text-[0.85rem] text-muted">
          Keys: mode letters from the buttons above, <kbd>Tab</kbd> next mode, <kbd>space</kbd>{' '}
          describe now, <kbd>m</kbd> voice on/off.
        </p>
      </details>
    </div>
  );
}
