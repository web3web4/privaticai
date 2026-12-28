/**
 * Downloading a model onto the Ollama server, with its progress.
 *
 * Ollama keeps the parts it already has, so pulling the same name again after a
 * failure or a cancel continues where it stopped.
 */
import type { PullProgress } from '../types.js';
import {
  authHeaders,
  httpError,
  isUnreachable,
  redactEndpoint,
  redactSecrets,
  unreachable,
} from './endpoint.js';

export interface PullOptions {
  baseUrl: string;
  authorization?: string;
  signal?: AbortSignal;
  /**
   * How long the server may stay silent. A download has no overall deadline,
   * but checking a large file's digest sends nothing for a while.
   */
  idleTimeoutMs?: number;
  onProgress?: (progress: PullProgress) => void;
}

const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60_000;

interface PullLine {
  status?: unknown;
  error?: unknown;
  digest?: unknown;
  total?: unknown;
  completed?: unknown;
}

function parseLine(line: string): PullLine | null {
  try {
    const value: unknown = JSON.parse(line);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Resolves only when the server reports success. A stream that ends without it
 * is a failure, so a half download is never reported as a model on the machine.
 */
export async function pullModel(
  model: string,
  opts: PullOptions,
): Promise<void> {
  const idle = new AbortController();
  const idleMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(), idleMs);
  };
  const signal = opts.signal
    ? AbortSignal.any([opts.signal, idle.signal])
    : idle.signal;

  /** Bytes per file, because the server reports each file on its own. */
  const files = new Map<string, { total: number; completed: number }>();
  let succeeded = false;

  const take = (line: string): void => {
    const data = line.trim() ? parseLine(line) : null;
    if (!data) return;
    if (typeof data.error === 'string') {
      throw new Error(redactSecrets(data.error));
    }
    if (typeof data.status !== 'string') return;
    if (data.status === 'success') succeeded = true;
    if (typeof data.digest === 'string' && typeof data.total === 'number') {
      files.set(data.digest, {
        total: data.total,
        completed: typeof data.completed === 'number' ? data.completed : 0,
      });
    }
    let totalBytes = 0;
    let completedBytes = 0;
    for (const file of files.values()) {
      totalBytes += file.total;
      completedBytes += file.completed;
    }
    opts.onProgress?.({ status: data.status, completedBytes, totalBytes });
  };

  alive();
  try {
    const res = await fetch(`${opts.baseUrl}/api/pull`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...authHeaders(opts.authorization),
      },
      body: JSON.stringify({ model, stream: true }),
      signal,
    });
    if (!res.ok) throw await httpError(res);
    if (!res.body) throw new Error('Ollama sent no download progress');

    const decoder = new TextDecoder();
    let pending = '';
    for await (const chunk of res.body) {
      alive();
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) take(line);
    }
    take(pending + decoder.decode());
  } catch (err) {
    if (idle.signal.aborted && !opts.signal?.aborted) {
      throw new Error(
        `Ollama sent nothing for ${Math.round(idleMs / 1000)}s, so the download was stopped`,
      );
    }
    if (!opts.signal?.aborted && isUnreachable(err)) {
      throw unreachable(redactEndpoint(opts.baseUrl), err);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!succeeded) {
    throw new Error('the download ended before Ollama reported success');
  }
}
