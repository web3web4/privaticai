/**
 * Browser speech, kept in one small module so the HUD stays presentational.
 *
 * The engine never speaks on the server: `/usr/bin/say` there would talk at
 * whoever sits at the machine, and the person using the app is looking at a
 * browser tab. So the server pushes captions and this file turns them into
 * `speechSynthesis` utterances — which is also what a phone or laptop already
 * has configured, including voices and languages.
 */
import type { Priority } from '@web3web4/privatic-core/types';

export interface SpeechSettings {
  speak: boolean;
  rate: number;
  pitch: number;
  /** Voice name; empty means the platform default. */
  voice: string;
}

export const DEFAULT_SPEECH: SpeechSettings = { speak: false, rate: 1, pitch: 1, voice: '' };

const STORE_KEY = 'privatic.speech';

export function loadSpeechSettings(): SpeechSettings {
  if (typeof window === 'undefined') return DEFAULT_SPEECH;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return DEFAULT_SPEECH;
    const parsed: unknown = JSON.parse(raw);
    // `typeof [] === 'object'`, so an array has to be rejected explicitly or its
    // indices would be spread in as settings keys.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return DEFAULT_SPEECH;
    return { ...DEFAULT_SPEECH, ...(parsed as Partial<SpeechSettings>) };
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
  return () => window.speechSynthesis.removeEventListener('voiceschanged', handler);
}

/**
 * Speak one caption. `priority: 'high'` interrupts whatever is mid-sentence —
 * that is the whole point of the hazard mode. `low` and `normal` queue behind
 * the current utterance.
 */
export function speak(text: string, priority: Priority, settings: SpeechSettings): void {
  if (!settings.speak || !speechSupported() || !text.trim()) return;
  const synth = window.speechSynthesis;
  if (priority === 'high') synth.cancel();

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = settings.rate;
  utterance.pitch = settings.pitch;
  const voice = listVoices().find((v) => v.name === settings.voice);
  if (voice) utterance.voice = voice;
  synth.speak(utterance);
}

export function stopSpeaking(): void {
  if (speechSupported()) window.speechSynthesis.cancel();
}
