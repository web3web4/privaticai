/**
 * The stopwatch of one pipeline step.
 *
 * A step is listed only when something was asked, so a step that turned out to
 * have no work leaves no entry. The text client it hands out does the asking and
 * the reporting, so no pass has to know it is being timed.
 */
import type { PipelineStep, StepTiming, VowellerAttempt } from './types.js';
import type { OllamaTextClient } from './vision/ollama.js';

export interface StepMeter {
  /** Lists the step, under the name of the model or engine asked. */
  asked(model?: string): void;
  /** Time the model server spent loading a model during the step. */
  loaded(ms: number): void;
  vowellers(attempts: VowellerAttempt[]): void;
  /** `inner`, with every call through it counted as part of this step. */
  client(inner: OllamaTextClient): OllamaTextClient;
  /** Appends the entry, if the step asked anything. */
  into(steps: StepTiming[]): void;
}

/** `step` is `null` for work that is not listed, whatever it asks. */
export function stepMeter(step: PipelineStep | null): StepMeter {
  const started = performance.now();
  let listed = false;
  let model: string | undefined;
  let loadMs = 0;
  let attempts: VowellerAttempt[] | undefined;
  const meter: StepMeter = {
    asked(name) {
      listed = true;
      model = name;
    },
    loaded(ms) {
      loadMs += ms;
    },
    vowellers(value) {
      listed = true;
      attempts = value;
    },
    client: (inner) => ({
      textPass(opts) {
        meter.asked(opts.model);
        return inner.textPass({ ...opts, onLoad: meter.loaded });
      },
    }),
    into(steps) {
      if (!step || !listed) return;
      steps.push({
        step,
        ms: Math.round(performance.now() - started),
        ...(loadMs >= 1 ? { loadMs: Math.round(loadMs) } : {}),
        ...(model ? { model } : {}),
        ...(attempts ? { vowellers: attempts } : {}),
      });
    },
  };
  return meter;
}
