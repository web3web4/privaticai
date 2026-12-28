/**
 * The audio and text of a conference, kept in a folder so a person can listen
 * again, correct the text, and measure the models against it.
 *
 * One folder per run: `run.json` says what the room and the channels were,
 * `0001.wav` is one segment as the speech model got it, `0001.heard.txt` what it
 * wrote down, and `0001.<channel>.txt` each caption. A person who adds
 * `0001.ref.txt` or `0001.<channel>.ref.txt` turns the run into a test set for
 * `tools/conference-eval`.
 *
 * These are people's voices: nothing is written unless it was asked for, and the
 * files are readable by their owner only.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CaptionRecord } from '@web3web4/privatic-core/types';

export function defaultConferenceAudioDir(): string {
  return join(homedir(), '.privatic', 'conference-audio');
}

export interface ConferenceRun {
  variety: string;
  channels: { id: string; variety: string; mode: string }[];
  speechModel: string;
  textModel: string;
  glossary: string;
}

export class ConferenceAudio {
  private startedAt = new Date();
  private run: ConferenceRun | null = null;
  /** The folder of this run, once something has been written into it. */
  private folder: string | null = null;
  private queue: Promise<void> = Promise.resolve();
  private failed = false;

  constructor(
    readonly root: string,
    private readonly onFailure: (message: string) => void,
  ) {}

  /** A new run; its folder appears with the first thing written into it. */
  begin(run: ConferenceRun): void {
    this.startedAt = new Date();
    this.run = run;
    this.folder = null;
    this.failed = false;
  }

  heard(segment: number, wav: Buffer, text: string): void {
    this.write(segment, [
      ['wav', wav],
      ['heard.txt', `${text}\n`],
    ]);
  }

  caption(caption: CaptionRecord): void {
    this.write(caption.segment, [
      [`${caption.channel}.txt`, `${caption.text}\n`],
    ]);
  }

  /** Resolves once everything handed over so far is on disk. */
  settled(): Promise<void> {
    return this.queue;
  }

  private write(segment: number, files: [string, Buffer | string][]): void {
    const run = this.run;
    if (!run) return;
    const startedAt = this.startedAt;
    this.queue = this.queue
      .then(async () => {
        const folder = await this.open(run, startedAt);
        const name = String(segment).padStart(4, '0');
        for (const [suffix, data] of files) {
          await writeFile(
            join(/*turbopackIgnore: true*/ folder, `${name}.${suffix}`),
            data,
            { mode: 0o600 },
          );
        }
      })
      .catch((error: unknown) => {
        if (this.failed) return;
        this.failed = true;
        this.onFailure(error instanceof Error ? error.message : String(error));
      });
  }

  private async open(run: ConferenceRun, startedAt: Date): Promise<string> {
    if (this.folder) return this.folder;
    const folder = join(
      this.root,
      startedAt.toISOString().replace(/[:.]/g, '-'),
    );
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(
      join(folder, 'run.json'),
      `${JSON.stringify({ startedAt: startedAt.toISOString(), ...run }, null, 2)}\n`,
      { mode: 0o600 },
    );
    this.folder = folder;
    return folder;
  }
}
