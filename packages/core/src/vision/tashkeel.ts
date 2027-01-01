/**
 * The Arabic text pass.
 *
 * A vision model is asked to be brief, and a brief Arabic answer arrives
 * without vowel marks: measured on the live request shape, the vision models
 * emit about one mark per hundred letters in every mode, whatever the rule
 * says. A voice reading that text guesses, and an unvoiced hamza or ta marbuta
 * is heard as the wrong word.
 *
 * Vowelising a finished sentence is a language task rather than a vision one.
 * The host picks which engines take part:
 *
 * - `ichkil`, a small character labeler on the CPU, in milliseconds
 *   (`ichkilTashkeel.ts`);
 * - `catt` and `kuwain`, local Python processes (`tashkeelSidecar.ts`);
 * - `llm`, a text model through Ollama, which is available wherever a model is
 *   installed, and can rewrite what it was shown.
 *
 * The text model's measured failures are digit corruption (`3` coming back as
 * `٣٠`), a consonant swapped inside a word, one word replaced by another, so
 * an answer is kept word by word only where it is the same word. Every engine is
 * held to the same rules, in `tashkeelGuards.ts`, so a bad answer loses the
 * marks and not the sentence.
 */

import { createLogger } from '../logger.js';
import type { TashkeelSelection } from '../types.js';
import type { StepMeter } from '../timing.js';
import type { OllamaTextClient } from './ollama.js';
import { consensusVowelled } from './tashkeelConsensus.js';
import { localVoweller, type LocalVowellerResult } from './tashkeelEngines.js';
import { acceptVowelled, markCount, needsTashkeel } from './tashkeelGuards.js';

/**
 * Text model the mark pass asks, when the host does not name another. Of the
 * models measured for this pass it gets the fewest marks wrong, and it is the
 * one a conversation already downloads (`docs/VERIFICATION.md`, section 14).
 */
export const TASHKEEL_MODEL = 'gemma4:e4b';

/**
 * The default uses only Ichkil; no unselected engine is called as a fallback.
 */
export const TASHKEEL_SELECTION: TashkeelSelection = {
  engines: ['ichkil'],
  preferred: 'ichkil',
};

/**
 * Ceiling on the text-model pass. It must cover a cold model: Ollama unloads a
 * model after its keep-alive, and `gemma4:e4b` takes about 3 s to load again,
 * before it starts on the sentence. A shorter ceiling does not fail loudly — it
 * aborts, and the caption is spoken as it came. A slow or absent text model must
 * not delay a caption either, which is why the pass is never on the hazard path.
 */
export const TASHKEEL_TIMEOUT_MS = 8_000;

const PASS_SYSTEM = [
  'You add Arabic vowel marks (tashkeel) to Arabic text so that a voice can read it aloud correctly.',
  'Rules:',
  '- Write every word of the input again, with complete tashkeel: fatha, damma, kasra, tanwin, shadda, sukun.',
  '- The input may already carry some marks. Keep every mark that is there and add the ones that are missing.',
  '- Put a mark on every letter. Put a sukun on a letter that takes no vowel.',
  '- Put a shadda on every letter that is doubled.',
  '- Never change, drop, add, translate or reorder a word. Never change a digit or a number.',
  '- Keep every letter and every digit exactly as it appears in the input.',
  '- Output only the text. No preface, no explanation, no quotes, no brackets.',
].join('\n');

const log = createLogger('tashkeel');

async function vowelWithModel(
  text: string,
  textModel: OllamaTextClient,
  model: string,
  timeoutMs: number,
): Promise<LocalVowellerResult> {
  let answer: string;
  try {
    answer = await textModel.textPass({
      system: PASS_SYSTEM,
      prompt: text,
      model,
      timeoutMs,
    });
  } catch (err) {
    log.debug(
      `text model skipped: ${err instanceof Error ? err.message : String(err)}`,
    );
    return {
      outcome:
        err instanceof Error &&
        (err.name === 'TimeoutError' ||
          err.message === 'Text pass aborted: out of time')
          ? 'timed-out'
          : 'request-failed',
    };
  }
  // An opener in the answer ("تفضل:") would survive as a plain word and be
  // spoken, so only an answer that repeats the caption's own words can pass.
  const voweled = acceptVowelled(text, answer);
  if (!voweled) log.debug('text model changed the sentence; kept the original');
  return voweled && markCount(voweled) > markCount(text)
    ? { outcome: 'contributed', text: voweled }
    : { outcome: 'rejected' };
}

export async function addTashkeel(
  caption: string,
  textModel: OllamaTextClient,
  model: string,
  timeoutMs: number = TASHKEEL_TIMEOUT_MS,
  selection: TashkeelSelection = TASHKEEL_SELECTION,
  meter?: StepMeter,
): Promise<string> {
  const text = caption.trim();
  if (!text || !needsTashkeel(text)) return caption;
  const client = meter ? meter.client(textModel) : textModel;

  const asked = await Promise.all(
    selection.engines.map(async (name) => ({
      name,
      result:
        name === 'llm'
          ? await vowelWithModel(text, client, model, timeoutMs)
          : await localVoweller(name).vowel(text),
    })),
  );
  meter?.vowellers(
    asked.map(({ name, result }) => ({
      engine: name,
      outcome: result.outcome,
    })),
  );
  const answered = asked.flatMap(({ name, result }) =>
    result.outcome === 'contributed' ? [{ name, answer: result.text }] : [],
  );
  meter?.asked(
    answered.map(({ name }) => (name === 'llm' ? model : name)).join('+'),
  );
  const preferred = answered.find(({ name }) => name === selection.preferred);
  const { text: merged } = consensusVowelled(
    caption,
    answered.map(({ answer }) => answer),
    preferred?.answer,
  );
  return merged ?? caption;
}

export {
  isFaithful,
  markCount,
  needsTashkeel,
  vowelWords,
  wordNeedsTashkeel,
} from './tashkeelGuards.js';
