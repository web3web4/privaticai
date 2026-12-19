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
 *
 * The language the sentences are in decides the voice: a German sentence read
 * by an English voice is unintelligible. Each backend reports the locale of
 * its voices, and a requested language resolves to a voice that can speak it.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createLogger } from '../logger.js';
import type { Priority, SpokenLanguage } from '../types.js';
import {
  selectableLanguages,
  voiceNameForLanguage,
  type SpeechVoice,
} from './languages.js';

const log = createLogger('speech');

export interface SpeechOptions {
  enabled: boolean;
  /** Voice name understood by the platform engine ("" = system default). */
  voice: string;
  /**
   * Language the sentences are in. Used only when `voice` is empty: the first
   * installed voice able to speak the language is picked. An explicit voice
   * always wins, even when it cannot speak the language.
   */
  language?: SpokenLanguage;
  /** Words per minute. */
  rate: number;
  /** Engine to speak with; the machine's own when omitted. */
  engine?: SpeechEngine;
}

export interface SpeechEngine {
  readonly id: string;
  readonly label: string;
  /** Voices installed on this machine, with their locale when reported. */
  readonly voices: SpeechVoice[];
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

function collect(
  cmd: string,
  args: string[],
  parse: (out: string) => SpeechVoice[],
): SpeechVoice[] {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 6000 });
    return r.status === 0 ? parse(String(r.stdout)) : [];
  } catch {
    return [];
  }
}

function macEngine(): SpeechEngine | null {
  if (process.platform !== 'darwin') return null;
  // `say -v '?'` prints `<name>  <locale>  # greeting`, two spaces between
  // fields; the name itself may contain single spaces.
  const voices = collect('/usr/bin/say', ['-v', '?'], (out) =>
    out.split('\n').flatMap((line) => {
      const m = /^\s*(.+?)\s{2,}(\S+)\s/.exec(line);
      const name = m?.[1]?.trim();
      return name && !/^Voices/i.test(name) ? [{ name, language: m?.[2] }] : [];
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
  // Column order is `<name> <language> ...`; a language may be a name
  // (`English`) or a tag (`en-GB`), and only the latter yields a language.
  const espeakVoices = collect('espeak-ng', ['--voices'], (out) =>
    out
      .split('\n')
      .slice(1)
      .flatMap((l) => {
        const [name, language] = l.trim().split(/\s+/);
        return name && !/^name$/i.test(name) ? [{ name, language }] : [];
      }),
  );
  const make = (
    cmd: string,
    voiceArgs: (v: string) => string[],
    voices: SpeechVoice[],
  ): SpeechEngine | null =>
    trySync(cmd, ['--version'])
      ? {
          id: cmd,
          label: cmd,
          voices,
          speak(text, { voice, rate }) {
            const args = [
              '-s',
              String(rate),
              ...(voice ? voiceArgs(voice) : []),
            ];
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
        "(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name }",
      ],
      (out) =>
        out
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
          .flatMap((line) => {
            const [name, language] = line.split('|');
            return name ? [{ name, language }] : [];
          }),
    ),
    speak(text, { voice, rate }) {
      const child = spawn(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        {
          stdio: ['pipe', 'ignore', 'ignore'],
          env: {
            ...process.env,
            PRIVATIC_TTS_RATE: String(
              Math.max(-10, Math.min(10, Math.round((rate - 175) / 18))),
            ),
            PRIVATIC_TTS_VOICE: voice,
          },
        },
      );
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

/**
 * The voice a language is spoken with: an explicit `voice` always wins, so a
 * mismatch is reported instead of being silently overridden. An empty name
 * means "the OS default", which is the honest fallback when no installed voice
 * speaks the language — going silent would be worse than an accent.
 */
export interface VoiceResolution {
  voice: string;
  language: SpokenLanguage;
  /** False when no installed voice can speak `language`. */
  matched: boolean;
}

export function resolveVoice(
  engine: SpeechEngine | null,
  language: SpokenLanguage,
  voice = '',
): VoiceResolution {
  if (voice) return { voice, language, matched: true };
  const names = engine?.voices ?? [];
  const found = voiceNameForLanguage(names, language);
  return { voice: found ?? '', language, matched: found !== null };
}

export class Speech {
  private readonly engine: SpeechEngine | null;
  private current: ChildProcess | null = null;
  /** `current` is stopped rather than playing, and is owed a resume. */
  private paused = false;
  private readonly queue: { text: string; priority: Priority }[] = [];
  private muted: boolean;
  private language: SpokenLanguage;
  private resolution: VoiceResolution;

  constructor(private readonly opts: SpeechOptions) {
    this.engine = opts.enabled ? (opts.engine ?? detectSpeechEngine()) : null;
    this.muted = !opts.enabled;
    this.language = opts.language ?? 'en';
    this.resolution = resolveVoice(this.engine, this.language, opts.voice);
    if (opts.enabled && !this.engine) {
      log.warn(
        'No text-to-speech engine found (install espeak-ng on Linux). Continuing silently.',
      );
    } else if (opts.enabled && !this.resolution.matched && !opts.voice) {
      log.warn(
        `No installed voice speaks ${this.language}. Using the system default; see docs/SPEECH-LANGUAGES.md.`,
      );
    }
  }

  /** Language currently being spoken. */
  get spokenLanguage(): SpokenLanguage {
    return this.language;
  }

  /** The voice name passed to the backend ("" = OS default). */
  get resolvedVoice(): string {
    return this.resolution.voice;
  }

  /** Supported languages at least one installed voice can speak. */
  availableLanguages(): SpokenLanguage[] {
    return selectableLanguages(this.engine?.voices ?? []);
  }

  /**
   * Speak `language` from now on. Returns false when no installed voice can
   * speak it; the sentences still play through the OS default voice.
   */
  setLanguage(language: SpokenLanguage): boolean {
    if (language === this.language) return this.resolution.matched;
    this.language = language;
    this.resolution = resolveVoice(this.engine, language, this.opts.voice);
    if (!this.resolution.matched && !this.opts.voice) {
      log.warn(
        `No installed voice speaks ${language}. Using the system default.`,
      );
    }
    return this.resolution.matched;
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

  /**
   * Whether this process is talking: one utterance playing or another waiting
   * behind it. The queue counts because "make it stop" has to drop what has
   * not been said yet, not only the sentence in the air.
   */
  get speaking(): boolean {
    return this.current !== null || this.queue.length > 0;
  }

  /**
   * Whether a sentence can be held where it is and continued from there.
   *
   * It is a property of the platform, not of the engine: the way to hold a process
   * without ending it is to stop the process, and a Windows child cannot be stopped
   * that way at all. A host asks this before it promises a button that resumes.
   */
  get canPause(): boolean {
    return this.engine !== null && process.platform !== 'win32';
  }

  /** Whether a sentence is being held mid-utterance, waiting to be continued. */
  get isPaused(): boolean {
    return this.paused;
  }

  /**
   * Hold the sentence that is playing, exactly where it is, and keep the queue
   * behind it. Nothing is lost, which is the difference between this and `stop()`.
   *
   * The sentence is the child process, so holding it means stopping that one
   * process — the same rule as `interrupt()`: only a child this object started,
   * never `killall`, which would silence other apps including a screen reader.
   *
   * @returns false when nothing is playing or the platform cannot hold a process.
   */
  pause(): boolean {
    const child = this.current;
    if (!child || !this.canPause || this.paused || child.pid === undefined)
      return false;
    try {
      process.kill(child.pid, 'SIGSTOP');
    } catch {
      return false;
    }
    this.paused = true;
    return true;
  }

  /** Continue a held sentence. False when nothing was held. */
  resume(): boolean {
    const child = this.current;
    if (!child || !this.paused || child.pid === undefined) return false;
    this.paused = false;
    try {
      process.kill(child.pid, 'SIGCONT');
    } catch {
      return false;
    }
    return true;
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
      child = this.engine.speak(next.text, {
        voice: this.resolution.voice,
        rate: this.opts.rate,
      });
    } catch (err) {
      log.warn(`speech failed: ${(err as Error).message}`);
      return;
    }
    this.current = child;
    const done = () => {
      if (this.current === child) {
        this.current = null;
        this.paused = false;
      }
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
    const wasHeld = this.paused;
    this.current = null;
    this.paused = false;
    if (!c || c.exitCode !== null || c.signalCode !== null) return;
    // A stopped process does not act on a signal: it has to be running to be told
    // to stop. SIGKILL below would still land, but only after the 150 ms grace.
    if (wasHeld && c.pid !== undefined) {
      try {
        process.kill(c.pid, 'SIGCONT');
      } catch {
        /* already gone */
      }
    }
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
