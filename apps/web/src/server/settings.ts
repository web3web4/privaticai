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
 * separately; `PRIVATIC_TASHKEEL_SELECTION=llm:llm` asks a text model through
 * Ollama, and `PRIVATIC_TASHKEEL_MODEL` names that model.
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
 * The two rules the model is given — the one that writes one language into
 * another, and the conference-only one that rewrites a dialect into the standard
 * form of its language — have no variable. They live in the settings file alone
 * and are edited in the page: the translation rules on `/setup`, the rewrite
 * rules on `/conference`. Both start empty, which means the rules this build
 * ships with; `{{from}}` and `{{to}}` in either one are filled in with the two
 * languages of the moment, and a text that names neither gets the naming
 * sentence added back, because an answer in the wrong language is always thrown
 * away. Editing them changes the words sent to the model, nothing else: every
 * answer is still checked before it is shown or spoken.
 *
 * `PRIVATIC_CONFERENCE=0` keeps the continuous session out of this process
 * entirely: the page says it is off and no tab can start one. Left on, nothing
 * is heard until someone starts a session on the page — a microphone is never
 * opened by a variable. `PRIVATIC_CONFERENCE_VARIETY` is what the room is
 * assumed to speak (`en`, `de`, `tr`, `ar`, `ar-eg`) and
 * `PRIVATIC_CONFERENCE_CHANNELS` the channels on show, as a comma-separated
 * list of `variety` for the words exactly as heard or `variety!` for their
 * standard form, for example `ar-eg,ar!,en`.
 * `PRIVATIC_CONFERENCE_SPEECH_MODEL` names
 * the model that hears the room and `PRIVATIC_CONFERENCE_TEXT_MODEL` the one
 * that rewrites and answers; both default to the talk models of the same job,
 * which are already the ones that take audio.
 * `PRIVATIC_CONFERENCE_KEEP_AUDIO=1` writes what the room said, as audio and
 * text, under `PRIVATIC_CONFERENCE_AUDIO_DIR` (default
 * `~/.privatic/conference-audio`). It is off unless asked for: it holds voices.
 *
 * `PRIVATIC_SETTINGS_DB` relocates the settings file (`off` switches it off)
 * and `PRIVATIC_SETTINGS=0` starts from this environment alone. The record file
 * is a machine fact rather than a preference, so its path is never stored and
 * `PRIVATIC_HISTORY_DB` always decides it.
 */
import { z } from 'zod';
import {
  parseTashkeelSelection,
  PREFERRED_MODEL,
  PREFERRED_SPEECH_MODEL,
  TASHKEEL_SELECTION,
  TASHKEEL_MODEL,
} from '@web3web4/privatic-core';
import { DEFAULT_MAX_ROWS } from '@web3web4/privatic-history';
import { HISTORY_LIMIT_MAX } from '@web3web4/privatic-settings/limits';
import { isAssistMode } from '@web3web4/privatic-core/modes';
import { isSpokenLanguage, isVarietyId } from '@web3web4/privatic-core';
import type {
  AssistMode,
  SessionChannel,
  SpokenLanguage,
  TashkeelSelection,
  VarietyId,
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
  /** Selected vowel engines and preferred engine (`PRIVATIC_TASHKEEL_SELECTION`). */
  tashkeelSelection: TashkeelSelection;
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
  /**
   * Model that names the language a sentence was spoken in. Empty means the
   * model that answers also names it — one model for the whole exchange.
   */
  talkLanguageModel: string;
  /** Whether the other person's sentence is read aloud. */
  talkSpeakTheirs: boolean;
  /** Whether a continuous session is offered at all. */
  conference: boolean;
  /** What the room is assumed to speak; the presenter can change it per session. */
  conferenceVariety: VarietyId;
  /** The channels on show, as the presenter left them or as configured here. */
  conferenceChannels: SessionChannel[];
  /** Model that hears the room; empty means the conversation's. */
  conferenceSpeechModel: string;
  /** Model that rewrites the dialect and answers each channel; empty means the conversation's. */
  conferenceTextModel: string;
  /** Whether the audio and text of a conference are kept (`PRIVATIC_CONFERENCE_KEEP_AUDIO=1`). */
  conferenceKeepAudio: boolean;
  /** Folder those are kept in; empty means the per-user default. */
  conferenceAudioDir: string;
}

/**
 * One channel of the configured list: `ar-eg` is what the room said, kept as
 * heard; `ar!` is the standard form of it, shown to an Arabic reader. The `!` is
 * the same distinction the page makes with its two buttons per variety.
 */
export function parseChannel(raw: string): SessionChannel | null {
  const text = raw.trim();
  if (!text) return null;
  const target = text.endsWith('!');
  const id = (target ? text.slice(0, -1) : text).trim().toLowerCase();
  if (!isVarietyId(id)) return null;
  // The id carries the mode so the same variety can be on show twice: the words
  // as heard and the standard form are two different things to read.
  return {
    id: target ? `${id}!` : id,
    variety: id,
    mode: target ? 'target' : 'source',
  };
}

/**
 * Channels back into the list form, so the page's choice and the environment
 * variable are the same shape. `parseChannel` is its inverse.
 */
export function serializeChannels(channels: SessionChannel[]): string {
  return [...new Set(channels.map((c) => c.id))].join(',');
}

/**
 * `PRIVATIC_CONFERENCE_CHANNELS` into channels.
 *
 * An entry that names a variety this build does not know is dropped rather than
 * fatal, but the whole list is discarded when nothing survives: a session with
 * no channels has nothing to do, and the default pair is more useful than a
 * silent page.
 */
export function parseConferenceChannels(raw: string): SessionChannel[] | null {
  const channels = raw
    .split(',')
    .map(parseChannel)
    .filter((c): c is SessionChannel => c !== null);
  return channels.length > 0 ? channels : null;
}

/**
 * The list for a room speaking `room`, with the source channels corrected.
 *
 * A source channel always carries the room's own words — the engine writes what
 * it heard into it and never looks at the variety the channel is named after. A
 * stored list can still hold one named after another variety, from a build that
 * offered it or from a room that was changed underneath it, and that row shows
 * Egyptian words under the heading "Standard Arabic". Naming it after the room is
 * what makes the heading true; nothing else about the row changes, and no channel
 * is dropped, so a presenter's count of languages stays theirs.
 *
 * Two source channels for one room are the same sentence, so they become one.
 * Target channels are left exactly as asked: `de!` is a real translation in any
 * room, and `ar!` in an Egyptian room is its standard form, which is a row people
 * want.
 */
export function channelsForRoom(
  channels: readonly SessionChannel[],
  room: VarietyId,
): SessionChannel[] {
  const out: SessionChannel[] = [];
  for (const channel of channels) {
    const one: SessionChannel =
      channel.mode === 'source'
        ? { id: room, variety: room, mode: 'source' }
        : channel;
    if (!out.some((kept) => kept.id === one.id)) out.push(one);
  }
  return out;
}

/**
 * The channels a machine that configured none starts with: the room's own words,
 * for a reader of the room's own language. A session has to have at least one
 * channel to start at all, and inventing a target language for a room nobody has
 * described would put words in a listener's mouth. The presenter adds channels on
 * the page.
 */
export function defaultConferenceChannels(
  variety: VarietyId,
): SessionChannel[] {
  return [{ id: variety, variety, mode: 'source' }];
}

/**
 * Per-key schemas for the environment map. An invalid vowel selection is an
 * error; other invalid values use their documented defaults.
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
  PRIVATIC_TASHKEEL_SELECTION: z
    .string()
    .catch('')
    .transform((v) => {
      if (!v.trim()) return TASHKEEL_SELECTION;
      const selection = parseTashkeelSelection(v);
      if (!selection)
        throw new Error(
          'Invalid PRIVATIC_TASHKEEL_SELECTION; use ichkil,catt:catt.',
        );
      return selection;
    }),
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
  // Which language was spoken is normally settled by the model that answers, so
  // the default is empty: no second model, nothing extra to load. A name here
  // is a deliberate second model in the turn.
  PRIVATIC_TALK_LANGUAGE_MODEL: text('').catch(''),
  PRIVATIC_TALK_SPEAK_THEIRS: z
    .string()
    .trim()
    .transform((v) => !/^(0|false|no|off)$/i.test(v))
    .catch(true),
  // Like the conversation: this only says a session exists in this process.
  // Someone still has to start one, and that press is what opens a microphone.
  PRIVATIC_CONFERENCE: z
    .string()
    .trim()
    .transform((v) => !/^(0|false|no|off)$/i.test(v))
    .catch(true),
  PRIVATIC_CONFERENCE_VARIETY: z
    .string()
    .trim()
    .toLowerCase()
    .optional()
    .transform((v) => (isVarietyId(v) ? v : undefined)),
  PRIVATIC_CONFERENCE_CHANNELS: text('').catch(''),
  // Blank means the talk model of the same job, followed live by the session.
  PRIVATIC_CONFERENCE_SPEECH_MODEL: text('').catch(''),
  PRIVATIC_CONFERENCE_TEXT_MODEL: text('').catch(''),
  PRIVATIC_CONFERENCE_KEEP_AUDIO: z
    .string()
    .trim()
    .transform((v) => /^(1|true|yes|on)$/i.test(v))
    .catch(false),
  PRIVATIC_CONFERENCE_AUDIO_DIR: text('').catch(''),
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
  // A room is spoken in one of the varieties this build knows. With no variable,
  // the machine's own language decides, and a language that has no variety entry
  // counts as English, which every model handles.
  const conferenceRoom: VarietyId =
    v.PRIVATIC_CONFERENCE_VARIETY ?? (isVarietyId(machine) ? machine : 'en');
  return {
    sourceKind: v.PRIVATIC_SOURCE,
    device: v.PRIVATIC_DEVICE,
    intervalSec: v.PRIVATIC_INTERVAL,
    question: v.PRIVATIC_QUESTION,
    mode: v.PRIVATIC_MODE,
    language: v.PRIVATIC_LANGUAGE,
    hazardCheckEvery: v.PRIVATIC_HAZARD_EVERY,
    tashkeel: v.PRIVATIC_TASHKEEL,
    tashkeelSelection: v.PRIVATIC_TASHKEEL_SELECTION,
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
    talkLanguageModel: v.PRIVATIC_TALK_LANGUAGE_MODEL,
    talkSpeakTheirs: v.PRIVATIC_TALK_SPEAK_THEIRS,
    conference: v.PRIVATIC_CONFERENCE,
    // A room is spoken in one of the varieties this build knows. With no
    // variable, the machine's own language decides, and a language that has no
    // variety entry counts as English, which every model handles.
    conferenceVariety: conferenceRoom,
    // Corrected against the room of the same environment, so a source channel
    // named after another variety cannot reach a page: the words it shows are
    // the room's either way.
    conferenceChannels: channelsForRoom(
      parseConferenceChannels(v.PRIVATIC_CONFERENCE_CHANNELS) ??
        defaultConferenceChannels(conferenceRoom),
      conferenceRoom,
    ),
    conferenceSpeechModel: v.PRIVATIC_CONFERENCE_SPEECH_MODEL,
    conferenceTextModel: v.PRIVATIC_CONFERENCE_TEXT_MODEL,
    conferenceKeepAudio: v.PRIVATIC_CONFERENCE_KEEP_AUDIO,
    conferenceAudioDir: v.PRIVATIC_CONFERENCE_AUDIO_DIR,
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
