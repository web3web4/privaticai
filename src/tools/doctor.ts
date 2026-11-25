/**
 * `--doctor`: print a self-check of everything the app needs, so a fresh
 * machine (or the user's Windows/Linux box) can be diagnosed in one command.
 */
import { createLogger } from '../logger.js';
import type { Config } from '../config.js';
import { ffmpegVersion, findFfmpeg, listVideoDevices, platformCaptureFormat } from '../sources/ffmpeg.js';
import { isReasoningModel, OllamaVision, PREFERRED_MODEL } from '../vision/ollama.js';
import { detectSpeechEngine } from '../audio/speech.js';
import { explainError } from '../errors.js';
import { colorsEnabled, paint } from '../terminal.js';

const log = createLogger('doctor');

const ok = (s: string) => `  ${paint('green', '\u2713')} ${s}`;
const bad = (s: string) => `  ${paint('red', '\u2717')} ${s}`;
const warn = (s: string) => `  ${paint('yellow', '!')} ${s}`;

/** Vision-capable model names we know work, used to recommend one. */
const KNOWN_VISION = ['qwen3-vl', 'llava', 'llama3.2-vision', 'minicpm-v', 'moondream', 'granite3.2-vision', 'gemma3:4', 'gemma3:12', 'gemma3:27', 'qwen2.5-vl', 'pixtral'];

export async function runDoctor(cfg: Config): Promise<number> {
  const lines: string[] = ['', `${paint('bold', 'blind-cam doctor')}  (${process.platform} ${process.arch}, node ${process.version})`, ''];
  let problems = 0;

  // ffmpeg
  try {
    const bin = await findFfmpeg();
    const v = await ffmpegVersion(bin);
    lines.push(ok(`ffmpeg ${v}  ${bin.ffmpeg}`));
    lines.push(ok(`capture format for this OS: ${platformCaptureFormat()}`));
    const devices = await listVideoDevices(bin);
    if (devices.length) {
      lines.push(ok(`capture devices: ${devices.map((d) => `[${d.index}] ${d.name}`).join(', ')}`));
    } else {
      lines.push(warn('no capture devices listed (grant camera permission, or pass --device <url>)'));
    }
  } catch (e) {
    problems++;
    lines.push(bad((e as Error).message));
  }

  // Ollama
  const vision = new OllamaVision({
    baseUrl: cfg.ollamaUrl,
    model: cfg.model,
    timeoutMs: cfg.llmTimeoutMs,
    temperature: 0.2,
    numPredict: 60,
    thinkingBudget: cfg.thinkingBudget,
    thinkingReserve: cfg.thinkingReserve,
  });
  try {
    const models = await vision.listModels();
    lines.push(ok(`Ollama reachable at ${cfg.ollamaUrl}`));
    const pulled = new Set(models);
    if (pulled.has(cfg.model)) {
      const visionish = KNOWN_VISION.some((k) => cfg.model.startsWith(k));
      lines.push(
        visionish
          ? ok(`model ${cfg.model} is present and supports images`)
          : warn(`model ${cfg.model} is present — make sure it is a VISION model (image-capable)`),
      );
      if (isReasoningModel(cfg.model) && cfg.model !== PREFERRED_MODEL && pulled.has(PREFERRED_MODEL)) {
        lines.push(
          warn(
            `${cfg.model} thinks before answering (slow, and can run out of output tokens).`,
          ),
        );
        lines.push(
          warn(
            `${PREFERRED_MODEL} is on this server and answers ~10x faster — --model ${PREFERRED_MODEL} (output headroom is tuned automatically)`,
          ),
        );
      }
    } else {
      problems++;
      lines.push(bad(`model ${cfg.model} is not pulled.   Run: ollama pull ${cfg.model}`));
      const candidates = models.filter((m) => KNOWN_VISION.some((k) => m.startsWith(k)));
      lines.push(
        candidates.length
          ? warn(`vision models already here: ${candidates.join(', ')}  →  --model <name>`)
          : warn(`no vision models on this server.   ollama pull ${PREFERRED_MODEL}  (~1.9 GB)`),
      );
      lines.push(warn(`recommended (non-thinking, fastest):  ollama pull ${PREFERRED_MODEL}`));
    }
  } catch (e) {
    problems++;
    lines.push(bad(`Ollama not reachable at ${cfg.ollamaUrl}: ${explainError(e)}`));
    lines.push(warn('start it with:  ollama serve'));
  }

  // Speech
  const engine = detectSpeechEngine();
  if (engine) {
    lines.push(ok(`text-to-speech: ${engine.id} (${engine.voices.length} voices; default "${engine.voices[0] ?? 'system'}")`));
  } else {
    problems++;
    lines.push(bad('no text-to-speech engine found — speech will be silent'));
  }

  lines.push('');
  lines.push(problems === 0 ? `  ${paint('green', 'All checks passed.')}  Run: npm start` : `  ${problems} problem(s). See hints above.`);
  lines.push('');
  // paint() already returns plain text when colour is off, so the piped output
  // needs no stripping; route it through the logger so it interleaves sanely.
  const text = lines.join('\n');
  if (colorsEnabled()) process.stdout.write(`${text}\n`);
  else log.info(text);
  return problems === 0 ? 0 : 1;
}
