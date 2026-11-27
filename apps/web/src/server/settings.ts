/**
 * Web runtime configuration, read from environment variables.
 *
 * The web app deliberately exposes a smaller surface than the CLI: the things
 * that make sense in a browser (mode, question, speak) are chosen at runtime
 * through the API, while the machine-level settings (which camera, which
 * Ollama, frame rate) are fixed when the server starts, exactly like a CLI
 * invocation.
 *
 * The names mirror the CLI flags one-for-one so that a working command line
 * translates to an env prefix without surprises:
 *   privatic --source webcam --device 0 --interval 3   ->
 *   PRIVATIC_SOURCE=webcam PRIVATIC_DEVICE=0 PRIVATIC_INTERVAL=3 pnpm web
 */
import { z } from 'zod';
import { PREFERRED_MODEL } from '@web3web4/privatic-core';
import { isAssistMode } from '@web3web4/privatic-core/modes';
import type { AssistMode } from '@web3web4/privatic-core/types';

/** Sources the web app can drive: the CLI's `--source` list without `--once`. */
export const WEB_SOURCE_KINDS = ['demo', 'webcam', 'file'] as const;
export type WebSourceKind = (typeof WEB_SOURCE_KINDS)[number];

export interface WebSettings {
  sourceKind: WebSourceKind;
  /** Capture device index (webcam) or folder path (file) — the CLI's positional arg. */
  device: string;
  intervalSec: number;
  question: string;
  mode: AssistMode;
  /** Run a hazard check every Nth analysis regardless of mode (0 = off). */
  hazardCheckEvery: number;
  ollamaUrl: string;
  model: string;
  /**
   * Voice default for browsers that have never used the toggle. The browser
   * still needs a user gesture before it will speak, and each browser keeps
   * its own choice afterwards (see `useHud`).
   */
  speakDefault: boolean;
}

/**
 * Per-key schemas for the environment map. Every key `.catch()`es to its
 * documented default: a bad value is ignored, never fatal — the same graceful
 * fallback the CLI applies to env-derived settings, expressed once in Zod.
 */
const text = (fallback: string) => z.string().trim().min(1).catch(fallback);
const number = (fallback: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() ? Number(v) : Number.NaN),
    z.number().catch(fallback),
  );

const envSchema = z.object({
  PRIVATIC_SOURCE: z.string().trim().toLowerCase().pipe(z.enum(WEB_SOURCE_KINDS)).catch('demo'),
  PRIVATIC_DEVICE: text('').catch(''),
  PRIVATIC_INTERVAL: number(5).transform((v) => Math.max(1, v)),
  PRIVATIC_QUESTION: text('What is directly in front of me?'),
  PRIVATIC_MODE: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (isAssistMode(v) ? v : 'guide'))
    .catch('guide'),
  PRIVATIC_HAZARD_EVERY: number(0).transform((v) => Math.max(0, Math.trunc(v))),
  OLLAMA_URL: text('http://127.0.0.1:11434').transform((v) => v.replace(/\/$/, '')),
  OLLAMA_MODEL: text(PREFERRED_MODEL),
  PRIVATIC_SPEAK: z
    .string()
    .trim()
    .transform((v) => !/^(0|false|no|off)$/i.test(v))
    .catch(true),
});

/**
 * Reads the environment. Pure, so the unit tests can hand in a fake `env`.
 *
 * Typed as a plain map rather than `NodeJS.ProcessEnv`: in Next's types
 * `NODE_ENV` is required there, which would force every test to invent it.
 * `process.env` still satisfies this.
 */
export function readSettings(env: Record<string, string | undefined> = process.env): WebSettings {
  const v = envSchema.parse(env);
  return {
    sourceKind: v.PRIVATIC_SOURCE,
    device: v.PRIVATIC_DEVICE,
    intervalSec: v.PRIVATIC_INTERVAL,
    question: v.PRIVATIC_QUESTION,
    mode: v.PRIVATIC_MODE,
    hazardCheckEvery: v.PRIVATIC_HAZARD_EVERY,
    ollamaUrl: v.OLLAMA_URL,
    model: v.OLLAMA_MODEL,
    speakDefault: v.PRIVATIC_SPEAK,
  };
}

/**
 * The source needs *something* to point at. `demo` needs nothing, `webcam`
 * defaults to device 0, `file` to ./frames; a URL source with no URL is a
 * configuration error the session reports instead of silently guessing.
 */
export function resolveDevice(settings: WebSettings): string {
  if (settings.device) return settings.device;
  if (settings.sourceKind === 'webcam') return '0';
  if (settings.sourceKind === 'file') return './frames';
  return '';
}

/** One health report per short window is plenty — the checks spawn ffmpeg. */
export const HEALTH_TTL_MS = 15_000;
/** Tell browsers they may reuse the frame thumbnail for this many seconds. */
export const FRAME_CACHE_S = 15;
