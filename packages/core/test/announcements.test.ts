import { describe, expect, it } from 'vitest';
import { statusSentence, spokenModeName } from '../src/vision/announcements.js';
import { MODE_ORDER } from '../src/vision/prompts.js';
import { SUPPORTED_LANGUAGES } from '../src/audio/languages.js';

describe('announcements', () => {
  it('names every mode in every language', () => {
    for (const language of SUPPORTED_LANGUAGES) {
      for (const mode of MODE_ORDER) {
        expect(spokenModeName(mode, language)).toBeTruthy();
      }
    }
  });

  it('adds the fault to the status only when there is one', () => {
    const status = { mode: 'hazard', running: true } as const;
    expect(statusSentence(status, 'en')).toBe('Hazards, running.');
    expect(statusSentence({ ...status, fault: 'offline' }, 'en')).toBe(
      'Hazards, running. The app is not reachable.',
    );
  });
});
