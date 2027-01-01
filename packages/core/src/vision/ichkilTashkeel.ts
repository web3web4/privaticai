/**
 * The local voweller: Ichkil.
 *
 * Ichkil is a 5.6 million character-level model that labels every Arabic
 * letter with its haraka in a single pass. It cannot reword a sentence because
 * it has no vocabulary: it sees characters and returns marks. That is exactly
 * the risk this whole pass is built around, and it runs in milliseconds on the
 * CPU instead of seconds over HTTP.
 *
 * It is also not part of the install. The core ships with one runtime
 * dependency so a phone port has almost nothing to carry, so the package —
 * and the ~185 MB ONNX Runtime it needs — is something a machine opts into.
 * When the package or model is missing, this module reports the failure and
 * the caller uses the other selected engines, if any.
 *
 * Two rules keep this off the critical path:
 *
 * - The ONNX session is only ever created by {@link warmTashkeelEngine}, away
 *   from any caption. On this machine a warm load is ~50 ms, a first-ever load
 *   is the 22 MB model download. A caption never waits for either.
 * - Every call races a short ceiling. Inference measures 1–4 ms here, so a
 *   call that takes long enough to hit it is already abnormal, and a caption is
 *   worth more plain than late.
 */

import { createLogger } from '../logger.js';
import { acceptVowelled, markCount } from './tashkeelGuards.js';
import type { TashkeelEngineStatus } from '../types.js';
import type { LocalVowellerResult } from './tashkeelEngines.js';

/** Ceiling on one local vowelling call. Inference measures 1–4 ms. */
const LOCAL_TIMEOUT_MS = 1_500;

const log = createLogger('tashkeel:ichkil');

interface IchkilLike {
  diacritize(text: string): Promise<string>;
  readonly maxSeqLen: number;
  release(): Promise<void>;
}

type DiacritizerClass = {
  create(): Promise<IchkilLike>;
};

let session: IchkilLike | null = null;
/** Set when a host asks for the local engine; without it nothing is loaded. */
let enabled = false;
let pending: Promise<IchkilLike | null> | null = null;
let generation = 0;
let failed = '';
let installedCache: boolean | null = null;

/**
 * Whether the package is present, without importing it.
 *
 * The import itself pulls in ONNX Runtime and its native library, so answering
 * a status read or a doctor line must not pay for it — and must not start the
 * 22 MB model download either. Resolution is a filesystem lookup, and it is
 * done from this module's own URL so it follows the same rules the real import
 * would. The answer is remembered: installing the package into a running
 * process is not something the engine can act on either, since the session is
 * built once.
 */
function packageInstalled(): boolean {
  if (installedCache !== null) return installedCache;
  const resolve = import.meta.resolve as
    ((specifier: string) => string) | undefined;
  if (typeof resolve !== 'function') {
    installedCache = true;
    return true;
  }
  try {
    resolve('ichkil');
    installedCache = true;
  } catch {
    installedCache = false;
  }
  return installedCache;
}

/** Import of a package the machine may not have. */
async function loadPackage(): Promise<{
  Diacritizer: DiacritizerClass;
}> {
  // A bare specifier on purpose: it must resolve from the host's install,
  // not from a path core can predict.
  return (await import('ichkil')) as unknown as {
    Diacritizer: DiacritizerClass;
  };
}

async function releaseSession(active: IchkilLike): Promise<void> {
  try {
    await active.release();
  } catch (err) {
    log.debug(`release: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Ask for the local engine: start building the ONNX session now, and let a
 * later caption start the load if this run has not reached it yet. Safe to call
 * on every start — a second call returns the run already in flight, and a
 * failed attempt is not retried until {@link resetTashkeelEngine}. Hosts call
 * it once at start-up; nothing is ever downloaded or loaded unasked.
 */
export function warmTashkeelEngine(): Promise<boolean> {
  enabled = true;
  if (session) return Promise.resolve(true);
  if (pending) return pending.then((s) => s !== null);
  const loadGeneration = generation;
  pending = (async (): Promise<IchkilLike | null> => {
    let created: IchkilLike | null = null;
    try {
      const mod = await loadPackage();
      if (loadGeneration !== generation) return null;
      created = await mod.Diacritizer.create();
      // One vowelled word proves the model, not just the import.
      await created.diacritize('\u0631\u062C\u0644');
      if (loadGeneration !== generation) {
        await releaseSession(created);
        return null;
      }
      session = created;
      failed = '';
      log.info('local voweller ready');
      return created;
    } catch (err) {
      if (created) await releaseSession(created);
      if (loadGeneration === generation) {
        failed = err instanceof Error ? err.message : String(err);
        log.debug(`could not load: ${failed}`);
      }
      return null;
    }
  })();
  return pending.then((s) => s !== null);
}

/**
 * What the local engine can do right now. Never imports the package, never
 * builds a session and never downloads the model, so a status read or a
 * doctor line can ask on every load. The distinction it exists to make is the
 * one a host cannot guess: an engine that is not installed here at all, and one
 * that is installed and simply has not been needed yet.
 */
export function localTashkeelStatus(): TashkeelEngineStatus {
  return {
    installed: session !== null || packageInstalled(),
    ready: session !== null,
    failed: failed !== '',
    loading: pending !== null && session === null && failed === '',
    detail: failed,
  };
}

function withTimeout(
  promise: Promise<string>,
  timeoutMs: number,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ceiling = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(new DOMException('local voweller timed out', 'TimeoutError')),
      timeoutMs,
    );
  });
  return Promise.race([promise, ceiling]).finally(() => clearTimeout(timer));
}

/**
 * Vowel a caption with the local model and report this attempt's outcome.
 */
export async function vowelLocally(
  caption: string,
): Promise<LocalVowellerResult> {
  const active = session;
  if (!active) {
    // A language chosen at runtime arrives long after start-up: kick the load
    // so the next caption is local. Nothing here waits for the model.
    if (enabled && pending === null && failed === '') void warmTashkeelEngine();
    const status = localTashkeelStatus();
    if (!status.installed) return { outcome: 'not-installed' };
    if (status.failed) return { outcome: 'load-failed' };
    return { outcome: status.loading ? 'loading' : 'not-ready' };
  }
  // The model truncates past its window rather than failing, and a truncated
  // answer would drop the end of a sentence.
  if (active.maxSeqLen > 0 && caption.length > active.maxSeqLen) {
    log.debug(
      `skipped: ${String(caption.length)} chars over the ${String(active.maxSeqLen)} window`,
    );
    return { outcome: 'too-long' };
  }
  let answer: string;
  try {
    answer = await withTimeout(active.diacritize(caption), LOCAL_TIMEOUT_MS);
  } catch (err) {
    log.debug(`skipped: ${err instanceof Error ? err.message : String(err)}`);
    return {
      outcome:
        err instanceof Error && err.name === 'TimeoutError'
          ? 'timed-out'
          : 'request-failed',
    };
  }
  const voweled = acceptVowelled(caption.trim(), answer);
  if (!voweled) log.debug('answer changed the sentence; kept the original');
  return voweled && markCount(voweled) > markCount(caption)
    ? { outcome: 'contributed', text: voweled }
    : { outcome: 'rejected' };
}

/** Frees the ONNX session so its threads do not hold the process open. */
export async function closeTashkeelEngine(): Promise<void> {
  generation++;
  enabled = false;
  const inFlight = pending;
  const active = session;
  pending = null;
  session = null;
  if (active) await releaseSession(active);
  if (inFlight) await inFlight;
}

/** Forgets a failed attempt so the next call tries again. Hosts do not need this. */
export function resetTashkeelEngine(): void {
  if (session) return;
  generation++;
  failed = '';
  pending = null;
}

/** For tests: back to the state a process that never asked for the engine has. */
export function forgetTashkeelEngine(): void {
  generation++;
  enabled = false;
  session = null;
  pending = null;
  failed = '';
}
