/**
 * Ollama client for vision-language models.
 *
 * Only depends on global fetch + Buffer, so the exact same file runs on
 * Windows, macOS and Linux, and inside React Native (Hermes) with a fetch polyfill.
 */
import { createLogger } from '../logger.js';
import { explainError } from '../errors.js';

const log = createLogger('ollama');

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
}

/**
 * Output tokens a reasoning model may spend on thinking before the answer.
 * Measured on qwen3-vl:4b: thinking runs 600–2200 characters, so anything
 * below ~512 overruns often enough to be noticed.
 */
const THINKING_RESERVE = 512;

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
 * Ollama tags whose default behaviour is to reason before answering. They
 * spend part of the output budget on chain-of-thought, so they need
 * `--thinking-reserve` headroom. The `-instruct` / `-thinking` suffixed tags
 * of the same families pin the behaviour explicitly.
 */
export const REASONING_VARIANTS = [
  'qwen3-vl:8b',
  'qwen3-vl:4b',
  'qwen3-vl:2b',
  'qwen3-vl:32b',
  'qwen3-vl:30b',
];

/** True when a model tag is known/likely to emit chain-of-thought before answering. */
export function isReasoningModel(model: string): boolean {
  return /(?:^|[-:])thinking\b/i.test(model) || REASONING_VARIANTS.includes(model);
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
}

export class OllamaVision {
  /** Only log the chain-of-thought notice once, not on every frame. */
  private thinkCount = 0;

  constructor(private cfg: OllamaConfig) {}

  get model() {
    return this.cfg.model;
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

  /** Model names currently pulled on the server. */
  async listModels(): Promise<string[]> {
    const res = await fetch(`${this.cfg.baseUrl}/api/tags`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`Ollama ${res.status}`);
    const data = (await res.json()) as { models?: { name: string }[] };
    return (data.models ?? []).map((m) => m.name);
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
        headers: { 'content-type': 'application/json' },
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
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Ollama ${res.status}: ${body.slice(0, 300)}`);
      }
      const data = (await res.json()) as GenerateResponse;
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
      if (/fetch failed/i.test((e as Error).message)) {
        throw new Error(`Ollama not reachable at ${this.cfg.baseUrl}: ${explainError(e)}`);
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}
