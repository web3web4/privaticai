/**
 * Which language this machine should speak, shared by the run path and
 * `--doctor`.
 */
import {
  defaultLanguage,
  detectSpeechEngine,
  type SpokenLanguage,
} from '@web3web4/privatic-core';
import type { Config } from './config.js';

export interface ResolvedLanguage {
  language: SpokenLanguage;
  /** set when no voice speaks a supported language, so the host must say so */
  notice: string;
}

/**
 * Resolve the language to speak, and say how it was chosen.
 *
 * An explicit `--language` wins. Otherwise the machine's own language is used
 * when a voice can speak it — the language someone's computer is set to is a
 * better first guess than English.
 */
export async function resolveSpokenLanguage(
  cfg: Config,
): Promise<ResolvedLanguage> {
  if (cfg.language) return { language: cfg.language, notice: '' };
  const detected = await detectSpeechEngine();
  const language = defaultLanguage(detected?.voices ?? []);
  if (language) return { language, notice: '' };
  return {
    language: 'en',
    notice:
      'no installed voice speaks a supported language \u2014 speaking English with the system default voice. See docs/SPEECH-LANGUAGES.md.',
  };
}
