/**
 * The model downloads of this process. They live on the server, so a page that
 * is closed and opened again still finds its download.
 */
import { pullModel } from '@web3web4/privatic-core';
import { sameModel } from '../shared/models';
import type { DownloadDto } from '../shared/protocol';
import { RefusedError } from './errors';

/** Progress reaches the pages at most this often. */
const REPORT_EVERY_MS = 500;

/**
 * The Arabic vowelling choices, which are not models anyone can pull: `ichkil`
 * is an npm package, `catt` and `kuwain` are weights `pnpm tashkeel:setup`
 * fetches, `llm` means "the vowelling model chosen on the page" and `consensus`
 * runs the other engines. Ollama answers a pull of any of them with "pull model
 * manifest: file does not exist", which points the reader at Ollama instead of
 * at the one command that actually installs what is missing.
 */
const LOCAL_ENGINE_NAMES = new Map<string, string>([
  [
    'ichkil',
    'ichkil is an npm package, not a model on the server. Install it with pnpm --filter @web3web4/privatic-core add ichkil.',
  ],
  [
    'catt',
    'CATT is not a model on the server. Run pnpm tashkeel:setup to install its weights.',
  ],
  [
    'kuwain',
    'Kuwain is not a model on the server. Run pnpm tashkeel:setup to install its weights; it needs no access token.',
  ],
  [
    'llm',
    'llm is not a model name. It means the vowelling model chosen on this page — download that model under its own name.',
  ],
  [
    'consensus',
    'Consensus runs the other vowelling engines, so it has no model to download. Run pnpm tashkeel:setup to install their weights.',
  ],
]);

/** Why this name cannot be pulled from the model server, or null. */
export function pullRefusal(model: string): string | null {
  return LOCAL_ENGINE_NAMES.get(model.trim().toLowerCase()) ?? null;
}

export interface DownloadEvents {
  changed: () => void;
  done: (model: string) => void;
  failed: (model: string, reason: string) => void;
}

interface Download {
  state: DownloadDto;
  controller: AbortController;
}

export class ModelDownloads {
  private readonly items: Download[] = [];
  private reportedAt = 0;

  constructor(private readonly events: DownloadEvents) {}

  list(): DownloadDto[] {
    return this.items.map((item) => ({ ...item.state }));
  }

  /**
   * A model already on its way is left alone; a failed one is tried again.
   *
   * A name that names a vowelling engine is refused here rather than pulled:
   * the page shows the refusal, and it names the command that installs what is
   * missing.
   */
  start(
    model: string,
    server: { baseUrl: string; authorization?: string },
  ): void {
    const refusal = pullRefusal(model);
    if (refusal) throw new RefusedError(refusal);

    const known = this.find(model);
    if (known && known.state.error === null) return;
    if (known) this.drop(known);

    const item: Download = {
      controller: new AbortController(),
      state: {
        model,
        status: 'starting',
        completedBytes: 0,
        totalBytes: 0,
        error: null,
      },
    };
    this.items.push(item);
    this.events.changed();

    void pullModel(model, {
      ...server,
      signal: item.controller.signal,
      onProgress: (progress) => {
        if (item.controller.signal.aborted) return;
        item.state = { ...item.state, ...progress };
        const now = Date.now();
        if (now - this.reportedAt < REPORT_EVERY_MS) return;
        this.reportedAt = now;
        this.events.changed();
      },
    }).then(
      () => {
        if (item.controller.signal.aborted) return;
        this.drop(item);
        this.events.done(model);
      },
      (err: unknown) => {
        if (item.controller.signal.aborted) return;
        const reason = err instanceof Error ? err.message : String(err);
        item.state = { ...item.state, error: reason };
        this.events.failed(model, reason);
      },
    );
  }

  cancel(model: string): void {
    const item = this.find(model);
    if (!item) return;
    item.controller.abort();
    this.drop(item);
    this.events.changed();
  }

  abortAll(): void {
    for (const item of this.items) item.controller.abort();
    this.items.length = 0;
  }

  private find(model: string): Download | undefined {
    return this.items.find((item) => sameModel(item.state.model, model));
  }

  private drop(item: Download): void {
    const at = this.items.indexOf(item);
    if (at >= 0) this.items.splice(at, 1);
  }
}
