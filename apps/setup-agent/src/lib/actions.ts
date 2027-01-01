import { execFile as execFileCallback } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { pullModel } from '@web3web4/privatic-core';
import { z } from 'zod';
import {
  BENCHMARK_ARGS,
  BENCHMARK_DIR,
  BUILD_ARGS,
  LAUNCHER,
  MODEL,
  OLLAMA_URL,
  VERIFY_ARGS,
} from './catalog';
import { formatBytes, type ActionId } from './domain';
import { BREW_PATHS, ollamaState } from './hardware';

const execFile = promisify(execFileCallback);
const MINUTE = 60_000;

export interface ActionOutcome {
  ok: boolean;
  detail: string;
}

const repositoryRoot = (): string =>
  join(/* turbopackIgnore: true */ process.cwd(), '..', '..');

const shellQuote = (text: string): string =>
  `'${text.replaceAll("'", `'\\''`)}'`;

/** Starts the PrivaticEye web app and opens it in the browser. */
export const launcherScript = (root: string): string =>
  [
    '#!/bin/sh',
    '# Starts PrivaticEye. Written by the PrivaticAI setup agent.',
    `cd ${shellQuote(root)} || exit 1`,
    '(sleep 5 && open http://127.0.0.1:3000) &',
    'exec pnpm --filter @web3web4/privatic-web start',
    '',
  ].join('\n');

const tail = (text: string): string => text.trim().slice(-600);

async function run(
  command: string,
  args: string[],
  timeout: number,
): Promise<string> {
  const { stdout } = await execFile(command, args, {
    cwd: repositoryRoot(),
    timeout,
    encoding: 'utf8',
    // The stored PrivaticEye setup can name another model or machine.
    env: { ...process.env, PRIVATIC_SETTINGS: '0' },
  });
  return stdout;
}

const benchmarkSchema = z.object({
  results: z.record(
    z.string(),
    z.union([
      z.object({ failed: z.string() }),
      z.object({
        secondsPerFrame: z.number(),
        memoryBytes: z.number().nullable(),
      }),
    ]),
  ),
});

/** The benchmark exits with 0 even when the model fails, so read its file. */
export function readBenchmark(file: string): ActionOutcome {
  const result = benchmarkSchema.parse(JSON.parse(file)).results[MODEL];
  if (!result) return { ok: false, detail: 'The benchmark has no result.' };
  if ('failed' in result) {
    return { ok: false, detail: `The benchmark failed: ${result.failed}` };
  }
  const memory = formatBytes(result.memoryBytes ?? 0);
  return {
    ok: true,
    detail: `Measured median ${result.secondsPerFrame.toFixed(2)} seconds for each picture, ${memory} model memory.`,
  };
}

/** The sentence PrivaticEye would speak, out of the terminal host's log. */
export function spokenSentence(output: string): ActionOutcome {
  const sentence = /\[hud\] (.+) \[\w+ [\d.]+s\]/.exec(output)?.[1]?.trim();
  // The terminal host prints its silent results on the same kind of line.
  const silent = /^(nothing to report|no usable answer) \(/;
  return sentence && !silent.test(sentence)
    ? { ok: true, detail: `PrivaticEye said: “${sentence}”` }
    : { ok: false, detail: `PrivaticEye gave no sentence. ${tail(output)}` };
}

/** A service that was just started needs a moment before it answers. */
async function ollamaAnswers(): Promise<boolean> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if ((await ollamaState()).ollamaReachable) return true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

type Report = (progress: string) => void;

const steps: Record<ActionId, (report: Report) => Promise<ActionOutcome>> = {
  'install-ollama': async (report) => {
    const brew = BREW_PATHS.find((path) =>
      existsSync(/* turbopackIgnore: true */ path),
    );
    if (!brew) return { ok: false, detail: 'Homebrew was not found.' };
    report('Homebrew is installing Ollama.');
    await run(brew, ['install', 'ollama'], 15 * MINUTE);
    await run(brew, ['services', 'start', 'ollama'], MINUTE);
    report('Waiting for Ollama to answer.');
    return (await ollamaAnswers())
      ? { ok: true, detail: 'Ollama is installed and running.' }
      : {
          ok: false,
          detail:
            'Ollama is installed but does not answer. Start it yourself, then continue.',
        };
  },
  'pull-model': async (report) => {
    await pullModel(MODEL, {
      baseUrl: OLLAMA_URL,
      onProgress: ({ status, completedBytes, totalBytes }) =>
        report(
          totalBytes > 0
            ? `${Math.floor((100 * completedBytes) / totalBytes)}% of ${formatBytes(totalBytes)} downloaded.`
            : status,
        ),
    });
    return { ok: true, detail: `${MODEL} is downloaded.` };
  },
  'install-privaticeye': async (report) => {
    report('Building the PrivaticEye web app.');
    await run('pnpm', BUILD_ARGS, 10 * MINUTE);
    await mkdir(dirname(LAUNCHER), { recursive: true });
    // "wx" fails on an existing file: nothing is ever replaced.
    await writeFile(LAUNCHER, launcherScript(repositoryRoot()), {
      mode: 0o755,
      flag: 'wx',
    });
    return {
      ok: true,
      detail: `PrivaticEye is installed. Open ${LAUNCHER} to start it.`,
    };
  },
  'verify-privaticeye': async () =>
    spokenSentence(await run('pnpm', VERIFY_ARGS, 3 * MINUTE)),
  'benchmark-vision': async () => {
    const file = join(BENCHMARK_DIR, 'vision.json');
    await rm(file, { force: true });
    await run('node', BENCHMARK_ARGS, 5 * MINUTE);
    return readBenchmark(await readFile(file, 'utf8'));
  },
};

export async function runAction(
  id: ActionId,
  report: Report,
): Promise<ActionOutcome> {
  try {
    return await steps[id](report);
  } catch (error) {
    return {
      ok: false,
      detail: tail(error instanceof Error ? error.message : 'The step failed.'),
    };
  }
}
