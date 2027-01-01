import { existsSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { cpus, homedir, totalmem } from 'node:os';
import { delimiter, join } from 'node:path';
import { OllamaVision } from '@web3web4/privatic-core';
import { LAUNCHER, MODEL, OLLAMA_URL } from './catalog';
import type { HardwareProfile } from './domain';

export const BREW_PATHS = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'];

export async function ollamaState(): Promise<{
  ollamaReachable: boolean;
  modelInstalled: boolean;
}> {
  const client = new OllamaVision({
    baseUrl: OLLAMA_URL,
    model: MODEL,
    timeoutMs: 6_000,
    temperature: 0,
    numPredict: 1,
  });
  try {
    const models = await client.listModels();
    return {
      ollamaReachable: true,
      modelInstalled: models.some((model) => model.name === MODEL),
    };
  } catch {
    return { ollamaReachable: false, modelInstalled: false };
  }
}

function ollamaInstalled(): boolean {
  const folders = [
    ...(process.env['PATH']?.split(delimiter) ?? []),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  return (
    existsSync('/Applications/Ollama.app') ||
    folders.some((folder) =>
      existsSync(/* turbopackIgnore: true */ join(folder, 'ollama')),
    )
  );
}

export async function detectHardware(): Promise<HardwareProfile> {
  const disk = await statfs(homedir()).catch(() => null);
  return {
    macOS: process.platform === 'darwin',
    chip: cpus()[0]?.model ?? 'unknown processor',
    memoryBytes: totalmem(),
    freeBytes: disk ? disk.bavail * disk.bsize : 0,
    privaticEyeInstalled: existsSync(/* turbopackIgnore: true */ LAUNCHER),
    ollamaInstalled: ollamaInstalled(),
    brew: BREW_PATHS.some((path) =>
      existsSync(/* turbopackIgnore: true */ path),
    ),
    ...(await ollamaState()),
  };
}
