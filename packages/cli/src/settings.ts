/**
 * Wiring between the CLI and the SQLite store of chosen settings.
 *
 * The web page writes a row the moment someone changes something; the CLI
 * reads the rows at startup. This module is the whole CLI side of that: where
 * the file is, which stored key belongs to which `Config` field, and the
 * precedence rule the two hosts share — a flag wins over the store, the store
 * wins over an environment variable, and clearing the table hands control back
 * to the environment.
 *
 * Like the record, a store that cannot be opened costs one warning line and an
 * environment-default run, never a failed session.
 */
import {
  openSettings,
  settingsPath,
  storedBool,
  type SettingsKey,
  type StoredSettings,
} from '@web3web4/privatic-settings';
import {
  isAssistMode,
  isSpokenLanguage,
  parseTashkeelSelection,
  formatTashkeelSelection,
} from '@web3web4/privatic-core';
import { HISTORY_LIMIT_MAX } from '@web3web4/privatic-settings/limits';
import { finishConfig, SOURCES, type Config } from './config.js';

/**
 * `--settings-clear`: empty the table and exit. The record is a separate
 * command (`--history-clear`) — clearing what was seen must not erase the
 * setup, and clearing the setup must not destroy the record.
 */
export async function clearSettingsDb(): Promise<string> {
  const path = settingsPath();
  if (!path)
    return 'The settings file is switched off, so there is nothing stored to delete.\n';
  const opened = await openSettings({ path });
  if ('failure' in opened) return `Settings: ${opened.failure.reason}\n`;
  try {
    const before = (await opened.store.all()).length;
    await opened.store.clear();
    const noun = before === 1 ? 'setting' : 'settings';
    return `Deleted ${before} stored ${noun} from ${opened.store.path}.\n`;
  } finally {
    opened.store.close();
  }
}

/**
 * Let the stored settings replace the environment-derived defaults, then run
 * the cross-flag validation over the result.
 *
 * The outcome goes through `finishConfig` rather than being returned as-is, so
 * stored rows can never produce a setup the CLI would refuse to start with: a
 * file source whose folder is missing still exits 2 with the message a bad flag
 * gets. The caller's `explicit` set is passed through untouched, so a stored
 * value can never look like something the user typed.
 */
export async function withStoredSettings(
  cfg: Config,
  explicit: Set<string>,
): Promise<{ config: Config; notes: string[] }> {
  const { values, notes } = await loadStoredSettings();
  const fromEnv: Config = { ...cfg };
  const next: Config = { ...cfg };
  const { applied, lines } = applyStored(next, values, fromEnv, explicit);
  const config = finishConfig(next, explicit, applied.has('device'));
  return { config, notes: [...notes, ...lines] };
}

/**
 * What one stored row did.
 *
 * A string is the note that says the row is in effect; `SAME` means the row
 * agrees with what the environment already produced, so it is in effect but
 * needs no line; `DROP` means this build cannot honour the row at all.
 */
type Outcome = string | typeof SAME | typeof DROP;
const SAME = 'same';
const DROP = 'drop';

/**
 * One row per stored key: the `Config` field it writes and how to copy it
 * there. A row outranks the environment — the page is where a person chooses
 * their setup, and `.env.local` is the first-run default — but never a flag
 * typed for this run.
 */
interface StoredMapping {
  key: SettingsKey;
  /** The `Config` field this row writes, so a typed flag outranks it. */
  field: keyof Config;
  /**
   * `fromEnv` is the setup the environment alone produced, so a row that agrees
   * with it needs no note. A row that cannot be honoured must say so rather
   * than be skipped in silence: the user chose it somewhere.
   */
  apply: (cfg: Config, value: string, fromEnv: Config) => Outcome;
}

const STORED_MAP: StoredMapping[] = [
  {
    key: 'sourceKind',
    field: 'source',
    apply: (cfg, value, fromEnv) => {
      if (!isSourceKind(value)) return DROP;
      cfg.source = value;
      return value === fromEnv.source ? SAME : `source ${value}`;
    },
  },
  {
    key: 'device',
    field: 'device',
    // The page allows an empty device, which means "pick one for me". The CLI
    // hands the string to the capture backend, so empty is not usable here.
    apply: (cfg, value, fromEnv) => {
      if (!value) return DROP;
      cfg.device = value;
      return value === fromEnv.device ? SAME : `device ${value}`;
    },
  },
  {
    key: 'intervalSec',
    field: 'analyzeIntervalSec',
    apply: (cfg, value, fromEnv) => {
      const sec = Number(value);
      if (!Number.isFinite(sec)) return DROP;
      cfg.analyzeIntervalSec = sec;
      return sec === fromEnv.analyzeIntervalSec ? SAME : `interval ${value}s`;
    },
  },
  {
    key: 'hazardCheckEvery',
    field: 'hazardCheckEvery',
    apply: (cfg, value, fromEnv) => {
      const n = Number(value);
      if (!Number.isInteger(n)) return DROP;
      cfg.hazardCheckEvery = n;
      return n === fromEnv.hazardCheckEvery
        ? SAME
        : `hazard check every ${value} analyses`;
    },
  },
  {
    key: 'dedup',
    field: 'dedup',
    apply: (cfg, value, fromEnv) => {
      const on = storedBool(value);
      if (on === undefined) return DROP;
      cfg.dedup = on;
      if (on === fromEnv.dedup) return SAME;
      return on ? 'repeats are suppressed' : 'repeats are not suppressed';
    },
  },
  {
    key: 'visionModel',
    field: 'model',
    apply: (cfg, value, fromEnv) => {
      if (!value) return DROP;
      cfg.model = value;
      return value === fromEnv.model ? SAME : `model ${value}`;
    },
  },
  {
    key: 'ollamaUrl',
    field: 'ollamaUrl',
    apply: (cfg, value, fromEnv) => {
      if (!value) return DROP;
      cfg.ollamaUrl = value;
      return value === fromEnv.ollamaUrl ? SAME : `Ollama at ${value}`;
    },
  },
  {
    key: 'tashkeel',
    field: 'tashkeel',
    apply: (cfg, value, fromEnv) => {
      const on = storedBool(value);
      if (on === undefined) return DROP;
      cfg.tashkeel = on;
      if (on === fromEnv.tashkeel) return SAME;
      return on ? 'Arabic tashkeel on' : 'Arabic tashkeel off';
    },
  },
  {
    key: 'tashkeelSelection',
    field: 'tashkeelSelection',
    apply: (cfg, value, fromEnv) => {
      const selection = parseTashkeelSelection(value);
      if (!selection) return DROP;
      cfg.tashkeelSelection = selection;
      return value === formatTashkeelSelection(fromEnv.tashkeelSelection)
        ? SAME
        : `tashkeel selection ${value}`;
    },
  },
  {
    key: 'tashkeelModel',
    field: 'tashkeelModel',
    apply: (cfg, value, fromEnv) => {
      if (!value) return DROP;
      cfg.tashkeelModel = value;
      return value === fromEnv.tashkeelModel ? SAME : `tashkeel model ${value}`;
    },
  },
  {
    key: 'mode',
    field: 'mode',
    apply: (cfg, value, fromEnv) => {
      if (!isAssistMode(value)) return DROP;
      cfg.mode = value;
      return value === fromEnv.mode ? SAME : `mode ${value}`;
    },
  },
  {
    key: 'question',
    field: 'question',
    apply: (cfg, value, fromEnv) => {
      cfg.question = value;
      return value === fromEnv.question ? SAME : `question "${value}"`;
    },
  },
  {
    key: 'language',
    field: 'language',
    apply: (cfg, value, fromEnv) => {
      // The page can hold a language this machine cannot speak, which would
      // leave the run narrating in a voice that is not installed.
      if (!isSpokenLanguage(value)) return DROP;
      cfg.language = value;
      return value === fromEnv.language ? SAME : `language ${value}`;
    },
  },
  {
    key: 'speak',
    field: 'speak',
    apply: (cfg, value, fromEnv) => {
      const on = storedBool(value);
      if (on === undefined) return DROP;
      cfg.speak = on;
      if (on === fromEnv.speak) return SAME;
      return on ? 'speech on' : 'speech off';
    },
  },
  {
    key: 'recording',
    field: 'record',
    apply: (cfg, value, fromEnv) => {
      const on = storedBool(value);
      if (on === undefined) return DROP;
      cfg.record = on;
      if (on === fromEnv.record) return SAME;
      return on ? 'recording every analysis' : 'not recording';
    },
  },
  {
    key: 'historyLimit',
    field: 'historyLimit',
    apply: (cfg, value, fromEnv) => {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > HISTORY_LIMIT_MAX) return DROP;
      cfg.historyLimit = n;
      return n === fromEnv.historyLimit
        ? SAME
        : `record keeps ${value} analyses`;
    },
  },
];

/**
 * Apply the stored rows this run should honour.
 *
 * A row is skipped only when its flag was typed — the store is what a person
 * chose earlier, and this run's command line is the newer decision. Everything
 * else the store holds is applied, including over an environment variable: the
 * page is the chooser, `.env.local` is the first-run default. Applied rows are
 * returned as keys, which is how the config validator knows a file source's
 * folder came from the store instead of being missing.
 */
function applyStored(
  cfg: Config,
  values: StoredSettings,
  fromEnv: Config,
  explicit: Set<string>,
): { applied: Set<SettingsKey>; lines: string[] } {
  const applied = new Set<SettingsKey>();
  const lines: string[] = [];
  for (const map of STORED_MAP) {
    const value = values[map.key];
    if (value === undefined) continue;
    if (explicit.has(map.field)) continue;
    const outcome = map.apply(cfg, value, fromEnv);
    if (outcome === DROP) {
      lines.push(
        `the stored ${map.key} cannot be used here, so it was left alone`,
      );
      continue;
    }
    applied.add(map.key);
    if (outcome !== SAME) lines.push(outcome);
  }
  return { applied, lines };
}

/** Read the store once. Every failure is a note, never an exception. */
async function loadStoredSettings(): Promise<{
  values: StoredSettings;
  notes: string[];
}> {
  const path = settingsPath();
  if (!path) return { values: {}, notes: [] };
  const opened = await openSettings({ path });
  if ('failure' in opened) {
    return {
      values: {},
      notes: [`settings not used: ${opened.failure.reason}`],
    };
  }
  try {
    const { values, invalid } = await opened.store.load();
    const notes = invalid.map(
      (key) =>
        `the stored ${key} is not a value this CLI accepts, so it was ignored`,
    );
    return { values, notes };
  } catch (err) {
    return {
      values: {},
      notes: [
        `settings not used: could not read ${opened.store.path}: ${(err as Error).message}`,
      ],
    };
  } finally {
    opened.store.close();
  }
}

function isSourceKind(value: string): value is Config['source'] {
  return (SOURCES as readonly string[]).includes(value);
}
