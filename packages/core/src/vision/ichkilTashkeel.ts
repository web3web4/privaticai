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
 * Everything here therefore assumes the import can fail, and it does: when the
 * package or the model is missing, this module reports "unavailable" and the
 * caller falls back to the text model.
 *
 * Two rules keep this off the critical path:
 *
 * - The ONNX session is only ever created by {@link warmTashkeelEngine}, away
 *   from any caption. On this machine a warm load is ~50 ms, a first-ever load
 *   is the 22 MB model download. A caption never waits for either; it takes the
 *   text-model fallback while the session is still being built.
 * - Every call races a short ceiling. Inference measures 1–4 ms here, so a
 *   call that takes long enough to hit it is already abnormal, and a caption is
 *   worth more plain than late.
 */

import { createLogger } from '../logger.js';
import { writeArabic } from './prompts.js';
import { isFaithful, vowelWords } from './tashkeelGuards.js';

/** Ceiling on one local vowelling call. Inference measures 1–4 ms. */
const LOCAL_TIMEOUT_MS = 1_500;

const log = createLogger('tashkeel:ichkil');

/** What the module knows about the local engine, for the doctor and the UI. */
export interface LocalTashkeelStatus {
  /** The `ichkil` package can be imported. */
  installed: boolean;
  /** The ONNX session exists and answers. */
  ready: boolean;
  /** Load attempted and failed; `detail` says why. */
  failed: boolean;
  /** A load is in flight; `ready` turns true when it finishes. */
  loading: boolean;
  /** One line explaining `installed`/`failed`, `''` when both are healthy. */
  detail: string;
}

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

/** Import of a package the machine may not have. `null` when it is absent. */
async function loadPackage(): Promise<{
  Diacritizer: DiacritizerClass;
} | null> {
  try {
    // A bare specifier on purpose: it must resolve from the host's install,
    // not from a path core can predict.
    return (await import('ichkil')) as unknown as {
      Diacritizer: DiacritizerClass;
    };
  } catch (err) {
    failed = err instanceof Error ? err.message : String(err);
    return null;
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
  pending = (async (): Promise<IchkilLike | null> => {
    const mod = await loadPackage();
    if (!mod) {
      log.debug(`not installed: ${failed}`);
      return null;
    }
    try {
      const created = await mod.Diacritizer.create();
      // One vowelled word proves the model, not just the import.
      await created.diacritize('\u0631\u062C\u0644');
      session = created;
      failed = '';
      log.info('local voweller ready');
      return created;
    } catch (err) {
      failed = err instanceof Error ? err.message : String(err);
      log.debug(`could not load: ${failed}`);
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
export function localTashkeelStatus(): LocalTashkeelStatus {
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
      () => reject(new Error('local voweller timed out')),
      timeoutMs,
    );
  });
  return Promise.race([promise, ceiling]).finally(() => clearTimeout(timer));
}

/**
 * Vowel a caption with the local model, or `null` when it cannot: the session
 * is missing or still loading (the caller falls back), the caption is longer
 * than the model's window, the call failed, or the answer is not the same
 * sentence. Returns the caption's own words with the model's marks, so no
 * punctuation or spacing from the model can leak in.
 */
export async function vowelLocally(caption: string): Promise<string | null> {
  const active = session;
  if (!active) {
    // A language chosen at runtime arrives long after start-up: kick the load
    // so the next caption is local. Nothing here waits for the model.
    if (enabled && pending === null && failed === '') void warmTashkeelEngine();
    return null;
  }
  // The model truncates past its window rather than failing, and a truncated
  // answer would drop the end of a sentence.
  if (active.maxSeqLen > 0 && caption.length > active.maxSeqLen) {
    log.debug(
      `skipped: ${String(caption.length)} chars over the ${String(active.maxSeqLen)} window`,
    );
    return null;
  }
  let answer: string;
  try {
    answer = await withTimeout(active.diacritize(caption), LOCAL_TIMEOUT_MS);
  } catch (err) {
    log.debug(`skipped: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
  const voweled = answer.replace(/[\r\n]+/gu, ' ').trim();
  if (!voweled || !isFaithful(caption, voweled)) {
    log.debug('answer changed the sentence; kept the original');
    return null;
  }
  // Word by word, so the caption's own spacing and punctuation are what a voice
  // reads, and a word rewritten by the model keeps its plain form.
  const marks = vowelWords(caption.trim(), voweled);
  if (marks.length === 0) return null;
  return writeArabic(marks.join(' '));
}

/** Frees the ONNX session so its threads do not hold the process open. */
export async function closeTashkeelEngine(): Promise<void> {
  const inFlight = pending;
  pending = null;
  if (inFlight) await inFlight.catch(() => undefined);
  const active = session;
  session = null;
  if (!active) return;
  try {
    await active.release();
  } catch (err) {
    log.debug(`release: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Forgets a failed attempt so the next call tries again. Hosts do not need this. */
export function resetTashkeelEngine(): void {
  if (session) return;
  failed = '';
  pending = null;
}

/** For tests: back to the state a process that never asked for the engine has. */
export function forgetTashkeelEngine(): void {
  enabled = false;
  session = null;
  pending = null;
  failed = '';
}
