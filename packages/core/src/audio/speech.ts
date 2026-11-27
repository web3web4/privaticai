/**
 * Cross-platform text-to-speech.
 *
 * macOS   -> `/usr/bin/say`
 * Linux   -> espeak-ng / espeak / spd-say / festival (first available)
 * Windows -> PowerShell + System.Speech (SAPI)
 *
 * A FIFO queue keeps utterances in order; `priority: "high"` (hazards)
 * interrupts whatever is currently being spoken, which is the one behaviour
 * an assistive system really needs.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createLogger } from '../logger.js';
import type { Priority } from '../types.js';

const log = createLogger('speech');

export interface SpeechOptions {
  enabled: boolean;
  /** Voice name understood by the platform engine ("" = system default). */
  voice: string;
  /** Words per minute. */
  rate: number;
}

export interface SpeechEngine {
  readonly id: string;
  readonly label: string;
  readonly voices: string[];
  speak(text: string, opts: { voice: string; rate: number }): ChildProcess;
}

function trySync(cmd: string, args: string[]): boolean {
  try {
    const r = spawnSync(cmd, args, { stdio: 'ignore', timeout: 5000 });
    return !r.error && r.status === 0;
  } catch {
    return false;
  }
}

function collect(cmd: string, args: string[], parse: (out: string) => string[]): string[] {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 6000 });
    return r.status === 0 ? parse(String(r.stdout)) : [];
  } catch {
    return [];
  }
}

function macEngine(): SpeechEngine | null {
  if (process.platform !== 'darwin') return null;
  const voices = collect('/usr/bin/say', ['-v', '?'], (out) =>
    out.split('\n').flatMap((line) => {
      const m = /^\s*(.+?)\s{2,}/.exec(line)?.[1]?.trim();
      return m && !/^Voices/i.test(m) ? [m] : [];
    }),
  );
  return {
    id: 'say',
    label: 'macOS say',
    voices,
    speak(text, { voice, rate }) {
      const args = ['-r', String(rate)];
      if (voice) args.push('-v', voice);
      return spawn('/usr/bin/say', [...args, text], { stdio: 'ignore' });
    },
  };
}

function linuxEngine(): SpeechEngine | null {
  if (process.platform !== 'linux') return null;
  const espeakVoices = collect('espeak-ng', ['--voices'], (out) =>
    out
      .split('\n')
      .slice(1)
      .flatMap((l) => {
        const name = l.trim().split(/\s+/)[1];
        return name ? [name] : [];
      }),
  );
  const make = (
    cmd: string,
    voiceArgs: (v: string) => string[],
    voices: string[],
  ): SpeechEngine | null =>
    trySync(cmd, ['--version'])
      ? {
          id: cmd,
          label: cmd,
          voices,
          speak(text, { voice, rate }) {
            const args = ['-s', String(rate), ...(voice ? voiceArgs(voice) : [])];
            return spawn(cmd, [...args, text], { stdio: 'ignore' });
          },
        }
      : null;
  const byVoice = ['-v'];
  return (
    make('espeak-ng', (v) => [...byVoice, v], espeakVoices) ??
    make('espeak', (v) => [...byVoice, v], espeakVoices) ??
    make('spd-say', (v) => ['-voice', v], []) ??
    null
  );
}

function windowsEngine(): SpeechEngine | null {
  if (process.platform !== 'win32') return null;
  // Rate maps -10..10 around 175wpm.
  const script =
    'Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer;' +
    '$s.Rate=[int]$env:PRIVATIC_TTS_RATE; if ($env:PRIVATIC_TTS_VOICE) { try { $s.SelectVoice($env:PRIVATIC_TTS_VOICE) } catch {} };' +
    '$s.Speak([Console]::In.ReadToEnd())';
  return {
    id: 'powershell-sapi',
    label: 'Windows System.Speech',
    voices: collect(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        '(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }',
      ],
      (out) =>
        out
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
    ),
    speak(text, { voice, rate }) {
      const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
        stdio: ['pipe', 'ignore', 'ignore'],
        env: {
          ...process.env,
          PRIVATIC_TTS_RATE: String(Math.max(-10, Math.min(10, Math.round((rate - 175) / 18)))),
          PRIVATIC_TTS_VOICE: voice,
        },
      });
      child.stdin?.write(text);
      child.stdin?.end();
      return child;
    },
  };
}

/** Best available speech engine for the current OS, or null. */
export function detectSpeechEngine(): SpeechEngine | null {
  return macEngine() ?? linuxEngine() ?? windowsEngine();
}

export class Speech {
  private readonly engine: SpeechEngine | null;
  private current: ChildProcess | null = null;
  private readonly queue: { text: string; priority: Priority }[] = [];
  private muted: boolean;

  constructor(private readonly opts: SpeechOptions) {
    this.engine = opts.enabled ? detectSpeechEngine() : null;
    this.muted = !opts.enabled;
    if (opts.enabled && !this.engine) {
      log.warn('No text-to-speech engine found (install espeak-ng on Linux). Continuing silently.');
    }
  }

  get engineName(): string {
    return this.engine?.label ?? 'none';
  }

  get available(): boolean {
    return Boolean(this.engine);
  }

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(v: boolean): void {
    this.muted = v;
    if (v) this.stop();
  }

  /** Queue an utterance. `high` priority clears the queue and interrupts. */
  say(text: string, priority: Priority = 'normal'): void {
    if (this.muted || !this.engine || !text.trim()) return;
    if (priority === 'high') {
      this.queue.length = 0;
      this.interrupt();
    } else if (this.queue.length >= 2) {
      return; // speech fell far behind; drop rather than talk over reality
    }
    this.queue.push({ text, priority });
    this.pump();
  }

  private pump(): void {
    if (this.current || this.queue.length === 0 || !this.engine) return;
    const next = this.queue.shift()!;
    let child: ChildProcess;
    try {
      child = this.engine.speak(next.text, { voice: this.opts.voice, rate: this.opts.rate });
    } catch (err) {
      log.warn(`speech failed: ${(err as Error).message}`);
      return;
    }
    this.current = child;
    const done = () => {
      if (this.current === child) this.current = null;
      this.pump();
    };
    child.on('close', done);
    child.on('error', (e) => {
      log.warn(`speech engine error: ${e.message}`);
      done();
    });
  }

  private interrupt(): void {
    const c = this.current;
    this.current = null;
    if (!c || c.exitCode !== null || c.signalCode !== null) return;
    // Only our own child: never `killall say`, which would silence other apps.
    try {
      c.kill('SIGTERM');
    } catch {
      /* already gone */
    }
    // A TTS binary that ignores SIGTERM would keep talking through an exit.
    const t = setTimeout(() => {
      try {
        if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }, 150);
    t.unref();
  }

  /** Drop everything pending and go silent now (used on exit and on [m]ute). */
  stop(): void {
    this.queue.length = 0;
    this.interrupt();
  }
}
