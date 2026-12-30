/**
 * A variety of a language, and the rewrite that makes it standard.
 *
 * "Translate what the room says into my language" and "say what the room says in
 * standard Arabic" are different jobs, and only one of them is a translation. An
 * Egyptian speaker and a Modern Standard Arabic reader share a writing system, and in
 * many sentences share the words: what changes is the grammar, the vowel pattern of
 * the colloquial forms, and the borrowed vocabulary. A model can do that rewrite, but
 * nothing in the language layer can *discover* it — `SpokenLanguage` is the language a
 * sentence is written and spoken in, and Egyptian and Standard Arabic are the same
 * value there. So a variety is its own named thing, and the room's variety is
 * declared by the presenter, never inferred.
 *
 * The rewrite gets its own rules rather than borrowing `checkTranslation`, because one
 * of those rules is wrong here: `checkTranslation` refuses an unchanged answer, since
 * in a translation it means the model gave up. In a dialect rewrite an unchanged
 * answer is often correct — a sentence read out from a document, a news bulletin, or a
 * formal register is already standard. Refusing it would drop exactly the sentences
 * that matter most in a conference. So unchanged is accepted here and reported as
 * unchanged; everything a rewrite genuinely must not do is still refused.
 */
import type { SpokenLanguage, VarietyId } from '../types.js';
import { fillLanguageNames } from './translate.js';
import { normalizeForSpeech } from '../vision/prompts.js';

/** The varieties a host may offer. Every id in `VARIETIES`. */
export type { VarietyId };

/** The name a model needs — its own vocabulary, not a code it has to infer. */
export interface Variety {
  id: VarietyId;
  /** Name in English, for a picker that is itself in English. */
  name: string;
  /** Name in its own language, which is what a person recognises. */
  nativeName: string;
  /** The language its words are written and spoken in. */
  language: SpokenLanguage;
  /**
   * What the speech model is told it will hear, when that is narrower than
   * `language`: told only "Arabic", it writes a dialect down as Standard Arabic.
   */
  speechHint?: string;
  /**
   * The variety this one is rewritten into. A standard variety names itself, which
   * is how a host knows there is nothing to rewrite.
   */
  standard: VarietyId;
  /** What the model is told to rewrite from and into. */
  promptName: string;
}

/**
 * Every variety the system knows. `en`, `de` and `tr` carry no dialect on purpose:
 * a German or Turkish accent is not a different written language, and a rewrite
 * would rewrite nothing while costing a model call.
 */
export const VARIETIES: Record<VarietyId, Variety> = {
  en: {
    id: 'en',
    name: 'English',
    nativeName: 'English',
    language: 'en',
    standard: 'en',
    promptName: 'English',
  },
  de: {
    id: 'de',
    name: 'German',
    nativeName: 'Deutsch',
    language: 'de',
    standard: 'de',
    promptName: 'German',
  },
  tr: {
    id: 'tr',
    name: 'Turkish',
    nativeName: 'Türkçe',
    language: 'tr',
    standard: 'tr',
    promptName: 'Turkish',
  },
  ar: {
    id: 'ar',
    name: 'Standard Arabic',
    nativeName: 'العربية الفصحى',
    language: 'ar',
    standard: 'ar',
    promptName: 'Modern Standard Arabic (Fus-ha)',
  },
  'ar-eg': {
    id: 'ar-eg',
    name: 'Egyptian Arabic',
    nativeName: 'المصرية',
    language: 'ar',
    speechHint: 'arz',
    standard: 'ar',
    promptName: 'Egyptian Arabic (Ammiya)',
  },
};

/** Every variety, in the order a picker shows them: standard first, then dialects. */
export const VARIETY_ORDER: readonly VarietyId[] = [
  'en',
  'de',
  'tr',
  'ar',
  'ar-eg',
];

/** Work a written sentence still needs before a translator or a voice reads it. */
export type FinishingStep = 'vowel-marks';

/** A new language has to choose here, or the build fails. */
export const FINISHING_STEP: Record<SpokenLanguage, FinishingStep | null> = {
  ar: 'vowel-marks',
  de: null,
  en: null,
  tr: null,
};

/** Is `value` one of the known variety ids? */
export function isVarietyId(value: unknown): value is VarietyId {
  return (
    typeof value === 'string' && Object.hasOwn(VARIETIES, value as VarietyId)
  );
}

/** The variety named by `id`, or `null`. Boundary input goes through this. */
export function varietyById(id: unknown): Variety | null {
  return isVarietyId(id) ? VARIETIES[id] : null;
}

/** Whether a room speaking `variety` needs a rewrite before a standard caption. */
export function needsRewrite(variety: Variety): boolean {
  return variety.standard !== variety.id;
}

/**
 * The built-in instruction for a rewrite, with the two variety names open.
 *
 * Two things a translation prompt does not have to say, and one it must not:
 * the model has to know both names — asking for "Arabic" from a model that answers
 * in the colloquial it heard is how a caption comes back unchanged for the wrong
 * reason — and it must be told that keeping the sentence identical is a valid
 * answer, otherwise a model pads a standard sentence with an explanation of itself.
 * Answering the sentence is forbidden here for the same reason it is in a
 * translation: a conference caption is what the speaker said.
 */
export const REWRITE_SYSTEM_DEFAULT = [
  'You rewrite one spoken sentence from {{from}} into {{to}}.',
  'Rules:',
  '- Keep the meaning, the names, the numbers and the order of the words.',
  '- Change only what is needed: the grammar, the dialect words and the spelling.',
  '- If the sentence is already in the target variety, output it exactly as it is.',
  '- Do not answer it, do not explain it, do not comment on it.',
  '- Output only the rewritten sentence. No preface, no quotes, no second sentence.',
].join('\n');

/**
 * The instruction for one rewrite.
 *
 * `override` replaces the built-in rules with what a person typed. The two variety
 * names are always put back — the check that follows refuses a rewrite that is not
 * written in the target variety, so a prompt that names no target produces a
 * caption that can never be shown.
 */
export function rewriteSystem(
  from: Variety,
  to: Variety,
  override?: string,
): string {
  const template = override?.trim() || REWRITE_SYSTEM_DEFAULT;
  return fillLanguageNames(template, from.promptName, to.promptName);
}

/**
 * Why a rewrite was refused, named. Kept apart from `CHECK_RULES`: those are the
 * rules a spoken translation passes, and one of them does not apply here.
 */
export const REWRITE_RULES = {
  'nothing-to-say': 'the rewrite has nothing a voice could say',
  refused: 'the model refused to rewrite it',
  'wrong-script': 'the rewrite is not written in the target variety',
  'too-much': 'the rewrite is much longer than what was said',
} as const;

/** Which rule stopped a rewrite. */
export type RewriteRule = keyof typeof REWRITE_RULES;

/** What one rewrite pass produced. */
export interface Rewrite {
  /** The sentence in the standard variety, or `null` when the rewrite was refused. */
  text: string | null;
  outcome: 'ok' | 'none' | 'language-mismatch' | 'too-much';
  /**
   * Whether the words actually changed. False is a good answer here: the sentence
   * was already standard.
   */
  changed: boolean;
  /** Which rule refused it, when one did. */
  rule?: RewriteRule;
  /** The model's answer as it arrived, for the record. */
  raw: string;
}

/** The letters each language is written with. */
const WRITTEN_IN: Record<SpokenLanguage, 'arabic' | 'latin'> = {
  ar: 'arabic',
  en: 'latin',
  de: 'latin',
  tr: 'latin',
};

const SCRIPT: Record<'arabic' | 'latin', RegExp> = {
  arabic: /\p{Script=Arabic}/u,
  latin: /\p{Script=Latin}/u,
};

const LETTER = /\p{L}/gu;

/** A label a model puts in front of what it was asked for. */
const LABEL_PREFIX =
  /^\s*(?:rewrite|translation|übersetzung|çeviri|الترجمة|ترجمة|إعادة صياغة|صياغة)\s*[:=-]\s*/iu;

/** A model reporting that it cannot do the job, rather than doing it. */
const CANNOT =
  /(?:\b(?:cannot|can not|can'?t|unable|impossible|failed)\b|\bnot\s+able\b|kann\s+(?:[\p{L}]+\s+)?nicht|\bunmöglich\b|mümkün\s+değil|çeviremiyorum|çeviremem|لا\s+أستطيع|لا\s+يمكنني|غير\s+قادر|يستحيل|لا\s+أستطيع\s+إعادة\s+صياغته)/iu;

/** A refusal that needs no object to be one. */
const WHOLE_ANSWER =
  /^(?:i (?:do not know|don't know|cannot|ca nnot|can't)|ich weiß nicht|ich kann nicht|weiß nicht|weiss nicht|bilmiyorum|çeviremiyorum|çeviremem|لا أعرف|لا أستطيع)$/u;

/** How much longer than the input a rewrite may be — the same band as a translation. */
export const MAX_REWRITE_RATIO = 4;

/**
 * One rewrite, checked.
 *
 * `source` is what the room said, `answer` is what the model returned, and the two
 * varieties are the pair named in `rewriteSystem`. An answer that kept the sentence
 * is accepted with `changed` false; an answer that is empty, a refusal, written in
 * the wrong script, or several times the length it was given, is refused.
 */
export function checkRewrite(
  source: string,
  answer: string,
  from: Variety,
  to: Variety,
): Rewrite {
  const raw = answer;
  const text = normalizeForSpeech(
    answer.replace(LABEL_PREFIX, ''),
    to.language,
  );
  if (!text || !letters(text))
    return {
      text: null,
      outcome: 'none',
      changed: false,
      rule: 'nothing-to-say',
      raw,
    };
  if (refuses(text))
    return {
      text: null,
      outcome: 'none',
      changed: false,
      rule: 'refused',
      raw,
    };
  // The script rule the translation check cannot use: both Arabic varieties are
  // written in Arabic letters, so this is the only way to catch a model that
  // answers a rewrite by transliterating it, or by answering in Latin-script
  // English. A standard variety rewriting from the same language is a no-op pair and
  // is never checked here, because the session does not call a model for it at all.
  if (!writesTargetScript(text, to.language))
    return {
      text: null,
      outcome: 'language-mismatch',
      changed: false,
      rule: 'wrong-script',
      raw,
    };
  const wanted = letters(source).length;
  if (wanted >= 2) {
    const got = letters(text).length;
    if (got > wanted * MAX_REWRITE_RATIO)
      return {
        text: null,
        outcome: 'too-much',
        changed: false,
        rule: 'too-much',
        raw,
      };
  }
  return {
    text,
    outcome: 'ok',
    changed: folded(source) !== folded(text),
    raw,
  };
}

/** Whether the answer is written with the letters the target is written with. */
function writesTargetScript(text: string, to: SpokenLanguage): boolean {
  const wanted = SCRIPT[WRITTEN_IN[to]];
  for (const [letter] of text.matchAll(LETTER)) {
    // A single letter of another script inside a short sentence is a model writing a
    // gloss ("القاهرة (Cairo)"), which a voice reads as broken words.
    if (!wanted.test(letter)) return false;
  }
  return true;
}

function refuses(text: string): boolean {
  const words = text
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return WHOLE_ANSWER.test(words) || CANNOT.test(words);
}

function letters(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Letters, case-folded, Arabic diacritics removed.
 *
 * A rewrite of an already-standard sentence often differs only in the vowel marks a
 * model adds or drops, and in the capital a Latin voice rule puts on the first
 * letter. Folding is what lets that report as unchanged rather than as a rewrite.
 */
function folded(text: string): string {
  return letters(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}
