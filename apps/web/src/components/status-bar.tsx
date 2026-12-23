/**
 * The line that is true right now, wherever in the app you are.
 *
 * It is the answer to "is it still working, and what is it looking at", so it
 * stays on screen on every page and reads only from `stats` — the values the
 * server re-sends with every event. The startup snapshot in `state.settings` is
 * never used here, otherwise a changed interval or model would keep showing the
 * value the server booted with.
 *
 * A chip that reports something the person can change is a link to the page
 * that owns it. Each setting stays in exactly one place, but the bar is the one
 * element guaranteed to be on screen everywhere, so no setting is more than one
 * tap from anywhere and nothing has to be duplicated onto the Live page.
 *
 * Not a live region: the caption is the one thing worth announcing, and a bar of
 * counters would talk over it.
 */
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { DescribeButton, RunButton, VoiceButton } from './controls';
import { navLabel } from './nav';
import { statusItems } from './status';
import { Pill } from './ui';
import type { Hud } from './use-hud';

export function StatusBar({ hud }: { hud: Hud }) {
  const pathname = usePathname();
  const items = statusItems({
    stats: hud.stats,
    modes: hud.modes,
    connected: hud.connected,
    hasState: hud.state !== null,
    mode: hud.state?.mode,
    language: hud.language,
    languages: hud.languageChoices,
    lastNotice: hud.notices.at(-1) ?? '',
    voiceIsOn: hud.speech.speak,
    ring: hud.remote.settings.profile,
  });
  const running = hud.stats?.running ?? false;

  /*
   * Two groups, not one box: the shell gives the buttons the first line, beside
   * the name, and the values the whole width below it. Ten values in a box that
   * shares its line needs four lines of chips; given the width it needs two.
   */
  return (
    <>
      <div className="app-status-items">
        {items.map((item) => {
          const pill = (
            <Pill tone={item.tone}>
              <span className="app-status-label">{item.label}</span>
              {item.value}
            </Pill>
          );
          if (!item.href) {
            return (
              <span
                key={item.id}
                className="min-w-0"
              >
                {pill}
              </span>
            );
          }
          // Marked disabled rather than removed when you are already on the
          // page: the chip is still the truth about the value, it is only not
          // a way to go anywhere.
          const here = pathname === item.href;
          return (
            <Link
              key={item.id}
              href={item.href}
              className="min-w-0 rounded-md"
              aria-disabled={here || undefined}
              tabIndex={here ? -1 : undefined}
              title={
                here ? undefined : `Change on the ${navLabel(item.href)} page`
              }
            >
              {pill}
            </Link>
          );
        })}
      </div>
      <div className="app-status-actions">
        <RunButton
          running={running}
          disabled={!hud.connected}
          onToggle={() => hud.setRunning(!running)}
        />
        <DescribeButton
          disabled={!hud.connected}
          onDescribe={() => hud.describeNow()}
        />
        <VoiceButton
          on={hud.speech.speak}
          onToggle={hud.toggleMute}
        />
      </div>
    </>
  );
}
