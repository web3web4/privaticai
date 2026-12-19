/**
 * `/ring` — the ring, and what a press means.
 *
 * The live panel sits above the setup on purpose: a pairing session is press, read,
 * name, press again, and the two halves have to be on the same screen. The newest
 * sentence is shown here too, because the only way to know a press did something
 * is to see the thing it changed.
 */
'use client';

import { AppShell } from '../app-shell';
import { CaptionCard } from '../caption-card';
import { RemotePanel } from '../remote-panel';
import { RemoteSettingsForm } from '../remote-settings-form';
import { useHud } from '../use-hud';

export function RingBoard() {
  const hud = useHud();

  return (
    <AppShell hud={hud}>
      <RemotePanel remote={hud.remote} />

      <CaptionCard
        caption={hud.caption}
        silent={hud.silent}
        mode={hud.currentMode}
        running={hud.stats?.running ?? false}
        model={hud.runtime?.model ?? ''}
        language={hud.language}
        rtl={hud.languageRtl}
      />

      <RemoteSettingsForm
        language={hud.language}
        canListen={hud.canListen}
      />
    </AppShell>
  );
}
