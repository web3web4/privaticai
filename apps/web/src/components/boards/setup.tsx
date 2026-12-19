/**
 * `/setup` — what the engine runs on, changed while it runs.
 *
 * The order is the order a machine is actually stood up: what it looks at, which
 * model answers, then what the machine remembers about both. Everything here is
 * the server's own state: each card is seeded from `stats.runtime`, the values the
 * server re-sends after it accepts a change, so a refused change leaves the old
 * value on screen and says so in the notice line.
 */
'use client';

import { AppShell } from '../app-shell';
import { MemoryCard, ModelCard, SourceCard } from '../settings-cards';
import { Note, Section } from '../ui';
import { useSources } from '../use-sources';
import { useHud } from '../use-hud';

export function SetupBoard() {
  const hud = useHud();
  const sources = useSources();

  return (
    <AppShell hud={hud}>
      <SourceCard
        hud={hud}
        sources={sources}
      />
      <ModelCard
        hud={hud}
        sources={sources}
      />
      <MemoryCard hud={hud} />

      <Section
        title="Where a value came from"
        description="A value typed as a flag when the server was started, a value stored by these pages, and a value in the environment file — in that order."
      >
        <ul className="m-0 flex list-disc flex-col gap-2 pl-4 text-[0.85rem] text-muted">
          <li>
            A flag the command line was started with wins over everything else.
          </li>
          <li>
            Next, the value stored on this machine by these pages. It is written
            the first time a control is used here.
          </li>
          <li>
            Last, the environment file the server was launched with. It is the
            starting point, not the current answer.
          </li>
        </ul>
        <Note>
          {hud.runtime?.settingsFile
            ? 'Reset to server defaults above forgets the stored values, so the environment file answers again.'
            : 'Remembering is switched off on this server, so the environment file owns every value.'}
        </Note>
      </Section>
    </AppShell>
  );
}
