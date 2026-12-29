/**
 * The full record: every analysed frame, newest first.
 *
 * Each row is a question the system was asked and the answer it gave, so a row
 * opens into the exact input — the verbatim system and user prompt, the model,
 * the language, the source and the timings. That is what makes an early or
 * surprising output explainable.
 */
'use client';

import { useState, type ReactNode } from 'react';
import { MODES, MODE_ORDER } from '@web3web4/privatic-core/modes';
import type { HistoryDetailDto, HistoryEntryDto } from '../shared/protocol';
import { fetchHistoryDetail } from './history-api';
import {
  entryTime,
  fullTime,
  OUTCOME_OPTIONS,
  outcomeLabel,
  rowTextTag,
  spokenTime,
  type LanguageDirections,
} from './labels';
import {
  NO_FILTERS,
  useHistoryBrowser,
  type HistoryFilters,
} from './use-history';
import { StepTimes } from './step-times';

/** Same 16:9 thumb the HUD panel uses, so the two agree. */
const THUMB_STYLE = { width: 148, height: 83 } as const;

export function HistoryBrowser({
  directions,
}: {
  directions: LanguageDirections;
}) {
  const [filters, setFilters] = useState<HistoryFilters>(NO_FILTERS);
  const {
    page,
    error,
    loading,
    pageNumber,
    pageTotal,
    canGoBack,
    canGoForward,
    next,
    previous,
  } = useHistoryBrowser(filters);

  function setFilter(name: keyof HistoryFilters, value: string) {
    setFilters((prev) => ({ ...prev, [name]: value }));
  }

  return (
    <div className="stack gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <FilterSelect
          id="filter-mode"
          label="Mode"
          value={filters.mode}
          options={MODE_ORDER.map((key) => ({
            value: key,
            label: MODES[key].label,
          }))}
          onChange={(value) => setFilter('mode', value)}
        />
        <FilterSelect
          id="filter-outcome"
          label="Outcome"
          value={filters.outcome}
          options={OUTCOME_OPTIONS.map((value) => ({
            value,
            label: outcomeLabel(value),
          }))}
          onChange={(value) => setFilter('outcome', value)}
        />
      </div>

      <p
        className="m-0 break-words text-body text-muted"
        aria-live="polite"
      >
        {loading
          ? 'Loading…'
          : page
            ? `${page.total} ${page.total === 1 ? 'item' : 'items'} stored in ${page.path} · page ${pageNumber} of ${pageTotal}`
            : ''}
      </p>

      {error ? (
        <p
          role="alert"
          className="m-0 break-words rounded-card border border-error bg-panel px-4 py-3 text-lead text-error"
        >
          {error}
        </p>
      ) : null}

      {page && page.entries.length === 0 && !loading && !error ? (
        <p className="m-0 rounded-card border border-line bg-panel px-4 py-6 text-center text-muted">
          Nothing matches these filters.
        </p>
      ) : null}

      {page && page.entries.length > 0 ? (
        <ul className="stack list-none gap-3 p-0">
          {page.entries.map((entry) => (
            <HistoryRow
              key={entry.id}
              entry={entry}
              directions={directions}
            />
          ))}
        </ul>
      ) : null}

      <nav
        className="flex items-center gap-3"
        aria-label="Record pages"
      >
        <button
          type="button"
          disabled={!canGoBack}
          onClick={previous}
        >
          Newer
        </button>
        <button
          type="button"
          disabled={!canGoForward || loading}
          onClick={next}
        >
          Older
        </button>
      </nav>
    </div>
  );
}

function FilterSelect({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label
      htmlFor={id}
      className="stack gap-1 text-meta font-bold text-muted"
    >
      {label}
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">All</option>
        {options.map((option) => (
          <option
            key={option.value}
            value={option.value}
          >
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function HistoryRow({
  entry,
  directions,
}: {
  entry: HistoryEntryDto;
  directions: LanguageDirections;
}) {
  const [detail, setDetail] = useState<HistoryDetailDto | string | null>(null);

  // The prompts are the heaviest columns in the file, so they load when the row
  // is opened rather than with the page.
  function onToggle(e: React.SyntheticEvent<HTMLDetailsElement>) {
    if (!e.currentTarget.open || detail !== null) return;
    void fetchHistoryDetail(entry.id).then(setDetail);
  }

  return (
    <li className="overflow-hidden rounded-card border border-line bg-panel">
      <details onToggle={onToggle}>
        <summary className="stack cursor-pointer gap-2 px-4 py-3 sm:flex-row">
          <HistoryImage entry={entry} />
          <div className="min-w-0 flex-1">
            <p className="m-0 inline-wrap gap-x-2 gap-y-1 text-body text-muted">
              <span className="font-mono">{entryTime(entry)}</span>
              <span className="rounded-full bg-raised px-[0.7em] py-[0.1em] font-bold">
                {entry.mode}
              </span>
              <span className="rounded-full bg-raised px-[0.7em] py-[0.1em]">
                {outcomeLabel(entry.outcome)}
              </span>
              {entry.question ? (
                <span className="italic">“{entry.question}”</span>
              ) : null}
              <span className="ml-auto font-mono text-meta">#{entry.id}</span>
            </p>
            <p
              className="mt-2 mb-0 text-lead leading-snug break-words"
              {...rowTextTag(entry.language, directions)}
            >
              {entry.text || entry.error || outcomeLabel(entry.outcome)}
            </p>
            <p className="mt-1 mb-0 text-meta text-muted">
              {entry.model} · {entry.source} · {entry.language}
              {entry.latencyMs > 0 ? ` · ${entry.latencyMs} ms` : ''}
            </p>
          </div>
        </summary>

        <div className="border-t border-line px-4 py-3">
          {typeof detail === 'string' ? (
            <p
              role="alert"
              className="m-0 text-error"
            >
              {detail}
            </p>
          ) : !detail ? (
            <p className="m-0 text-muted">Loading the prompt…</p>
          ) : (
            <>
              <PromptBlock
                label="System prompt sent"
                text={detail.system}
              />
              <PromptBlock
                label="User prompt sent"
                text={detail.prompt}
              />
              <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body">
                <DetailTerm
                  label="Captured"
                  value={fullTime(detail.capturedAt)}
                />
                <DetailTerm
                  label="Spoken"
                  value={spokenTime(detail.spokenAt)}
                />
                <DetailTerm
                  label="Frame source"
                  value={detail.source}
                />
                <DetailTerm
                  label="Model"
                  value={detail.model}
                />
                <DetailTerm
                  label="Language"
                  value={detail.language}
                />
                <DetailTerm
                  label="Outcome"
                  value={outcomeLabel(detail.outcome)}
                />
                <DetailTerm
                  label="Latency"
                  value={
                    <StepTimes
                      latencyMs={detail.latencyMs}
                      steps={detail.steps}
                    />
                  }
                />
              </dl>
            </>
          )}
        </div>
      </details>
    </li>
  );
}

function PromptBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="mt-3 first:mt-0">
      <p className="m-0 mb-1 text-meta font-bold uppercase text-muted">
        {label}
      </p>
      <pre className="m-0 overflow-x-auto rounded-card border border-line bg-raised px-3 py-2 font-mono text-body leading-snug whitespace-pre-wrap break-words">
        {text || '(empty)'}
      </pre>
    </div>
  );
}

function DetailTerm({ label, value }: { label: string; value: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="m-0 break-words">{value}</dd>
    </>
  );
}

function HistoryImage({ entry }: { entry: HistoryEntryDto }) {
  if (!entry.hasImage) {
    return (
      <div
        className="grid shrink-0 self-start place-items-center rounded-card border border-line bg-raised text-micro text-muted"
        style={THUMB_STYLE}
      >
        no picture
      </div>
    );
  }
  return (
    <img
      src={`/api/history/${entry.id}/image`}
      width={THUMB_STYLE.width}
      height={THUMB_STYLE.height}
      alt=""
      loading="lazy"
      className="shrink-0 self-start rounded-card border border-line bg-raised object-cover"
      style={THUMB_STYLE}
    />
  );
}
