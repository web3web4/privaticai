/**
 * Ollama client for vision-language models.
 *
 * Only depends on global fetch + Buffer, so the exact same file runs on
 * Windows, macOS and Linux, and inside React Native (Hermes) with a fetch polyfill.
 */
import { addLogSecret, createLogger } from '../logger.js';
import { explainError } from '../errors.js';
import {
  authHeaders,
  httpError,
  isUnreachable,
  redactEndpoint,
  unreachable,
} from '../llm/endpoint.js';
import type { LoadedModel, ModelInfo } from '../types.js';

const log = createLogger('ollama');

/** One entry of Ollama's `/api/tags` response. Older servers omit `capabilities`. */
interface OllamaModelEntry {
  name: string;
  size?: unknown;
  capabilities?: unknown;
}

/** One entry of Ollama's `/api/ps` response. */
interface OllamaRunningEntry {
  name: string;
  size?: unknown;
  context_length?: unknown;
}

/**
 * Whether a server-reported model takes `wanted`, or `null` when the server
 * reported no capability list at all — no list is not a claim that it cannot.
 */
function capability(
  model: OllamaModelEntry,
  wanted: 'vision' | 'audio' | 'completion',
): boolean | null {
  return Array.isArray(model.capabilities)
    ? model.capabilities.includes(wanted)
    : null;
}

export interface OllamaConfig {
  baseUrl: string;
  model: string;
  timeoutMs: number;
  /** Sampling temperature; keep low for factual assistive descriptions. */
  temperature: number;
  /** Cap on the *answer* length, so speech stays short. */
  numPredict: number;
  /**
   * Extra output tokens reserved for chain-of-thought. `num_predict` counts
   * thinking tokens too, so a small cap silently swallows the whole answer
   * (Ollama then reports done_reason "length" with an empty response).
   * Default: 320.
   */
  thinkingReserve?: number;
  /**
   * Requested cap on reasoning tokens (Ollama `thinking_budget`). 0 asks for
   * the shortest possible thinking, which is what a live feed wants. Some
   * models/templates treat it as a hint rather than a hard limit.
   */
  thinkingBudget?: number;
  /** How long Ollama keeps the model loaded between calls (e.g. "5m"). */
  keepAlive?: string;
  /**
   * Credential for the server, for a deployment that sits behind a proxy with a
   * token: the secret alone (`abc123`) or a complete header value
   * (`Bearer abc123`) — see `authHeaders`. The core never invents one and never
   * logs it: it is the user's credential, not configuration.
   */
  authorization?: string;
}

/**
 * Output tokens a reasoning model may spend on thinking before the answer.
 * Measured on qwen3-vl:4b: thinking runs 600–2200 characters, so anything
 * below ~512 overruns often enough to be noticed.
 */
const THINKING_RESERVE = 512;

/** Smallest output cap of a text-only pass. */
const TEXT_PASS_MIN_PREDICT = 400;

/**
 * Output tokens allowed per input character. A translation into vowelled Arabic
 * costs about one token a character; the rest is headroom, because the cap only
 * has to stop a model that repeats itself.
 */
const TEXT_PASS_TOKENS_PER_CHAR = 2;

/**
 * The model reached its output cap. What came back is the start of an answer,
 * which reads as a whole one, so it is thrown rather than returned.
 */
export class TruncatedAnswerError extends Error {}

/**
 * Model this POC recommends: an instruct (non-reasoning) variant, which answers
 * straight away instead of spending seconds and tokens on chain-of-thought —
 * better latency for a live feed. Reasoning variants also work.
 *
 * Measured on an M4 Pro with a warm model (best of 3, same photo + prompt):
 *   qwen3-vl:2b-instruct   267-343ms  0 thinking tokens  1.9 GB
 *   qwen3-vl:4b-instruct   335-19532ms 0 thinking tokens 3.3 GB
 *   moondream               84-207ms   0 thinking tokens 1.7 GB (garbled output)
 *   qwen3-vl:4b (thinking) 4000-13000ms 620-2624 thinking chars
 * The 2b instruct variant is the best latency/quality/size trade-off, which
 * also matters for the planned mobile port.
 */
export const PREFERRED_MODEL = 'qwen3-vl:2b-instruct';

/**
 * The one-shot text request, apart from the client that normally serves it.
 *
 * Three passes ask a language model to work on a finished sentence — the Arabic
 * vowel marks, and both halves of a translation — and none of them is a vision
 * task, so none of them should depend on the vision client by name.
 * {@link OllamaVision} satisfies this, and a host may hand one anything else that
 * answers once and returns only the answer.
 */
export interface OllamaTextClient {
  textPass(opts: {
    system: string;
    prompt: string;
    model: string;
    timeoutMs: number;
    numPredict?: number;
    /** Told how long the model took to load, when the server says. */
    onLoad?: (ms: number) => void;
  }): Promise<string>;
}

/** Raised when a reasoning model spends the whole output budget on chain-of-thought. */
export class ReasoningOverflowError extends Error {}

/**
 * Thrown when the request was cut short by our own deadline. `describe`
 * rewrites the message with the real elapsed time, since the value that
 * matters to the user is how long the whole call took, not the per-attempt
 * slice a late retry was given.
 */
class VisionTimeoutError extends Error {}

/** Raw shape of a non-streaming /api/generate response. */
interface GenerateResponse {
  response?: string;
  thinking?: string;
  done_reason?: string;
  /** Nanoseconds. */
  load_duration?: number;
}

function reportLoad(
  data: GenerateResponse,
  onLoad: ((ms: number) => void) | undefined,
): void {
  if (data?.load_duration) onLoad?.(data.load_duration / 1_000_000);
}

export class OllamaVision implements OllamaTextClient {
  /** Only log the chain-of-thought notice once, not on every frame. */
  private thinkCount = 0;

  constructor(private cfg: OllamaConfig) {
    // The token is typed by a person and hosts print what the caller typed, so
    // the client that holds it registers it: no host can forget to.
    if (cfg.authorization) addLogSecret(cfg.authorization);
  }

  get model() {
    return this.cfg.model;
  }

  /** Host and port of the server in use, safe to show or log. */
  get endpoint(): string {
    return redactEndpoint(this.cfg.baseUrl);
  }

  /**
   * Point this client at another server without rebuilding it. A host that lets
   * someone choose their own endpoint at runtime must not leave the previous
   * token in memory, so the whole config is replaced, not merged.
   */
  update(cfg: OllamaConfig): void {
    if (cfg.authorization) addLogSecret(cfg.authorization);
    this.cfg = cfg;
  }

  private authHeaders(): Record<string, string> {
    return authHeaders(this.cfg.authorization);
  }

  /**
   * Confirm the Ollama server is reachable *and healthy*: /api/tags must
   * answer with 2xx. A 500 means the process is up but broken, which is not
   * something the caller can use, so it counts as a failed ping like a
   * refused connection does. `listModels` still gives the exact reason.
   */
  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.cfg.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(4000),
        headers: this.authHeaders(),
      });
      if (!res.ok) {
        log.warn(`ping failed: Ollama ${res.status}`);
        return false;
      }
      return true;
    } catch (e) {
      log.warn('ping failed:', explainError(e));
      return false;
    }
  }

  /**
   * Models currently pulled on the server, each with what it can take. `vision`
   * and `audio` are `null` when the server reports no capabilities for a model,
   * so a caller can fall back to a name table instead of assuming the model is
   * text-only.
   */
  async listModels(): Promise<ModelInfo[]> {
    const res = await fetch(`${this.cfg.baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(6000),
      headers: this.authHeaders(),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}`);
    const data = (await res.json()) as { models?: OllamaModelEntry[] };
    return (data.models ?? [])
      .filter((m) => typeof m.name === 'string' && m.name !== '')
      .map((m) => ({
        name: m.name,
        vision: capability(m, 'vision'),
        audio: capability(m, 'audio'),
        text: capability(m, 'completion'),
        sizeBytes: typeof m.size === 'number' ? m.size : null,
      }));
  }

  /** The models Ollama holds in memory now, with what each one takes. */
  async listLoadedModels(): Promise<LoadedModel[]> {
    const res = await fetch(`${this.cfg.baseUrl}/api/ps`, {
      signal: AbortSignal.timeout(6000),
      headers: this.authHeaders(),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}`);
    const data = (await res.json()) as { models?: OllamaRunningEntry[] };
    return (data.models ?? [])
      .filter((m) => typeof m.name === 'string' && m.name !== '')
      .map((m) => ({
        name: m.name,
        bytes: typeof m.size === 'number' ? m.size : null,
        contextLength:
          typeof m.context_length === 'number' ? m.context_length : null,
      }));
  }

  /**
   * One-turn vision request: system prompt + image + text prompt.
   *
   * `thinking_budget` is only a hint — some models keep reasoning anyway. When
   * that eats the whole output budget we get a thinking-only reply, so retry
   * once with double headroom, but only while the overall timeout allows it:
   * a late answer is worse than a skipped frame on a live feed.
   */
  async describe(opts: {
    system: string;
    prompt: string;
    jpeg: Buffer;
    maxTokens?: number;
    onLoad?: (ms: number) => void;
  }): Promise<{ text: string; latencyMs: number }> {
    const t0 = Date.now();
    const deadline = t0 + this.cfg.timeoutMs;
    // Seconds the abort happened after, for the timeout message. `generate`
    // reports the configured limit, which is wrong for a late retry.
    const timedOut = (): string => {
      const elapsed = (Date.now() - t0) / 1000;
      return `Ollama timed out after ${elapsed < 1 ? elapsed.toFixed(1) : Math.round(elapsed)}s`;
    };
    const numPredict = opts.maxTokens ?? this.cfg.numPredict;
    let reserve = this.cfg.thinkingReserve ?? THINKING_RESERVE;
    for (let attempt = 0; ; attempt++) {
      try {
        const text = await this.generate(
          opts.system,
          opts.prompt,
          opts.jpeg,
          numPredict,
          reserve,
          deadline,
          opts.onLoad,
        );
        return { text, latencyMs: Date.now() - t0 };
      } catch (e) {
        if (e instanceof VisionTimeoutError) throw new Error(timedOut());
        const timeLeft = this.cfg.timeoutMs - (Date.now() - t0);
        if (!(e instanceof ReasoningOverflowError)) throw e;
        if (reserve === 0) {
          // --thinking-reserve 0 tells us the user expects no chain-of-thought,
          // so retrying with a bigger budget is pointless — explain instead.
          e.message += `. This model thinks before answering: raise --thinking-reserve, or use a non-thinking model such as ${PREFERRED_MODEL}`;
          throw e;
        }
        if (attempt > 0 || timeLeft < 8_000) {
          e.message += `. Raise --thinking-reserve, or use a non-thinking model such as ${PREFERRED_MODEL}`;
          throw e;
        }
        const previous = numPredict + reserve;
        reserve *= 2;
        log.warn(
          `model spent all ${previous} output tokens thinking; retrying with ${numPredict + reserve}`,
        );
      }
    }
  }

  /**
   * One-turn text-only request, for the passes that work on a finished answer
   * instead of on the image. It may name another model: the vision model is
   * chosen for speed on frames, which is not what a language task wants.
   *
   * Failures are the caller's to handle. A text pass is always an improvement
   * attempt, so a missing model or a slow server must not look like an outage.
   */
  async textPass(opts: {
    system: string;
    prompt: string;
    model: string;
    timeoutMs: number;
    /**
     * Cap on the answer. Default: grows with the prompt, and reaching it throws
     * {@link TruncatedAnswerError}. A caller that names a cap gets what fitted.
     */
    numPredict?: number;
    onLoad?: (ms: number) => void;
  }): Promise<string> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(0, opts.timeoutMs));
    try {
      const res = await fetch(`${this.cfg.baseUrl}/api/generate`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json', ...this.authHeaders() },
        body: JSON.stringify({
          model: opts.model,
          system: opts.system,
          prompt: opts.prompt,
          stream: false,
          think: false,
          keep_alive: this.cfg.keepAlive ?? '3m',
          options: {
            temperature: 0,
            num_predict:
              opts.numPredict ??
              Math.max(
                TEXT_PASS_MIN_PREDICT,
                opts.prompt.length * TEXT_PASS_TOKENS_PER_CHAR,
              ),
            thinking_budget: 0,
          },
        }),
      });
      if (!res.ok) throw await httpError(res);
      const data = (await res.json()) as GenerateResponse;
      reportLoad(data, opts.onLoad);
      if (opts.numPredict === undefined && data?.done_reason === 'length')
        throw new TruncatedAnswerError('the answer was cut off before its end');
      // Never return chain-of-thought, same rule as the vision path.
      return (data?.response ?? '').trim();
    } catch (e) {
      if ((e as Error).name === 'AbortError')
        throw new Error('Text pass aborted: out of time');
      if (isUnreachable(e)) throw unreachable(this.endpoint, e);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * We use /api/generate rather than /api/chat: reasoning models such as
   * qwen3-vl separate chain-of-thought from the answer, and on the generate
   * endpoint the answer lands in `response` while the reasoning lands in
   * `thinking`. `/api/generate` still rejects text-only models with the same
   * "Multimodal data provided" 400, so unsupported-model detection keeps working.
   */
  private async generate(
    system: string,
    prompt: string,
    jpeg: Buffer,
    numPredict: number,
    reserve: number,
    deadlineAt: number,
    onLoad?: (ms: number) => void,
  ): Promise<string> {
    const budget = this.cfg.thinkingBudget ?? 0;
    const ctrl = new AbortController();
    // A retry only gets the time left in the overall deadline — and a deadline
    // that has already passed aborts at once, so a slow first attempt can never
    // push the total past `timeoutMs`.
    const timeLeft = deadlineAt - Date.now();
    const timer = setTimeout(() => ctrl.abort(), Math.max(0, timeLeft));
    if (timeLeft <= 0) ctrl.abort();
    try {
      const res = await fetch(`${this.cfg.baseUrl}/api/generate`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json', ...this.authHeaders() },
        body: JSON.stringify({
          model: this.cfg.model,
          system,
          prompt,
          images: [jpeg.toString('base64')],
          stream: false,
          think: false,
          keep_alive: this.cfg.keepAlive ?? '3m',
          options: {
            temperature: this.cfg.temperature,
            // num_predict is a total generation cap and thinking tokens count
            // against it: reserve headroom so the answer is never truncated.
            num_predict: numPredict + reserve,
            thinking_budget: budget,
          },
        }),
      });
      if (!res.ok) throw await httpError(res);
      const data = (await res.json()) as GenerateResponse;
      reportLoad(data, onLoad);
      const answer = (data?.response ?? '').trim();
      const thought = (data?.thinking ?? '').trim();
      if (answer) {
        if (thought && this.thinkCount++ < 1) {
          log.debug(
            `model emits chain-of-thought (${thought.length} chars); kept out of the answer`,
          );
        }
        return answer;
      }
      // Never speak chain-of-thought: to a blind user a reasoning monologue is
      // indistinguishable from a wrong description of the room.
      if (thought) {
        throw new ReasoningOverflowError(
          `Model used all ${numPredict + reserve} output tokens on reasoning ` +
            `(done_reason=${data?.done_reason ?? '?'})`,
        );
      }
      throw new Error('Empty model response');
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        throw new VisionTimeoutError('Ollama request aborted: out of time');
      }
      // undici says "fetch failed"; say which server and why instead.
      if (isUnreachable(e)) throw unreachable(this.endpoint, e);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}
