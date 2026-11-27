/**
 * Configuration: CLI flags, then environment variables, then defaults.
 * CLI > env > default.
 *
 * The whole CLI is one table (`FLAGS`). The parser and `--help` are both
 * generated from it, so a new flag is a single entry and the documented
 * behaviour can never drift from the implemented behaviour.
 */
import { z } from 'zod';
import {
  isReasoningModel,
  MODE_ORDER,
  MODES,
  PREFERRED_MODEL,
  type AssistMode,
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
  model: string;
  llmTimeoutMs: number;
  /** Output tokens reserved for chain-of-thought on reasoning models. */
  thinkingReserve: number;
  /** Requested reasoning budget in tokens (0 = think as little as possible). */
  thinkingBudget: number;

  /** Speech. */
  speak: boolean;
  voice: string;
  speechRate: number;

  /** Suppress near-duplicate narration. */
  dedup: boolean;
  /** Never re-speak the same sentence within this window (ms). */
  dedupWindowMs: number;
  /** Minimum seconds between utterances of any kind. */
  minSpeechGapMs: number;

  /** Also copy each analysed frame to this directory ("" = off). */
  saveFramesDir: string;
  /** Analyse exactly one frame, print, exit (scripting / smoke test). */
  once: boolean;

  /** Set by --help. */
  help: boolean;
  /** Run environment self-check and exit. */
  doctor: boolean;
  /** Print capture devices and exit. */
  listDevices: boolean;
  /** Reduce logging for non-TTY / piped use. */
  plain: boolean;
}

/**
 * Environment variables the CLI reads, validated in one place. Every key
 * `.catch()`es to the documented default: a broken env value is ignored
 * rather than fatal, while a bad `--flag` value still throws (exit 2) in the
 * strict argv parser below. The list is the contract — an unlisted or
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
  OLLAMA_MODEL: envText(PREFERRED_MODEL),
  PRIVATIC_THINKING_RESERVE: envInt(THINKING_RESERVE_DEFAULT),
  PRIVATIC_THINKING_BUDGET: envInt(0),
  PRIVATIC_TTS_VOICE: envText(''),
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
    model: env.OLLAMA_MODEL,
    llmTimeoutMs: 45_000,
    thinkingReserve: env.PRIVATIC_THINKING_RESERVE,
    thinkingBudget: env.PRIVATIC_THINKING_BUDGET,
    speak: true,
    voice: env.PRIVATIC_TTS_VOICE,
    speechRate: 185,
    dedup: true,
    dedupWindowMs: 20_000,
    minSpeechGapMs: 2_500,
    saveFramesDir: '',
    once: false,
    help: false,
    doctor: false,
    listDevices: false,
    plain: false,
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
  /** value used when a string flag is present with nothing to take */
  fallback?: string;
  /** clean up a raw string value */
  map?: (v: string) => string;
  /** multi-field flags: `--demo` picks a source, `--quiet` changes two fields */
  apply?: (cfg: Config, take: () => string) => void;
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
  { name: 'demo', kind: 'bool', apply: (c) => void (c.source = 'demo') },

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
    help: ['per-frame deadline, default: 45000', '(a late answer is dropped, never spoken late)'],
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
    name: 'voice',
    field: 'voice',
    kind: 'string',
    arg: '<name>',
    help: 'system voice name (default: OS default)',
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
  { name: 'plain', field: 'plain', kind: 'bool', help: 'line output instead of the live HUD' },
  // --help is in the table only so the parser knows it; it is not listed in
  // the generated text (main() prints that text as soon as the flag is seen).
  { name: 'help', alias: ['h'], field: 'help', kind: 'bool', help: '' },
  {
    name: 'quiet',
    kind: 'bool',
    apply: (c) => {
      c.speak = false;
      c.analyzeIntervalSec = Math.max(c.analyzeIntervalSec, 8);
    },
    help: 'no speech + slower cadence (logs only)',
  },
];

/** spelling -> definition, built once. */
const FLAG_INDEX: Map<string, FlagDef> = new Map(
  FLAGS.flatMap((f) => [[f.name, f], ...(f.alias ?? []).map((a) => [a, f])] as [string, FlagDef][]),
);
/* ------------------------------------------------------------------------ *
 * Parsing
 * ------------------------------------------------------------------------ */

/**
 * Parse argv (`--key value` or `--key=value`, plus boolean flags). Kept
 * hand-rolled and dependency-free so the same parser works in a browser/RN
 * shell. Throws on a bad value — the caller turns that into exit code 2.
 */
export function loadConfig(inputArgv: string[]): Config {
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

    /**
     * Value for an option flag: inline `--k=v`, else the next argv token.
     * A following flag is never eaten as a value: `--question --demo` is a
     * missing value, not a question that reads "--demo".
     */
    const take = (): string => {
      if (inline !== undefined) return inline;
      const next = argv[i + 1];
      if (next === undefined) {
        // `--device` with nothing after it means "leave the default alone"
        return def.fallback ?? (def.field ? String(cfg[def.field]) : '');
      }
      if (next.startsWith('--') && next.length > 2) {
        throw new Error(`--${def.name} needs a value (found option "${next}" instead).`);
      }
      i++;
      return next;
    };

    if (def.kind === 'bool') {
      const value = def.on ?? true;
      if (def.field) (cfg[def.field] as boolean) = value;
      def.apply?.(cfg, take);
      continue;
    }

    const raw2 = take();
    if (def.kind === 'string') {
      const v = def.map ? def.map(raw2) : raw2;
      if (def.field) (cfg[def.field] as string) = v;
      def.apply?.(cfg, take);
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

  return finishConfig(cfg, explicit);
}

/**
 * Cross-flag validation + auto-tuning, split out so a test can feed it a
 * partially built config without going through argv.
 */
export function finishConfig(cfg: Config, explicit: Set<string> = new Set()): Config {
  if (!MODE_ORDER.includes(cfg.mode)) {
    throw new Error(`Unknown --mode "${cfg.mode}". Choose: ${MODE_ORDER.join(', ')}`);
  }
  if (!SOURCES.includes(cfg.source)) {
    throw new Error(`Unknown --source "${cfg.source}". Choose: ${SOURCES.join(', ')}`);
  }
  // A file source with no folder was a config mistake, not a runnable setup.
  // Earlier it silently fell back to `demo/frames`, a path that does not exist,
  // so the failure looked like a missing demo asset (exit 1) instead of a
  // missing flag. Fail as a bad-flag error (exit 2) instead.
  if (cfg.source === 'file' && !explicit.has('device')) {
    throw new Error('--source file needs a folder of images: --device ./photos   (see --help)');
  }

  // Auto-tune the chain-of-thought headroom. Reasoning variants burn output
  // tokens on thinking and need the reserve; instruct variants waste it (a
  // smaller `num_predict` also means a slightly faster call). Only applied
  // when the user left it alone.
  const reserveWasSet =
    explicit.has('thinkingReserve') || process.env.PRIVATIC_THINKING_RESERVE !== undefined;
  if (!reserveWasSet)
    cfg.thinkingReserve = isReasoningModel(cfg.model) ? THINKING_RESERVE_DEFAULT : 0;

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

function helpLines(rows: (FlagDef | undefined)[], sectionCol: number): string[] {
  const out: string[] = [];
  for (const f of rows) {
    if (!f) throw new Error('helpText: unknown flag in HELP_SECTIONS');
    const col = f.col ?? sectionCol;
    const flag = `  ${display(f)}`;
    const desc = typeof f.help === 'string' ? [f.help] : (f.help ?? []);
    out.push(`${flag.padEnd(Math.max(col, flag.length + 2))}${desc[0] ?? ''}`.trimEnd());
    for (const more of desc.slice(1)) out.push(`${' '.repeat(col)}${more}`);
    for (const c of f.cont ?? []) out.push(`      ${c}`);
  }
  return out;
}

/** Sections of `--help`: which flags appear where, and their description column. */
const HELP_SECTIONS: { title: string; col?: number; names: (string | null)[] }[] = [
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
      'interval',
      'width',
      'fps',
      'llm-timeout',
      'thinking-budget',
      'thinking-reserve',
    ],
  },
  { title: 'SPEECH', names: ['voice', 'rate', 'mute', 'no-dedup'] },
  {
    title: 'SELF-CHECK / MISC',
    names: [
      'doctor',
      'list-devices',
      'once',
      'duration',
      'save-frames',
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
];

/** The single source of truth for flags, env-equivalents and defaults. */
export function helpText(): string {
  const out: string[] = [
    '',
    'PrivaticEye — private, on-device assistive vision',
    '',
    'USAGE',
    '  pnpm start -- [options]',
    '  pnpm demo | pnpm once | pnpm doctor | pnpm devices   (pre-set flags)',
    '',
  ];
  for (const sec of HELP_SECTIONS) {
    const col = sec.col ?? DEFAULT_HELP_COL;
    out.push(sec.title);
    for (const name of sec.names) {
      if (name === null) {
        // the mode list is generated from the mode table in vision/prompts.ts
        for (const m of MODE_ORDER) out.push(`      ${m.padEnd(8)}${MODES[m].hint}`);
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
