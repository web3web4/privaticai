/**
 * `/` — the sentence and the picture behind it.
 *
 * This is the screen a person actually uses, so it keeps what their hand goes to
 * while a sentence is arriving: the mode, the question, and the record preview
 * that proves the sentence was written down. How often the loop runs belongs to
 * `/modes`, beside the modes it paces; the bar above every page still shows the
 * pace it is running at.
 */
'use client';

import Link from 'next/link';
import { AppShell } from '../app-shell';
import { AskBox } from '../controls';
import { CaptionCard } from '../caption-card';
import { DiscardedCard } from '../discarded-card';
import { ExchangeCard, HeardCard } from '../exchange-card';
import { FrameView } from '../frame-view';
import { HistoryPanel } from '../history-panel';
import { PitchStrip } from '../pitch-strip';
import { RingPad } from '../ring-pad';
import { Section } from '../ui';
import { useHud } from '../use-hud';
import { languageDirections } from '../labels';

export function LiveBoard() {
  const hud = useHud();
  const directions = languageDirections(hud.languageChoices);

  return (
    <AppShell hud={hud}>
      <PitchStrip hud={hud} />

      <div className="grid gap-4 hud:grid-live hud:items-start">
        <FrameView
          seq={hud.frameSeq}
          stats={hud.stats}
          connected={hud.connected}
          stored={hud.stats?.stored ?? null}
        />
        <div className="stack min-w-0 gap-4">
          <CaptionCard
            caption={hud.caption}
            silent={hud.silent}
            mode={hud.currentMode}
            running={hud.stats?.running ?? false}
            model={hud.runtime?.model ?? ''}
            language={hud.language}
            rtl={hud.languageRtl}
          />
          <AskBox hud={hud} />
          <DiscardedCard
            discarded={hud.discarded}
            modes={hud.modes}
            language={hud.language}
            rtl={hud.languageRtl}
          />
          {(hud.heard ?? hud.lastTurn) && (
            <Section
              title="Last exchange"
              description="The last sentence that was said here, and what it came back as."
              aside={
                <Link
                  href="/talk"
                  className="text-micro"
                >
                  All of them
                </Link>
              }
            >
              {hud.lastTurn && (
                <ExchangeCard
                  turn={hud.lastTurn}
                  directions={directions}
                  myLanguage={hud.runtime?.talk.my}
                />
              )}
              {hud.heard && (
                <HeardCard
                  heard={hud.heard}
                  directions={directions}
                  myLanguage={hud.runtime?.talk.my}
                />
              )}
            </Section>
          )}
        </div>
      </div>

      <RingPad
        modes={hud.modes}
        current={hud.state?.mode}
        disabled={!hud.connected}
        controls={hud.remote.controls}
        running={hud.stats?.running ?? false}
        voiceOn={hud.speech.speak}
        canListen={hud.canListen}
        listening={hud.mic.phase === 'listening'}
        onSelect={hud.setMode}
        onToggleRun={() => hud.setRunning(!(hud.stats?.running ?? false))}
        onToggleVoice={hud.toggleMute}
        onMic={hud.toggleMic}
      />

      <HistoryPanel
        stored={hud.stats?.stored ?? null}
        directions={directions}
      />
    </AppShell>
  );
}
