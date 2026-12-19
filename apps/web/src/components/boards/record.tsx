/**
 * `/record` — what was seen, what was asked, what came back.
 *
 * The switch that writes the file sits above the rows it produces, because the
 * question this page answers is "why did it say that", and the answer is either a
 * row or the fact that nothing was being kept. The file is the same one the
 * terminal writes, so the path shown is the server's own answer.
 */
'use client';

import { AppShell } from '../app-shell';
import { HistoryBrowser } from '../history-browser';
import { languageDirections } from '../labels';
import { RecordCard } from '../settings-cards';
import { useSources } from '../use-sources';
import { useHud } from '../use-hud';

export function RecordBoard() {
  const hud = useHud();
  const sources = useSources();

  return (
    <AppShell hud={hud}>
      <RecordCard
        hud={hud}
        sources={sources}
      />
      <HistoryBrowser directions={languageDirections(hud.languageChoices)} />
    </AppShell>
  );
}
