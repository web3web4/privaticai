/**
 * One job's models: a select per place that does the job, which switches as
 * soon as it is changed, and the list of what is downloaded and what could be.
 */
'use client';

import type { ReactNode } from 'react';
import { sameModel } from '../shared/models';
import type {
  DownloadDto,
  ModelFactsDto,
  ModelJob,
  ModelRating,
} from '../shared/protocol';
import {
  downloadText,
  formatSize,
  modelRows,
  type ModelRow,
} from './model-rows';
import { Note, Pill, Section } from './ui';
import type { Hud } from './use-hud';
import type { Sources } from './use-sources';

const RATING = {
  best: { label: 'Best', tone: 'ok' },
  good: { label: 'Good', tone: 'ok' },
  fair: { label: 'Fair', tone: 'warn' },
  poor: { label: 'Poor', tone: 'error' },
} as const satisfies Record<ModelRating, { label: string; tone: string }>;

/** Why the list for a job is as short as it is. */
const REQUIRES: Record<ModelJob, string> = {
  vision: 'It needs a model that takes pictures.',
  speech:
    'It needs a model that takes audio; a vision or text model cannot hear.',
  translate: 'It needs a model that writes text.',
  tashkeel: 'It needs a model that writes text.',
};

/** What runs a model, which decides how it gets onto the machine. */
const RUNNERS = [
  {
    local: true,
    title: 'Run by this app',
    hint: 'Installed once with a command; the app starts them itself.',
  },
  {
    local: false,
    title: 'Run by Ollama',
    hint: 'Downloaded from this page.',
  },
] as const;

/** A model in a select, with enough to choose it without reading the list. */
export function optionText(name: string, facts: ModelFactsDto | null): string {
  if (!facts) return name;
  const hint = [
    facts.rating ? RATING[facts.rating].label.toLowerCase() : null,
    // A closed select is narrow: the figure without what it is per.
    facts.speed.replace(/ a .*$/, ''),
  ]
    .filter(Boolean)
    .join(', ');
  return `${name} — ${hint}`;
}

export interface ModelSlot {
  id: string;
  /** Where this choice applies, in the words of the page. */
  label: string;
  /** The model in force. */
  model: string;
  /** The stored choice, when an empty one follows another setting. */
  chosen?: string;
  /** The words for the empty choice. */
  follow?: string;
  /** The empty choice is a model this app runs, so it is listed with them. */
  followLocal?: boolean;
  /** Fixed choices, instead of the models offered for this job. */
  options?: readonly { value: string; label: string; disabled?: boolean }[];
  onChange: (model: string) => void;
}

export function DownloadProgress({
  hud,
  download,
}: {
  hud: Hud;
  download: DownloadDto;
}) {
  const failed = download.error !== null;
  return (
    <div className="stack gap-1">
      {!failed && (
        <progress
          className="w-full"
          aria-label={`Downloading ${download.model}`}
          value={download.totalBytes > 0 ? download.completedBytes : undefined}
          max={download.totalBytes > 0 ? download.totalBytes : undefined}
        />
      )}
      <span
        className={`text-micro ${failed ? 'text-error' : 'text-muted'}`}
        role={failed ? 'alert' : undefined}
      >
        {downloadText(download)}
      </span>
      <div className="flex flex-wrap gap-2">
        {failed && (
          <button
            type="button"
            onClick={() => hud.downloadModel(download.model)}
          >
            Try again
          </button>
        )}
        <button
          type="button"
          onClick={() => hud.cancelDownload(download.model)}
        >
          {failed ? 'Dismiss' : 'Cancel'}
        </button>
      </div>
    </div>
  );
}

export function ModelSection({
  hud,
  sources,
  job,
  title,
  description,
  slots,
  builtIn = [],
  children,
}: {
  hud: Hud;
  sources: Sources;
  job: ModelJob;
  title: string;
  description: string;
  slots: ModelSlot[];
  /** Rows for what does this job without Ollama. */
  builtIn?: ModelRow[];
  children?: ReactNode;
}) {
  const downloads = hud.runtime?.downloads ?? [];
  const rows = [
    ...builtIn,
    ...modelRows(job, sources, downloads, slots).filter(
      (row) => !builtIn.some((entry) => entry.name === row.name),
    ),
  ];
  // Without the server's list nothing is known to be missing.
  const listed = !sources.modelsError && !sources.loading;
  // What this app runs does not depend on Ollama answering.
  const known = (row: ModelRow) => (row.local ? !sources.loading : listed);
  const offered = rows.filter(
    (row) => row.installed && row.fits && !builtIn.includes(row),
  );
  const missing = rows.filter(
    (row) => row.local && !row.installed && !builtIn.includes(row),
  );
  const unusable = (model: string) => {
    const row = rows.find((entry) => sameModel(entry.name, model));
    if (row?.installed) return ' — cannot do this job';
    return row?.local ? ' — not installed' : ' — not downloaded';
  };
  // What was never tried for this job stays one press away.
  const isMain = (row: ModelRow) =>
    !row.installed ||
    row.facts !== null ||
    row.usedBy.length > 0 ||
    row.download !== null;
  const main = rows.filter(isMain);
  const others = rows.filter((row) => !isMain(row));
  const groups = RUNNERS.map((runner) => ({
    ...runner,
    main: main.filter((row) => Boolean(row.local) === runner.local),
    others: others.filter((row) => Boolean(row.local) === runner.local),
  })).filter((group) => group.main.length + group.others.length > 0);

  const item = (row: ModelRow) => (
    <ModelItem
      key={row.name}
      hud={hud}
      row={row}
      listed={known(row)}
    />
  );

  return (
    <Section
      id={job}
      title={title}
      description={description}
    >
      {children}
      <div className="grid gap-4 sm:grid-cols-2">
        {slots.map((slot) => {
          const value = slot.chosen ?? slot.model;
          const current = offered.find((row) => sameModel(row.name, value));
          const follow = slot.follow !== undefined && (
            <option value="">{slot.follow}</option>
          );
          return (
            <div
              key={slot.id}
              className="stack gap-2"
            >
              <label
                htmlFor={slot.id}
                className="text-micro font-semibold"
              >
                {slot.label}
              </label>
              <select
                id={slot.id}
                value={slot.options ? value : (current?.name ?? value)}
                disabled={!hud.connected}
                onChange={(event) => slot.onChange(event.target.value)}
              >
                {slot.options &&
                  slot.options.map((option) => (
                    <option
                      key={option.value}
                      value={option.value}
                      disabled={option.disabled}
                    >
                      {option.label}
                    </option>
                  ))}
                {!slot.options && (
                  <>
                    {!slot.followLocal && follow}
                    {value !== '' && !current && (
                      <option value={value}>
                        {value}
                        {listed ? unusable(value) : ''}
                      </option>
                    )}
                    {RUNNERS.map((runner) => {
                      const own = (row: ModelRow) =>
                        Boolean(row.local) === runner.local;
                      const ready = offered.filter(own);
                      const absent = sources.loading
                        ? []
                        : missing
                            .filter(own)
                            .filter((row) => !sameModel(row.name, value));
                      const first = runner.local && slot.followLocal;
                      if (!first && ready.length + absent.length === 0)
                        return null;
                      return (
                        <optgroup
                          key={runner.title}
                          label={runner.title}
                        >
                          {first && follow}
                          {ready.map((row) => (
                            <option
                              key={row.name}
                              value={row.name}
                            >
                              {optionText(row.name, row.facts)}
                            </option>
                          ))}
                          {absent.map((row) => (
                            <option
                              key={row.name}
                              value={row.name}
                              disabled
                            >
                              {row.name}
                              {unusable(row.name)}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  </>
                )}
              </select>
            </div>
          );
        })}
      </div>
      {listed && (
        <Note>
          {offered.length} of your {sources.models.length} downloaded models can
          do this. {REQUIRES[job]}
        </Note>
      )}

      {groups.map((group) => (
        <div
          key={group.title}
          className="mt-4"
        >
          <h3 className="m-0 text-meta font-semibold">{group.title}</h3>
          <p className="m-0 text-micro text-muted">{group.hint}</p>
          <ul className="m-0 mt-2 list-none border-t border-line p-0">
            {group.main.map(item)}
          </ul>
          {group.others.length > 0 && (
            <details className="mt-2">
              <summary className="min-h-control cursor-pointer text-micro font-semibold text-muted">
                {group.others.length} more downloaded{' '}
                {group.others.length === 1 ? 'model' : 'models'}, not tried for
                this job
              </summary>
              <ul className="m-0 list-none p-0">{group.others.map(item)}</ul>
            </details>
          )}
        </div>
      ))}
    </Section>
  );
}

function ModelItem({
  hud,
  row,
  listed,
}: {
  hud: Hud;
  row: ModelRow;
  listed: boolean;
}) {
  const facts = row.facts;
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line py-3 last:border-b-0">
      <div className="stack min-w-0 flex-1 basis-64 gap-1">
        <span className="text-meta font-semibold break-all">{row.name}</span>
        <span className="text-micro text-muted">
          {[formatSize(row.sizeBytes), facts?.speed]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {facts && (
          <span className="flex flex-wrap items-center gap-2 text-micro">
            {facts.rating && (
              <Pill tone={RATING[facts.rating].tone}>
                {RATING[facts.rating].label}
              </Pill>
            )}
            <span>{facts.quality}</span>
          </span>
        )}
        {facts?.note && (
          <span className="text-micro text-muted">{facts.note}</span>
        )}
        {facts?.published && (
          <span className="text-micro text-muted">
            Published:{' '}
            <a
              href={facts.published.url}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              {facts.published.text}
            </a>
          </span>
        )}
        {!row.fits && (
          <Note tone="warn">
            The server says this model cannot do this job.
          </Note>
        )}
        {listed && row.local && !row.installed && facts?.install && (
          <span className="text-micro break-all">
            Install: <code>{facts.install}</code>
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-micro">
        {facts?.default && <Pill>Default</Pill>}
        {row.usedBy.length > 0 && (
          <Pill tone={listed && !row.installed ? 'warn' : 'ok'}>
            In use: {row.usedBy.join(', ')}
          </Pill>
        )}
        {row.loaded && (
          <Pill>
            In memory
            {row.loaded.bytes ? ` · ${formatSize(row.loaded.bytes)}` : ''}
          </Pill>
        )}
        {listed && row.local && (
          <Pill tone={row.installed ? 'idle' : 'warn'}>
            {row.installed ? 'Installed' : 'Not installed'}
          </Pill>
        )}
        {listed && !row.local && row.installed && <Pill>Downloaded</Pill>}
        {listed && !row.local && !row.installed && !row.download && (
          <button
            type="button"
            disabled={!hud.connected}
            aria-label={`Download ${row.name}`}
            onClick={() => hud.downloadModel(row.name)}
          >
            Download
          </button>
        )}
      </div>
      {row.download && (
        <div className="w-full">
          <DownloadProgress
            hud={hud}
            download={row.download}
          />
        </div>
      )}
    </li>
  );
}
