/**
 * Environment self-check: ffmpeg, Ollama + vision model, text-to-speech.
 *
 * The check returns *data*, never formatted text — the CLI paints it with
 * colour, the web app renders it as JSON/HTML. That keeps one definition of
 * "what a healthy machine looks like" for every host.
 */
import { createLogger } from '../logger.js';
import { detectSpeechEngine } from '../audio/speech.js';
import {
  languageInfo,
  modelLanguageSupport,
  selectableLanguages,
  voiceNameForLanguage,
} from '../audio/languages.js';
import { explainError } from '../errors.js';
import type { ModelInfo, SpokenLanguage, TashkeelEngine } from '../types.js';
import {
  ffmpegVersion,
  findFfmpeg,
  listVideoDevices,
  platformCaptureFormat,
} from '../sources/ffmpeg.js';
import { isReasoningModel, redactEndpoint } from '../llm/endpoint.js';
import { PREFERRED_SPEECH_MODEL } from '../llm/transcribe.js';
import { OllamaVision, PREFERRED_MODEL } from '../vision/ollama.js';
import { localTashkeelStatus } from '../vision/ichkilTashkeel.js';
import { TASHKEEL_ENGINE } from '../vision/tashkeel.js';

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
  /**
   * Language the caller intends to be answered in. Checked against both the
   * model's known languages and the installed voices. Defaults to English.
   */
  language?: SpokenLanguage;
  /** Probe capture devices (spawns ffmpeg; slow, so callers may skip it). */
  devices?: boolean;
  timeoutMs?: number;
  /** `Authorization` header for a server behind a token gate. Never logged. */
  authorization?: string;
  /**
   * Which engine the caller intends to vowell Arabic with. The local one is
   * optional, so the report says what this machine can actually do. Defaults to
   * the engine a host uses when the user has not chosen.
   */
  tashkeelEngine?: TashkeelEngine;
  /**
   * The model the caller intends to read speech with. Checked against the
   * server's capabilities, because a model without audio answers a transcription
   * request with 400 — a setting to change, not a fault to retry. Omit it to skip
   * the whole speech-model check.
   */
  speechModel?: string;
}

export function isVisionModel(model: string): boolean {
  return KNOWN_VISION_MODELS.some((k) => model.startsWith(k));
}

/**
 * Whether a listed model can take an image. Ollama's own `capabilities` flag
 * wins; the name table is only the fallback for a server that reports no
 * capabilities, since guessing from a tag is wrong often enough to matter
 * (`gemma3:1b` is text-only, `moondream` is not).
 */
export function modelSupportsVision(model: ModelInfo): boolean {
  return model.vision ?? isVisionModel(model.name);
}

/**
 * Model families known to take audio, used only when the server reports no
 * capabilities. An audio tag is worth naming because the server refuses the others
 * outright, so a wrong guess costs a failed turn rather than a wrong answer.
 */
export const KNOWN_AUDIO_MODELS = [
  'gemma4',
  'qwen2-audio',
  'minicpm-o',
  'granite-speech',
  'magpie-multimodal',
];

export function isAudioModel(model: string): boolean {
  return KNOWN_AUDIO_MODELS.some((k) => model.startsWith(k));
}

/** Whether a listed model can take audio; the server's own flag wins. */
export function modelSupportsAudio(model: ModelInfo): boolean {
  return model.audio ?? isAudioModel(model.name);
}

export async function checkEnvironment(
  opts: HealthOptions,
): Promise<HealthReport> {
  const items: CheckItem[] = [];
  const problems = () => items.filter((i) => i.status === 'problem').length;
  const wantDevices = opts.devices !== false;

  // ---- ffmpeg ------------------------------------------------------------
  try {
    const bin = await findFfmpeg();
    const version = await ffmpegVersion(bin);
    items.push({
      status: 'ok',
      group: 'ffmpeg',
      text: `ffmpeg ${version} (${bin.ffmpeg})`,
    });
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
    items.push({
      status: 'problem',
      group: 'ffmpeg',
      text: (e as Error).message,
    });
  }

  // ---- Ollama -----------------------------------------------------------
  const vision = new OllamaVision({
    baseUrl: opts.ollamaUrl,
    model: opts.model,
    timeoutMs: opts.timeoutMs ?? 20_000,
    temperature: 0.2,
    numPredict: 60,
    authorization: opts.authorization,
  });
  // Every line below names the server the user pointed at, and a URL may carry
  // credentials, so it is always the redacted form that reaches the report.
  const endpoint = redactEndpoint(opts.ollamaUrl) || opts.ollamaUrl;
  try {
    const models = await vision.listModels();
    items.push({
      status: 'ok',
      group: 'ollama',
      text: `Ollama reachable at ${endpoint}`,
    });
    const pulled = new Set(models.map((m) => m.name));
    const selected = models.find((m) => m.name === opts.model);
    if (pulled.has(opts.model)) {
      items.push(
        selected && modelSupportsVision(selected)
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
      const wanted = opts.language ?? 'en';
      const support = modelLanguageSupport(opts.model);
      items.push(
        support.languages.includes(wanted)
          ? {
              status: support.known ? 'ok' : 'warn',
              group: 'ollama',
              text: support.known
                ? `${opts.model} answers in ${wanted}`
                : `${opts.model} is an unknown model family — answering in ${wanted} is untested`,
              ...(!support.known
                ? {
                    hint: 'try qwen3-vl or minicpm-v, which are known to answer in several languages',
                  }
                : {}),
            }
          : {
              status: 'warn',
              group: 'ollama',
              text: `${opts.model} is known to answer in ${support.languages.join(', ')}, not ${wanted}`,
              hint: `--language ${support.languages[0]}  or  --model <a multilingual vision model>`,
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
      const candidates = models
        .filter((m) => modelSupportsVision(m))
        .map((m) => m.name);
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
    // A conversation reads speech from a model of its own: the vision model cannot
    // take audio and is measured not to translate usefully, so this is a second
    // setting and a second thing to get wrong. Only checked when a host uses it.
    if (opts.speechModel) {
      const listeners = models
        .filter((m) => modelSupportsAudio(m))
        .map((m) => m.name);
      const speech = models.find((m) => m.name === opts.speechModel);
      if (!speech) {
        items.push({
          status: 'problem',
          group: 'conversation',
          text: `speech model ${opts.speechModel} is not pulled`,
          hint: listeners.length
            ? `ollama pull ${opts.speechModel}  or  --speech-model ${listeners[0]}`
            : `ollama pull ${opts.speechModel}`,
        });
      } else if (modelSupportsAudio(speech)) {
        items.push({
          status: 'ok',
          group: 'conversation',
          text: `speech model ${opts.speechModel} can take audio`,
        });
      } else {
        items.push({
          status: 'problem',
          group: 'conversation',
          text: `speech model ${opts.speechModel} cannot take audio`,
          hint: listeners.length
            ? `--speech-model ${listeners[0]}`
            : `ollama pull a model that listens, e.g. ${PREFERRED_SPEECH_MODEL}`,
        });
      }
      items.push(
        listeners.length
          ? {
              status: 'ok',
              group: 'conversation',
              text: `models on this server that can take audio: ${listeners.join(', ')}`,
            }
          : {
              status: 'warn',
              group: 'conversation',
              text: 'no model on this server can take audio',
              hint: `ollama pull ${PREFERRED_SPEECH_MODEL}  (a spoken conversation needs a model that listens)`,
            },
      );
    }
  } catch (e) {
    items.push({
      status: 'problem',
      group: 'ollama',
      text: `Ollama not reachable at ${endpoint}: ${explainError(e)}`,
      hint: 'start it with: ollama serve',
    });
  }

  // ---- Speech -----------------------------------------------------------
  const language = opts.language ?? 'en';
  const engine = detectSpeechEngine();
  items.push(
    engine
      ? {
          status: 'ok',
          group: 'speech',
          text: `text-to-speech: ${engine.id} (${engine.voices.length} voices; default "${engine.voices[0]?.name ?? 'system'}")`,
        }
      : {
          status: 'problem',
          group: 'speech',
          text: 'no text-to-speech engine found — speech will be silent',
        },
  );
  if (engine) {
    const spoken = selectableLanguages(engine.voices);
    const voice = voiceNameForLanguage(engine.voices, language);
    items.push(
      voice
        ? {
            status: 'ok',
            group: 'speech',
            text: `${languageInfo(language).name} voice: ${voice}`,
          }
        : {
            status: 'warn',
            group: 'speech',
            text: `no installed voice speaks ${languageInfo(language).name}; the system default reads it`,
            hint: spoken.length
              ? `voices here cover ${spoken.join(', ')} — see docs/SPEECH-LANGUAGES.md to add ${language}`
              : 'install a voice pack — see docs/SPEECH-LANGUAGES.md',
          },
    );
  }

  // ---- Arabic voweller --------------------------------------------------
  // Reading the status must never import ONNX Runtime or start a 22 MB model
  // download: it is a lookup, not a load.
  if ((opts.tashkeelEngine ?? TASHKEEL_ENGINE) === 'ichkil') {
    const voweller = localTashkeelStatus();
    if (!voweller.installed) {
      items.push({
        status: 'warn',
        group: 'tashkeel',
        text: 'local Arabic voweller not installed — marks come from a text model',
        hint: 'pnpm --filter @web3web4/privatic-core add ichkil  (or --tashkeel-engine llm)',
      });
    } else if (voweller.ready) {
      items.push({
        status: 'ok',
        group: 'tashkeel',
        text: 'local Arabic voweller ready',
      });
    } else if (voweller.loading) {
      items.push({
        status: 'ok',
        group: 'tashkeel',
        text: 'local Arabic voweller loading',
      });
    } else if (voweller.failed) {
      items.push({
        status: 'warn',
        group: 'tashkeel',
        text: `local Arabic voweller could not load: ${voweller.detail}`,
        hint: 'marks come from a text model until it loads — docs/SPEECH-LANGUAGES.md',
      });
    } else {
      items.push({
        status: 'ok',
        group: 'tashkeel',
        text: 'local Arabic voweller installed, loaded on the first Arabic run',
      });
    }
  }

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
