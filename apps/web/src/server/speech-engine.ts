/**
 * The speech models Ollama cannot run. This app runs them itself, as it runs the
 * local voweller: a Python process of its own (`tools/speech-server/`), started
 * when one of its models is wanted and stopped when none is. It listens on a
 * free port of this machine that only this process is told, so there is nothing
 * to configure and nothing to start by hand.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  OllamaTranscriber,
  type OllamaTranscriberConfig,
} from '@web3web4/privatic-core';
import type { ModelInfo } from '@web3web4/privatic-core/types';
import type { SpeechEngineDto } from '../shared/protocol';

export const COHERE_MODEL = 'cohere-transcribe-2.0';
export const WHISPER_MODEL = 'whisper-large-v3-turbo';
export const SIROCCO_MODEL = 'sirocco-asr-v1';

const APP_MODELS: readonly string[] = [
  COHERE_MODEL,
  WHISPER_MODEL,
  SIROCCO_MODEL,
];

export const onSpeechEngine = (model: string): boolean =>
  APP_MODELS.includes(model);

/** The command that downloads `model`. */
export const speechInstallCommand = (model: string): string =>
  model === SIROCCO_MODEL
    ? 'pnpm speech:setup --non-commercial'
    : 'pnpm speech:setup';

export interface SpeechProgram {
  python: string;
  script: string;
}

/** Where `pnpm speech:setup` puts Python; the script is found from `apps/web`. */
const PROGRAM: SpeechProgram = {
  python: join(homedir(), '.privatic', 'speech-venv', 'bin', 'python'),
  script: resolve(
    /* turbopackIgnore: true */ process.cwd(),
    '../../tools/speech-server/server.py',
  ),
};

/** Loading takes seconds; this only ends a start that hangs. */
const START_TIMEOUT_MS = 120_000;

const listSchema = z.array(
  z.object({ id: z.string(), size_bytes: z.number().nonnegative() }),
);
const readySchema = z.object({ url: z.string() });

/** What is downloaded. Empty without `pnpm speech:setup`, which is normal. */
export async function installedSpeechModels(
  program: SpeechProgram = PROGRAM,
): Promise<ModelInfo[]> {
  let out: string;
  try {
    ({ stdout: out } = await promisify(execFile)(
      program.python,
      [program.script, 'list'],
      { timeout: 15_000 },
    ));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  return listSchema.parse(JSON.parse(out)).map((model) => ({
    name: model.id,
    vision: false,
    audio: true,
    text: false,
    sizeBytes: model.size_bytes,
  }));
}

function readyUrl(line: string): string | null {
  try {
    const parsed = readySchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data.url : null;
  } catch {
    return null;
  }
}

export class SpeechEngine {
  private child: ChildProcess | null = null;
  private starting: Promise<string> | null = null;
  private current: SpeechEngineDto = { state: 'off', detail: '' };

  constructor(
    private readonly onChange: () => void = () => {},
    private readonly program: SpeechProgram = PROGRAM,
  ) {}

  status(): SpeechEngineDto {
    return this.current;
  }

  /** The address it answers on; starts it when it is not running. */
  url(): Promise<string> {
    this.starting ??= this.start();
    return this.starting;
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.starting = null;
    child?.kill();
    this.set('off', '');
  }

  private start(): Promise<string> {
    this.set('loading', '');
    const child = spawn(
      this.program.python,
      [this.program.script, 'serve', '--exit-with-parent'],
      { stdio: 'pipe' },
    );
    this.child = child;
    let lastLine = '';
    createInterface({ input: child.stderr }).on('line', (line) => {
      if (line.trim()) lastLine = line.trim();
    });
    return new Promise((done, reject) => {
      const timer = setTimeout(() => child.kill(), START_TIMEOUT_MS);
      const gone = (reason: string) => {
        clearTimeout(timer);
        // A child that `stop()` let go of is not a failure to report.
        if (this.child === child) {
          this.child = null;
          this.starting = null;
          this.set('failed', reason);
        }
        reject(new Error(`The speech models could not run: ${reason}`));
      };
      child.once('error', (err: NodeJS.ErrnoException) =>
        gone(
          err.code === 'ENOENT'
            ? 'not installed; run "pnpm speech:setup"'
            : err.message,
        ),
      );
      child.once('close', (code, signal) =>
        gone(lastLine || `the process ended (${code ?? signal})`),
      );
      createInterface({ input: child.stdout }).on('line', (line) => {
        const url = readyUrl(line);
        if (url === null || this.child !== child) return;
        clearTimeout(timer);
        this.set('ready', '');
        done(url);
      });
    });
  }

  private set(state: SpeechEngineDto['state'], detail: string): void {
    if (this.current.state === state && this.current.detail === detail) return;
    this.current = { state, detail };
    this.onChange();
  }
}

/** A transcriber that hears with the speech engine when the model is one of its own. */
export class HostTranscriber extends OllamaTranscriber {
  constructor(
    private config: OllamaTranscriberConfig,
    private readonly engine: SpeechEngine,
  ) {
    super(config);
  }

  override update(config: OllamaTranscriberConfig): void {
    this.config = config;
    super.update(config);
  }

  override async transcribe(pcm: Buffer, hint?: string): Promise<string> {
    if (onSpeechEngine(this.model))
      super.update({ ...this.config, baseUrl: await this.engine.url() });
    return super.transcribe(pcm, hint);
  }
}
