import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { PREFERRED_MODEL } from '@web3web4/privatic-core';
import { z } from 'zod';
import data from '../data/catalog.json';
import { formatBytes, type ActionId } from './domain';

const env = z
  .object({ SETUP_LAUNCHER_DIR: z.string().trim().default('') })
  .parse(process.env);

export const MODEL = PREFERRED_MODEL;
/** Fixed on purpose: the setup must not send anything to another machine. */
export const OLLAMA_URL = 'http://127.0.0.1:11434';
export const MODEL_BYTES = data.modelBytes.value;
export const MODEL_MEMORY = data.modelMemory.value;
export const SERVICE_FEE: number | null = data.serviceFee.value;
export const BENCHMARK_DIR = join(tmpdir(), 'privatic-setup-agent-bench');
/** Double-clicking this file starts PrivaticEye. */
export const LAUNCHER = join(
  env.SETUP_LAUNCHER_DIR || join(homedir(), 'Applications'),
  'PrivaticEye.command',
);

/** The web app and the packages it needs. */
export const BUILD_ARGS = [
  '--filter',
  '@web3web4/privatic-web...',
  'run',
  'build',
];

export const VERIFY_ARGS = [
  'run',
  'once',
  '--',
  '--demo',
  '--plain',
  '--mute',
  '--model',
  MODEL,
  '--ollama',
  OLLAMA_URL,
];

export const BENCHMARK_ARGS = [
  'tools/model-bench/run.mjs',
  'vision',
  '--models',
  MODEL,
  '--ollama',
  OLLAMA_URL,
  '--out',
  BENCHMARK_DIR,
];

interface SetupAction {
  label: string;
  command: string;
  size: string;
  source: string;
}

export const ACTIONS: Record<ActionId, SetupAction> = {
  'install-ollama': {
    label: 'Install and start Ollama',
    command: 'brew install ollama && brew services start ollama',
    size: 'not recorded; Homebrew shows it during the download',
    source: 'Homebrew formula "ollama"',
  },
  'pull-model': {
    label: 'Download the vision model',
    command: `ollama pull ${MODEL}`,
    size: formatBytes(MODEL_BYTES),
    source: `${data.modelBytes.source}, ${data.modelBytes.sourceDate}`,
  },
  'install-privaticeye': {
    label: 'Install PrivaticEye',
    command: `pnpm ${BUILD_ARGS.join(' ')}, then write ${LAUNCHER}`,
    size: 'no download',
    source: 'this repository',
  },
  'verify-privaticeye': {
    label: 'Check PrivaticEye with one synthetic picture',
    command: `pnpm ${VERIFY_ARGS.join(' ')}`,
    size: 'no download',
    source: 'this repository',
  },
  'benchmark-vision': {
    label: 'Measure the speed on synthetic pictures',
    command: `node ${BENCHMARK_ARGS.join(' ')}`,
    size: 'no download',
    source: 'tools/model-bench/run.mjs',
  },
};
