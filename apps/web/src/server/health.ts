/**
 * Machine health for the browser, from core's `checkEnvironment()`.
 *
 * The raw checks spawn ffmpeg, so the report is cached for a short window and
 * the `speech` group is replaced with notes that describe *the browser*, which
 * is what actually speaks in this app.
 *
 * `settings.authorization` is forwarded to the probe so a protected endpoint
 * is reported honestly. It never reaches the returned report: core prints the
 * redacted address, and the token is not a field of `HealthDto`.
 */
import { checkEnvironment, type HealthReport } from '@web3web4/privatic-core';
import type { HealthDto } from '../shared/protocol';
import { HEALTH_TTL_MS, type WebSettings } from './settings';
import {
  installedSpeechModels,
  onSpeechEngine,
  speechInstallCommand,
} from './speech-engine';

let cached: HealthReport | null = null;
let cachedAt = 0;
let inflight: Promise<HealthDto> | null = null;

/** Same caveats the CLI prints, phrased for the web HUD. */
const NOTES = [
  'Speech runs in the browser, not on the server: the “Voice” button decides whether this browser reads each sentence aloud.',
  'The voice starts on and is remembered per browser; start the server with PRIVATIC_SPEAK=0 for a quiet one.',
  'Frames come from the server, not your webcam: the Setup page switches the source while it runs, and PRIVATIC_SOURCE picks the one it starts with.',
];

function toWarning(item: { text: string; hint?: string }): string {
  return item.hint ? `${item.text} ${item.hint}` : item.text;
}

export function flattenHealth(
  report: HealthReport,
  cached_: boolean,
): HealthDto {
  const items = report.items
    .filter((i) => i.group !== 'speech')
    .map((i) => ({
      status: i.status,
      group: i.group,
      text: i.text,
      hint: i.hint,
    }));
  return {
    ok: report.problems === 0,
    checkedAt: report.checkedAt,
    cached: cached_,
    problems: report.problems,
    items,
    notes: NOTES,
    warnings: report.items
      .filter((i) => i.status !== 'ok' && i.group !== 'speech')
      .map(toWarning),
  };
}

/** The check core cannot make: the speech model is not one of Ollama's. */
async function withSpeechEngine(
  report: HealthReport,
  settings: WebSettings,
): Promise<HealthReport> {
  const model = settings.talkSpeechModel;
  const installed = await installedSpeechModels();
  const ok = installed.some((entry) => entry.name === model);
  const item: HealthReport['items'][number] = ok
    ? {
        status: 'ok',
        group: 'conversation',
        text: `speech model ${model} is installed for this app to run`,
      }
    : {
        status: 'problem',
        group: 'conversation',
        text: `speech model ${model} is not installed`,
        hint: speechInstallCommand(model),
      };
  return {
    ...report,
    items: [...report.items, item],
    problems: report.problems + (ok ? 0 : 1),
  };
}

/**
 * Run (or reuse) the health check. Concurrent callers share one in-flight run
 * so a page that loads three panels at once does not spawn ffmpeg three times.
 */ export async function getHealth(
  settings: WebSettings,
  force = false,
): Promise<HealthDto> {
  const now = Date.now();
  if (!force && cached && now - cachedAt < HEALTH_TTL_MS) {
    return flattenHealth(cached, true);
  }
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const inApp = onSpeechEngine(settings.talkSpeechModel);
      const report = await checkEnvironment({
        ollamaUrl: settings.ollamaUrl,
        authorization: settings.authorization || undefined,
        model: settings.model,
        // The conversation hears speech through a model of its own, and a model
        // that cannot take audio answers every press with an error, so the page
        // has to be able to say so before someone presses the button.
        speechModel: inApp ? undefined : settings.talkSpeechModel,
        devices: false, // probing capture devices is slow and rarely the web app's problem
      });
      cached = inApp ? await withSpeechEngine(report, settings) : report;
      cachedAt = Date.now();
      return flattenHealth(cached, false);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        checkedAt: Date.now(),
        cached: false,
        problems: 1,
        items: [
          {
            status: 'problem',
            group: 'health',
            text: `Health check crashed: ${message}`,
          },
        ],
        notes: [],
        warnings: [],
      };
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

/** Test seam: drop the cache so a suite starts clean. */
export function resetHealthCache(): void {
  cached = null;
  cachedAt = 0;
  inflight = null;
}
