/**
 * Environment self-check: ffmpeg, Ollama + vision model, text-to-speech.
 *
 * The check returns *data*, never formatted text — the CLI paints it with
 * colour, the web app renders it as JSON/HTML. That keeps one definition of
 * "what a healthy machine looks like" for every host.
 */
import { createLogger } from '../logger.js';
import { detectSpeechEngine } from '../audio/speech.js';
import { explainError } from '../errors.js';
import {
  ffmpegVersion,
  findFfmpeg,
  listVideoDevices,
  platformCaptureFormat,
} from '../sources/ffmpeg.js';
import { isReasoningModel, OllamaVision, PREFERRED_MODEL } from '../vision/ollama.js';

const log = createLogger('health');

/** Vision-capable model families we know work, used to recommend one. */
export const KNOWN_VISION_MODELS = [
  'qwen3-vl',
  'llava',
  'llama3.2-vision',
  'minicpm-v',
  'moondream',
  'granite3.2-vision',
  'gemma3:4',
  'gemma3:12',
  'gemma3:27',
  'qwen2.5-vl',
  'pixtral',
];

export type CheckStatus = 'ok' | 'warn' | 'problem';

/** One line of the report. `hint` is what the user should do about it. */
export interface CheckItem {
  status: CheckStatus;
  /** Group the line belongs to: ffmpeg | ollama | speech. */
  group: string;
  text: string;
  hint?: string;
}

export interface HealthReport {
  platform: NodeJS.Platform;
  arch: string;
  node: string;
  checkedAt: number;
  items: CheckItem[];
  /** Count of `problem` items — the CLI's exit code is this clamped to 0/1. */
  problems: number;
}

export interface HealthOptions {
  ollamaUrl: string;
  model: string;
  /** Probe capture devices (spawns ffmpeg; slow, so callers may skip it). */
  devices?: boolean;
  timeoutMs?: number;
}

export function isVisionModel(model: string): boolean {
  return KNOWN_VISION_MODELS.some((k) => model.startsWith(k));
}

export async function checkEnvironment(opts: HealthOptions): Promise<HealthReport> {
  const items: CheckItem[] = [];
  const problems = () => items.filter((i) => i.status === 'problem').length;
  const wantDevices = opts.devices !== false;

  // ---- ffmpeg ------------------------------------------------------------
  try {
    const bin = await findFfmpeg();
    const version = await ffmpegVersion(bin);
    items.push({ status: 'ok', group: 'ffmpeg', text: `ffmpeg ${version} (${bin.ffmpeg})` });
    items.push({
      status: 'ok',
      group: 'ffmpeg',
      text: `capture format for this OS: ${platformCaptureFormat()}`,
    });
    if (wantDevices) {
      const devices = await listVideoDevices(bin);
      items.push(
        devices.length
          ? {
              status: 'ok',
              group: 'ffmpeg',
              text: `capture devices: ${devices.map((d) => `[${d.index}] ${d.name}`).join(', ')}`,
            }
          : {
              status: 'warn',
              group: 'ffmpeg',
              text: 'no capture devices listed',
              hint: 'grant camera permission, or pass --device <url>',
            },
      );
    }
  } catch (e) {
    items.push({ status: 'problem', group: 'ffmpeg', text: (e as Error).message });
  }

  // ---- Ollama -----------------------------------------------------------
  const vision = new OllamaVision({
    baseUrl: opts.ollamaUrl,
    model: opts.model,
    timeoutMs: opts.timeoutMs ?? 20_000,
    temperature: 0.2,
    numPredict: 60,
  });
  try {
    const models = await vision.listModels();
    items.push({ status: 'ok', group: 'ollama', text: `Ollama reachable at ${opts.ollamaUrl}` });
    const pulled = new Set(models);
    if (pulled.has(opts.model)) {
      items.push(
        isVisionModel(opts.model)
          ? {
              status: 'ok',
              group: 'ollama',
              text: `model ${opts.model} is present and supports images`,
            }
          : {
              status: 'warn',
              group: 'ollama',
              text: `model ${opts.model} is present`,
              hint: 'make sure it is a VISION model (image-capable)',
            },
      );
      if (
        isReasoningModel(opts.model) &&
        opts.model !== PREFERRED_MODEL &&
        pulled.has(PREFERRED_MODEL)
      ) {
        items.push({
          status: 'warn',
          group: 'ollama',
          text: `${opts.model} thinks before answering (slow, and can run out of output tokens)`,
          hint: `${PREFERRED_MODEL} is on this server and answers ~10x faster — --model ${PREFERRED_MODEL}`,
        });
      }
    } else {
      items.push({
        status: 'problem',
        group: 'ollama',
        text: `model ${opts.model} is not pulled`,
        hint: `ollama pull ${opts.model}`,
      });
      const candidates = models.filter((m) => isVisionModel(m));
      items.push(
        candidates.length
          ? {
              status: 'warn',
              group: 'ollama',
              text: `vision models already here: ${candidates.join(', ')}`,
              hint: '--model <name>',
            }
          : {
              status: 'warn',
              group: 'ollama',
              text: 'no vision models on this server',
              hint: `ollama pull ${PREFERRED_MODEL}  (~1.9 GB)`,
            },
      );
    }
  } catch (e) {
    items.push({
      status: 'problem',
      group: 'ollama',
      text: `Ollama not reachable at ${opts.ollamaUrl}: ${explainError(e)}`,
      hint: 'start it with: ollama serve',
    });
  }

  // ---- Speech -----------------------------------------------------------
  const engine = detectSpeechEngine();
  items.push(
    engine
      ? {
          status: 'ok',
          group: 'speech',
          text: `text-to-speech: ${engine.id} (${engine.voices.length} voices; default "${engine.voices[0] ?? 'system'}")`,
        }
      : {
          status: 'problem',
          group: 'speech',
          text: 'no text-to-speech engine found — speech will be silent',
        },
  );

  const report: HealthReport = {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    checkedAt: Date.now(),
    items,
    problems: 0,
  };
  report.problems = problems();
  log.debug(`health: ${items.length} checks, ${report.problems} problem(s)`);
  return report;
}
