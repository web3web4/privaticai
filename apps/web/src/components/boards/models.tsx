/**
 * `/models` — which model does each job, what is downloaded and what could be.
 *
 * Every choice switches as soon as it is made. A choice of a model is made here
 * and nowhere else; the pages that use one link to this page. Voices are the one
 * part that is not an Ollama model: they belong to this browser's operating
 * system, so they cannot be downloaded from a page.
 */
'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  isTashkeelEngine,
  TASHKEEL_ENGINES,
  vowellersFor,
  type LocalVowellerName,
  type SpokenLanguage,
  type TashkeelEngine,
  type TashkeelSelection,
} from '@web3web4/privatic-core/types';
import { sameModel } from '../../shared/models';
import type { SpeechEngineDto } from '../../shared/protocol';
import { AppShell } from '../app-shell';
import { LONG_CONTEXT } from '../model-rows';
import { DownloadProgress, ModelSection } from '../model-section';
import { speak, voicesFor } from '../speech';
import { field, Note, Section, Switch } from '../ui';
import { useSources, type Sources } from '../use-sources';
import { useHud, type Hud } from '../use-hud';

const SAMPLE: Record<SpokenLanguage, string> = {
  en: 'This is how I sound.',
  de: 'So klinge ich.',
  ar: 'هكذا يبدو صوتي.',
  tr: 'Sesim böyle.',
};

const JUMPS = [
  ['vision', 'Camera'],
  ['speech', 'Speech to text'],
  ['translate', 'Translation'],
  ['tashkeel', 'Arabic tashkeel'],
  ['voice', 'Voice'],
] as const;

/** How each local voweller is named, and the command that installs it. */
const VOWELLERS: Record<LocalVowellerName, { label: string; install: string }> =
  {
    ichkil: {
      label: 'Ichkil',
      install: 'pnpm --filter @web3web4/privatic-core add ichkil',
    },
    catt: { label: 'CATT', install: 'pnpm tashkeel:setup' },
    kuwain: { label: 'Kuwain', install: 'pnpm tashkeel:setup' },
  };
const VOWELLER_NAMES: readonly LocalVowellerName[] = [
  'ichkil',
  'catt',
  'kuwain',
];
const ENGINE_LABELS: Record<TashkeelEngine, string> = {
  ichkil: 'Ichkil',
  catt: 'CATT',
  kuwain: 'Kuwain',
  llm: 'Text model',
};

export function ModelsBoard() {
  const hud = useHud();
  const runtime = hud.runtime;
  // A finished download and another server both change what is installed.
  const sources = useSources(
    [
      runtime?.ollamaUrl ?? '',
      ...(runtime?.downloads ?? []).map((d) => d.model),
    ].join(' '),
  );

  if (!runtime) {
    return (
      <AppShell hud={hud}>
        <p
          className="m-0 text-meta text-muted"
          role="status"
        >
          Waiting for the server…
        </p>
      </AppShell>
    );
  }

  const { talk, session } = runtime;
  const shared = { hud, sources };

  return (
    <AppShell hud={hud}>
      <nav
        aria-label="Jobs on this page"
        className="flex flex-wrap gap-x-4 gap-y-1 text-meta"
      >
        {JUMPS.map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            className="min-h-control content-center underline"
          >
            {label}
          </a>
        ))}
      </nav>
      <ServerModels {...shared} />

      <ModelSection
        {...shared}
        job="vision"
        title="Camera answers"
        description="Looks at the picture and writes the sentence."
        slots={[
          {
            id: 'vision-model',
            label: 'Live camera',
            model: runtime.model,
            onChange: hud.setModel,
          },
        ]}
      />

      <ModelSection
        {...shared}
        job="speech"
        title="Speech to text"
        description="Turns what the microphone hears into words. It has to take audio."
        slots={[
          ...(talk.allowed
            ? [
                {
                  id: 'talk-speech-model',
                  label: 'Talk and Translate',
                  model: talk.speechModel,
                  onChange: (model: string) =>
                    hud.setTalkModels(model, talk.textModel),
                },
              ]
            : []),
          ...(session.allowed
            ? [
                {
                  id: 'conference-speech-model',
                  label: 'Conference',
                  model: session.speechModel,
                  chosen: session.speechChoice,
                  follow: `Same as Talk (${talk.speechModel})`,
                  onChange: (model: string) =>
                    hud.setConferenceModels(model, session.textChoice),
                },
              ]
            : []),
        ]}
      >
        <SpeechEngineNotes engine={runtime.speechEngine} />
      </ModelSection>

      <ModelSection
        {...shared}
        job="translate"
        title="Translation"
        description="Writes a sentence in the other language."
        slots={[
          ...(talk.allowed
            ? [
                {
                  id: 'talk-text-model',
                  label: 'Talk and Translate',
                  model: talk.textModel,
                  onChange: (model: string) =>
                    hud.setTalkModels(talk.speechModel, model),
                },
              ]
            : []),
          ...(session.allowed
            ? [
                {
                  id: 'conference-text-model',
                  label: 'Conference',
                  model: session.textModel,
                  chosen: session.textChoice,
                  follow: `Same as Talk (${talk.textModel})`,
                  onChange: (model: string) =>
                    hud.setConferenceModels(session.speechChoice, model),
                },
              ]
            : []),
          ...(talk.allowed
            ? [
                {
                  id: 'language-model',
                  label: 'Names the language spoken',
                  model: talk.languageModel,
                  follow: 'The model that answers',
                  onChange: hud.setTalkLanguageModel,
                },
              ]
            : []),
        ]}
      />

      <Vowels {...shared} />
      <Voices hud={hud} />
    </AppShell>
  );
}

/** What the app is doing with the speech models it runs itself. */
function SpeechEngineNotes({ engine }: { engine: SpeechEngineDto }) {
  if (engine.state === 'off') return null;
  return (
    <div className="mb-4">
      {engine.state === 'failed' ? (
        <Note tone="warn">
          The speech models could not run: {engine.detail}
        </Note>
      ) : (
        <Note>
          {engine.state === 'loading'
            ? 'Loading the speech models; this takes some seconds.'
            : 'The speech models are loaded. They hold several gigabytes of memory until an Ollama model is chosen.'}
        </Note>
      )}
    </div>
  );
}

/** Where the models come from, and the downloads no section below lists. */
function ServerModels({ hud, sources }: { hud: Hud; sources: Sources }) {
  const elsewhere = (hud.runtime?.downloads ?? []).filter(
    (download) =>
      !sources.facts.some((f) => f.offer && sameModel(f.name, download.model)),
  );
  const context = Math.max(
    0,
    ...sources.loaded.map((model) => model.contextLength ?? 0),
  );

  return (
    <Section
      title="Models on this machine"
      description={`Ollama runs most models, from the server at ${hud.runtime?.ollamaUrl ?? '…'}; a download is several GB, fetched by Ollama from ollama.com. This app runs a few itself. Speeds and scores below were measured on an Apple M1 Max with 64 GB, on short synthesized sentences and drawn test pictures: compare them with each other, not with your own microphone or camera.`}
      aside={
        <Link
          href="/setup"
          className="text-micro underline"
        >
          Change the server
        </Link>
      }
    >
      {sources.modelsError && <Note tone="warn">{sources.modelsError}</Note>}
      {sources.error && <Note tone="warn">{sources.error}</Note>}
      {context > LONG_CONTEXT && (
        <Note tone="warn">
          Ollama loads models with a context of {context.toLocaleString('en')}{' '}
          tokens, which takes much more memory and a slower first answer than
          this app needs. In the Ollama app, set Settings → Context length to
          8k, or start the server with <code>OLLAMA_CONTEXT_LENGTH=8192</code>.
        </Note>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const name = field(event, 'download-model');
            if (!name) return;
            hud.downloadModel(name);
            event.currentTarget.reset();
          }}
        >
          <label className="stack gap-1 text-micro font-semibold">
            Download another model
            <input
              type="text"
              name="download-model"
              placeholder="name:tag"
              maxLength={64}
            />
          </label>
          <button
            type="submit"
            disabled={!hud.connected}
          >
            Download
          </button>
        </form>
        <button
          type="button"
          disabled={sources.loading}
          onClick={() => void sources.reload()}
        >
          {sources.loading ? 'Reading…' : 'Reload list'}
        </button>
      </div>
      <Note>
        This downloads a model from the model server. The Arabic vowelling
        engines are not models on it: their weights come from{' '}
        <code>pnpm tashkeel:setup</code>.
      </Note>
      {elsewhere.map((download) => (
        <div
          key={download.model}
          className="mt-3 stack gap-1"
        >
          <span className="text-meta font-semibold break-all">
            {download.model}
          </span>
          <DownloadProgress
            hud={hud}
            download={download}
          />
        </div>
      ))}
    </Section>
  );
}

function Vowels({ hud, sources }: { hud: Hud; sources: Sources }) {
  const [saving, setSaving] = useState(false);
  const runtime = hud.runtime;
  if (!runtime) return null;
  const {
    tashkeel: enabled,
    tashkeelModel: model,
    tashkeelSelection: selection,
    tashkeelEngines: statuses,
  } = runtime;
  const missing =
    !sources.modelsError &&
    !sources.loading &&
    !sources.models.some((entry) => sameModel(entry.name, model));
  const used = vowellersFor(selection);
  const choice = 'Vowels';
  const save = async (next: TashkeelSelection) => {
    setSaving(true);
    try {
      await hud.setTashkeelSelection(next);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModelSection
      hud={hud}
      sources={sources}
      job="tashkeel"
      title="Arabic tashkeel"
      description="Adds the short vowels, shadda and hamza that make an Arabic sentence pronounceable. Other languages are unaffected, and hazard warnings skip it."
      slots={
        selection.engines.includes('llm')
          ? [
              {
                id: 'tashkeel-model',
                label: 'Text model',
                model,
                onChange: hud.setTashkeelModel,
              },
            ]
          : []
      }
      builtIn={VOWELLER_NAMES.map((name) => {
        const { label } = VOWELLERS[name];
        const facts =
          sources.facts.find((f) => f.job === 'tashkeel' && f.name === label) ??
          null;
        return {
          name: label,
          installed: statuses[name].installed,
          fits: true,
          sizeBytes: facts?.sizeBytes ?? null,
          facts,
          usedBy: used.includes(name) ? [choice] : [],
          download: null,
          loaded: statuses[name].ready
            ? { name, bytes: null, contextLength: null }
            : null,
          local: true,
        };
      })}
    >
      <div className="mb-4 stack gap-3">
        <Switch
          checked={enabled}
          onChange={(on) => void hud.setTashkeel(on)}
          label="Vowel Arabic sentences"
        />

        <fieldset
          className="m-0 border-0 p-0"
          disabled={saving}
        >
          <legend className="text-meta font-semibold">Vowel engines</legend>
          <p className="my-1 text-micro text-muted">
            Choose at least one engine.
          </p>
          {TASHKEEL_ENGINES.map((name) => {
            const checked = selection.engines.includes(name);
            return (
              <label
                className="flex min-h-control items-center gap-2 text-meta"
                key={name}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={checked && selection.engines.length === 1}
                  onChange={(event) => {
                    const engines = event.currentTarget.checked
                      ? [...selection.engines, name]
                      : selection.engines.filter((engine) => engine !== name);
                    const first = engines[0];
                    if (first)
                      void save({
                        engines,
                        preferred: engines.includes(selection.preferred)
                          ? selection.preferred
                          : first,
                      });
                  }}
                />
                <span>
                  {ENGINE_LABELS[name]}
                  {name !== 'llm' &&
                    ` — ${statuses[name].installed ? 'installed' : 'not installed'}`}
                </span>
              </label>
            );
          })}
          <label
            className="mt-2 block text-meta font-semibold"
            htmlFor="tashkeel-preferred"
          >
            Preferred engine when there is no majority
          </label>
          <select
            id="tashkeel-preferred"
            className="mt-1 w-full"
            value={selection.preferred}
            onChange={(event) => {
              const preferred = event.currentTarget.value;
              if (isTashkeelEngine(preferred))
                void save({ ...selection, preferred });
            }}
          >
            {selection.engines.map((name) => (
              <option
                key={name}
                value={name}
              >
                {ENGINE_LABELS[name]}
              </option>
            ))}
          </select>
          <p className="my-1 text-micro text-muted">
            If the preferred engine cannot answer, disputed marks stay as
            written. If none can answer, the sentence stays as written.
          </p>
          {saving && (
            <p
              role="status"
              className="text-micro"
            >
              Saving selection…
            </p>
          )}
        </fieldset>

        {enabled &&
          used.map((name) => {
            const status = statuses[name];
            const { label, install } = VOWELLERS[name];
            if (!status.installed) {
              return (
                <Note
                  key={name}
                  tone="warn"
                >
                  {label} is not installed. Install it in the repo with{' '}
                  <code>{install}</code> and restart this server.
                </Note>
              );
            }
            if (status.failed) {
              return (
                <Note
                  key={name}
                  tone="warn"
                >
                  {label} could not start
                  {status.detail ? `: ${status.detail}` : ''}.
                </Note>
              );
            }
            if (status.loading) {
              return (
                <Note key={name}>
                  {label} is loading and will not contribute until ready.
                </Note>
              );
            }
            return null;
          })}
        {enabled && selection.engines.includes('llm') && missing && (
          <Note tone="warn">
            <code>{model}</code> is not downloaded, so the text model cannot
            contribute.
          </Note>
        )}
      </div>
    </ModelSection>
  );
}

/** One voice per language, from the ones this browser's system has. */
function Voices({ hud }: { hud: Hud }) {
  return (
    <Section
      id="voice"
      title="Voice (text to speech)"
      description="The operating system's voices, chosen per browser. Speed and pitch are on Voice."
      aside={
        <Link
          href="/voice"
          className="text-micro underline"
        >
          Speed and pitch
        </Link>
      }
    >
      {!hud.speechSupported ? (
        <Note>
          This browser has no speech engine, so sentences appear as captions
          only.
        </Note>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {hud.languageChoices.map((option) => {
              const voices = voicesFor(hud.voices, option.code);
              const chosen = hud.speech.voices[option.code] ?? '';
              const id = `voice-${option.code}`;
              return (
                <div
                  key={option.code}
                  className="stack gap-2"
                >
                  <label
                    htmlFor={id}
                    className="text-micro font-semibold"
                  >
                    {option.nativeName} ({option.name})
                  </label>
                  {voices.length === 0 ? (
                    <Note tone="warn">No voice installed — captions only.</Note>
                  ) : (
                    <div className="flex gap-2">
                      <select
                        id={id}
                        className="min-w-0 flex-1"
                        value={
                          voices.some((v) => v.name === chosen) ? chosen : ''
                        }
                        onChange={(event) =>
                          hud.updateSpeech({
                            voices: {
                              ...hud.speech.voices,
                              [option.code]: event.target.value,
                            },
                          })
                        }
                      >
                        <option value="">System default</option>
                        {voices.map((voice) => (
                          <option
                            key={voice.name}
                            value={voice.name}
                          >
                            {voice.name} ({voice.lang})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        aria-label={`Try the ${option.name} voice`}
                        onClick={() =>
                          speak(
                            SAMPLE[option.code],
                            'high',
                            { ...hud.speech, speak: true },
                            option.code,
                          )
                        }
                      >
                        Try
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <Note>
            More voices are added in the operating system, not here. macOS:
            System Settings → Accessibility → Spoken Content → System voice →
            Manage Voices. Windows: Settings → Time &amp; language → Speech.
            Restart the browser afterwards.
          </Note>
        </>
      )}
    </Section>
  );
}
