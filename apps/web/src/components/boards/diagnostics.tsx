/**
 * `/diagnostics` — what this machine checked, and what it found.
 *
 * Read-only on purpose: every value here has a control on the page that owns it,
 * so this page answers "is it broken, and where" without becoming a second place
 * to configure the same thing. The health check is the command line's own doctor
 * report, with the speech row replaced by what a browser can actually know.
 */
'use client';

import type { ReactNode } from 'react';
import { AppShell } from '../app-shell';
import { HealthPanel } from '../health-panel';
import { StatsStrip } from '../stats-strip';
import { Section, Stat } from '../ui';
import { useHud } from '../use-hud';

export function DiagnosticsBoard() {
  const hud = useHud();
  const runtime = hud.runtime;
  const link = hud.connected
    ? 'live'
    : hud.state
      ? 'reconnecting'
      : 'no server yet';

  return (
    <AppShell hud={hud}>
      <HealthPanel
        health={hud.health}
        onRecheck={hud.recheckHealth}
      />

      <Section
        title="Counters"
        description="What this process has done since it started. The health check below was run by the server, not by this page."
        aside={<span className="text-[0.8rem] text-muted">Link: {link}</span>}
      >
        <StatsStrip
          stats={hud.stats}
          health={hud.health}
          connected={hud.connected}
          intervalSec={runtime?.intervalSec}
        />
      </Section>

      <Section
        title="Running configuration"
        description="What the engine is doing right now, as the server reports it. Each value is changed on the page named beside it."
      >
        <div className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
          <Stat
            label="Source"
            value={runtime ? `${runtime.sourceKind} · ${runtime.device}` : '—'}
          />
          <Stat
            label="Where"
            value={runtime?.ollamaUrl ?? '—'}
          />
          <Stat
            label="Model"
            value={runtime?.model ?? '—'}
          />
          <Stat
            label="Every"
            value={runtime ? `${runtime.intervalSec} s` : '—'}
          />
          <Stat
            label="Hazard scan"
            value={
              runtime
                ? runtime.hazardCheckEvery
                  ? `every ${runtime.hazardCheckEvery} looks`
                  : 'every look'
                : '—'
            }
          />
          <Stat
            label="Repeats"
            value={runtime ? (runtime.dedup ? 'silenced' : 'spoken') : '—'}
          />
          <Stat
            label="Arabic vowels"
            value={
              runtime
                ? runtime.tashkeel
                  ? runtime.tashkeelEngine
                  : 'off'
                : '—'
            }
          />
          <Stat
            label="Record"
            value={
              runtime
                ? runtime.recording
                  ? `on, last ${runtime.historyLimit}`
                  : 'off'
                : '—'
            }
          />
          <Stat
            label="Spoken by default"
            value={runtime ? (runtime.speak ? 'yes' : 'no') : '—'}
          />
        </div>
        <p className="mb-0 mt-4 text-[0.78rem] text-muted">
          Source, model and address are changed on Setup · the pace and repeats
          on Modes · the voice and Arabic vowels on Voice · the record on Record
          · what a new browser does by default on Voice.
        </p>
      </Section>

      <Section
        title="Keys"
        description="What the keyboard does on every page of this app. The same letters drive the terminal."
      >
        <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-[repeat(auto-fit,minmax(18rem,1fr))]">
          <KeyRow keys={hud.modes.map((mode) => mode.keyHint)}>
            Choose that mode. The next look answers as it says.
          </KeyRow>
          <KeyRow keys={['space']}>
            Analyse the picture on screen now. Works while nothing is focused.
          </KeyRow>
          <KeyRow keys={['m']}>Turn this tab’s voice on or off.</KeyRow>
          <KeyRow keys={['tab']}>
            Move to the next control. The mode buttons choose a mode here; in
            the terminal the same key cycles it.
          </KeyRow>
        </ul>
      </Section>
    </AppShell>
  );
}

/**
 * One keyboard row. The mode letters come from the server's mode list, so this
 * can never claim a key a mode no longer has.
 */
function KeyRow({ keys, children }: { keys: string[]; children: ReactNode }) {
  return (
    <li className="flex gap-2 text-[0.85rem] leading-[1.5]">
      <span className="flex shrink-0 gap-1">
        {keys.map((key) => (
          <kbd key={key}>{key}</kbd>
        ))}
      </span>
      <span className="min-w-0 text-muted">{children}</span>
    </li>
  );
}
