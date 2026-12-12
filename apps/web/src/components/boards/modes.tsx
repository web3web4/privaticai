/**
 * `/modes` — what to look for, and how often.
 *
 * The modes are drawn where the ring's buttons are, in the ring's three groups, and
 * the same arrangement the picker under the picture on `/Live` uses: a person chooses a
 * mode here by its hint and presses it there by where it sits. Nothing here names a
 * mode: the labels, the hints and the keys come from core's `MODES` table through the
 * server, so a mode added in the library appears as a cell with no change to this
 * file, under a heading that says no button of the ring carries it. The pace of the
 * loop belongs here too, because a person changes it while deciding what to look for.
 */
'use client';

import { AppShell } from '../app-shell';
import { RingPad } from '../ring-pad';
import { DedupCard, TimingCard } from '../settings-cards';
import { Section } from '../ui';
import { useHud } from '../use-hud';

export function ModesBoard() {
  const hud = useHud();
  const running = hud.stats?.running ?? false;

  return (
    <AppShell hud={hud}>
      <Section
        title="What to look for"
        description="The standing instruction the model is given. Choosing one takes effect on the next look; the same one is a press of the ring button named in a card's tooltip. Asking your own question happens on the Live page, beside the picture it is about."
      >
        <RingPad
          modes={hud.modes}
          current={hud.state?.mode}
          disabled={!hud.connected}
          controls={hud.remote.controls}
          running={running}
          voiceOn={hud.speech.speak}
          canListen={hud.canListen}
          listening={hud.mic.phase === 'listening'}
          showHint
          onSelect={hud.setMode}
          onToggleRun={() => hud.setRunning(!running)}
          onToggleVoice={hud.toggleMute}
          onMic={hud.toggleMic}
        />
      </Section>

      <TimingCard hud={hud} />
      <DedupCard hud={hud} />
    </AppShell>
  );
}
