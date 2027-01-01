/**
 * Setting up a ring remote, on the Ring page.
 *
 * This is the only place a map is written; every other page only reads it, because
 * a page wearing the ring has to stay simple and a pairing session needs a
 * keyboard. All pages watch the same `localStorage` row, so saving here takes
 * effect on the open page without a reload.
 *
 * Two ways in, one map. Naming a button is the one that works while the ring is on:
 * press, then choose words. The text box under Advanced is the same map seen from the
 * other side, for a button that has to be typed. Both write the same text, so the two
 * can never disagree about what a press means.
 *
 * Deliberately no key listener and no controller: this component draws a choice and
 * explains it, and the naming session takes keys through its own hook. What a press
 * does is decided on the page that mounts the remote, so the two cannot disagree about
 * a rule.
 */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpokenLanguage } from '@web3web4/privatic-core/types';
import {
  isRemoteProfileId,
  profileWarnings,
  REMOTE_LOG_LEVELS,
  REMOTE_PROFILES,
  REMOTE_MAP_STARTER,
  REMOTE_PROFILE_IDS,
  type RemoteLogLevel,
} from '@web3web4/privatic-remote';
import {
  clearRemoteSettings,
  DEFAULT_REMOTE,
  loadRemoteSettings,
  saveRemoteSettings,
  type RemoteSettings,
} from './remote-settings';
import { workingMap } from './remote-learn';
import { RemoteLearnForm } from './remote-learn-form';
import { browserCanRecord } from './use-talk';
import {
  describeMapping,
  resolveProfile,
  webRemoteCapabilities,
} from './use-remote';
import { Note, Notices, Section } from './ui';

/** How the choice is put to a person who has never paired a ring. */
const PROFILE_LABELS: Record<RemoteSettings['profile'], string> = {
  off: 'No ring — the page keeps its own keys',
  'r1-keys': REMOTE_PROFILES['r1-keys'].label,
  'r1-stick': REMOTE_PROFILES['r1-stick'].label,
  custom: 'My own map',
};

/** What each logger level prints, in the panel on the main page. */
const LOG_LABELS: Record<RemoteLogLevel, string> = {
  off: 'Nothing',
  press: 'Only the keys the ring answers',
  all: 'Every key I press',
};

/** `off` first: a browser with no ring must not inherit one from a guess. */
const PROFILE_IDS: RemoteSettings['profile'][] = ['off', ...REMOTE_PROFILE_IDS];
const LOG_LEVELS: RemoteLogLevel[] = [...REMOTE_LOG_LEVELS];

/**
 * @param canListen Whether this page can open a microphone now, so a map that names
 * one can say so before a press rather than after it.
 */
export function RemoteSettingsForm({
  language,
  canListen,
}: {
  language: SpokenLanguage;
  canListen: boolean;
}) {
  const [settings, setSettings] = useState<RemoteSettings>(DEFAULT_REMOTE);
  /** The map being written by hand, kept apart from the saved one until it is saved. */
  const [draft, setDraft] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const stored = loadRemoteSettings();
    setSettings(stored);
    setDraft(stored.map);
    setLoaded(true);
  }, []);

  // A map that changed somewhere else — a button named below, another tab — becomes the
  // text in the box again, so saving the box cannot undo a button already bound.
  useEffect(() => setDraft(settings.map), [settings.map]);

  // Stored in a ref too, so an update written before React has rendered the last
  // one still builds on it: the store is written outside the state updater, which
  // runs during render, and writing there would tell the page's own remote hook to
  // update while this component is rendering.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const update = useCallback((patch: Partial<RemoteSettings>): void => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    saveRemoteSettings(next);
    setSettings(next);
  }, []);

  /**
   * The text a named button is added to: the map this browser uses now.
   *
   * A shipped map is not text anywhere the page can read, so it is rendered back
   * first — see `workingMap`.
   */
  const learnMap = useMemo(
    () => workingMap(settings.profile, settings.map),
    [settings.profile, settings.map],
  );

  const notices = useMemo(() => {
    if (!loaded) return [];
    const { profile, notices: mapNotices } = resolveProfile(
      settings.profile,
      settings.map,
    );
    if (mapNotices.length > 0) return mapNotices;
    if (!profile) return [];
    const reasons: string[] = [];
    if (profile.status === 'assumed') {
      reasons.push(
        `${profile.label}: these codes were written down without the device in hand. Turn the logger on, press every button, and check them.`,
      );
    }
    return [
      ...reasons,
      ...profileWarnings(
        profile,
        webRemoteCapabilities(canListen, browserCanRecord()),
      ).map((w) => w.message),
    ];
  }, [canListen, loaded, settings.map, settings.profile]);

  const mapping = useMemo(
    () =>
      describeMapping(resolveProfile(settings.profile, settings.map).profile),
    [settings.map, settings.profile],
  );

  return (
    <Section
      title="Ring remote"
      description="A Bluetooth ring sends keys, and this browser decides which of them drive the page. The choice is remembered by this browser on this machine, not by the server: keys arrive at whichever window has focus, so a phone wearing a ring and a laptop that is not can be open at the same time."
    >
      <div className="stack gap-4">
        <RemoteLearnForm
          map={learnMap}
          language={language}
          onBind={(map) => update({ profile: 'custom', map })}
        />

        <div className="stack gap-2">
          <label
            htmlFor="remote-profile"
            className="text-micro font-semibold"
          >
            Drive the page with
          </label>
          <select
            id="remote-profile"
            value={settings.profile}
            onChange={(event) => {
              const value = event.currentTarget.value;
              update({ profile: isRemoteProfileId(value) ? value : 'off' });
            }}
          >
            {PROFILE_IDS.map((id) => (
              <option
                key={id}
                value={id}
              >
                {PROFILE_LABELS[id]}
              </option>
            ))}
          </select>
          {settings.profile === 'custom' && (
            <Note>
              This browser uses the map you wrote, not one of the shipped ones.
            </Note>
          )}
        </div>

        <div className="stack gap-2">
          <label
            htmlFor="remote-log"
            className="text-micro font-semibold"
          >
            Key logger
          </label>
          <select
            id="remote-log"
            value={settings.log}
            onChange={(event) => {
              const value = event.currentTarget.value as RemoteLogLevel;
              update({
                log: REMOTE_LOG_LEVELS.includes(value) ? value : 'off',
              });
            }}
          >
            {LOG_LEVELS.map((level) => (
              <option
                key={level}
                value={level}
              >
                {LOG_LABELS[level]}
              </option>
            ))}
          </select>
          <p className="mt-0 mb-0 text-micro text-muted">
            With the logger on, every key this page receives is listed under{' '}
            <strong>Last keys</strong> above, newest first. Naming a button
            above needs none of that: this list is for a key that has to be
            written by hand, under Advanced.
          </p>
        </div>

        {mapping.length > 0 && (
          <div>
            <h3 className="text-micro font-semibold">What each button does</h3>
            <ul className="my-0 ml-0 list-none space-y-1 p-0 text-meta">
              {mapping.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        {notices.length > 0 && <Notices notices={notices} />}

        <details>
          <summary className="cursor-pointer text-micro font-semibold">
            Advanced — the map as text
          </summary>
          {settings.profile === 'custom' ? (
            <form
              className="mt-2 stack gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                update({ map: draft });
              }}
            >
              <label
                htmlFor="remote-map"
                className="text-micro font-semibold"
              >
                Button map
              </label>
              <textarea
                id="remote-map"
                rows={8}
                spellCheck={false}
                className="w-full font-mono text-micro"
                value={draft}
                placeholder={REMOTE_MAP_STARTER}
                onChange={(event) => setDraft(event.currentTarget.value)}
              />
              <p className="mt-0 mb-0 text-micro text-muted">
                One button per line: <code>Enter stop-or-describe</code>. A line
                is the key, then the action, then the mode for <code>mode</code>
                , then <code>hold</code> for a held press. Lines starting with{' '}
                <code>#</code> are notes. A map that is part wrong keeps the
                buttons that do parse, and the lines that do not are listed
                above.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="submit">Save map</button>
                <button
                  type="button"
                  onClick={() => setDraft(REMOTE_MAP_STARTER)}
                >
                  Fill in the starter map
                </button>
              </div>
            </form>
          ) : (
            <Note>
              This browser drives the page with a shipped map, so there is
              nothing to edit here. Choose <strong>My own map</strong> above, or
              name a button at the top of this panel, and the text appears here.
            </Note>
          )}
        </details>

        {settings.profile !== 'off' && (
          <button
            type="button"
            className="self-start"
            onClick={() => {
              clearRemoteSettings();
              setSettings(DEFAULT_REMOTE);
              setDraft('');
            }}
          >
            Forget this browser&apos;s ring
          </button>
        )}
      </div>
    </Section>
  );
}
