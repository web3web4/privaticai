/**
 * The vowellers that run in Python: CATT and Kuwain.
 *
 * Both reach this machine only through Python, so each runs as its own local
 * process (`tools/tashkeel-server/server.py`, installed by
 * `pnpm tashkeel:setup`). The core keeps its one runtime dependency, a model
 * that fails cannot take the vision loop down, and only the selected engine
 * holds memory. The process prints its loopback address once its model is
 * loaded, and exits when its stdin closes, so it cannot outlive this one.
 *
 * The rules are Ichkil's: nothing starts before `warm()`, a caption never waits
 * for a model to load, a process stopped by `close()` is started again by the
 * next caption that asks for it, and a machine without the engine is not an
 * error.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createLogger } from '../logger.js';
import type { LocalVowellerName } from '../types.js';
import { acceptVowelled, markCount } from './tashkeelGuards.js';
import type { LocalVoweller } from './tashkeelEngines.js';

export type SidecarVowellerName = Exclude<LocalVowellerName, 'ichkil'>;

export interface SidecarLimits {
  /** Longest wait for the model to load. */
  startMs: number;
  /** Longest wait for one caption. */
  requestMs: number;
}

/** CATT runs a 78 MB graph; Kuwain loads and generates with a 1.5 B model. */
const LIMITS: Record<SidecarVowellerName, SidecarLimits> = {
  catt: { startMs: 60_000, requestMs: 3_000 },
  kuwain: { startMs: 180_000, requestMs: 12_000 },
};

/** The gap between `SIGTERM` and `SIGKILL`. */
const KILL_GRACE_MS = 2_000;

const SETUP_HINT = 'not installed; run "pnpm tashkeel:setup"';

const log = createLogger('tashkeel:sidecar');

/** What `pnpm tashkeel:setup` puts on disk. */
function installation(name: SidecarVowellerName): {
  python: string;
  server: string;
  weights: string[];
} {
  const venv =
    process.env['PRIVATIC_TASHKEEL_VENV']?.trim() ||
    join(homedir(), '.privatic', 'tashkeel-venv');
  const hub =
    process.env['HF_HOME'] || join(homedir(), '.cache', 'huggingface');
  return {
    python:
      process.platform === 'win32'
        ? join(venv, 'Scripts', 'python.exe')
        : join(venv, 'bin', 'python'),
    server: join(venv, 'tashkeel', 'server.py'),
    weights:
      name === 'catt'
        ? ['encoder.onnx', 'decoder.onnx'].map((file) =>
            join(venv, 'tashkeel', 'catt-eo', file),
          )
        : [join(hub, 'hub', 'models--Misraj--kuwain-1.5B', 'snapshots')],
  };
}

/** Stops a process, forcefully if it ignores the first signal. */
function terminate(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const force = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
    force.unref();
    child.once('close', () => {
      clearTimeout(force);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

export function createSidecarVoweller(
  name: SidecarVowellerName,
  limits: SidecarLimits = LIMITS[name],
): LocalVoweller {
  let child: ChildProcess | null = null;
  let url = '';
  let starting: Promise<boolean> | null = null;
  let failed = '';
  /** Set by `warm()`; without it no caption ever starts a process. */
  let enabled = false;
  /** After a timeout the server is still busy, so requests would only queue. */
  let busyUntil = 0;

  const installed = (): boolean => {
    const files = installation(name);
    return [files.python, files.server, ...files.weights].every((file) =>
      existsSync(file),
    );
  };

  const start = async (): Promise<boolean> => {
    if (!installed()) {
      log.debug(`${name} ${SETUP_HINT}`);
      return false;
    }
    const { python, server } = installation(name);
    const proc = spawn(
      python,
      [server, 'serve', '--engine', name, '--exit-with-parent'],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    child = proc;

    let lastLine = '';
    createInterface({ input: proc.stderr }).on('line', (line) => {
      if (!line.trim()) return;
      lastLine = line.trim();
      log.debug(`${name}: ${lastLine}`);
    });
    const address = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        lastLine = 'did not become ready in time';
        resolve('');
      }, limits.startMs);
      const finish = (value: string): void => {
        clearTimeout(timer);
        resolve(value);
      };
      createInterface({ input: proc.stdout }).on('line', (line) => {
        const match = /"url"\s*:\s*"(http:\/\/127\.0\.0\.1:\d+)"/u.exec(line);
        if (match?.[1]) finish(match[1]);
      });
      proc.once('error', (err) => {
        lastLine = err.message;
        finish('');
      });
      proc.once('close', () => finish(''));
    });

    // Closed or replaced while the model was loading: not a failure.
    if (child !== proc) return false;
    if (!address) {
      child = null;
      failed = lastLine || 'the process ended while starting';
      log.warn(`${name} unavailable: ${failed}`);
      await terminate(proc);
      return false;
    }
    url = address;
    failed = '';
    proc.once('exit', () => {
      if (child !== proc) return;
      child = null;
      url = '';
      log.warn(`${name} stopped; it is restarted on the next caption`);
    });
    log.info(`${name} ready`);
    return true;
  };

  const warm = (): Promise<boolean> => {
    enabled = true;
    if (url) return Promise.resolve(true);
    if (starting) return starting;
    const run = start();
    starting = run;
    void run.finally(() => {
      if (starting === run) starting = null;
    });
    return run;
  };

  return {
    name,
    warm,
    status() {
      const present = installed();
      return {
        installed: present,
        ready: url !== '',
        failed: failed !== '',
        loading: starting !== null,
        detail: failed || (present ? '' : SETUP_HINT),
      };
    },
    async vowel(caption) {
      if (!url) {
        if (enabled && !failed) void warm();
        if (!installed()) return { outcome: 'not-installed' };
        if (failed) return { outcome: 'load-failed' };
        return { outcome: starting ? 'loading' : 'not-ready' };
      }
      if (Date.now() < busyUntil) return { outcome: 'busy' };
      try {
        const response = await fetch(`${url}/v1/tashkeel`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: caption }),
          signal: AbortSignal.timeout(limits.requestMs),
        });
        if (!response.ok) {
          log.warn(`${name} answered HTTP ${String(response.status)}`);
          return { outcome: 'request-failed' };
        }
        const data: unknown = await response.json();
        if (
          typeof data !== 'object' ||
          data === null ||
          !('text' in data) ||
          typeof data.text !== 'string'
        ) {
          log.warn(`${name} sent no text`);
          return { outcome: 'request-failed' };
        }
        const text = acceptVowelled(caption, data.text);
        return text && markCount(text) > markCount(caption)
          ? { outcome: 'contributed', text }
          : { outcome: 'rejected' };
      } catch (err) {
        if (err instanceof Error && err.name === 'TimeoutError') {
          busyUntil = Date.now() + limits.requestMs;
        }
        log.warn(
          `${name} skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
        return {
          outcome:
            err instanceof Error && err.name === 'TimeoutError'
              ? 'timed-out'
              : 'request-failed',
        };
      }
    },
    async close() {
      const running = child;
      child = null;
      url = '';
      starting = null;
      failed = '';
      busyUntil = 0;
      if (running) await terminate(running);
    },
  };
}
