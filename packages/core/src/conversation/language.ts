/**
 * Which of the two languages a sentence arrived in.
 *
 * One browser holds one microphone, and either person may speak into it, so the
 * system cannot be told who is talking. The script a sentence is written in settles
 * the case outright whenever the two languages are written differently — that is
 * free, instant, and cannot be wrong. When they are written the same way (German and
 * Turkish, say), one short call asks a model, and the answer is checked against the
 * pair: a model that returns a language nobody in this conversation speaks is not
 * allowed to invent one.
 */
import type { SpokenLanguage } from '../types.js';
import { inputScript } from '../vision/prompts.js';
import type { OllamaTextClient } from '../vision/ollama.js';

/** The names the question is asked in — the model's own vocabulary. */
const NAMES: Record<SpokenLanguage, string> = {
  en: 'English',
  de: 'German',
  ar: 'Arabic',
  tr: 'Turkish',
};

/** One word, no punctuation: what a small model actually returns for this question. */
const ASK_SYSTEM = [
  'You name the language of one short sentence.',
  'Output exactly one word and nothing else.',
].join('\n');

function askQuestion(options: readonly SpokenLanguage[]): string {
  return `What language is this sentence in? Answer with exactly one of: ${options
    .map((l) => NAMES[l])
    .join(', ')}.`;
}

/**
 * Whether an answer names one of the offered languages.
 *
 * Deliberately loose about case and trailing punctuation, because a model that
 * meant Turkish and wrote "Turkish." must not cost the person their sentence.
 */
function matchLanguage(
  answer: string,
  options: readonly SpokenLanguage[],
): SpokenLanguage | null {
  const a = answer
    .trim()
    .toLowerCase()
    .replace(/[.!:;,]/gu, '');
  return options.find((l) => NAMES[l].toLowerCase() === a) ?? null;
}

/**
 * The language of `text`, chosen from `pair`.
 *
 * Returns `null` when the script belongs to neither language, or the model was
 * asked and could not answer. The caller treats that as a turn that failed rather
 * than guessing: translating into the language the person just spoke in reads their
 * own words back to them, which is worse than saying nothing happened.
 */
export async function detectLanguage(
  text: string,
  pair: readonly [SpokenLanguage, SpokenLanguage],
  textModel: OllamaTextClient,
  model: string,
  timeoutMs: number,
): Promise<SpokenLanguage | null> {
  const script = inputScript(text);
  if (script === null) return null;
  const speaksArabic = pair.includes('ar');
  if (speaksArabic) {
    // An Arabic sentence cannot be German, English or Turkish, and a sentence
    // written in Latin letters is not Arabic, whatever a model says later. The
    // letters settle it here, with no call and no way to be wrong.
    if (script === 'arabic') return 'ar';
    return pair.find((l) => l !== 'ar') ?? null;
  }
  // Two languages written the same way (German and Turkish): the script says
  // nothing, so ask once and accept only a language this conversation speaks.
  let answer: string;
  try {
    answer = await textModel.textPass({
      system: ASK_SYSTEM,
      prompt: `${askQuestion(pair)}\n\nSentence: ${text}`,
      model,
      timeoutMs,
      numPredict: 8,
    });
  } catch {
    return null;
  }
  return matchLanguage(answer, pair);
}
