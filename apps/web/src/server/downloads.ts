/**
 * The model downloads of this process. They live on the server, so a page that
 * is closed and opened again still finds its download.
 */
import { pullModel } from '@web3web4/privatic-core';
import { sameModel } from '../shared/models';
import type { DownloadDto } from '../shared/protocol';

/** Progress reaches the pages at most this often. */
const REPORT_EVERY_MS = 500;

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

  /** A model already on its way is left alone; a failed one is tried again. */
  start(
    model: string,
    server: { baseUrl: string; authorization?: string },
  ): void {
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
