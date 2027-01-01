/**
 * Flag parsing for the CLI.
 *
 * `loadConfig`/`finishConfig` are the whole contract between a command line and
 * the engine, and `helpText()` is the single source of truth for the printed
 * usage, so both are worth pinning down. These tests only do string -> Config
 * work: no camera, no Ollama, no speech.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MODE_ORDER } from '@web3web4/privatic-core/modes';
import {
  loadConfig,
  finishConfig,
  helpText,
  SOURCES,
  type Config,
} from '../src/config.js';

/** The instruct model the CLI defaults to; `*-thinking` variants behave differently. */
const INSTRUCT_MODEL = 'qwen3-vl:2b-instruct';
const THINKING_MODEL = 'qwen3-vl:8b-thinking';

/** Defaults are read from the environment at call time — pin it for every test. */
const ENV_KEYS = [
  'OLLAMA_URL',
  'OLLAMA_MODEL',
  'PRIVATIC_TOKEN',
  'PRIVATIC_QUESTION',
  'PRIVATIC_LANGUAGE',
  'PRIVATIC_THINKING_RESERVE',
  'PRIVATIC_THINKING_BUDGET',
  'PRIVATIC_TTS_VOICE',
  'PRIVATIC_TASHKEEL',
  'PRIVATIC_TASHKEEL_SELECTION',
  'PRIVATIC_TASHKEEL_MODEL',
  'PRIVATIC_RECORD',
  'PRIVATIC_HISTORY_DB',
  'PRIVATIC_HISTORY_LIMIT',
  'PRIVATIC_REMOTE',
  'PRIVATIC_REMOTE_MAP',
  'PRIVATIC_REMOTE_LOG',
  'LOG_LEVEL',
];
/** Names the config must never look at: OLLAMA_HOST is widely set for Ollama
 * itself, the rest are near-miss spellings of names we do read. */
const UNRELATED_ENV_KEYS = [
  'OLLAMA_HOST',
  'OLLAMA_MODELS',
  'PRIVATE_QUESTION',
  'PRIVATIC_VOICE',
];
beforeEach(() => {
  for (const k of [...ENV_KEYS, ...UNRELATED_ENV_KEYS]) delete process.env[k];
});

/** The defaults a bare `privatic` runs with. */
const bare = (): Config => loadConfig([]);

describe('loadConfig: defaults', () => {
  it('produces a runnable config from no arguments', () => {
    const cfg = bare();
    expect(cfg.source).toBe('webcam');
    expect(cfg.device).toBe('0');
    expect(cfg.mode).toBe('guide');
    expect(cfg.speak).toBe(true);
    expect(cfg.dedup).toBe(true);
    expect(cfg.once).toBe(false);
    expect(cfg.help).toBe(false);
    expect(cfg.doctor).toBe(false);
    expect(cfg.runSeconds).toBe(0);
  });
});

describe('loadConfig: source and device', () => {
  it('accepts every documented source', () => {
    for (const source of SOURCES) {
      // `file` needs a folder (checked by finishConfig), so pair it with one.
      const cfg = loadConfig(
        source === 'file'
          ? ['--source', source, '--device', './shots']
          : ['--source', source],
      );
      expect(cfg.source).toBe(source);
    }
  });

  it('takes the device from --device, whose aliases read like the source', () => {
    // The aliases are what let `--dir ./photos` / `--file ./photos` read
    // naturally; a bare positional argument is deliberately rejected so a typo
    // cannot be ignored.
    for (const alias of ['--device', '--dir', '--file']) {
      const cfg = loadConfig(['--source', 'file', alias, './photos']);
      expect(cfg.source).toBe('file');
      expect(cfg.device).toBe('./photos');
    }
    expect(() => loadConfig(['--source', 'file', './photos'])).toThrowError(
      /Unknown option/,
    );
  });

  it('--demo is shorthand for --source demo', () => {
    expect(loadConfig(['--demo']).source).toBe('demo');
  });

  it('rejects an unknown source', () => {
    expect(() => loadConfig(['--source', 'helium'])).toThrowError(
      /Unknown --source/,
    );
  });

  it('--source file without a folder is a bad-flag error, not a silent fallback', () => {
    expect(() => loadConfig(['--source', 'file'])).toThrowError(
      /needs a folder/,
    );
    expect(() =>
      loadConfig(['--source', 'file', '--device', './shots']),
    ).not.toThrow();
  });
});

describe('loadConfig: modes and question', () => {
  it('accepts every assist mode', () => {
    for (const mode of MODE_ORDER) {
      expect(loadConfig(['--mode', mode]).mode).toBe(mode);
    }
  });

  it('rejects an unknown mode', () => {
    expect(() => loadConfig(['--mode', 'teleport'])).toThrowError(
      /Unknown --mode/,
    );
  });

  it('keeps the question text verbatim', () => {
    expect(loadConfig(['--question', 'Is the door open?']).question).toBe(
      'Is the door open?',
    );
  });
});

describe('loadConfig: numbers', () => {
  it('parses the common numeric flags', () => {
    const cfg = loadConfig([
      '--interval',
      '2',
      '--duration',
      '30',
      '--fps',
      '8',
      '--width',
      '512',
    ]);
    expect(cfg.analyzeIntervalSec).toBe(2);
    expect(cfg.runSeconds).toBe(30);
    expect(cfg.captureFps).toBe(8);
    expect(cfg.frameWidth).toBe(512);
  });

  it('accepts the --flag=value spelling', () => {
    const cfg = loadConfig(['--interval=3', '--demo']);
    expect(cfg.analyzeIntervalSec).toBe(3);
    expect(cfg.source).toBe('demo');
  });

  it('rejects a non-numeric value', () => {
    expect(() => loadConfig(['--interval', 'soon'])).toThrowError(/--interval/);
  });

  it('rejects an out-of-range value', () => {
    expect(() => loadConfig(['--interval', '0'])).toThrowError(/--interval/);
  });

  it('rejects a fractional value for an integer flag', () => {
    expect(() => loadConfig(['--fps', '7.5'])).toThrowError(/--fps/);
  });

  it('rejects an unknown flag instead of ignoring a typo', () => {
    expect(() => loadConfig(['--nope'])).toThrowError(
      /Unknown option "--nope"/,
    );
  });

  it('never eats the following flag as a value', () => {
    expect(() => loadConfig(['--question', '--demo'])).toThrowError(
      /needs a value/,
    );
  });
});

describe('loadConfig: booleans', () => {
  it('--mute turns speech off without consuming a value', () => {
    const cfg = loadConfig(['--mute', '--demo']);
    expect(cfg.speak).toBe(false);
    expect(cfg.source).toBe('demo');
  });

  it('--no-speak is an alias of --mute', () => {
    expect(loadConfig(['--no-speak']).speak).toBe(false);
  });

  it('--no-dedup turns duplicate suppression off', () => {
    expect(loadConfig(['--no-dedup']).dedup).toBe(false);
  });

  it('--once, --plain, --doctor and --devices are one-shot flags', () => {
    const cfg = loadConfig(['--once', '--plain', '--doctor', '--devices']);
    expect(cfg.once).toBe(true);
    expect(cfg.plain).toBe(true);
    expect(cfg.doctor).toBe(true);
    expect(cfg.listDevices).toBe(true);
  });

  it('--help parses alongside other flags', () => {
    expect(loadConfig(['--demo', '--help']).help).toBe(true);
  });
});

describe('argv separator', () => {
  // `pnpm run start -- --demo` / `pnpm run once -- --mute` hand the script
  // `['--', '--demo']`. Rejecting that made the documented invocation fail,
  // so the separator must be ignored rather than treated as an unknown flag.
  it('ignores the bare "--" pnpm inserts before script arguments', () => {
    expect(loadConfig(['--', '--once', '--mute']).once).toBe(true);
    expect(loadConfig(['--once', '--', '--mute']).speak).toBe(false);
    expect(loadConfig(['--']).mode).toBe('guide');
  });

  it('never lets the separator become a value', () => {
    // `pnpm run start -- --device` reaches the parser as ['--device', '--'].
    const cfg = loadConfig(['--device', '--']);
    expect(cfg.device).not.toBe('--');
    expect(cfg.device).toBe('0');
  });

  it('still rejects a real typo next to a separator', () => {
    expect(() => loadConfig(['--', '--nope'])).toThrowError(
      /Unknown option "--nope"/,
    );
  });
});

describe('finishConfig', () => {
  const base = (): Config => loadConfig(['--demo']);

  it('is reachable directly with a hand-built config', () => {
    const cfg = finishConfig({ ...base(), analyzeIntervalSec: 9 });
    expect(cfg.analyzeIntervalSec).toBe(9);
  });

  it('still validates a mode it was handed', () => {
    expect(() =>
      finishConfig({ ...base(), mode: 'nope' as Config['mode'] }),
    ).toThrowError(/Unknown --mode/);
  });

  it('gives instruct models no chain-of-thought reserve', () => {
    expect(
      finishConfig({ ...base(), model: INSTRUCT_MODEL }).thinkingReserve,
    ).toBe(0);
  });

  it('reserves headroom for reasoning models', () => {
    expect(
      finishConfig({ ...base(), model: THINKING_MODEL }).thinkingReserve,
    ).toBeGreaterThan(0);
  });

  it('leaves an explicit --thinking-reserve alone', () => {
    const cfg = loadConfig([
      '--thinking-reserve',
      '128',
      '--model',
      THINKING_MODEL,
    ]);
    expect(cfg.thinkingReserve).toBe(128);
  });
});

describe('helpText', () => {
  it('prints every flag a user is told about', () => {
    const text = helpText();
    for (const name of [
      '--source',
      '--mode',
      '--question',
      '--interval',
      '--duration',
      '--once',
      '--demo',
      '--doctor',
      '--list-devices',
      '--mute',
      '--save-frames',
      '--record',
      '--history-db',
      '--history-limit',
      '--history-list',
      '--history-clear',
      '--hazard-every',
      '--tashkeel-model',
      '--tashkeel-selection',
      '--no-tashkeel',
      '--remote',
      '--remote-map',
      '--remote-log',
    ]) {
      expect(text).toContain(name);
    }
  });

  it('lists every assist mode and every source so they are discoverable', () => {
    const text = helpText();
    for (const mode of MODE_ORDER) expect(text).toContain(mode);
    for (const source of SOURCES) expect(text).toContain(source);
  });

  it('is deterministic — the same text on every call', () => {
    expect(helpText()).toBe(helpText());
  });
});

describe('environment variables', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('reads the Ollama URL from OLLAMA_URL', () => {
    process.env.OLLAMA_URL = 'http://192.168.1.9:11434';
    expect(bare().ollamaUrl).toBe('http://192.168.1.9:11434');
  });

  it('reads the model from OLLAMA_MODEL', () => {
    process.env.OLLAMA_MODEL = 'some-other-vision-model';
    expect(bare().model).toBe('some-other-vision-model');
  });

  it('reads the Authorization header from PRIVATIC_TOKEN', () => {
    process.env.PRIVATIC_TOKEN = 'Bearer env-token';
    expect(bare().authorization).toBe('Bearer env-token');
  });

  it('reads the spoken question from PRIVATIC_QUESTION', () => {
    process.env.PRIVATIC_QUESTION = 'Where is the window?';
    expect(bare().question).toBe('Where is the window?');
  });

  it('lets the command line win over the environment', () => {
    process.env.OLLAMA_URL = 'http://env-host:11434';
    expect(loadConfig(['--ollama', 'http://flag-host:11434']).ollamaUrl).toBe(
      'http://flag-host:11434',
    );
  });

  it('lets --token win over PRIVATIC_TOKEN', () => {
    process.env.PRIVATIC_TOKEN = 'Bearer env-token';
    expect(loadConfig(['--token', 'Bearer flag-token']).authorization).toBe(
      'Bearer flag-token',
    );
  });

  it('tolerates a broken numeric env value by using the default', () => {
    process.env.PRIVATIC_THINKING_RESERVE = 'lots';
    expect(Number.isFinite(bare().thinkingReserve)).toBe(true);
  });

  it('falls back to the documented default for every bad env value', () => {
    // The env schema `.catch()`es each key; nothing here may throw or leak
    // a NaN into the config.
    process.env.PRIVATIC_THINKING_RESERVE = ' ';
    process.env.PRIVATIC_THINKING_BUDGET = '-';
    process.env.PRIVATIC_QUESTION = '   ';
    expect(bare().thinkingReserve).toBe(512);
    expect(bare().thinkingBudget).toBe(0);
    expect(bare().question).toBe('   ');
  });

  it('accepts a well-formed numeric env value', () => {
    process.env.PRIVATIC_THINKING_BUDGET = '1024';
    expect(bare().thinkingBudget).toBe(1024);
  });

  it('reads only the documented names, and nothing else', () => {
    // A shell full of unrelated (or misspelled) configuration must not move
    // any setting: the config reads the six names above and nothing else.
    process.env.OLLAMA_HOST = 'http://some-host:11434';
    process.env.OLLAMA_MODELS = '/some/other/store';
    process.env.PRIVATE_QUESTION = 'typo in the prefix';
    process.env.PRIVATIC_TTS_TOKEN = 'wrong name for the token';
    process.env.PRIVATIC_VOICE = 'missing the TTS_ infix';
    expect(bare().ollamaUrl).toBe('http://127.0.0.1:11434');
    expect(bare().model).toBe(INSTRUCT_MODEL);
    expect(bare().question).toBe('');
    expect(bare().voice).toBe('');
    expect(bare().authorization).toBe('');
    expect(bare().language).toBe('');
  });
});

describe('language flag', () => {
  it('takes a supported code, case and spacing aside', () => {
    expect(loadConfig(['--language', 'de']).language).toBe('de');
    expect(loadConfig(['--language', ' DE ']).language).toBe('de');
  });

  it('is unset when the flag is absent, so the host can pick a default', () => {
    expect(bare().language).toBe('');
    expect(bare().listLanguages).toBe(false);
  });

  it('lists instead of running, bare and with the word list', () => {
    for (const argv of [['--language'], ['--language', 'list']]) {
      const cfg = loadConfig(argv);
      expect([cfg.listLanguages, cfg.language]).toEqual([true, '']);
    }
  });

  it('still reads the next flag after a bare --language', () => {
    const cfg = loadConfig(['--language', 'de', '--demo', '--once']);
    expect([cfg.language, cfg.source, cfg.once]).toEqual(['de', 'demo', true]);
  });

  it('rejects a language the app cannot speak', () => {
    expect(() => loadConfig(['--language', 'zh'])).toThrowError(/--language/);
    expect(() => loadConfig(['--language'])).not.toThrow();
  });

  it('reads PRIVATIC_LANGUAGE and ignores a value outside the table', () => {
    process.env.PRIVATIC_LANGUAGE = 'ar';
    expect(bare().language).toBe('ar');
    process.env.PRIVATIC_LANGUAGE = 'zh';
    expect(bare().language).toBe('');
  });
});

describe('Arabic tashkeel flags', () => {
  it('is on by default with the default vowelling model', () => {
    expect(bare().tashkeel).toBe(true);
    expect(bare().tashkeelModel).toBe('gemma4:e4b');
  });

  it('chooses the local voweller unless told otherwise', () => {
    expect(bare().tashkeelSelection).toEqual({
      engines: ['ichkil'],
      preferred: 'ichkil',
    });
    expect(
      loadConfig(['--tashkeel-selection', 'llm:llm']).tashkeelSelection,
    ).toEqual({
      engines: ['llm'],
      preferred: 'llm',
    });
    expect(
      loadConfig(['--tashkeel-selection=ichkil,catt:catt']).tashkeelSelection,
    ).toEqual({
      engines: ['ichkil', 'catt'],
      preferred: 'catt',
    });
  });

  it('refuses an engine that does not exist', () => {
    expect(() =>
      loadConfig(['--tashkeel-selection', 'ichkil:other']),
    ).toThrowError(/--tashkeel-selection/);
  });

  it('switches off with the flag and names another model', () => {
    expect(loadConfig(['--no-tashkeel']).tashkeel).toBe(false);
    expect(loadConfig(['--tashkeel-model', 'qwen3-vl:4b']).tashkeelModel).toBe(
      'qwen3-vl:4b',
    );
    expect(loadConfig(['--tashkeel-model=qwen3-vl:4b']).tashkeelModel).toBe(
      'qwen3-vl:4b',
    );
  });

  it('reads the selection from the environment and rejects invalid values', () => {
    process.env.PRIVATIC_TASHKEEL_SELECTION = 'ICHKIL,CATT:CATT';
    expect(bare().tashkeelSelection).toEqual({
      engines: ['ichkil', 'catt'],
      preferred: 'catt',
    });
    process.env.PRIVATIC_TASHKEEL_SELECTION = 'catt:llm';
    expect(() => bare()).toThrow(/PRIVATIC_TASHKEEL_SELECTION/);
  });

  it('reads both from the environment', () => {
    process.env.PRIVATIC_TASHKEEL = '0';
    process.env.PRIVATIC_TASHKEEL_MODEL = 'qwen3-vl:4b';
    expect([bare().tashkeel, bare().tashkeelModel]).toEqual([
      false,
      'qwen3-vl:4b',
    ]);
    process.env.PRIVATIC_TASHKEEL = 'false';
    expect(bare().tashkeel).toBe(false);
    process.env.PRIVATIC_TASHKEEL = '1';
    expect(bare().tashkeel).toBe(true);
  });
});

describe('history flags', () => {
  it('records only when asked', () => {
    expect(bare().record).toBe(false);
    expect(bare().historyDb).toBe('');
    expect(bare().historyLimit).toBe(2000);
    expect(loadConfig(['--record']).record).toBe(true);
  });

  it('a history file implies recording, with or without a path', () => {
    expect(loadConfig(['--history-db', '/tmp/h.db']).historyDb).toBe(
      '/tmp/h.db',
    );
    expect(loadConfig(['--history-db', '/tmp/h.db']).record).toBe(true);
    const bare2 = loadConfig(['--history-db']);
    expect([bare2.record, bare2.historyDb]).toEqual([true, '']);
  });

  it('lists without a count, and with one', () => {
    expect(loadConfig(['--history-list']).listHistory).toBe(20);
    expect(loadConfig(['--history-list', '5']).listHistory).toBe(5);
    expect(loadConfig(['--history-list']).record).toBe(false);
  });

  it('keeps the list count inside what the terminal can show', () => {
    expect(() => loadConfig(['--history-list', '501'])).toThrowError(
      /--history-list/,
    );
    expect(() => loadConfig(['--history-list', '0'])).toThrowError(
      /--history-list/,
    );
  });

  it('counts records as optional next to another flag', () => {
    expect(
      loadConfig(['--history-list', '--history-db', '/tmp/h.db']).listHistory,
    ).toBe(20);
    expect(
      loadConfig(['--history-list', '--history-db', '/tmp/h.db']).historyDb,
    ).toBe('/tmp/h.db');
    expect(loadConfig(['--demo', '--history-list=5']).listHistory).toBe(5);
    // a required option still refuses to eat the following flag
    expect(() => loadConfig(['--question', '--demo'])).toThrowError(
      /needs a value/,
    );
  });

  it('clears on request', () => {
    expect(loadConfig(['--history-clear']).clearHistory).toBe(true);
  });

  it('rejects a retention count that would store nothing or everything', () => {
    expect(loadConfig(['--history-limit', '10']).historyLimit).toBe(10);
    expect(() => loadConfig(['--history-limit', '0'])).toThrowError(
      /--history-limit/,
    );
    expect(() => loadConfig(['--history-limit', '100001'])).toThrowError(
      /--history-limit/,
    );
  });

  it('reads the record settings from the environment', () => {
    process.env.PRIVATIC_RECORD = '1';
    process.env.PRIVATIC_HISTORY_DB = '/tmp/env.db';
    process.env.PRIVATIC_HISTORY_LIMIT = '50';
    const cfg = bare();
    expect([cfg.record, cfg.historyDb, cfg.historyLimit]).toEqual([
      true,
      '/tmp/env.db',
      50,
    ]);
  });

  it('ignores an env value that is not a number of records', () => {
    process.env.PRIVATIC_HISTORY_LIMIT = 'lots';
    expect(bare().historyLimit).toBe(2000);
  });
});

describe('remote flags', () => {
  it('drives nothing until a ring is named', () => {
    expect(bare().remote).toBe('off');
    expect(bare().remoteMap).toBe('');
    expect(bare().remoteLog).toBe('off');
  });

  it('names one of the two modes of the ring', () => {
    expect(loadConfig(['--remote', 'r1-keys']).remote).toBe('r1-keys');
    expect(loadConfig(['--remote', 'R1-STICK']).remote).toBe('r1-stick');
    expect(loadConfig(['--remote', 'off']).remote).toBe('off');
  });

  it('refuses a profile that has no buttons written down', () => {
    expect(() => loadConfig(['--remote', 'ring3'])).toThrowError(/--remote/);
    // A name from an older list is refused, not quietly mapped to a new one.
    expect(() => loadConfig(['--remote', 'r1'])).toThrowError(/r1-keys/);
  });

  it('will not start a custom map it has no file for', () => {
    expect(() => loadConfig(['--remote', 'custom'])).toThrowError(
      /--remote-map/,
    );
    expect(
      loadConfig(['--remote', 'custom', '--remote-map', '/tmp/ring.map'])
        .remoteMap,
    ).toBe('/tmp/ring.map');
  });

  it('turns the key logger on without making anyone type a level', () => {
    expect(loadConfig(['--remote-log']).remoteLog).toBe('press');
    expect(loadConfig(['--remote-log', 'all']).remoteLog).toBe('all');
    expect(loadConfig(['--demo', '--remote-log=press']).remoteLog).toBe(
      'press',
    );
    // logging works with no map at all: that is how a map gets written
    expect(loadConfig(['--remote-log', 'all']).remote).toBe('off');
  });

  it('refuses a log level that prints nothing new', () => {
    expect(() => loadConfig(['--remote-log', 'everything'])).toThrowError(
      /--remote-log/,
    );
  });

  it('reads the remote settings from the environment', () => {
    process.env.PRIVATIC_REMOTE = 'r1-stick';
    process.env.PRIVATIC_REMOTE_LOG = 'all';
    process.env.PRIVATIC_REMOTE_MAP = '/tmp/env-ring.map';
    const cfg = bare();
    expect([cfg.remote, cfg.remoteLog, cfg.remoteMap]).toEqual([
      'r1-stick',
      'all',
      '/tmp/env-ring.map',
    ]);
  });

  it('lets the command line win over the environment', () => {
    process.env.PRIVATIC_REMOTE = 'r1-stick';
    expect(loadConfig(['--remote', 'r1-keys']).remote).toBe('r1-keys');
    process.env.PRIVATIC_REMOTE_LOG = 'all';
    expect(bare().remoteLog).toBe('all');
  });

  it('ignores an env value that names no profile and no level', () => {
    process.env.PRIVATIC_REMOTE = 'maybe';
    process.env.PRIVATIC_REMOTE_LOG = 'loud';
    expect([bare().remote, bare().remoteLog]).toEqual(['off', 'off']);
  });
});
