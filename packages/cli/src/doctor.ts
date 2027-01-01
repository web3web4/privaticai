/**
 * `--doctor` for the CLI: paints the core health report.
 *
 * Core decides what is wrong and what the hint is; this decides only what it
 * looks like. Colour goes straight to stdout, piped output goes through the
 * logger so it interleaves sanely with the rest of the log.
 */
import {
  checkEnvironment,
  createLogger,
  type CheckItem,
  type HealthReport,
} from '@web3web4/privatic-core';
import type { Config } from './config.js';
import { resolveSpokenLanguage } from './language.js';
import { colorsEnabled, paint } from './terminal.js';

const log = createLogger('doctor');

const mark = (status: CheckItem['status']): string =>
  status === 'ok'
    ? paint('green', '\u2713')
    : status === 'warn'
      ? paint('yellow', '!')
      : paint('red', '\u2717');

const line = (status: CheckItem['status'], text: string): string =>
  `  ${mark(status)} ${text}`;

export function renderHealthReport(report: HealthReport): string {
  const lines: string[] = [
    '',
    `${paint('bold', 'PrivaticEye doctor')}  (${report.platform} ${report.arch}, node ${report.node})`,
    '',
  ];
  for (const item of report.items) {
    lines.push(line(item.status, item.text));
    if (item.hint) lines.push(`       ${paint('grey', item.hint)}`);
  }
  lines.push('');
  lines.push(
    report.problems === 0
      ? `  ${paint('green', 'All checks passed.')}  Run: pnpm start`
      : `  ${report.problems} problem(s). See hints above.`,
  );
  lines.push('');
  return lines.join('\n');
}

/** Run the health checks, print them, and return the process exit code. */
export async function runDoctor(cfg: Config): Promise<number> {
  const { language } = await resolveSpokenLanguage(cfg);
  const report = await checkEnvironment({
    ollamaUrl: cfg.ollamaUrl,
    authorization: cfg.authorization || undefined,
    model: cfg.model,
    language,
    devices: true,
    timeoutMs: cfg.llmTimeoutMs,
    tashkeelSelection: cfg.tashkeelSelection,
  });
  // paint() already returns plain text when colour is off, so the piped
  // output needs no stripping.
  const text = renderHealthReport(report);
  if (colorsEnabled()) process.stdout.write(`${text}\n`);
  else log.info(text);
  return report.problems === 0 ? 0 : 1;
}
