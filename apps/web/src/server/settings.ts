/**
 * Web runtime configuration, read from environment variables.
 *
 * The web app deliberately exposes the whole system to the browser: the mode
 * and the question, and also the machine-level settings — which camera, which
 * model, which Ollama server, how often to analyse, whether to record. The
 * environment therefore describes how the server *starts*, and the settings
 * page changes those same values while it runs.
 *
 * A value chosen on the page is stored in the settings file and re-applied at
 * the next start, so from then on it outranks the variable of the same name.
 * The variables are the first-run defaults; `PRIVATIC_SETTINGS=0` starts from
 * them and ignores the file.
 *
 * The names mirror the CLI flags one-for-one so that a working command line
 * translates to an env prefix without surprises:
 *   privatic --source webcam --device 0 --interval 3   ->
 *   PRIVATIC_SOURCE=webcam PRIVATIC_DEVICE=0 PRIVATIC_INTERVAL=3 pnpm web
 *
 * `PRIVATIC_LANGUAGE` (`en` | `de` | `ar` | `tr`) picks the language the model
 * answers in; an unknown or absent value means English.
 *
 * `PRIVATIC_RECORD=1` turns on the SQLite record of analysed frames, which
 * `PRIVATIC_HISTORY_DB` relocates and `PRIVATIC_HISTORY_LIMIT` sizes. It is
 * off by default because the record keeps camera images on disk.
 *
 * Arabic answers arrive without vowel marks, which a voice reads by guessing.
 * `PRIVATIC_TASHKEEL=0` keeps the text exactly as the vision model wrote it.
 * By default the marks come from a local model that has to be installed
 * separately; `PRIVATIC_TASHKEEL_ENGINE=llm` asks a text model through Ollama
 * instead, and `PRIVATIC_TASHKEEL_MODEL` names that model.
 *
 * `PRIVATIC_TOKEN` is the Bearer token for the AI endpoint, for a server that
 * sits outside the machine — a home-box behind a reverse proxy, a rented GPU.
 * It is a secret: never logged, never echoed back, never written to disk — not
 * even to the settings file. It reaches the browser through no DTO; a visitor
 * types their own on the Setup page and only that tab holds it.
 *
 * `PRIVATIC_TALK=0` keeps a spoken conversation out of this process entirely:
 * the page says the conversation is off and no tab can open a microphone. Left
 * on, the microphone still stays closed until someone presses Talk there. The
 * two languages are `PRIVATIC_TALK_MY` (the person who opened the page) and
 * `PRIVATIC_TALK_THEIR` (the other person); they must differ for an exchange to
 * be worth having. `PRIVATIC_TALK_SPEECH_MODEL` names the model that hears the
 * microphone — a vision model cannot take audio, so this is never the analysis
 * model — and `PRIVATIC_TALK_TEXT_MODEL` the one that writes the answer in the
 * other language. `PRIVATIC_TALK_SPEAK_THEIRS=0` stops reading the other
 * person's sentence aloud.
 *
 * `PRIVATIC_SETTINGS_DB` relocates the settings file (`off` switches it off)
 * and `PRIVATIC_SETTINGS=0` starts from this environment alone. The record file
 * is a machine fact rather than a preference, so its path is never stored and
 * `PRIVATIC_HISTORY_DB` always decides it.
 */
import { z } from 'zod';
import {
  isTashkeelEngine,
  PREFERRED_MODEL,
  PREFERRED_SPEECH_MODEL,
  TASHKEEL_ENGINE,
  TASHKEEL_MODEL,
} from '@web3web4/privatic-core';
import { DEFAULT_MAX_ROWS } from '@web3web4/privatic-history';
import { HISTORY_LIMIT_MAX } from '@web3web4/privatic-settings/limits';
import { isAssistMode } from '@web3web4/privatic-core/modes';
import { isSpokenLanguage } from '@web3web4/privatic-core';
import type {
  AssistMode,
  SpokenLanguage,
  TashkeelEngine,
} from '@web3web4/privatic-core/types';
import { WEB_SOURCE_KINDS, type WebSourceKind } from '../shared/protocol';

export type { WebSourceKind };
export { WEB_SOURCE_KINDS };

export interface WebSettings {
  sourceKind: WebSourceKind;
  /** Capture device index (webcam) or folder path (file) — the CLI's positional arg. */
  device: string;
  intervalSec: number;
  question: string;
  mode: AssistMode;
  /**
   * Spoken language from `PRIVATIC_LANGUAGE`, or `''` when unset or unknown.
   * Empty is not normalised to a language here: the session reports the
   * language actually in use, and `''` is how it says "the default".
   */
  language: SpokenLanguage | '';
  /** Run a hazard check every Nth analysis regardless of mode (0 = off). */
  hazardCheckEvery: number;
  /**
   * Arabic only: add the vowel marks the vision model left out
   * (`PRIVATIC_TASHKEEL=0` switches it off).
   */
  tashkeel: boolean;
  /** Which engine adds the marks (`PRIVATIC_TASHKEEL_ENGINE`). */
  tashkeelEngine: TashkeelEngine;
  /** Text model that writes the Arabic with tashkeel (`PRIVATIC_TASHKEEL_MODEL`). */
  tashkeelModel: string;
  ollamaUrl: string;
  model: string;
  /**
   * Value of the `Authorization` header for the AI endpoint, `''` when unset.
   * The startup value — the session may hold one the visitor typed instead. It
   * is never part of `state()`, the HUD, or a log line.
   */
  authorization: string;
  /**
   * Voice default for browsers that have never used the toggle. The browser
   * still needs a user gesture before it will speak, and each browser keeps
   * its own choice afterwards (see `useHud`).
   */
  speakDefault: boolean;
  /** Store every analysed frame in SQLite (`PRIVATIC_RECORD=1`). */
  record: boolean;
  /** Record file; empty means the per-user default. */
  historyDb: string;
  /** Newest rows kept before the oldest are deleted. */
  historyLimit: number;
  /** Whether a spoken conversation is offered at all. */
  talk: boolean;
  /** The language of the person who opened the page; default: `language`. */
  talkMy: SpokenLanguage;
  /** The language of the other person; default: `language`. */
  talkTheir: SpokenLanguage;
  /** Model that turns the microphone into words. */
  talkSpeechModel: string;
  /** Model that writes the sentence in the other language. */
  talkTextModel: string;
  /** Whether the other person's sentence is read aloud. */
  talkSpeakTheirs: boolean;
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
  PRIVATIC_SOURCE: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(WEB_SOURCE_KINDS))
    .catch('demo'),
  PRIVATIC_DEVICE: text('').catch(''),
  PRIVATIC_INTERVAL: number(5).transform((v) => Math.max(1, v)),
  PRIVATIC_QUESTION: text('What is directly in front of me?'),
  PRIVATIC_MODE: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (isAssistMode(v) ? v : 'guide'))
    .catch('guide'),
  PRIVATIC_LANGUAGE: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (isSpokenLanguage(v) ? v : ''))
    .catch(''),
  PRIVATIC_HAZARD_EVERY: number(0).transform((v) => Math.max(0, Math.trunc(v))),
  // Arabic tashkeel is on unless explicitly switched off.
  PRIVATIC_TASHKEEL: z
    .string()
    .trim()
    .transform((v) => v === '' || !/^(0|false|no|off)$/i.test(v))
    .catch(true),
  PRIVATIC_TASHKEEL_ENGINE: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (isTashkeelEngine(v) ? v : TASHKEEL_ENGINE))
    .catch(TASHKEEL_ENGINE),
  PRIVATIC_TASHKEEL_MODEL: text(TASHKEEL_MODEL),
  OLLAMA_URL: text('http://127.0.0.1:11434').transform((v) =>
    v.replace(/\/$/, ''),
  ),
  OLLAMA_MODEL: text(PREFERRED_MODEL),
  // The `OLLAMA_` prefix belongs to the Ollama server's own environment
  // (`OLLAMA_HOST`, `OLLAMA_MODELS`), so the credential is namespaced under the
  // product instead.
  PRIVATIC_TOKEN: text('').catch(''),
  PRIVATIC_SPEAK: z
    .string()
    .trim()
    .transform((v) => !/^(0|false|no|off)$/i.test(v))
    .catch(true),
  PRIVATIC_RECORD: z
    .string()
    .trim()
    .transform((v) => v === '1' || v.toLowerCase() === 'true')
    .catch(false),
  PRIVATIC_HISTORY_DB: text('').catch(''),
  PRIVATIC_HISTORY_LIMIT: number(DEFAULT_MAX_ROWS).transform((v) =>
    Math.min(HISTORY_LIMIT_MAX, Math.max(1, Math.trunc(v))),
  ),
  // A microphone is never opened by a variable: this only says the conversation
  // exists in this process. Someone still has to press Talk.
  PRIVATIC_TALK: z
    .string()
    .trim()
    .transform((v) => !/^(0|false|no|off)$/i.test(v))
    .catch(true),
  // Either language may be absent, which means the machine's own — the one
  // `PRIVATIC_LANGUAGE` already chose. Guessing a second language is worse than
  // showing two equal ones and letting the page say so.
  PRIVATIC_TALK_MY: z
    .string()
    .trim()
    .toLowerCase()
    .optional()
    .transform((v) => (isSpokenLanguage(v) ? v : undefined)),
  PRIVATIC_TALK_THEIR: z
    .string()
    .trim()
    .toLowerCase()
    .optional()
    .transform((v) => (isSpokenLanguage(v) ? v : undefined)),
  // The model that hears the microphone. Never the analysis model: a vision
  // model cannot take audio at all.
  PRIVATIC_TALK_SPEECH_MODEL: text(PREFERRED_SPEECH_MODEL).catch(
    PREFERRED_SPEECH_MODEL,
  ),
  // The model that writes the answer. Default the same one: it answers text as
  // well as it hears, so one downloaded model carries a whole exchange.
  PRIVATIC_TALK_TEXT_MODEL: text(PREFERRED_SPEECH_MODEL).catch(
    PREFERRED_SPEECH_MODEL,
  ),
  PRIVATIC_TALK_SPEAK_THEIRS: z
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
export function readSettings(
  env: Record<string, string | undefined> = process.env,
): WebSettings {
  const v = envSchema.parse(env);
  // A conversation has to name both languages, so a machine that never chose one
  // counts as English here rather than as "whatever the default is".
  const machine: SpokenLanguage = isSpokenLanguage(v.PRIVATIC_LANGUAGE)
    ? v.PRIVATIC_LANGUAGE
    : 'en';
  return {
    sourceKind: v.PRIVATIC_SOURCE,
    device: v.PRIVATIC_DEVICE,
    intervalSec: v.PRIVATIC_INTERVAL,
    question: v.PRIVATIC_QUESTION,
    mode: v.PRIVATIC_MODE,
    language: v.PRIVATIC_LANGUAGE,
    hazardCheckEvery: v.PRIVATIC_HAZARD_EVERY,
    tashkeel: v.PRIVATIC_TASHKEEL,
    tashkeelEngine: v.PRIVATIC_TASHKEEL_ENGINE,
    tashkeelModel: v.PRIVATIC_TASHKEEL_MODEL,
    ollamaUrl: v.OLLAMA_URL,
    model: v.OLLAMA_MODEL,
    authorization: v.PRIVATIC_TOKEN,
    speakDefault: v.PRIVATIC_SPEAK,
    record: v.PRIVATIC_RECORD,
    historyDb: v.PRIVATIC_HISTORY_DB,
    historyLimit: v.PRIVATIC_HISTORY_LIMIT,
    talk: v.PRIVATIC_TALK,
    talkMy: v.PRIVATIC_TALK_MY ?? machine,
    talkTheir: v.PRIVATIC_TALK_THEIR ?? machine,
    talkSpeechModel: v.PRIVATIC_TALK_SPEECH_MODEL,
    talkTextModel: v.PRIVATIC_TALK_TEXT_MODEL,
    talkSpeakTheirs: v.PRIVATIC_TALK_SPEAK_THEIRS,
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
