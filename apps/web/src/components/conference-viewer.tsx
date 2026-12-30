/**
 * One language of one room, on a screen of its own.
 *
 * The address carries the language, so a second browser pointed at
 * `/conference/de!` shows the German of the same session while the first
 * browser shows everything. Nothing is paired and nothing is stored on the
 * server: every tab already receives every caption over the one event stream,
 * which is why a second screen needs no account, no code and no second engine.
 *
 * There is deliberately no navigation here. A screen at the front of a room
 * shows one thing, and a rail of other sections invites somebody at a lectern
 * to click away from the captions. Getting back is one link.
 *
 * Two rules are worth stating on the page, because both are surprising:
 *
 * - The language shown comes from the address and never changes; the language
 *   spoken out loud is one per browser, so switching speech on here also moves
 *   any other tab of this browser to this language. Two languages from one
 *   speaker are noise, which is the same reason `/conference` insists on it.
 * - The room's microphone belongs to `/conference`. Two tabs sending the same
 *   room would feed the session every sentence twice.
 */
'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { CaptionRecord } from '@web3web4/privatic-core/types';
import type { VarietyDto } from '../shared/protocol';
import { isUnmadeStandard } from './caption-lines';
import { nameOf } from './conference-channels';
import {
  clockTime,
  rowTextTag,
  varietyDirections,
  varietyOf,
  type LanguageDirections,
} from './labels';
import { Note, Notices, Pill } from './ui';
import { useHud } from './use-hud';

/**
 * Sentences on a screen that is read from a distance.
 *
 * More than this and the newest sentence — the only one anybody is waiting for
 * — is scrolled off the top by a wall of older ones.
 */
const MAX_ON_SCREEN = 12;

export function ConferenceViewer({ channel }: { channel: string }) {
  const hud = useHud();
  const session = hud.runtime?.session;
  const varieties = hud.state?.varieties ?? [];
  const directions = varietyDirections(varieties, hud.languageChoices);
  const [copied, setCopied] = useState<'' | 'ok' | 'failed'>('');
  const [fillsScreen, setFillsScreen] = useState(false);

  const open = session?.channels.find((row) => row.id === channel);
  const variety = varieties.find((row) => row.id === varietyOf(channel));
  const name = variety?.name ?? channel;

  const captions = useMemo(
    () =>
      hud.sessionCaptions
        .filter((caption) => caption.channel === channel)
        .sort((left, right) => right.seq - left.seq)
        .slice(0, MAX_ON_SCREEN),
    [hud.sessionCaptions, channel],
  );

  // The browser's own full screen, so a laptop driving a projector shows only
  // captions. It is a request the browser may refuse, and it ends on its own if
  // the page navigates, so it is a convenience and never the only way to fill a
  // screen — the page has no chrome to work around either way.
  useEffect(() => {
    const onChange = (): void =>
      setFillsScreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleScreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  };

  const copy = () => {
    setCopied('');
    navigator.clipboard
      .writeText(window.location.href)
      .then(() => setCopied('ok'))
      .catch(() => setCopied('failed'));
  };

  return (
    <div className="stack min-h-[100dvh] gap-4 p-4 sm:p-6">
      <Notices notices={hud.notices} />

      <header className="inline-wrap items-baseline gap-3 border-b border-line pb-3">
        <h1
          {...rowTextTag(varietyOf(channel), directions)}
          className="m-0 text-title font-strong"
        >
          {name}
        </h1>
        <Pill
          tone={
            !session?.allowed
              ? 'off'
              : session.running
                ? 'ok'
                : open
                  ? 'idle'
                  : 'error'
          }
        >
          {!session
            ? 'no word from the server yet'
            : !session.allowed
              ? 'switched off on this machine'
              : !open
                ? 'not on show in this session'
                : session.running
                  ? 'reading the room'
                  : 'not running'}
        </Pill>
        <span className="text-micro tabular-nums text-muted">
          {captions[0] ? clockTime(captions[0].saidAt) : ''}
        </span>
        <span className="ml-auto inline-wrap items-center gap-3">
          <Link
            href="/conference"
            className="text-micro underline"
          >
            All languages
          </Link>
          <button
            type="button"
            onClick={toggleScreen}
          >
            {fillsScreen ? 'Leave full screen' : 'Full screen'}
          </button>
        </span>
      </header>

      {session && !session.allowed && (
        <Note tone="warn">
          Continuous translation is switched off on this machine, by the server.
          This page cannot turn it back on.
        </Note>
      )}
      {session?.allowed && !open && (
        <Note tone="warn">
          This session does not offer “{channel}”. Ask the person running it to
          add that language, or choose another from{' '}
          <Link
            href="/conference"
            className="underline"
          >
            all languages
          </Link>
          .
        </Note>
      )}
      {session?.allowed && open && (
        <ViewerControls
          hud={hud}
          channel={channel}
          name={name}
          running={session.running}
        />
      )}

      {captions.length === 0 ? (
        <Note>
          {session?.running
            ? 'Nothing in this language yet. It takes a sentence and a short silence before the first caption.'
            : 'Nothing to show yet. Start the session on the conference page.'}
        </Note>
      ) : (
        <ol className="m-0 grid list-none gap-4 p-0">
          {captions.map((caption, index) => (
            <ViewerCaption
              key={caption.seq}
              caption={caption}
              newest={index === 0}
              directions={directions}
              varieties={varieties}
            />
          ))}
        </ol>
      )}

      <footer className="inline-wrap items-center gap-3 border-t border-line pt-3 text-micro text-muted">
        <button
          type="button"
          onClick={copy}
        >
          Copy this address
        </button>
        {copied === 'ok' && (
          <span>Copied. Paste it into the other screen.</span>
        )}
        {copied === 'failed' && (
          <span>
            This browser would not hand over the address. Copy it from the
            address bar instead.
          </span>
        )}
        <span>
          Another screen showing another language: the address of its column on
          the conference page.
        </span>
      </footer>
    </div>
  );
}

/**
 * Whether this screen says the sentences out loud.
 *
 * The switch writes the browser's own follow choice, which is the one place the
 * app records what a browser speaks — see `conference-settings.ts`. Writing it
 * is what makes speech follow the language this address shows, and it is why
 * the note says plainly that other tabs of this browser move with it.
 */
function ViewerControls({
  hud,
  channel,
  name,
  running,
}: {
  hud: ReturnType<typeof useHud>;
  channel: string;
  name: string;
  running: boolean;
}) {
  const speaking = hud.conference.speak && hud.conference.channel === channel;
  return (
    <div className="stack gap-2">
      <label className="flex min-h-control cursor-pointer items-center gap-2 text-meta">
        <input
          type="checkbox"
          role="switch"
          checked={speaking}
          onChange={(event) => {
            if (event.currentTarget.checked) {
              hud.setConferenceChannel(channel);
              hud.setConferenceSpeak(true);
            } else {
              hud.setConferenceSpeak(false);
            }
          }}
        />
        <span className="font-semibold">Say each sentence out loud</span>
      </label>
      {!hud.speechSupported && (
        <Note tone="warn">
          This browser has no speech to offer, so nothing here can be read out.
        </Note>
      )}
      {speaking && hud.conference.channel === channel && (
        <Note>
          Speech is one language per browser: this screen now reads out {name},
          and any other tab of this browser follows it too. On a second screen
          with its own browser, each screen speaks its own language.
        </Note>
      )}
      {running ? null : (
        <Note>
          The session is not running. Start it, and send the room&apos;s
          microphone, on the conference page.
        </Note>
      )}
    </div>
  );
}

function ViewerCaption({
  caption,
  newest,
  directions,
  varieties,
}: {
  caption: CaptionRecord;
  newest: boolean;
  directions: LanguageDirections;
  varieties: readonly VarietyDto[];
}) {
  const unmade = isUnmadeStandard(caption, varieties);
  return (
    <li>
      <p
        className={
          newest
            ? 'm-0 text-caption leading-caption font-caption'
            : 'm-0 text-lead text-muted'
        }
        {...rowTextTag(
          caption.outcome === 'source-only'
            ? caption.roomVariety
            : caption.variety,
          directions,
        )}
      >
        {caption.text}
      </p>
      <p className="mt-1 mb-0 font-mono text-micro tabular-nums text-muted">
        {clockTime(caption.saidAt)}
        {unmade
          ? ` · not ${nameOf(varieties, caption.variety)}, these are the words as said`
          : caption.outcome === 'source-only'
            ? ' · not a translation, the answer was refused'
            : ''}
        {caption.standardRule
          ? ` · ${unmade ? '' : 'made from the words as heard: '}${caption.standardRule}`
          : ''}
        {caption.outcome === 'partial'
          ? ' · a sentence could not be translated'
          : ''}
        {caption.warning ? ` · ${caption.warning}` : ''}
      </p>
    </li>
  );
}
