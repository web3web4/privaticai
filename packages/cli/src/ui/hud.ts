/**
 * Minimal terminal HUD: one status line (updated in place) plus a scrolling
 * transcript of what the assistant said. Raw ANSI only — so it works in any
 * terminal and degrades to plain log lines when piped or when `--plain` is
 * passed. All escape codes come from `../terminal.js`.
 */
import { createLogger } from '@web3web4/privatic-core';
import { CLEAR_LINE, createAnsi } from '../terminal.js';
import type {
  AnalysisRecord,
  AssistMode,
  Description,
  DiscardedInfo,
  SpokenLanguage,
} from '@web3web4/privatic-core';

const log = createLogger('hud');
const { dim, bold, cyan, yellow, green, red } = createAnsi();

export interface HudStatus {
  source: string;
  mode: AssistMode;
  language: SpokenLanguage;
  model: string;
  frames: number;
  descriptions: number;
  lastLatencyMs: number;
  muted: boolean;
  /** Rows sent to the record, or null when nothing is being written. */
  recorded: number | null;
}

export class Hud {
  private status = '';
  private readonly interactive: boolean;

  constructor(plain = false) {
    this.interactive = Boolean(process.stdout.isTTY) && !plain;
  }

  private renderStatus(s: HudStatus): string {
    const parts = [
      cyan(s.mode),
      cyan(s.language),
      dim(s.source),
      dim(`${s.frames}f`),
      dim(`${s.descriptions}d`),
      s.lastLatencyMs
        ? dim(`${(s.lastLatencyMs / 1000).toFixed(1)}s`)
        : dim('--'),
      s.muted ? yellow('muted') : green('voice'),
      typeof s.recorded === 'number'
        ? dim(`rec ${s.recorded}`)
        : dim('rec off'),
    ];
    return `⏺ ${parts.join(' ')} ${dim(s.model)}`;
  }

  update(status: HudStatus): void {
    const next = this.renderStatus(status);
    if (!this.interactive) {
      if (next !== this.status) this.status = next;
      return;
    }
    if (next === this.status) return;
    this.status = next;
    process.stdout.write(`${CLEAR_LINE}${next}`);
  }

  said(d: Description): void {
    const time = new Date(d.spokenAt).toLocaleTimeString([], { hour12: false });
    const tag = d.priority === 'high' ? red('!') : cyan('›');
    if (this.interactive) {
      this.writeLine(
        `${dim(time)} ${tag} ${bold(d.text)} ${dim(`[${d.mode} ${(d.latencyMs / 1000).toFixed(1)}s]`)}`,
      );
    } else {
      log.info(`${d.text}  [${d.mode} ${(d.latencyMs / 1000).toFixed(1)}s]`);
    }
  }

  /**
   * A frame was understood but produced nothing to say. Shown dimly so the
   * user can tell "nothing here" apart from "the app is stuck".
   */
  silent(info: {
    mode: AssistMode;
    reason: 'no-result' | 'empty';
    latencyMs: number;
  }): void {
    const time = new Date().toLocaleTimeString([], { hour12: false });
    const msg =
      info.reason === 'no-result'
        ? `nothing to report (${info.mode})`
        : `no usable answer (${info.mode})`;
    if (this.interactive) {
      this.writeLine(
        `${dim(time)} ${dim(`· ${msg} ${(info.latencyMs / 1000).toFixed(1)}s`)}`,
      );
    } else {
      log.info(msg + `  [${info.mode} ${(info.latencyMs / 1000).toFixed(1)}s]`);
    }
  }

  /**
   * The model mixed another script into its sentence, so that sentence was not
   * spoken; this says what happened instead. The summary is the transcript line
   * and the two answers go to the debug log: VoiceOver reads a terminal, so raw
   * foreign letters in the transcript would be spoken after all.
   */
  discarded(info: DiscardedInfo): void {
    const outcome =
      info.outcome === 'retried'
        ? 'a second answer replaced it'
        : info.outcome === 'pruned'
          ? 'the mixed clause was dropped'
          : 'nothing was spoken';
    const msg = `mixed-script answer (${info.mode}) — ${outcome}`;
    if (this.interactive) {
      const time = new Date().toLocaleTimeString([], { hour12: false });
      this.writeLine(`${dim(time)} ${yellow(`⚠ ${msg}`)}`);
    } else {
      log.warn(msg);
    }
    log.debug(`not spoken: ${info.raw}`);
    if (info.spoken !== null) log.debug(`spoken:    ${info.spoken}`);
  }

  /**
   * One analysed frame was written to the record file. Only `deduped` is
   * printed: descriptions, silences and failures already have transcript
   * lines, and a blind user's transcript must not repeat itself.
   */
  recorded(record: AnalysisRecord): void {
    if (record.outcome !== 'deduped') return;
    const msg = `same as before (${record.mode} ${(record.latencyMs / 1000).toFixed(1)}s)`;
    if (this.interactive) {
      const time = new Date(record.capturedAt).toLocaleTimeString([], {
        hour12: false,
      });
      this.writeLine(`${dim(time)} ${dim(`· ${msg}`)}`);
    } else {
      log.info(msg);
    }
  }

  fail(msg: string): void {
    if (this.interactive) this.writeLine(red(`✗ ${msg}`));
    else log.error(msg);
  }

  info(msg: string): void {
    if (this.interactive) this.writeLine(msg);
    else log.info(msg);
  }

  banner(lines: string[]): void {
    for (const l of lines) process.stdout.write(`${l}\n`);
    if (this.interactive) process.stdout.write('\n');
  }

  clearLine(): void {
    if (this.interactive) process.stdout.write(CLEAR_LINE);
  }

  /** Replace the in-place status line with a permanent one, then restore it. */
  private writeLine(line: string): void {
    process.stdout.write(`${CLEAR_LINE}${line}\n${this.status}`);
  }
}
