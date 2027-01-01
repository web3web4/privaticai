/**
 * What `/models` lists for one job: the models on the server that can do it,
 * the offered ones that are not downloaded, and whatever is in use.
 */
import type { LoadedModel } from '@web3web4/privatic-core/types';
import { sameModel } from '../shared/models';
import type {
  DownloadDto,
  ModelFactsDto,
  ModelInput,
  ModelJob,
  ModelRating,
  SourcesDto,
} from '../shared/protocol';

export const NEEDS: Record<ModelJob, ModelInput> = {
  vision: 'vision',
  speech: 'audio',
  translate: 'text',
  tashkeel: 'text',
};

/** A context above this takes far more memory than any call of this app needs. */
export const LONG_CONTEXT = 32_768;

export interface ModelRow {
  name: string;
  installed: boolean;
  /** False for a downloaded model that cannot take what this job sends. */
  fits: boolean;
  sizeBytes: number | null;
  /** What was found when it was tried for this job; null when it never was. */
  facts: ModelFactsDto | null;
  /** Labels of the choices that use this model now. */
  usedBy: string[];
  download: DownloadDto | null;
  /** Set while Ollama holds it in memory. */
  loaded: LoadedModel | null;
  /** Run by this app, so there is nothing to download from Ollama. */
  local?: boolean;
}

const RATING_ORDER: Record<ModelRating, number> = {
  best: 0,
  good: 1,
  fair: 3,
  poor: 4,
};
/** A model nobody scored ranks above one that was found wanting. */
const UNRATED = 2;

export function modelRows(
  job: ModelJob,
  lists: Pick<SourcesDto, 'models' | 'facts' | 'loaded'>,
  downloads: readonly DownloadDto[],
  inUse: readonly { label: string; model: string; options?: unknown }[],
): ModelRow[] {
  // A choice between fixed options names no model, so it adds no row.
  const chosen = inUse.filter((u) => u.options === undefined);
  const facts = lists.facts.filter((f) => f.job === job);
  const names = [
    ...lists.models
      .filter((m) => m.takes.includes(NEEDS[job]))
      .map((m) => m.name),
    ...chosen.map((u) => u.model),
    // A model this app runs has no download to offer, and is listed all the
    // same: one that is not installed yet must not be hidden.
    ...facts.filter((f) => f.offer || f.local).map((f) => f.name),
  ].filter(
    (name, i, all) =>
      name !== '' && all.findIndex((other) => sameModel(other, name)) === i,
  );

  const rows = names.map((name): ModelRow => {
    const installed = lists.models.find((m) => sameModel(m.name, name));
    const known = facts.find((f) => sameModel(f.name, name)) ?? null;
    return {
      name: installed?.name ?? name,
      installed: installed !== undefined,
      fits: installed ? installed.takes.includes(NEEDS[job]) : true,
      sizeBytes: installed?.sizeBytes ?? known?.sizeBytes ?? null,
      facts: known,
      usedBy: chosen
        .filter((u) => sameModel(u.model, name))
        .map((u) => u.label),
      download: downloads.find((d) => sameModel(d.model, name)) ?? null,
      loaded: lists.loaded.find((l) => sameModel(l.name, name)) ?? null,
      local: known?.local,
    };
  });
  // In use, then what is downloaded and was tried, then what could be
  // downloaded, then the rest; within each, the better one first and then the
  // order of the catalog.
  const group = (row: ModelRow) =>
    row.usedBy.length > 0 ? 0 : row.installed ? (row.facts ? 1 : 3) : 2;
  const rating = (row: ModelRow) =>
    row.facts?.rating ? RATING_ORDER[row.facts.rating] : UNRATED;
  const listed = (row: ModelRow) =>
    row.facts ? facts.indexOf(row.facts) : facts.length;
  return rows.sort(
    (a, b) =>
      group(a) - group(b) || rating(a) - rating(b) || listed(a) - listed(b),
  );
}

export function formatSize(bytes: number | null): string {
  if (bytes === null || bytes <= 0) return '';
  return bytes < 1e9
    ? `${Math.round(bytes / 1e6)} MB`
    : `${(bytes / 1e9).toFixed(1)} GB`;
}

export function downloadText(download: DownloadDto): string {
  if (download.error !== null) return `Failed: ${download.error}`;
  if (download.totalBytes === 0) return download.status;
  const percent = Math.floor(
    (download.completedBytes / download.totalBytes) * 100,
  );
  return `${percent}% of ${formatSize(download.totalBytes)} · ${download.status}`;
}
