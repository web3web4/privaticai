/**
 * Browser speech, kept in one small module so the HUD stays presentational.
 *
 * The engine never speaks on the server: `/usr/bin/say` there would talk at
 * whoever sits at the machine, and the person using the app is looking at a
 * browser tab. So the server pushes captions and this file turns them into
 * `speechSynthesis` utterances — which is also what a phone or laptop already
 * has configured, including voices and languages.
 */
import type { RemoteAppState } from '@web3web4/privatic-remote';
import type {
  CaptionRecord,
  ConversationTurn,
  LanguageOption,
  Priority,
  SpokenLanguage,
  VarietyId,
} from '@web3web4/privatic-core/types';

export interface SpeechSettings {
  speak: boolean;
  rate: number;
  pitch: number;
  /** Voice name per language; a language without one gets its default voice. */
  voices: Partial<Record<SpokenLanguage, string>>;
}

export const DEFAULT_SPEECH: SpeechSettings = {
  speak: false,
  rate: 1,
  pitch: 1,
  voices: {},
};

/** A speech voice narrowed to what the language logic reads. */
export type WebVoice = Pick<SpeechSynthesisVoice, 'name' | 'lang'>;

const STORE_KEY = 'privatic.speech';

export function loadSpeechSettings(): SpeechSettings {
  if (typeof window === 'undefined') return DEFAULT_SPEECH;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return DEFAULT_SPEECH;
    const parsed: unknown = JSON.parse(raw);
    // `typeof [] === 'object'`, so an array has to be rejected explicitly or its
    // indices would be spread in as settings keys.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return DEFAULT_SPEECH;
    const stored = parsed as Partial<SpeechSettings>;
    return {
      ...DEFAULT_SPEECH,
      ...stored,
      voices:
        stored.voices && typeof stored.voices === 'object' ? stored.voices : {},
    };
  } catch {
    return DEFAULT_SPEECH;
  }
}

/**
 * True when this browser already holds an explicit voice preference.
 *
 * The server owns the *first-run* default (`PRIVATIC_SPEAK`); once the user
 * touches the Voice button the choice is theirs and the server must stop
 * overriding it. This is how the two are told apart.
 */
export function hasStoredSpeechSettings(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORE_KEY) !== null;
  } catch {
    // Private mode: treat it as unstored, so the server default applies.
    return false;
  }
}

/** Forget this browser's voice choice, so the server default applies again. */
export function clearSpeechSettings(): void {
  try {
    window.localStorage.removeItem(STORE_KEY);
  } catch {
    // Private mode has nothing stored to forget.
  }
}

export function saveSpeechSettings(settings: SpeechSettings): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  } catch {
    // Private mode / quota: the preference simply does not persist.
  }
}

/** Browsers without the API still get the visual HUD. */
export function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function listVoices(): SpeechSynthesisVoice[] {
  return speechSupported() ? window.speechSynthesis.getVoices() : [];
}

/**
 * Chrome populates the voice list asynchronously; listen once so the voice
 * picker is not permanently empty.
 */
export function onVoicesChanged(handler: () => void): () => void {
  if (!speechSupported()) return () => {};
  window.speechSynthesis.addEventListener('voiceschanged', handler);
  return () =>
    window.speechSynthesis.removeEventListener('voiceschanged', handler);
}

/**
 * Speak one caption. `priority: 'high'` interrupts whatever is mid-sentence —
 * that is the whole point of the hazard mode. `low` and `normal` queue behind
 * the current utterance.
 */
export function speak(
  text: string,
  priority: Priority,
  settings: SpeechSettings,
  language: SpokenLanguage,
  onStart?: () => void,
): void {
  if (!settings.speak || !speechSupported() || !text.trim()) return;
  const synth = window.speechSynthesis;
  if (priority === 'high') synth.cancel();

  const utterance = new SpeechSynthesisUtterance(text);
  if (onStart) utterance.onstart = onStart;
  utterance.rate = settings.rate;
  utterance.pitch = settings.pitch;
  const voice = resolveVoice(
    listVoices(),
    settings.voices[language] ?? '',
    language,
  );
  // A voice speaks its own language, so its own tag is the accurate one.
  utterance.lang = voice?.lang || languageTag(language);
  if (voice) utterance.voice = voice;
  synth.speak(utterance);
}

/**
 * Which lines of an exchange to say out loud, in the order they are said.
 *
 * A turn the engine refused carries no sentence, and a person who does not want
 * the other language spoken still wants their own sentence back — so the second
 * line is optional and the first is not. Empty text is dropped rather than
 * handed to a voice, which would answer the silence with the end of the queue.
 */
export function turnSpeech(
  turn: ConversationTurn,
  speakTheirs: boolean,
): { text: string; language: SpokenLanguage }[] {
  if (!turn.speak) return [];
  const lines: { text: string; language: SpokenLanguage }[] = [];
  if (turn.text.trim()) lines.push({ text: turn.text, language: turn.heard });
  if (speakTheirs && turn.translation?.trim()) {
    lines.push({ text: turn.translation, language: turn.answer });
  }
  return lines;
}

/**
 * Which voice to speak with: the one chosen for this language, else one that
 * speaks it, else the browser default.
 */
function resolveVoice<T extends WebVoice>(
  voices: readonly T[],
  name: string,
  language: SpokenLanguage,
) {
  return (
    (name ? voices.find((v) => v.name === name) : undefined) ??
    voiceForLanguage(voices, language)
  );
}

function voiceForLanguage<T extends WebVoice>(
  voices: readonly T[],
  language: SpokenLanguage,
) {
  const tag = normalizeTag(languageTag(language));
  return (
    voices.find((v) => normalizeTag(v.lang) === tag) ??
    voices.find((v) => primarySub(v.lang) === language)
  );
}

/** The installed voices that speak `language`. */
export function voicesFor<T extends WebVoice>(
  voices: readonly T[],
  language: SpokenLanguage,
): T[] {
  return voices.filter((v) => primarySub(v.lang) === language);
}

/** BCP-47 tag for a language; mirrors the table in core's language list. */
export function languageTag(language: SpokenLanguage): string {
  return { en: 'en-US', de: 'de-DE', ar: 'ar-SA', tr: 'tr-TR' }[language];
}

function normalizeTag(tag: string): string {
  return tag.trim().replace(/_/g, '-').toLowerCase();
}

function primarySub(tag: string): string {
  return normalizeTag(tag).split('-')[0] ?? '';
}

/**
 * Languages this browser can actually speak: those the model answers in *and*
 * for which a voice is installed. A language missing from the set is still
 * selectable — the caption shows it — it just cannot be spoken.
 */
export function speakableLanguages(
  options: readonly LanguageOption[],
  voices: readonly WebVoice[],
): Set<SpokenLanguage> {
  const spoken = new Set(voices.map((v) => primarySub(v.lang)).filter(Boolean));
  const codes = new Set<SpokenLanguage>();
  for (const option of options) {
    if (option.supports && spoken.has(option.code)) codes.add(option.code);
  }
  return codes;
}

export function stopSpeaking(): void {
  if (speechSupported()) window.speechSynthesis.cancel();
}

/**
 * Where the voice is, as the ring's rules read it.
 *
 * Read from the browser every time rather than remembered: `pause()` and `resume()`
 * are not the only ways a queue stops, and a button whose meaning depends on a state
 * the page only guesses at is a button that does the wrong thing at the wrong moment.
 */
export function voiceState(): RemoteAppState['speech'] {
  if (!speechSupported()) return 'idle';
  const synth = window.speechSynthesis;
  if (synth.paused) return 'paused';
  return synth.speaking ? 'speaking' : 'idle';
}

/** Holds the sentence where it is, mid-word if it has to. */
export function pauseSpeech(): void {
  if (speechSupported()) window.speechSynthesis.pause();
}

/** Gives the held sentence back, from where it was held. */
export function resumeSpeech(): void {
  if (speechSupported()) window.speechSynthesis.resume();
}

/**
 * Whether one caption of the continuous session is spoken here, and in what
 * language.
 *
 * Three things have to line up, and each of them is a rule rather than a detail:
 *
 * - This browser follows exactly one channel. Following every channel is the
 *   presenter's view, and reading four languages at once out of one speaker is
 *   noise, not service.
 * - The person there asked for speech.
 * - The caption is actually the channel's own answer. A `source-only` caption is
 *   the room's words, shown because the answer was refused; reading it out with
 *   the channel's voice and the channel's language tag would speak words nobody
 *   translated as if somebody had. It stays on the screen, where its reason is
 *   printed next to it. A `partial` caption is read: every word in it is the
 *   channel's own answer.
 *
 * The language comes from the caption's own variety, not from the page's spoken
 * language: one session shows several languages at once, and the voice has to
 * match the sentence, as it does for the two sides of a conversation.
 */
export function captionSpeech(
  caption: CaptionRecord,
  choice: { channel: string; speak: boolean },
  varieties: readonly { id: VarietyId; language: SpokenLanguage }[],
): { text: string; language: SpokenLanguage } | null {
  if (!choice.speak) return null;
  if (choice.channel === '' || caption.channel !== choice.channel) return null;
  if (caption.outcome === 'source-only') return null;
  const variety = varieties.find((row) => row.id === caption.variety);
  if (!variety || !caption.text.trim()) return null;
  return { text: caption.text, language: variety.language };
}
