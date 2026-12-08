/**
 * Settings page body — everything the CLI can be started with, changeable here.
 *
 * Each control posts one command and does not guess the result: the inputs are
 * driven by `stats.runtime`, which the server re-sends after every accepted
 * change. A change the server refuses therefore leaves the old value on screen
 * and appears as a notice instead.
 */
'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { connectionAdvice } from '../shared/connection';
import { WEB_SOURCE_KINDS, type WebSourceKind } from '../shared/protocol';
import { useHud } from './use-hud';
import { useSources } from './use-sources';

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

/** Text of the first non-empty field in a submitted form. */
function field(form: FormEvent<HTMLFormElement>, name: string): string {
  const value = new FormData(form.currentTarget).get(name);
  return typeof value === 'string' ? value.trim() : '';
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="m-0 rounded-card border border-line bg-panel p-[1rem] sm:p-5">
      <h2 className="mt-0 mb-1 text-[1rem] font-bold">{title}</h2>
      <p className="mt-0 mb-4 text-[0.8rem] text-muted">{description}</p>
      {children}
    </section>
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
      typeof tokenField === 'string' && tokenField ? tokenField.trim() : undefined;
    onSubmit(next, authorization);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label htmlFor="url" className="text-[0.8rem] font-[600]">
        Model address
      </label>
      <input
        type="text"
        name="url"
        id="url"
        inputMode="url"
        placeholder="http://127.0.0.1:11434"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      {advice && <Note tone="warn">{advice}</Note>}
      <label htmlFor="token" className="mt-1 text-[0.8rem] font-[600]">
        Access token
      </label>
      <input
        type="password"
        name="token"
        id="token"
        autoComplete="off"
        spellCheck={false}
        placeholder={token ? 'Saved in this tab — unchanged' : 'Only if the server needs one'}
      />
      <Note>
        Leave the address as it is to keep using the model this server started with. A token is
        never sent back to the page: it stays in this browser tab and is gone when the tab closes.
      </Note>
      <div className="flex gap-2">
        <button type="submit">Save</button>
        {token && (
          <button type="button" onClick={() => onSubmit(draft, '')}>
            Forget token
          </button>
        )}
      </div>
    </form>
  );
}

/** Small grey line under a control: the server's answer, or why a list is empty. */
function Note({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' }) {
  return (
    <p
      className={`m-0 mt-[0.4rem] text-[0.75rem] ${tone === 'warn' ? 'text-warn' : 'text-muted'}`}
      role={tone === 'warn' ? 'status' : undefined}
    >
      {children}
    </p>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-[0.75rem] text-muted">{label}</span>
      <span className="break-words text-[0.85rem] font-[600]">{children}</span>
    </div>
  );
}

/**
 * The Arabic vowelling pass: whether it runs, and which model does it.
 *
 * This is the only place the page answers "is the text I hear actually voweled".
 * The pass is fixed at startup, so the values come from the startup snapshot and
 * are labelled as such; the page does not offer a switch it cannot honour.
 */
function TashkeelSection({
  enabled,
  model,
  installed,
  modelsError,
}: {
  enabled: boolean;
  model: string;
  installed: string[] | null;
  modelsError: string | null;
}) {
  const missing = installed !== null && !installed.includes(model);
  return (
    <Section
      title="Arabic pronunciation"
      description="A second text-only pass adds the short vowels, shadda and hamza writing that make an Arabic sentence pronounceable."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label="Status">
          {enabled ? (
            <span className="text-ok">On for Arabic</span>
          ) : (
            <span className="text-warn">Off</span>
          )}
        </Labelled>
        <Labelled label="Vowelling model">
          <span className="font-mono text-[0.8rem]">{model}</span>
        </Labelled>
      </div>
      {!enabled && (
        <Note>
          Arabic is spoken exactly as the vision model writes it. Set{' '}
          <code>PRIVATIC_TASHKEEL=1</code> before starting the server to add the pass.
        </Note>
      )}
      {enabled && missing && (
        <Note tone="warn">
          <code>{model}</code> is not installed at this address, so every Arabic sentence is spoken
          as written. Install it with <code>ollama pull {model}</code>, or point{' '}
          <code>PRIVATIC_TASHKEEL_MODEL</code> at a model you have.
        </Note>
      )}
      {enabled && !missing && !modelsError && (
        <Note>
          Applied to Arabic sentences before they are spoken, and the words are kept in place even
          if the pass answers badly. Hazard warnings skip it, so they stay fast. Other languages are
          unaffected.
        </Note>
      )}
    </Section>
  );
}

export function SettingsForm() {
  const hud = useHud();
  const sources = useSources();
  const runtime = hud.runtime;

  function submitSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const kind = field(event, 'kind') as WebSourceKind;
    // Only the field that belongs to the chosen kind is sent; the server fills
    // in its own default when the device is left blank.
    const device = kind === 'file' ? field(event, 'dir') : field(event, 'device');
    void hud.setSource(kind, device);
  }

  function submitModel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const model = field(event, 'model');
    if (model) void hud.setModel(model);
  }

  function submitTiming(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const interval = Number(field(event, 'interval'));
    const hazard = Number(field(event, 'hazard'));
    if (Number.isFinite(interval) && interval > 0) void hud.setIntervalSec(interval);
    if (Number.isInteger(hazard) && hazard >= 0) void hud.setHazard(hazard);
  }

  async function clearRecord() {
    if (!window.confirm('Delete every picture and result in the record? This cannot be undone.')) {
      return;
    }
    await hud.clearRecord();
    sources.reload();
  }

  const deviceSelect =
    sources.devices.length > 0 ? (
      <select name="device" id="device" defaultValue={runtime?.device ?? ''}>
        {sources.devices.map((device) => (
          <option key={device.index} value={String(device.index)}>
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
    <div className="flex flex-col gap-4">
      {hud.notices.length > 0 && (
        <div
          role="alert"
          className="rounded-card border border-warn/50 bg-warn/10 px-[0.9rem] py-[0.7rem] text-[0.82rem] text-warn"
        >
          <ul className="m-0 flex list-disc flex-col gap-1 pl-4">
            {hud.notices.map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
          </ul>
        </div>
      )}

      <Section
        title="Picture source"
        description="What the system looks at. Switching stops the current source and opens the new one."
      >
        <form onSubmit={submitSource} className="flex flex-col gap-3" key={runtime?.sourceKind}>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Picture source">
            {WEB_SOURCE_KINDS.map((kind) => (
              <label
                key={kind}
                className="flex min-h-[44px] cursor-pointer items-start gap-2 rounded-card border border-line bg-bg px-3 py-2 text-[0.85rem] has-checked:border-accent has-checked:border-[2px]"
              >
                <input
                  type="radio"
                  name="kind"
                  value={kind}
                  defaultChecked={runtime?.sourceKind === kind}
                  className="mt-[0.25rem]"
                />
                <span>
                  <span className="block font-[600]">{SOURCE_LABEL[kind]}</span>
                  <span className="block text-[0.75rem] text-muted">{SOURCE_HINT[kind]}</span>
                </span>
              </label>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <label htmlFor="device" className="text-[0.8rem] font-[600]">
                Camera
              </label>
              {deviceSelect}
              <span id="device-note" className="text-[0.75rem] text-muted">
                {sources.devicesError
                  ? sources.devicesError
                  : sources.loading
                    ? 'Looking for cameras…'
                    : sources.devices.length === 0
                      ? 'No camera reported by this machine. Type its number if you know it.'
                      : 'Choose another camera to switch without restarting.'}
              </span>
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="dir" className="text-[0.8rem] font-[600]">
                Picture folder
              </label>
              <input
                type="text"
                name="dir"
                id="dir"
                placeholder="./frames"
                defaultValue={runtime?.sourceKind === 'file' ? runtime.device : ''}
              />
              <span className="text-[0.75rem] text-muted">
                Path the server can read: .jpg, .jpeg, .png or .webp files.
              </span>
            </div>
          </div>

          <div>
            <button type="submit">Switch source</button>
          </div>
        </form>
      </Section>

      <Section
        title="Model"
        description="Which local model answers, and where it lives. Both apply to the next frame."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <form onSubmit={submitModel} className="flex flex-col gap-2" key={runtime?.model}>
            <label htmlFor="model" className="text-[0.8rem] font-[600]">
              Model
            </label>
            <input
              type="text"
              name="model"
              id="model"
              list="model-names"
              placeholder="qwen3-vl:4b"
              defaultValue={runtime?.model ?? ''}
            />
            <datalist id="model-names">
              {(sources.models ?? []).map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
            {sources.modelsError && <Note tone="warn">{sources.modelsError}</Note>}
            {!sources.modelsError && sources.models && sources.models.length === 0 && (
              <Note>No model is installed at this address yet.</Note>
            )}
            <div>
              <button type="submit">Use model</button>
            </div>
          </form>

          <EndpointForm
            url={runtime?.ollamaUrl ?? ''}
            token={hud.endpointToken}
            onSubmit={hud.setEndpoint}
          />
        </div>
      </Section>

      {hud.state && (
        <TashkeelSection
          enabled={hud.state.settings.tashkeel}
          model={hud.state.settings.tashkeelModel}
          installed={sources.models}
          modelsError={sources.modelsError}
        />
      )}

      <Section
        title="Analysis"
        description="How often a picture is looked at, and how often a hazard scan is forced."
      >
        <form
          onSubmit={submitTiming}
          className="grid items-start gap-4 sm:grid-cols-2"
          key={`${runtime?.intervalSec}/${runtime?.hazardCheckEvery}`}
        >
          <div className="flex flex-col gap-2">
            <label htmlFor="interval" className="text-[0.8rem] font-[600]">
              Look every (seconds)
            </label>
            <input
              type="number"
              name="interval"
              id="interval"
              min={0.2}
              max={3600}
              step={0.5}
              defaultValue={runtime?.intervalSec ?? ''}
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="hazard" className="text-[0.8rem] font-[600]">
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

        <div className="mt-4 border-t border-line pt-4">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-[0.85rem]">
            <input
              type="checkbox"
              role="switch"
              checked={runtime?.dedup ?? true}
              onChange={(event) => void hud.setDedup(event.currentTarget.checked)}
            />
            <span className="font-[600]">Stay quiet when nothing changed</span>
          </label>
          <Note>
            Turn this off to hear every single look, including repeats. It stays off until you
            change the mode.
          </Note>
        </div>
      </Section>

      <Section
        title="Record"
        description="Every picture, the exact words sent to the model and the answer, kept in a file on this machine."
      >
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-[0.85rem]">
          <input
            type="checkbox"
            role="switch"
            checked={runtime?.recording ?? false}
            onChange={(event) => void hud.setRecord(event.currentTarget.checked)}
          />
          <span className="font-[600]">Keep a record</span>
        </label>
        {sources.recordPath && (
          <p className="mt-2 mb-0 break-all font-mono text-[0.75rem] text-muted">
            {sources.recordPath}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <button type="button" onClick={() => void clearRecord()} disabled={!runtime?.recording}>
            Delete the record
          </button>
          <span className="text-[0.75rem] text-muted">
            {runtime?.recording
              ? 'Clears the file and starts counting again.'
              : 'Turn the record on to clear it.'}
          </span>
        </div>
      </Section>
    </div>
  );
}
