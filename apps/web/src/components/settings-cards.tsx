/**
 * One card per thing you can change, each written to sit beside the page that
 * shows its effect: the interval and the dedup switch on Modes, the record file
 * on Record, the camera and the model server on Setup.
 *
 * Nothing here guesses at a result. Every input is seeded from `stats.runtime`,
 * which the server re-sends after a change it accepted, so a change the server
 * refuses leaves the old value on screen and appears as a notice instead. The
 * `key` on each form is what re-seeds an edited input once the new value
 * arrives.
 */
'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { HISTORY_LIMIT_MAX } from '@web3web4/privatic-settings/limits';
import { connectionAdvice } from '../shared/connection';
import { WEB_SOURCE_KINDS, type WebSourceKind } from '../shared/protocol';
import { field, Note, Section, Switch } from './ui';
import type { Sources } from './use-sources';
import type { Hud } from './use-hud';

const SOURCE_LABEL: Record<WebSourceKind, string> = {
  demo: 'Demo frames',
  webcam: 'Camera',
  file: 'Picture folder',
};

const SOURCE_HINT: Record<WebSourceKind, string> = {
  demo: 'Drawn by the machine. Nothing to plug in, nothing to allow.',
  webcam: 'The camera attached to this machine, read by the server.',
  file: 'A folder of pictures the server replays in order.',
};

/**
 * What the system looks at.
 *
 * Switching sources stops the current one and opens the new one, so the picture
 * on Live changes and the camera name in the status bar changes with it.
 */
export function SourceCard({ hud, sources }: { hud: Hud; sources: Sources }) {
  const runtime = hud.runtime;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const kind = field(event, 'kind') as WebSourceKind;
    // Only the field that belongs to the chosen kind is sent; the server fills
    // in its own default when the device is left blank.
    const device =
      kind === 'file' ? field(event, 'dir') : field(event, 'device');
    void hud.setSource(kind, device);
  }

  const deviceSelect =
    sources.devices.length > 0 ? (
      <select
        name="device"
        id="device"
        defaultValue={runtime?.device ?? ''}
        aria-describedby="device-note"
      >
        {sources.devices.map((device) => (
          <option
            key={device.index}
            value={String(device.index)}
          >
            {device.name} (#{device.index})
          </option>
        ))}
      </select>
    ) : (
      <input
        type="text"
        name="device"
        id="device"
        placeholder="0"
        defaultValue={runtime?.device ?? ''}
        aria-describedby="device-note"
      />
    );

  return (
    <Section
      title="Picture source"
      description="What the system looks at. Switching stops the current source and opens the new one."
    >
      <form
        onSubmit={submit}
        className="stack gap-3"
        key={runtime?.sourceKind}
      >
        <div
          className="grid gap-2 sm:grid-cols-3"
          role="radiogroup"
          aria-label="Picture source"
        >
          {WEB_SOURCE_KINDS.map((kind) => (
            <label
              key={kind}
              className="flex min-h-control cursor-pointer items-start gap-2 rounded-card border border-line bg-bg px-3 py-2 text-meta has-checked:border-accent has-checked:border-[2px]"
            >
              <input
                type="radio"
                name="kind"
                value={kind}
                defaultChecked={runtime?.sourceKind === kind}
                className="mt-1"
              />
              <span>
                <span className="block font-semibold">
                  {SOURCE_LABEL[kind]}
                </span>
                <span className="block text-micro text-muted">
                  {SOURCE_HINT[kind]}
                </span>
              </span>
            </label>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="stack gap-2">
            <label
              htmlFor="device"
              className="text-micro font-semibold"
            >
              Camera
            </label>
            {deviceSelect}
            <span
              id="device-note"
              className="text-micro text-muted"
            >
              {sources.devicesError
                ? sources.devicesError
                : sources.loading
                  ? 'Looking for cameras…'
                  : sources.devices.length === 0
                    ? 'No camera reported by this machine. Type its number if you know it.'
                    : 'Choose another camera to switch without restarting.'}
            </span>
          </div>
          <div className="stack gap-2">
            <label
              htmlFor="dir"
              className="text-micro font-semibold"
            >
              Picture folder
            </label>
            <input
              type="text"
              name="dir"
              id="dir"
              placeholder="./frames"
              defaultValue={
                runtime?.sourceKind === 'file' ? runtime.device : ''
              }
            />
            <span className="text-micro text-muted">
              Path the server can read: .jpg, .jpeg, .png or .webp files.
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="submit">Switch source</button>
          <button
            type="button"
            onClick={() => void sources.reload()}
          >
            Reload list
          </button>
        </div>
        <Note>
          A camera plugged in after this page opened appears after Reload list —
          the list is not live.
        </Note>
      </form>
    </Section>
  );
}

/**
 * Where the model runs, and the token that unlocks it when it is not on this
 * machine.
 *
 * The address is the only part the server can show back. The token is held by
 * this browser tab alone, so the field is seeded from the tab and the advice
 * below is computed here, where the page's own security state is known.
 */
function EndpointForm({
  url,
  token,
  onSubmit,
}: {
  url: string;
  token: string;
  onSubmit: (url: string, authorization?: string) => void;
}) {
  const [draft, setDraft] = useState(url);
  // The browser answers this only after mount. Assuming a secure page first
  // keeps the server render and the first paint quiet.
  const [pageIsSecure, setPageIsSecure] = useState(true);
  useEffect(() => setPageIsSecure(window.isSecureContext), []);
  const advice = connectionAdvice(draft, pageIsSecure);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = field(event, 'url');
    if (!next) return;
    // The field starts empty when a token is held, so blank means "unchanged"
    // rather than "delete it". Clearing takes the explicit button.
    const tokenField = new FormData(event.currentTarget).get('token');
    const authorization =
      typeof tokenField === 'string' && tokenField
        ? tokenField.trim()
        : undefined;
    onSubmit(next, authorization);
  }

  return (
    <form
      onSubmit={submit}
      className="stack gap-2"
    >
      <label
        htmlFor="url"
        className="text-micro font-semibold"
      >
        Model address
      </label>
      <input
        type="text"
        name="url"
        id="url"
        inputMode="url"
        placeholder="http://127.0.0.1:11434"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      {advice && <Note tone="warn">{advice}</Note>}
      <label
        htmlFor="token"
        className="mt-1 text-micro font-semibold"
      >
        Access token
      </label>
      <input
        type="password"
        name="token"
        id="token"
        autoComplete="off"
        spellCheck={false}
        placeholder={
          token
            ? 'Saved in this tab — unchanged'
            : 'Only if the server needs one'
        }
      />
      <Note>
        Leave the address as it is to keep using the model this server started
        with. A token is never sent back to the page: it stays in this browser
        tab and is gone when the tab closes.
      </Note>
      <div className="flex gap-2">
        <button type="submit">Save</button>
        {token && (
          <button
            type="button"
            onClick={() => onSubmit(draft, '')}
          >
            Forget token
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * Where the models run. Which of them does what is chosen on Models.
 */
export function ServerCard({ hud }: { hud: Hud }) {
  return (
    <Section
      title="Model server"
      description="Where the models run. A change applies to the next frame."
      aside={
        <Link
          href="/models"
          className="text-micro underline"
        >
          Choose models
        </Link>
      }
    >
      <EndpointForm
        url={hud.runtime?.ollamaUrl ?? ''}
        token={hud.endpointToken}
        onSubmit={hud.setEndpoint}
      />
    </Section>
  );
}

/**
 * How often a picture is looked at, and how often a hazard scan is forced.
 *
 * Both are engine-loop settings, so they sit on the page that shows which mode
 * is standing: a person choosing what to look for is the person who decides how
 * often to look.
 */
export function TimingCard({ hud }: { hud: Hud }) {
  const runtime = hud.runtime;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const interval = Number(field(event, 'interval'));
    const hazard = Number(field(event, 'hazard'));
    if (Number.isFinite(interval) && interval > 0)
      void hud.setIntervalSec(interval);
    if (Number.isInteger(hazard) && hazard >= 0) void hud.setHazard(hazard);
  }

  return (
    <Section
      title="How often it looks"
      description="The loop’s pace, and how often a hazard check is forced whatever mode is standing."
    >
      <form
        onSubmit={submit}
        className="grid items-start gap-4 sm:grid-cols-2"
        key={`${runtime?.intervalSec}/${runtime?.hazardCheckEvery}`}
      >
        <div className="stack gap-2">
          <label
            htmlFor="interval"
            className="text-micro font-semibold"
          >
            Look every (seconds)
          </label>
          {/* `step="any"`: the seconds bound is the server's, not the field's. A
              fixed step would make whole seconds invalid, because the minimum
              is 0.2, and the browser would refuse to submit the form. */}
          <input
            type="number"
            name="interval"
            id="interval"
            min={0.2}
            max={3600}
            step="any"
            defaultValue={runtime?.intervalSec ?? ''}
          />
        </div>
        <div className="stack gap-2">
          <label
            htmlFor="hazard"
            className="text-micro font-semibold"
          >
            Hazard scan every N looks
          </label>
          <input
            type="number"
            name="hazard"
            id="hazard"
            min={0}
            max={1000}
            step={1}
            defaultValue={runtime?.hazardCheckEvery ?? ''}
          />
          <Note>0 forces a hazard scan on every look.</Note>
        </div>
        <div className="sm:col-span-2">
          <button type="submit">Save timing</button>
        </div>
      </form>
    </Section>
  );
}

/**
 * Whether a repeated sentence is silenced.
 *
 * Next to the mode list on purpose: repeats are a property of the mode that is
 * standing, and turning this off only lasts until the mode changes.
 */
export function DedupCard({ hud }: { hud: Hud }) {
  return (
    <Section
      title="Silence when nothing changed"
      description="Most looks repeat the last sentence. This decides whether a repeat is spoken again."
    >
      <Switch
        checked={hud.runtime?.dedup ?? true}
        onChange={(on) => void hud.setDedup(on)}
        label={
          hud.runtime?.dedup
            ? 'Do not repeat the same sentence'
            : 'Speak every look'
        }
      />
      <Note>
        With repeats silenced, a quiet stretch means nothing changed — the
        caption and the terminal say so too. It stays as you left it until the
        mode changes.
      </Note>
    </Section>
  );
}

/**
 * The record: whether it is written, where, and how much of it is kept.
 *
 * This is the only card that touches a file the command line shares, so the path
 * it prints is the server's answer from `/api/sources`, not a guess.
 */
export function RecordCard({ hud, sources }: { hud: Hud; sources: Sources }) {
  const runtime = hud.runtime;

  async function clearRecord() {
    if (
      !window.confirm(
        'Delete every picture and result in the record? This cannot be undone.',
      )
    ) {
      return;
    }
    await hud.clearRecord();
    sources.reload();
  }

  return (
    <Section
      title="Keep a record"
      description="Every picture, the exact words sent to the model and the answer, in a file on this machine."
      aside={
        <span className="text-micro text-muted">
          {runtime?.recording
            ? `${hud.stats?.stored ?? 0} ${hud.stats?.stored === 1 ? 'analysis' : 'analyses'} kept`
            : 'not recording'}
        </span>
      }
    >
      <Switch
        checked={runtime?.recording ?? false}
        onChange={(on) => void hud.setRecord(on)}
        label="Write every analysis"
      />
      {sources.recordPath && (
        <p className="mt-2 mb-0 break-all font-mono text-micro text-muted">
          {sources.recordPath}
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const rows = Number(field(event, 'rows'));
          if (Number.isInteger(rows) && rows >= 1)
            void hud.setHistoryLimit(rows);
        }}
        className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4"
        key={runtime?.historyLimit}
      >
        <div className="stack min-w-[9rem] gap-2">
          <label
            htmlFor="rows"
            className="text-micro font-semibold"
          >
            Keep the last N analyses
          </label>
          <input
            type="number"
            name="rows"
            id="rows"
            min={1}
            max={HISTORY_LIMIT_MAX}
            step={1}
            defaultValue={runtime?.historyLimit ?? ''}
          />
        </div>
        <button type="submit">Save limit</button>
      </form>
      <Note>
        Older analyses are dropped when the record passes this number.
      </Note>
      <div className="mt-4 inline-wrap gap-3 border-t border-line pt-4">
        <button
          type="button"
          onClick={() => void clearRecord()}
          disabled={!runtime?.recording}
        >
          Delete the record
        </button>
        <span className="text-micro text-muted">
          {runtime?.recording
            ? 'Clears the file and starts counting again.'
            : 'Turn the record on to clear it.'}
        </span>
      </div>
    </Section>
  );
}

/**
 * Which settings this machine remembers, and the two ways of forgetting them.
 *
 * The server's file is shared by every browser and by the command line, so
 * forgetting it is one action; what a browser holds on its own — the voice
 * choice, the endpoint and its token — is another, and one must not do the
 * other's job.
 */
export function MemoryCard({ hud }: { hud: Hud }) {
  const runtime = hud.runtime;
  const file = runtime?.settingsFile ?? null;

  function reset() {
    if (
      !window.confirm(
        'Forget every setting chosen on these pages and go back to the values the server started with? The next start uses them too.',
      )
    ) {
      return;
    }
    void hud.resetStoredSettings();
  }

  function clearBrowser() {
    if (
      !window.confirm(
        'Forget what this browser remembers: the voice choices and the endpoint?',
      )
    ) {
      return;
    }
    void hud.clearBrowserSettings();
  }

  return (
    <Section
      title="Remembered settings"
      description="Every change made on these pages is kept on the machine that runs the server, so the next start behaves the same way."
    >
      <div className="inline-wrap gap-3">
        <button
          type="button"
          onClick={reset}
          disabled={!file}
        >
          Reset to server defaults
        </button>
        <span className="text-micro text-muted">
          {file
            ? 'Deletes every remembered value and starts from the environment the server was launched with.'
            : 'Remembering is switched off, so there is nothing to reset.'}
        </span>
      </div>
      {file && (
        <p className="mt-2 mb-0 break-all font-mono text-micro text-muted">
          {file}
        </p>
      )}

      <div className="mt-4 inline-wrap gap-3 border-t border-line pt-4">
        <button
          type="button"
          onClick={clearBrowser}
        >
          Clear this browser&rsquo;s settings
        </button>
        <span className="text-micro text-muted">
          Forgets the voice choices and the model address and token held in this
          browser tab.
        </span>
      </div>
    </Section>
  );
}
