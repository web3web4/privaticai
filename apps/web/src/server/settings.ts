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
 *   blind-cam --source webcam --device 0 --interval 3   ->
 *   BLINDCAM_SOURCE=webcam BLINDCAM_DEVICE=0 BLINDCAM_INTERVAL=3 pnpm web
 */
import { PREFERRED_MODEL } from '@blind-cam/core';
import { isAssistMode } from '@blind-cam/core/modes';
import type { AssistMode } from '@blind-cam/core/types';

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
 * Reads the environment. Pure, so the unit tests can hand in a fake `env`.
 *
 * Typed as a plain map rather than `NodeJS.ProcessEnv`: in Next's types
 * `NODE_ENV` is required there, which would force every test to invent it.
 * `process.env` still satisfies this.
 */
export function readSettings(
  env: Record<string, string | undefined> = process.env,
): WebSettings {
  const rawMode = (env.BLINDCAM_MODE ?? '').trim().toLowerCase();
  const pick = (name: string, fallback: string): string => {
    const v = env[name];
    return v && v.trim() ? v.trim() : fallback;
  };
  const number = (name: string, fallback: number): number => {
    const raw = env[name];
    if (!raw) return fallback;
    const v = Number(raw);
    return Number.isFinite(v) ? v : fallback;
  };
  const rawSource = (env.BLINDCAM_SOURCE ?? '').trim().toLowerCase();
  return {
    sourceKind: WEB_SOURCE_KINDS.includes(rawSource as WebSourceKind)
      ? (rawSource as WebSourceKind)
      : 'demo',
    device: pick('BLINDCAM_DEVICE', ''),
    intervalSec: Math.max(1, number('BLINDCAM_INTERVAL', 5)),
    question: pick('BLINDCAM_QUESTION', 'What is directly in front of me?'),
    mode: isAssistMode(rawMode) ? rawMode : 'guide',
    hazardCheckEvery: Math.max(0, Math.trunc(number('BLINDCAM_HAZARD_EVERY', 0))),
    ollamaUrl: pick('OLLAMA_URL', 'http://127.0.0.1:11434').replace(/\/$/, ''),
    model: pick('OLLAMA_MODEL', PREFERRED_MODEL),
    speakDefault: !/^(0|false|no|off)$/i.test((env.BLINDCAM_SPEAK ?? '').trim()),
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
