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
 * Two engines do it, and the host picks which is tried first:
 *
 * - the local vowelling model (`ichkil`), which labels characters on the CPU in
 *   milliseconds and cannot reword a sentence because it has no vocabulary —
 *   see `ichkilTashkeel.ts`;
 * - a text model through Ollama, which is available wherever a model is
 *   installed, and can rewrite what it was shown.
 *
 * The text model's measured failures are digit corruption (`3` coming back as
 * `٣٠`), a consonant swapped inside a word, one word replaced by another — so an
 * answer is kept word by word only where it is the same word, and every other
 * word keeps what the vision model wrote. Both engines are held to the same
 * rules, in `tashkeelGuards.ts`, so a bad answer from either one loses the
 * marks and not the sentence.
 */

import { createLogger } from '../logger.js';
import type { TashkeelEngine } from '../types.js';
import type { StepMeter } from '../timing.js';
import { vowelLocally } from './ichkilTashkeel.js';
import type { OllamaTextClient } from './ollama.js';
import { writeArabic } from './prompts.js';
import { isFaithful, needsTashkeel, vowelWords } from './tashkeelGuards.js';

/**
 * Text model the mark pass asks, when the host does not name another. Of the
 * models measured for this pass it gets the fewest marks wrong, and it is the
 * one a conversation already downloads (`docs/VERIFICATION.md`, section 14).
 */
export const TASHKEEL_MODEL = 'gemma4:e4b';

/**
 * Which engine adds the marks unless the host names another. The local model
 * wins on both axes that matter here — milliseconds instead of seconds, and no
 * ability to reword — and falls back to the text model on a machine that has
 * not installed it.
 */
export const TASHKEEL_ENGINE: TashkeelEngine = 'ichkil';

/** Every engine a host may choose, in the order a picker should list them. */
export const TASHKEEL_ENGINES: readonly TashkeelEngine[] = ['ichkil', 'llm'];

/** Boundary check for a value read from a flag, an env var, or a request body. */
export function isTashkeelEngine(value: unknown): value is TashkeelEngine {
  return (
    typeof value === 'string' &&
    (TASHKEEL_ENGINES as readonly string[]).includes(value)
  );
}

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

/** Vowel with a text model; `null` when it is missing, slow, or rewrites. */
async function vowelWithModel(
  text: string,
  textModel: OllamaTextClient,
  model: string,
  timeoutMs: number,
): Promise<string | null> {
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
    return null;
  }
  // An opener in the answer ("تفضل:") would survive as a plain word and be
  // spoken, so only an answer that repeats the caption's own words can pass.
  const voweled = answer.replace(/[\r\n]+/gu, ' ').trim();
  if (!voweled || !isFaithful(text, voweled)) {
    log.debug('text model changed the sentence; kept the original');
    return null;
  }
  return writeArabic(vowelWords(text, voweled).join(' '));
}

/**
 * Add tashkeel to an Arabic caption.
 *
 * `engine` chooses which engine is tried first and the other one is the
 * fallback, so a machine without the local voweller still gets marks. The
 * caption comes back unchanged when both fail or both are refused: an analysis
 * must never fail or wait because this improvement did not work.
 */
export async function addTashkeel(
  caption: string,
  textModel: OllamaTextClient,
  model: string,
  timeoutMs: number = TASHKEEL_TIMEOUT_MS,
  engine: TashkeelEngine = TASHKEEL_ENGINE,
  meter?: StepMeter,
): Promise<string> {
  const text = caption.trim();
  if (!text || !needsTashkeel(text)) return caption;
  const client = meter ? meter.client(textModel) : textModel;
  const withModel = {
    name: model,
    run: () => vowelWithModel(text, client, model, timeoutMs),
  };
  const withLocal = { name: 'ichkil', run: () => vowelLocally(text) };
  const attempts =
    engine === 'ichkil' ? [withLocal, withModel] : [withModel, withLocal];
  for (const attempt of attempts) {
    const voweled = await attempt.run();
    if (voweled) {
      meter?.asked(attempt.name);
      return voweled;
    }
  }
  meter?.asked();
  return caption;
}

export {
  isFaithful,
  markCount,
  needsTashkeel,
  vowelWords,
  wordNeedsTashkeel,
} from './tashkeelGuards.js';
