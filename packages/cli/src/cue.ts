/**
 * The sound that confirms a remote press.
 *
 * A person wearing a ring is not looking at the screen, and may not be able to
 * see it, so a press has to answer them: something happened, it stopped the
 * voice, or the press was dropped. The three sounds are different on purpose,
 * and the one for "stopped" is the lowest, because that is the press that must
 * never be confused with "go on talking".
 *
 * macOS plays a system sound through `afplay` — always installed, nothing to
 * ship. Where the sounds are not there, the terminal bell is used instead: it
 * needs no file and no driver, and a user who wants it quiet already runs with
 * `--mute`, which silences this too.
 */
import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants } from 'node:fs';
import { join } from 'node:path';
import type { RemoteCue } from '@web3web4/privatic-remote';

/** The macOS system sounds, chosen for how different they sound in half a second. */
const MAC_SOUNDS: Record<RemoteCue, string> = {
  accept: 'Tink',
  stop: 'Basso',
  ignore: 'Pop',
};

/** The part of a child process this file cares about. */
export interface CueChild {
  exitCode: number | null;
  killed: boolean;
  kill(): unknown;
  unref(): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export interface CuePlayerOptions {
  platform?: NodeJS.Platform;
  /** Where the system sounds live; only a test overrides it. */
  soundsDir?: string;
  /** Muted means quiet: a confirmation sound is still sound. */
  isMuted: () => boolean;
  /** Writes the bell; only a test overrides it. */
  write?: (text: string) => void;
  /** Starts `afplay`; only a test overrides it. */
  start?: (file: string, args: string[]) => CueChild;
}

export interface CuePlayer {
  /** Play a confirmation, if one is possible here. Never throws. */
  play(cue: RemoteCue): void;
  /** Stop a sound still playing and refuse later ones. */
  close(): void;
  /** What a person is about to hear, for the startup banner. */
  readonly description: string;
}

/**
 * The host's cue player. One sound at a time: a ring can be pressed twice in a
 * second, and two overlapping sounds say nothing about either press.
 */
export function createCuePlayer(options: CuePlayerOptions): CuePlayer {
  const platform = options.platform ?? process.platform;
  const soundsDir = options.soundsDir ?? '/System/Library/Sounds';
  const write = options.write ?? ((text: string) => process.stdout.write(text));
  const start =
    options.start ??
    ((file: string, args: string[]) => spawn(file, args, { stdio: 'ignore' }));
  const sounds = platform === 'darwin' && hasSounds(soundsDir);
  let child: CueChild | null = null;
  let closed = false;

  return {
    play(cue: RemoteCue): void {
      if (closed || options.isMuted()) return;
      if (!sounds) {
        write('\x07');
        return;
      }
      // A sound still playing is dropped rather than overlapped: the second
      // press of a pair is the one a person needs to hear, and it is the one
      // still coming.
      if (child && child.exitCode === null && !child.killed) return;
      try {
        const started = start('/usr/bin/afplay', [
          join(soundsDir, `${MAC_SOUNDS[cue]}.aiff`),
        ]);
        child = started;
        // Held in a local: an `error` that arrives while this block is still
        // running must not clear the very child the next line talks to.
        started.on('error', () => {
          if (child === started) child = null;
        });
        started.unref();
      } catch {
        // A sound this machine does not have is not worth an error line.
        child = null;
      }
    },
    close(): void {
      closed = true;
      if (child && child.exitCode === null) {
        try {
          child.kill();
        } catch {
          // already gone
        }
      }
      child = null;
    },
    get description(): string {
      if (closed) return 'off';
      return sounds ? 'afplay (Tink · Basso · Pop)' : 'terminal bell';
    },
  };
}

function hasSounds(dir: string): boolean {
  try {
    accessSync(join(dir, `${MAC_SOUNDS.accept}.aiff`), fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}
