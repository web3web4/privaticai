/**
 * Configuration: CLI flags, then stored settings, then environment variables,
 * then defaults.
 *
 * A flag wins because it is what this run asked for. A stored setting beats an
 * environment variable because it is something a person chose, while the
 * environment (including `.env.local`, which every script loads) is what the
 * machine had before anyone chose anything.
 *
 * The whole CLI is one table (`FLAGS`). The parser and `--help` are both
 * generated from it, so a new flag is a single entry and the documented
 * behaviour can never drift from the implemented behaviour.
 */
import { z } from 'zod';
import { DEFAULT_MAX_ROWS } from '@web3web4/privatic-history';
import { HISTORY_LIMIT_MAX } from '@web3web4/privatic-settings/limits';
import {
  REMOTE_PROFILE_IDS,
  type RemoteProfileId,
} from '@web3web4/privatic-remote';
import {
  isReasoningModel,
  isSpokenLanguage,
  isTashkeelSelection,
  parseTashkeelSelection,
  MODE_ORDER,
  MODES,
  PREFERRED_MODEL,
  SUPPORTED_LANGUAGES,
  TASHKEEL_ENGINES,
  TASHKEEL_SELECTION,
  TASHKEEL_MODEL,
  type AssistMode,
  type SpokenLanguage,
  type TashkeelSelection,
} from '@web3web4/privatic-core';

/** Output-token headroom for chain-of-thought, used when the model reasons. */
const THINKING_RESERVE_DEFAULT = 512;

/** Camera backends, in --help order. Adding one also means a FrameSource. */
export const SOURCES = ['webcam', 'file', 'demo'] as const;
export type SourceKind = (typeof SOURCES)[number];

export interface Config {
  /** Camera source selection. */
  source: SourceKind;
  /** Webcam device index/name, or file dir, or URL depending on `source`. */
  device: string;

  /** Capture sizing: smaller → faster LLM. 768 is a good VLM sweet spot. */
  frameWidth: number;
  /** How often ffmpeg produces frames (fps). */
  captureFps: number;
  /** How often the LLM is asked about a frame (seconds). */
  analyzeIntervalSec: number;
  /** Active assist mode. */
  mode: AssistMode;
  /** The user's question, used when mode is 'ask' (--question). */
  question: string;
  /** Also run the hazard check every Nth analysis regardless of mode. */
  hazardCheckEvery: number;
  /** Stop by itself after this many seconds (0 = run until the user quits). */
  runSeconds: number;

  /** Ollama. */
  ollamaUrl: string;
  /**
   * Value of the `Authorization` header sent to Ollama, for an endpoint behind
   * a proxy with a token. Unset means the local case: no header at all.
   */
  authorization: string;
  model: string;
  llmTimeoutMs: number;
  /** Output tokens reserved for chain-of-thought on reasoning models. */
  thinkingReserve: number;
  /** Requested reasoning budget in tokens (0 = think as little as possible). */
  thinkingBudget: number;

  /** Speech. */
  speak: boolean;
  /** Prompt + TTS language. '' = the first one this machine can speak. */
  language: SpokenLanguage | '';
  voice: string;
  speechRate: number;
  /** Arabic only: add the tashkeel the vision model left out, in a text-only second pass. */
  tashkeel: boolean;
  /** Which engine adds the Arabic vowel marks. */
  tashkeelSelection: TashkeelSelection;
  /** Text model that writes the Arabic with tashkeel. */
  tashkeelModel: string;

  /** Suppress near-duplicate narration. */
  dedup: boolean;
  /** Never re-speak the same sentence within this window (ms). */
  dedupWindowMs: number;
  /** Minimum seconds between utterances of any kind. */
  minSpeechGapMs: number;

  /** Also copy each analysed frame to this directory ("" = off). */
  saveFramesDir: string;
  /** Store every analysed frame + its input and output in SQLite. */
  record: boolean;
  /** History database path ("" = ~/.privatic/history.db). */
  historyDb: string;
  /** Newest records kept; older ones are deleted. */
  historyLimit: number;
  /** Analyse exactly one frame, print, exit (scripting / smoke test). */
  once: boolean;

  /** Set by --help. */
  help: boolean;
  /** Run environment self-check and exit. */
  doctor: boolean;
  /** Print capture devices and exit. */
  listDevices: boolean;
  /** Print the speakable languages and exit. */
  listLanguages: boolean;
  /** Print the newest stored records and exit (0 = off). */
  listHistory: number;
  /** Delete every stored record and exit. */
  clearHistory: boolean;
  /** `--settings-clear`: forget every setting stored by the web page. */
  clearSettings: boolean;
  /** Reduce logging for non-TTY / piped use. */
  plain: boolean;

  /**
   * Physical remote control: which button map to use, or 'off' to leave every
   * key to the terminal keyboard.
   */
  remote: RemoteProfileId | 'off';
  /** Mapping file for `--remote custom` ("" = none). */
  remoteMap: string;
  /** What the key logger prints: nothing, one line per press, or every event. */
  remoteLog: RemoteLogLevel;
}

/** What `--remote-log` accepts, and what `PRIVATIC_REMOTE_LOG` may hold. */
export type RemoteLogLevel = 'off' | 'press' | 'all';
export const REMOTE_LOG_LEVELS: readonly RemoteLogLevel[] = [
  'off',
  'press',
  'all',
];

/**
 * Environment variables the CLI reads, validated in one place. Every key
 * uses the documented default for a bad value except an invalid vowel
 * selection, which is an error. A bad `--flag` also throws (exit 2). The list
 * is the contract — an unlisted or
 * misspelled name must not move any setting (locked by the tests).
 */
const envText = (fallback: string) => z.string().catch(fallback);
const envInt = (fallback: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? Number.parseInt(v, 10) : Number.NaN),
    z.number().catch(fallback),
  );

const envSchema = z.object({
  PRIVATIC_QUESTION: envText(''),
  OLLAMA_URL: envText('http://127.0.0.1:11434'),
  // `PRIVATIC_` rather than `OLLAMA_`: the server's own environment already
  // owns that prefix (`OLLAMA_HOST`, `OLLAMA_MODELS`) and may add to it.
  PRIVATIC_TOKEN: envText(''),
  OLLAMA_MODEL: envText(PREFERRED_MODEL),
  PRIVATIC_THINKING_RESERVE: envInt(THINKING_RESERVE_DEFAULT),
  PRIVATIC_THINKING_BUDGET: envInt(0),
  PRIVATIC_TTS_VOICE: envText(''),
  // A language nobody typed must never stop a run: bad input reads as unset.
  PRIVATIC_LANGUAGE: envText('').transform((v) =>
    isSpokenLanguage(v) ? v : '',
  ),
  // Arabic tashkeel is on unless explicitly switched off.
  PRIVATIC_TASHKEEL: envText('').transform(
    (v) => v !== '0' && v.toLowerCase() !== 'false',
  ),
  PRIVATIC_TASHKEEL_SELECTION: envText('').transform((v) => {
    if (!v.trim()) return TASHKEEL_SELECTION;
    const selection = parseTashkeelSelection(v);
    if (!selection)
      throw new Error(
        'Invalid PRIVATIC_TASHKEEL_SELECTION; use ichkil,catt:catt.',
      );
    return selection;
  }),
  PRIVATIC_TASHKEEL_MODEL: envText(TASHKEEL_MODEL),
  PRIVATIC_RECORD: envText('').transform(
    (v) => v === '1' || v.toLowerCase() === 'true',
  ),
  PRIVATIC_HISTORY_DB: envText(''),
  PRIVATIC_HISTORY_LIMIT: envInt(DEFAULT_MAX_ROWS),
  // A remote nobody named, or named wrong, reads as 'off': keys stay with the
  // keyboard rather than being swallowed by a mapping nobody meant.
  PRIVATIC_REMOTE: envText('off').transform((v) => {
    const value = v.trim().toLowerCase();
    return (REMOTE_PROFILE_IDS as readonly string[]).includes(value)
      ? (value as RemoteProfileId)
      : 'off';
  }),
  PRIVATIC_REMOTE_MAP: envText(''),
  PRIVATIC_REMOTE_LOG: envText('off').transform((v) => {
    const value = v.trim().toLowerCase();
    return REMOTE_LOG_LEVELS.includes(value as RemoteLogLevel)
      ? (value as RemoteLogLevel)
      : 'off';
  }),
});

/**
 * Every default lives in the flag table that writes it (see `FLAGS`), except
 * the ones no flag can produce. `defaults()` reads env at call time so an env
 * var set after import is still honoured.
 */
function baseDefaults(): Config {
  const env = envSchema.parse(process.env);
  return {
    source: 'webcam',
    device: '0',
    frameWidth: 768,
    captureFps: 15,
    analyzeIntervalSec: 4,
    mode: 'guide',
    question: env.PRIVATIC_QUESTION,
    hazardCheckEvery: 2,
    runSeconds: 0,
    ollamaUrl: env.OLLAMA_URL,
    authorization: env.PRIVATIC_TOKEN,
    model: env.OLLAMA_MODEL,
    llmTimeoutMs: 45_000,
    thinkingReserve: env.PRIVATIC_THINKING_RESERVE,
    thinkingBudget: env.PRIVATIC_THINKING_BUDGET,
    speak: true,
    language: env.PRIVATIC_LANGUAGE,
    tashkeel: env.PRIVATIC_TASHKEEL,
    tashkeelSelection: env.PRIVATIC_TASHKEEL_SELECTION,
    tashkeelModel: env.PRIVATIC_TASHKEEL_MODEL,
    voice: env.PRIVATIC_TTS_VOICE,
    speechRate: 185,
    dedup: true,
    dedupWindowMs: 20_000,
    minSpeechGapMs: 2_500,
    saveFramesDir: '',
    record: env.PRIVATIC_RECORD,
    historyDb: env.PRIVATIC_HISTORY_DB,
    historyLimit: env.PRIVATIC_HISTORY_LIMIT,
    once: false,
    help: false,
    doctor: false,
    listDevices: false,
    listLanguages: false,
    listHistory: 0,
    clearHistory: false,
    clearSettings: false,
    plain: false,
    remote: env.PRIVATIC_REMOTE,
    remoteMap: env.PRIVATIC_REMOTE_MAP,
    remoteLog: env.PRIVATIC_REMOTE_LOG,
  };
}

/* ------------------------------------------------------------------------ *
 * Flag table
 * ------------------------------------------------------------------------ */

type ConfigKey = keyof Config;

interface FlagDef {
  /** canonical spelling, used in error messages and as the table key */
  name: string;
  /** other spellings accepted on the command line */
  alias?: string[];
  /** Config field to write. Omit for `apply`-only flags. */
  field?: ConfigKey;
  /**
   * 'bool'   no value
   * 'string' free text
   * 'int'    whole number inside [min,max]
   * 'num'    number inside [min,max]
   */
  kind: 'bool' | 'string' | 'int' | 'num';
  /** range for 'int'/'num' */
  min?: number;
  max?: number;
  /** multiply a numeric value after parsing (seconds -> ms) */
  scale?: number;
  /** value written by a bool flag (default true) */
  on?: boolean;
  /** value used when an option flag is present with nothing to take */
  fallback?: string;
  /**
   * The flag's value is optional: `--history-list` alone lists a page,
   * `--history-list 50` lists 50. Such a flag may be followed by another
   * flag, which a required-value flag never may.
   */
  optionalValue?: boolean;
  /** clean up a raw string value */
  map?: (v: string) => string;
  /** accept the value, or explain what is wrong with it */
  validate?: (v: string) => string;
  /**
   * Flags that write more than their own field: `--demo` picks a source,
   * `--quiet` changes two fields. `value` is the value the flag took, already
   * mapped and validated ('' for a boolean flag) — a flag must never call
   * `take()` here, that would consume the *next* argv token.
   */
  apply?: (cfg: Config, value: string) => void;
  /**
   * Fields to mark as typed even though this flag writes them through `apply`
   * (`--demo` picks a source, `--quiet` picks speech and cadence). Without it a
   * stored setting would undo a flag the user actually typed.
   */
  marks?: ConfigKey[];
  /** placeholder in --help, e.g. '<sec>' */
  arg?: string;
  /** exact text shown in --help (defaults to `--name <arg>`) */
  display?: string;
  /** description column for this flag (overrides the section column) */
  col?: number;
  /** --help description; continuation lines align under it. Omit for flags
   * that are deliberately not documented in --help (`--demo`, `--quiet`). */
  help?: string | string[];
  /** verbatim lines printed under this flag, indented (per-value examples) */
  cont?: string[];
}

const FLAGS: FlagDef[] = [
  // --- source -------------------------------------------------------------
  {
    name: 'source',
    alias: ['src'],
    field: 'source',
    kind: 'string',
    arg: `<${SOURCES.join('|')}>`,
    col: 46,
    help: `default: ${baseDefaults().source}`,
  },
  {
    name: 'device',
    alias: ['file', 'dir'],
    field: 'device',
    kind: 'string',
    arg: '<index|dir>',
    col: 47,
    help: 'default: 0 (camera index 0)',
    cont: [
      'webcam   : --device 0            (avfoundation/v4l2 index, or dshow name)',
      'file     : --device ./photos     (replay a folder of images, no camera needed)',
      'demo     : built-in synthetic frames (no camera, no files)',
    ],
  },
  {
    name: 'demo',
    kind: 'bool',
    marks: ['source'],
    apply: (c) => void (c.source = 'demo'),
  },

  // --- assist mode --------------------------------------------------------
  {
    name: 'mode',
    field: 'mode',
    kind: 'string',
    arg: `<${MODE_ORDER.join('|')}>`,
    col: 54,
    help: `default: ${baseDefaults().mode}`,
  },
  {
    name: 'question',
    field: 'question',
    kind: 'string',
    arg: '<text>',
    col: 28,
    help: [
      'the question for --mode ask, e.g.',
      '"What colour is the box?"  Without it, ask gives a',
      'general description of what is in view.',
    ],
  },

  // --- model / timing -----------------------------------------------------
  {
    name: 'model',
    field: 'model',
    kind: 'string',
    arg: '<name>',
    help: `default: ${PREFERRED_MODEL}  (any Ollama VLM)`,
  },
  {
    name: 'ollama',
    alias: ['ollama-url'],
    field: 'ollamaUrl',
    kind: 'string',
    arg: '<url>',
    map: (v) => v.replace(/\/$/, ''),
    help: 'default: http://127.0.0.1:11434',
  },
  {
    name: 'token',
    field: 'authorization',
    kind: 'string',
    arg: '<value>',
    col: 54,
    help: [
      'Authorization header for --ollama, for a server',
      'behind a proxy with a token. Local Ollama needs',
      'none. Never printed and never stored.',
    ],
  },
  {
    name: 'interval',
    field: 'analyzeIntervalSec',
    kind: 'num',
    min: 0.2,
    max: 3600,
    arg: '<sec>',
    // float: `--interval 0.5` (every half second) is a legitimate ask
    help: 'how often a frame is analysed, default: 4',
  },
  {
    name: 'width',
    field: 'frameWidth',
    kind: 'int',
    min: 64,
    max: 4096,
    arg: '<px>',
    help: 'frame width sent to the model, default: 768',
  },
  {
    name: 'fps',
    field: 'captureFps',
    kind: 'int',
    min: 1,
    max: 60,
    arg: '<n>',
    help: 'capture rate, default: 15',
  },
  {
    name: 'llm-timeout',
    field: 'llmTimeoutMs',
    kind: 'int',
    min: 1000,
    max: 600_000,
    arg: '<ms>',
    help: [
      'per-frame deadline, default: 45000',
      '(a late answer is dropped, never spoken late)',
    ],
  },
  {
    name: 'thinking-budget',
    field: 'thinkingBudget',
    kind: 'int',
    min: 0,
    max: 32_768,
    arg: '<tok>',
    help: 'reasoning tokens allowed, 0 = almost none, default: 0',
  },
  {
    name: 'thinking-reserve',
    field: 'thinkingReserve',
    kind: 'int',
    min: 0,
    max: 8192,
    arg: '<tok>',
    help: [
      'output headroom for chain-of-thought. Default is',
      'automatic: 512 for reasoning models, 0 otherwise',
    ],
  },

  // --- speech -------------------------------------------------------------
  {
    name: 'language',
    kind: 'string',
    field: 'language',
    // Bare --language is the discovery command, like bare --mode.
    fallback: 'list',
    display: '--language <en|de|ar|tr|list>',
    col: 28,
    map: (v) => v.trim().toLowerCase(),
    validate: (v) => {
      if (v === 'list' || isSpokenLanguage(v)) return v;
      throw new Error(
        `Unknown --language "${v}". Choose: ${SUPPORTED_LANGUAGES.join(', ')} · --language list shows the voices installed here.`,
      );
    },
    apply: (cfg, value) => {
      if (value !== 'list') return;
      cfg.listLanguages = true;
      // 'list' was a command, not the language to speak.
      cfg.language = '';
    },
    help: [
      'the language the answer is written and spoken in.',
      'Bare --language prints what this machine can speak',
      'and exits. docs/SPEECH-LANGUAGES.md covers installing more.',
    ],
  },
  {
    name: 'voice',
    field: 'voice',
    kind: 'string',
    arg: '<name>',
    help: 'system voice name (default: OS default)',
  },
  {
    name: 'tashkeel-selection',
    marks: ['tashkeelSelection'],
    kind: 'string',
    arg: '<engines:preferred>',
    map: (v) => v.trim().toLowerCase(),
    validate: (v) => {
      if (parseTashkeelSelection(v)) return v;
      throw new Error(
        `Invalid --tashkeel-selection "${v}". Use selected engines and a preferred engine, for example ichkil,catt:catt.`,
      );
    },
    apply: (cfg, value) => {
      const selection = parseTashkeelSelection(value);
      if (!selection) throw new Error('Invalid --tashkeel-selection.');
      cfg.tashkeelSelection = selection;
    },
    help: [
      `Arabic vowel engines: ${TASHKEEL_ENGINES.join(', ')}.`,
      'List selected engines, then a colon and the preferred',
      'engine: ichkil,catt:catt. Default: ichkil:ichkil.',
    ],
  },
  {
    name: 'tashkeel-model',
    field: 'tashkeelModel',
    kind: 'string',
    arg: '<name>',
    help: `Arabic only: text model that adds the tashkeel (${TASHKEEL_MODEL})`,
  },
  {
    name: 'no-tashkeel',
    field: 'tashkeel',
    kind: 'bool',
    on: false,
    help: 'Arabic only: speak the text exactly as the vision model wrote it',
  },
  {
    name: 'rate',
    field: 'speechRate',
    kind: 'int',
    min: 60,
    max: 500,
    arg: '<wpm>',
    help: 'speech rate, default: 185',
  },
  {
    name: 'mute',
    alias: ['no-speak'],
    field: 'speak',
    kind: 'bool',
    on: false,
    help: 'analyse but do not speak',
  },
  {
    name: 'no-dedup',
    field: 'dedup',
    kind: 'bool',
    on: false,
    help: 'repeat identical descriptions',
  },

  // --- self-check / misc --------------------------------------------------
  {
    name: 'doctor',
    field: 'doctor',
    kind: 'bool',
    help: 'check ffmpeg, Ollama, vision model, devices, speech',
  },
  {
    name: 'list-devices',
    alias: ['devices'],
    field: 'listDevices',
    kind: 'bool',
    help: 'print capture devices and exit',
  },
  {
    name: 'once',
    field: 'once',
    kind: 'bool',
    help: 'analyse a single frame, print, exit',
  },
  {
    name: 'duration',
    alias: ['run-seconds'],
    field: 'runSeconds',
    kind: 'num',
    min: 0.5,
    max: 86_400,
    arg: '<sec>',
    help: 'stop by itself after N seconds (default: run until quit)',
  },
  {
    name: 'save-frames',
    alias: ['save'],
    field: 'saveFramesDir',
    kind: 'string',
    arg: '<dir>',
    fallback: 'frames-out',
    help: 'also write each analysed frame to disk',
  },

  // --- history ------------------------------------------------------------
  {
    name: 'record',
    field: 'record',
    kind: 'bool',
    help: [
      'store every analysed frame, its exact prompt and its answer',
      'in a local SQLite file (off by default — it keeps camera images)',
    ],
  },
  {
    name: 'history-db',
    field: 'historyDb',
    kind: 'string',
    arg: '<path>',
    display: '--history-db <path>',
    col: 34,
    fallback: '',
    marks: ['record'],
    help: [
      'history file; implies --record.',
      'With --record and no path,',
      'the file is ~/.privatic/history.db',
    ],
    apply: (cfg) => {
      cfg.record = true;
    },
  },
  {
    name: 'history-limit',
    field: 'historyLimit',
    kind: 'int',
    min: 1,
    max: HISTORY_LIMIT_MAX,
    arg: '<n>',
    display: '--history-limit <n>',
    col: 34,
    help: [
      'newest records kept, older ones deleted',
      '(camera images are the bulk of the size).',
    ],
  },
  {
    name: 'history-list',
    kind: 'int',
    field: 'listHistory',
    min: 1,
    max: 500,
    fallback: '20',
    optionalValue: true,
    display: '--history-list [n]',
    col: 34,
    help: [
      'print the n newest stored records and exit.',
      'With no n, prints the newest 20.',
    ],
  },
  {
    name: 'history-clear',
    kind: 'bool',
    field: 'clearHistory',
    display: '--history-clear',
    col: 34,
    help: 'delete every stored record and exit',
  },
  {
    name: 'settings-clear',
    kind: 'bool',
    field: 'clearSettings',
    display: '--settings-clear',
    col: 34,
    help: [
      'forget every setting saved from the web page and exit,',
      'so flags and environment variables decide again',
    ],
  },
  {
    name: 'hazard-every',
    field: 'hazardCheckEvery',
    kind: 'int',
    min: 0,
    max: 1000,
    arg: '<n>',
    help: 'run a hazard check every Nth analysis (0 = off)',
  },
  {
    name: 'dedup-window',
    field: 'dedupWindowMs',
    kind: 'num',
    min: 0,
    max: 3600,
    scale: 1000,
    arg: '<sec>',
    help: "don't repeat the same sentence for N seconds, default: 20",
  },
  {
    name: 'plain',
    field: 'plain',
    kind: 'bool',
    help: 'line output instead of the live HUD',
  },

  // ── remote control ────────────────────────────────────────────────────────
  {
    name: 'remote',
    field: 'remote',
    kind: 'string',
    arg: '<profile>',
    map: (v) => v.trim().toLowerCase(),
    validate: (v) => {
      if (v === 'off' || (REMOTE_PROFILE_IDS as readonly string[]).includes(v))
        return v;
      throw new Error(
        `Unknown --remote "${v}". Choose: ${[...REMOTE_PROFILE_IDS, 'off'].join(', ')}.`,
      );
    },
    help: 'ring remote button map: r1-keys | r1-stick | custom | off, default: off',
  },
  {
    name: 'remote-map',
    field: 'remoteMap',
    kind: 'string',
    arg: '<file>',
    help: 'file of "<code> <action> [mode] [hold]" lines for --remote custom',
  },
  {
    name: 'remote-log',
    field: 'remoteLog',
    kind: 'string',
    arg: '<level>',
    fallback: 'press',
    optionalValue: true,
    map: (v) => v.trim().toLowerCase(),
    validate: (v) => {
      if (REMOTE_LOG_LEVELS.includes(v as RemoteLogLevel)) return v;
      throw new Error(
        `Unknown --remote-log "${v}". Choose: ${REMOTE_LOG_LEVELS.join(', ')}.`,
      );
    },
    help: 'print what the remote sends, to build a map: press | all | off, default: off',
  },
  // --help is in the table only so the parser knows it; it is not listed in
  // the generated text (main() prints that text as soon as the flag is seen).
  { name: 'help', alias: ['h'], field: 'help', kind: 'bool', help: '' },
  {
    name: 'quiet',
    kind: 'bool',
    marks: ['speak', 'analyzeIntervalSec'],
    apply: (c) => {
      c.speak = false;
      c.analyzeIntervalSec = Math.max(c.analyzeIntervalSec, 8);
    },
    help: 'no speech + slower cadence (logs only)',
  },
];

/** spelling -> definition, built once. */
/** Another flag rather than a value. A bare `--` is filtered out before parsing. */
function looksLikeOption(token: string): boolean {
  return token.startsWith('--') && token.length > 2;
}

const FLAG_INDEX: Map<string, FlagDef> = new Map(
  FLAGS.flatMap(
    (f) =>
      [[f.name, f], ...(f.alias ?? []).map((a) => [a, f])] as [
        string,
        FlagDef,
      ][],
  ),
);
/* ------------------------------------------------------------------------ *
 * Parsing
 * ------------------------------------------------------------------------ */

/**
 * Parse argv (`--key value` or `--key=value`, plus boolean flags). Kept
 * hand-rolled and dependency-free so the same parser works in a browser/RN
 * shell. Throws on a bad value — the caller turns that into exit code 2.
 *
 * `explicit` is the set of `Config` fields a typed flag wrote. The caller needs
 * it: the stored settings must not outrank something the user actually typed.
 */
export function parseFlags(inputArgv: string[]): {
  config: Config;
  explicit: Set<string>;
} {
  // `pnpm run start -- --demo` forwards the bare `--` separator into the
  // script's argv. This CLI has no positional arguments at all (every token
  // must be a `--flag`), so the separator can never carry meaning here.
  // Removing it up front also keeps it out of option values:
  // `pnpm run start -- --device` arrives as `['--device', '--']`, and without
  // this the device would become the literal string "--".
  const argv = inputArgv.filter((a) => a !== '--');
  const cfg = baseDefaults();
  /** Flags the user actually typed, so later auto-tuning never overrides them. */
  const explicit = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i] ?? '';
    let key = raw.startsWith('--') ? raw.slice(2) : raw;
    let inline: string | undefined;
    const eq = key.indexOf('=');
    if (eq !== -1) {
      inline = key.slice(eq + 1);
      key = key.slice(0, eq);
    }
    const def = FLAG_INDEX.get(key);
    if (!def) {
      // Unknown flag: a typo would otherwise be silently ignored, which makes
      // a "test run" meaningless. Fail loudly instead.
      throw new Error(`Unknown option "--${key}". Run: pnpm start -- --help`);
    }
    if (def.field) explicit.add(def.field);
    for (const mark of def.marks ?? []) explicit.add(mark);

    /**
     * Value for an option flag: inline `--k=v`, else the next argv token.
     * A following flag is never eaten as a value: `--question --demo` is a
     * missing value, not a question that reads "--demo". A flag whose value
     * is optional takes its fallback instead, so `--history-list --mute`
     * lists the default page and keeps `--mute`.
     */
    const take = (): string => {
      if (inline !== undefined) return inline;
      const next = argv[i + 1];
      if (def.optionalValue && (next === undefined || looksLikeOption(next))) {
        return def.fallback ?? '';
      }
      if (next === undefined) {
        // `--device` with nothing after it means "leave the default alone"
        return def.fallback ?? (def.field ? String(cfg[def.field]) : '');
      }
      if (looksLikeOption(next)) {
        throw new Error(
          `--${def.name} needs a value (found option "${next}" instead).`,
        );
      }
      i++;
      return next;
    };

    if (def.kind === 'bool') {
      const value = def.on ?? true;
      if (def.field) (cfg[def.field] as boolean) = value;
      def.apply?.(cfg, '');
      continue;
    }

    const raw2 = take();
    if (def.kind === 'string') {
      const mapped = def.map ? def.map(raw2) : raw2;
      const v = def.validate ? def.validate(mapped) : mapped;
      if (def.field) (cfg[def.field] as string) = v;
      def.apply?.(cfg, v);
      continue;
    }

    // numeric: must parse and be inside range, else a bad-flag error
    const s = raw2.trim();
    const n = Number(s);
    const float = def.kind === 'num';
    const bad = new Error(
      `--${def.name} must be ${float ? 'a number' : 'a whole number'} between ${def.min} and ${def.max} (got "${s}").`,
    );
    if (s === '' || !Number.isFinite(n)) throw bad;
    if (!float && !Number.isInteger(n)) throw bad;
    if (n < (def.min ?? -Infinity) || n > (def.max ?? Infinity)) throw bad;
    if (def.field) (cfg[def.field] as number) = n * (def.scale ?? 1);
  }

  return { config: cfg, explicit };
}

/**
 * `parseFlags` plus the cross-flag validation, for callers that have no stored
 * settings to overlay (the tests, and any host that wants one call).
 */
export function loadConfig(inputArgv: string[]): Config {
  const { config, explicit } = parseFlags(inputArgv);
  return finishConfig(config, explicit);
}

/**
 * Cross-flag validation + auto-tuning, split out so a test can feed it a
 * partially built config without going through argv.
 *
 * `storedDevice` says a folder came from the stored settings instead of a typed
 * `--device`: choosing the file source and its folder in the web page is a
 * complete setup, but a file source with no folder anywhere still exits 2.
 */
export function finishConfig(
  cfg: Config,
  explicit: Set<string> = new Set(),
  storedDevice = false,
): Config {
  if (!MODE_ORDER.includes(cfg.mode)) {
    throw new Error(
      `Unknown --mode "${cfg.mode}". Choose: ${MODE_ORDER.join(', ')}`,
    );
  }
  if (!SOURCES.includes(cfg.source)) {
    throw new Error(
      `Unknown --source "${cfg.source}". Choose: ${SOURCES.join(', ')}`,
    );
  }
  if (cfg.language && !isSpokenLanguage(cfg.language)) {
    throw new Error(
      `Unknown --language "${cfg.language}". Choose: ${SUPPORTED_LANGUAGES.join(', ')}`,
    );
  }
  if (!isTashkeelSelection(cfg.tashkeelSelection)) {
    throw new Error(
      'Invalid --tashkeel-selection. Use selected engines and a preferred engine.',
    );
  }
  // A file source with no folder was a config mistake, not a runnable setup.
  // Earlier it silently fell back to `demo/frames`, a path that does not exist,
  // so the failure looked like a missing demo asset (exit 1) instead of a
  // missing flag. Fail as a bad-flag error (exit 2) instead.
  if (cfg.source === 'file' && !explicit.has('device') && !storedDevice) {
    throw new Error(
      '--source file needs a folder of images: --device ./photos   (see --help)',
    );
  }
  // A custom profile is only a name until a map file gives it keys. Saying so
  // here beats a run where every press answers "no binding".
  if (cfg.remote === 'custom' && cfg.remoteMap === '') {
    throw new Error(
      '--remote custom needs the button map: --remote-map <file>   ' +
        "(run with --remote-log press to learn your ring's key names)",
    );
  }

  // Auto-tune the chain-of-thought headroom. Reasoning variants burn output
  // tokens on thinking and need the reserve; instruct variants waste it (a
  // smaller `num_predict` also means a slightly faster call). Only applied
  // when the user left it alone.
  const reserveWasSet =
    explicit.has('thinkingReserve') ||
    process.env.PRIVATIC_THINKING_RESERVE !== undefined;
  if (!reserveWasSet)
    cfg.thinkingReserve = isReasoningModel(cfg.model)
      ? THINKING_RESERVE_DEFAULT
      : 0;

  return cfg;
}

/* ------------------------------------------------------------------------ *
 * --help, generated from the same table
 * ------------------------------------------------------------------------ */

/** How a flag is spelled in --help. */
function display(f: FlagDef): string {
  return f.display ?? `--${f.name}${f.arg ? ` ${f.arg}` : ''}`;
}

/** column where a flag's description starts when the flag itself is short */
const DEFAULT_HELP_COL = 28;

function helpLines(
  rows: (FlagDef | undefined)[],
  sectionCol: number,
): string[] {
  const out: string[] = [];
  for (const f of rows) {
    if (!f) throw new Error('helpText: unknown flag in HELP_SECTIONS');
    const col = f.col ?? sectionCol;
    const flag = `  ${display(f)}`;
    const desc = typeof f.help === 'string' ? [f.help] : (f.help ?? []);
    out.push(
      `${flag.padEnd(Math.max(col, flag.length + 2))}${desc[0] ?? ''}`.trimEnd(),
    );
    for (const more of desc.slice(1)) out.push(`${' '.repeat(col)}${more}`);
    for (const c of f.cont ?? []) out.push(`      ${c}`);
  }
  return out;
}

/** Sections of `--help`: which flags appear where, and their description column. */
const HELP_SECTIONS: {
  title: string;
  col?: number;
  names: (string | null)[];
}[] = [
  {
    title: 'SOURCE',
    col: 47,
    names: ['source', 'device'],
  },
  {
    title: 'ASSIST MODE',
    col: 54,
    names: ['mode', null /* mode list */, 'question'],
  },
  {
    title: 'MODEL / TIMING',
    names: [
      'model',
      'ollama',
      'token',
      'interval',
      'width',
      'fps',
      'llm-timeout',
      'thinking-budget',
      'thinking-reserve',
    ],
  },
  {
    title: 'SPEECH',
    col: 32,
    names: [
      'language',
      'voice',
      'rate',
      'tashkeel-selection',
      'tashkeel-model',
      'no-tashkeel',
      'mute',
      'no-dedup',
    ],
  },
  {
    title: 'REMOTE',
    col: 32,
    names: ['remote', 'remote-map', 'remote-log'],
  },
  {
    title: 'SELF-CHECK / MISC',
    names: [
      'doctor',
      'list-devices',
      'once',
      'duration',
      'save-frames',
      'record',
      'history-db',
      'history-limit',
      'history-list',
      'history-clear',
      'settings-clear',
      'hazard-every',
      'dedup-window',
      'plain',
      'quiet',
    ],
  },
];

const EXAMPLES = [
  'pnpm start -- --doctor',
  'pnpm start -- --demo',
  'pnpm start -- --mode read',
  'pnpm start -- --mode ask --question "Is there a free seat over there?"',
  'pnpm start -- --mode social',
  'pnpm start -- --source file --device ./photos --mute   (replay saved photos)',
  'pnpm start -- --language de            (answer and speak in German)',
  'pnpm start -- --language list          (what this machine can speak)',
  'pnpm start -- --record                 (keep every analysed frame in SQLite)',
  'pnpm start -- --history-list           (read back what was stored)',
  'pnpm start -- --remote r1-keys           (drive it from a ring remote)',
  'pnpm start -- --remote-log press       (print the key codes your ring sends)',
];

/** The single source of truth for flags, env-equivalents and defaults. */
export function helpText(): string {
  const out: string[] = [
    '',
    'PrivaticEye — private, on-device assistive vision',
    '',
    'USAGE',
    '  pnpm start -- [options]',
    '  pnpm demo | pnpm once | pnpm check | pnpm devices   (pre-set flags)',
    '',
  ];
  for (const sec of HELP_SECTIONS) {
    const col = sec.col ?? DEFAULT_HELP_COL;
    out.push(sec.title);
    for (const name of sec.names) {
      if (name === null) {
        // the mode list is generated from the mode table in vision/prompts.ts
        for (const m of MODE_ORDER)
          out.push(`      ${m.padEnd(8)}${MODES[m].hint}`);
      } else {
        out.push(...helpLines([FLAG_INDEX.get(name)], col));
      }
    }
    out.push('');
  }
  out.push('EXAMPLES');
  for (const e of EXAMPLES) out.push(`  ${e}`);
  out.push('');
  return out.join('\n');
}
