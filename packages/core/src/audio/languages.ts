/**
 * Spoken-language table.
 *
 * The app can answer in `SUPPORTED_LANGUAGES` because it has a translated
 * prompt for each one. Whether it can also *speak* one depends on the machine:
 * a voice has to be installed. Nothing here can install it — macOS voices come
 * from System Settings, Windows language packs from Settings, browsers expose
 * no install API — so the hosts list what is present and
 * `docs/SPEECH-LANGUAGES.md` explains how to add the rest.
 */
import type {
  LanguageOption,
  SpeechLanguage,
  SpokenLanguage,
} from '../types.js';

export const LANGUAGE_TABLE: readonly SpeechLanguage[] = [
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    tag: 'en-US',
    rtl: false,
  },
  {
    code: 'de',
    name: 'German',
    nativeName: 'Deutsch',
    tag: 'de-DE',
    rtl: false,
  },
  {
    code: 'ar',
    name: 'Arabic',
    nativeName: 'العربية',
    tag: 'ar-SA',
    rtl: true,
  },
  {
    code: 'tr',
    name: 'Turkish',
    nativeName: 'Türkçe',
    tag: 'tr-TR',
    rtl: false,
  },
];

/** Languages this build has prompts for, in picker order. */
export const SUPPORTED_LANGUAGES: readonly SpokenLanguage[] =
  LANGUAGE_TABLE.map((l) => l.code);

const BY_CODE = new Map(LANGUAGE_TABLE.map((l) => [l.code, l]));

export function isSpokenLanguage(value: unknown): value is SpokenLanguage {
  return typeof value === 'string' && BY_CODE.has(value as SpokenLanguage);
}

export function languageInfo(code: SpokenLanguage): SpeechLanguage {
  const info = BY_CODE.get(code);
  if (!info) throw new Error(`unsupported language: ${code}`);
  return info;
}

/** A voice carries a name and, when the OS reports one, a locale tag. */
export interface SpeechVoice {
  name: string;
  language?: string;
}

/**
 * Language subtag of a locale tag: `de-DE`, `de_DE` and `de-AT` all reduce to
 * `de`. Only the leading subtag is considered — later ones are script or
 * region, and region codes collide with language codes (`ta-TR` is Tamil, not
 * Turkish), so matching them would offer the wrong voice.
 */
export function languageForLangTag(
  tag: string | undefined,
): SpokenLanguage | null {
  const first =
    (tag ?? '').trim().toLowerCase().replace(/_/g, '-').split('-')[0] ?? '';
  const alpha = first.replace(/[^a-z]/g, '');
  return alpha && isSpokenLanguage(alpha) ? alpha : null;
}

/**
 * Supported language a voice belongs to. The reported locale wins; the name is
 * the fallback because some backends label a voice by its locale inside the
 * name and report no separate column.
 */
export function languageForVoice(voice: SpeechVoice): SpokenLanguage | null {
  return languageForLangTag(voice.language) ?? languageForLangTag(voice.name);
}

/**
 * Name of a voice that can speak `code`: the language's own tag first, then
 * any voice whose base language matches. A `de-AT` voice reads German
 * correctly; an `en-US` voice does not read Turkish, so nothing is returned
 * rather than a voice that would mangle the sentence.
 */
export function voiceNameForLanguage(
  voices: SpeechVoice[],
  code: SpokenLanguage,
): string | null {
  const want = languageInfo(code).tag.toLowerCase();
  const same = (tag: string) => tag.trim().toLowerCase().replace(/_/g, '-');
  const exact = voices.find((v) => same(v.language ?? '') === want);
  const fallback = voices.find((v) => languageForVoice(v) === code);
  return (exact ?? fallback)?.name ?? null;
}

/** Languages that at least one installed voice can speak, in table order. */
export function selectableLanguages(voices: SpeechVoice[]): SpokenLanguage[] {
  const speaking = new Set(voices.map(languageForVoice));
  return SUPPORTED_LANGUAGES.filter((code) => speaking.has(code));
}

/**
 * Voice for the first language in `codes` that an installed voice can speak,
 * or null when none of them is speakable here.
 */
export function voiceNameForLanguages(
  voices: SpeechVoice[],
  codes: readonly SpokenLanguage[],
): { code: SpokenLanguage; voice: string } | null {
  for (const code of codes) {
    const voice = voiceNameForLanguage(voices, code);
    if (voice) return { code, voice };
  }
  return null;
}

/**
 * Locale codes the machine was configured to speak, best first. Read from the
 * locale environment rather than an ICU API, so that `sharp` stays core's only
 * runtime dependency. `LC_ALL` overrides `LC_MESSAGES`, which overrides `LANG`;
 * the POSIX `C`/`C.UTF-8` locales carry no language.
 */
export function preferredLocales(): string[] {
  const raw = [
    process.env.LC_ALL,
    process.env.LC_MESSAGES,
    process.env.LANG,
  ].find((value) => {
    const t = (value ?? '').trim();
    return t !== '' && !t.toLowerCase().startsWith('c');
  });
  if (!raw) return [];
  return raw
    .split(':')
    .map((part) => (part.split('.')[0] ?? '').replace(/_/g, '-').toLowerCase())
    .filter(Boolean);
}

/**
 * The language to start in when the user did not choose one: the machine's own
 * language if an installed voice can speak it, then English, then anything else
 * that is installed. Null when no installed voice speaks any supported
 * language, which is the host's signal to say so out loud.
 *
 * The machine's own language wins because a blind user's first language is the
 * one their OS was set to; making them name it every run would be a regression
 * against the default they already configured system-wide.
 */
export function defaultLanguage(voices: SpeechVoice[]): SpokenLanguage | null {
  for (const locale of preferredLocales()) {
    const code = languageForLangTag(locale);
    if (code && voiceNameForLanguage(voices, code)) return code;
  }
  return (
    voiceNameForLanguages(voices, ['en'])?.code ??
    selectableLanguages(voices)[0] ??
    null
  );
}

/**
 * Which answer languages a model family is known to handle. The prompt is
 * translated for every supported language, but a weak multilingual model
 * answers in English anyway or garbles the request, and a silent-capable mode
 * then turns that into silence. The table backs the picker and the health
 * check; it is deliberately static so the decision never depends on which
 * voices happen to be installed.
 */
export interface ModelLanguageSupport {
  /** Languages this model is expected to answer in. */
  readonly languages: readonly SpokenLanguage[];
  /**
   * False for unknown model families, whose `languages` is then a guess.
   * Separate from the language list on purpose: an unknown family is still
   * offered every language, so this only softens how strongly it is stated.
   */
  readonly known: boolean;
}

const ALL_LANGUAGES: readonly SpokenLanguage[] = SUPPORTED_LANGUAGES;

/** Ordered most-specific first; the first matching pattern wins. */
const MODEL_CAPABILITIES: ReadonlyArray<{
  match: RegExp;
  languages: readonly SpokenLanguage[];
}> = [
  // Qwen3-VL / Qwen2.5-VL: broad multilingual coverage.
  { match: /qwen.*vl/i, languages: ALL_LANGUAGES },
  // MiniCPM-V: 30+ languages.
  { match: /minicpm/i, languages: ALL_LANGUAGES },
  // PaliGemma: English captions. Must be tested before the Gemma rule below.
  { match: /paligemma/i, languages: ['en'] },
  // Gemma 3 / 3n: ~90 languages, but Modern Standard Arabic only in practice.
  { match: /gemma/i, languages: ['en', 'de', 'ar'] },
  // IBM Granite Vision: strong English and German, little else.
  { match: /granite/i, languages: ['en', 'de'] },
  // LLaVA, BakLLaVA and their llama.cpp templates: English only in practice.
  { match: /llava|bakllava|llama.*vision/i, languages: ['en'] },
  // Moondream: tiny English-only model.
  { match: /moondream/i, languages: ['en'] },
];

/** Answer languages expected of `model`, and whether that is a known family. */
export function modelLanguageSupport(model: string): ModelLanguageSupport {
  const hit = MODEL_CAPABILITIES.find((c) => c.match.test(model));
  return hit
    ? { languages: hit.languages, known: true }
    : { languages: ALL_LANGUAGES, known: false };
}

/**
 * Every supported language, annotated for one machine and one model. Hosts
 * render this list directly: `supports === false` means the model is known not
 * to answer in that language, `known === false` means the family is
 * unrecognised and the answer is untested, and `voice === ''` means the user
 * must install a voice (see `docs/SPEECH-LANGUAGES.md`).
 *
 * Omit `voices` when the host cannot probe them — a browser, for instance —
 * and every language is left speakable, since the browser decides at speak
 * time.
 */
export function languageOptions(
  model: string,
  voices?: SpeechVoice[],
): LanguageOption[] {
  const support = modelLanguageSupport(model);
  return SUPPORTED_LANGUAGES.map((code) => ({
    ...languageInfo(code),
    voice: voices ? (voiceNameForLanguage(voices, code) ?? '') : '',
    supports: support.languages.includes(code),
    known: support.known,
  }));
}
