/**
 * Reading speech back from an inference server.
 *
 * The camera side of this system sends a picture to `POST /api/generate`. The
 * conversation side sends a recording to `POST /v1/audio/transcriptions`, the
 * OpenAI-compatible route: the Ollama-native `/api/transcribe` answers 404 on
 * the shipped server (0.40.21, measured), and a model without audio answers
 * this one with `400 "…" does not support audio input`. The route is the same on
 * any server that runs a speech model Ollama cannot.
 *
 * Only global fetch is used, like the rest of `llm/`, so the same file runs on
 * Windows, macOS and Linux and inside React Native with a fetch polyfill.
 */
import { createLogger } from '../logger.js';
import {
  authHeaders,
  httpError,
  isUnreachable,
  redactEndpoint,
  unreachable,
} from './endpoint.js';

const log = createLogger('transcribe');

/**
 * What one audio model needs, kept apart from {@link OllamaTranscriberConfig} so a
 * conversation can be retuned without rebuilding the client.
 */
export interface OllamaTranscriberConfig {
  baseUrl: string;
  model: string;
  timeoutMs: number;
  /** Sent verbatim, so a schemeless secret is normalised to `Bearer …` first. */
  authorization?: string;
  /** What a failure message calls the server; `Ollama` when not given. */
  server?: string;
  /**
   * The languages that may be spoken, when no one of them is known. They replace
   * the hint, for a model that obeys a hint instead of reading it: told the
   * wrong language, it writes words nobody said.
   */
  candidates?: readonly string[];
}

/** Shape of a `POST /v1/audio/transcriptions` reply; OpenAI-compatible, so `text` only. */
interface TranscriptionResponse {
  text?: string;
  language?: string;
  error?: { message?: string } | string;
}

/**
 * The model a conversation listens with by default, and the one both hosts and the
 * health hints name: it is installed with one `ollama pull`, reads English, German,
 * Turkish and Arabic correctly, and answers a translation as well, so one download
 * is enough for a whole exchange. A vision model is not — `qwen3-vl` cannot take
 * audio at all.
 */
export const PREFERRED_SPEECH_MODEL = 'gemma4:e4b';

/** The reason a recording could not be read, in the shape the caller branches on. */
export type TranscribeFailure =
  'audio-unsupported' | 'timeout' | 'unreachable' | 'failed';

/** Raised by {@link OllamaTranscriber.transcribe} with {@link TranscribeFailure} in `stage`. */
export class TranscribeError extends Error {
  constructor(
    readonly stage: TranscribeFailure,
    message: string,
  ) {
    super(message);
    this.name = 'TranscribeError';
  }
}

/**
 * The instructions Ollama gives a Gemma 4 speech model, which the model sometimes
 * writes into its answer. Nobody in the room said them.
 */
const ECHOED_INSTRUCTIONS = [
  /transcribe the following speech segment (?:in [\p{L} ]+? into [\p{L} ]+? text|in its original language)\.?/giu,
  /follow these specific instructions for formatting the answer:?/giu,
  /\*?\s*only output the transcription,? with no newlines\.?/giu,
  /\*?\s*when transcribing numbers, write the digits[^*]*?instead of three\.?/giu,
];

/** `text` without the model's own instructions. */
export function stripInstructions(text: string): string {
  let out = text;
  for (const pattern of ECHOED_INSTRUCTIONS) out = out.replace(pattern, ' ');
  return out.replace(/\s+/gu, ' ').trim();
}

export class OllamaTranscriber {
  constructor(private cfg: OllamaTranscriberConfig) {}

  get model(): string {
    return this.cfg.model;
  }

  /** Host and port of the server in use, safe to show or log. */
  get endpoint(): string {
    return redactEndpoint(this.cfg.baseUrl);
  }

  /** Re-point or re-tune this client. The whole config is replaced, not merged. */
  update(cfg: OllamaTranscriberConfig): void {
    this.cfg = cfg;
  }

  /**
   * Words heard in `pcm`, or a {@link TranscribeError}.
   *
   * `hint` is the language to expect. It is a hint and not a filter: the model
   * answers in whatever it heard, and deciding the language is the caller's job,
   * because in a conversation either person may speak into the same microphone.
   *
   * An empty string is a real answer — a recording of a room says nothing — and
   * is not an error.
   */
  async transcribe(pcm: Buffer, hint?: string): Promise<string> {
    const form = new FormData();
    form.append('model', this.cfg.model);
    form.append(
      'file',
      new Blob([new Uint8Array(pcm)], { type: 'audio/wav' }),
      'turn.wav',
    );
    if (this.cfg.candidates) {
      form.append('languages', this.cfg.candidates.join(','));
    } else if (hint) form.append('language', hint);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);
    try {
      const res = await fetch(`${this.cfg.baseUrl}/v1/audio/transcriptions`, {
        method: 'POST',
        body: form,
        signal: controller.signal,
        headers: authHeaders(this.cfg.authorization),
      });
      if (!res.ok) {
        const err = await httpError(res, this.cfg.server);
        throw new TranscribeError(audioFailure(err.message), err.message);
      }
      const data = (await res
        .json()
        .catch(() => ({}))) as TranscriptionResponse;
      const text =
        typeof data.text === 'string' ? stripInstructions(data.text) : '';
      if (!text && data.error) {
        const message =
          typeof data.error === 'string'
            ? data.error
            : (data.error.message ?? '');
        throw new TranscribeError(audioFailure(message), message);
      }
      return text;
    } catch (e) {
      if (e instanceof TranscribeError) throw e;
      if ((e as Error).name === 'AbortError') {
        throw new TranscribeError(
          'timeout',
          `Speech aborted after ${this.cfg.timeoutMs / 1000}s`,
        );
      }
      if (isUnreachable(e))
        throw new TranscribeError(
          'unreachable',
          unreachable(this.endpoint, e, this.cfg.server).message,
        );
      throw new TranscribeError('failed', (e as Error).message);
    } finally {
      clearTimeout(timer);
      log.debug(`transcribed ${pcm.byteLength} bytes with ${this.cfg.model}`);
    }
  }
}

/**
 * Whether a failed transcription means the model cannot listen.
 *
 * That one is worth naming: it is a setting to change, not a fault to retry, and
 * a host that knows it can say "pick an audio model" instead of "the server is
 * down".
 */
export function audioFailure(message: string): TranscribeFailure {
  return /does not support audio|audio input|no audio|media expansion/i.test(
    message,
  )
    ? 'audio-unsupported'
    : 'failed';
}
