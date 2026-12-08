/**
 * The strings the HUD derives from server data.
 *
 * Small, but they carry one bug that already happened once: the header showed
 * "<kind> (starting…)" while the engine was happily narrating, because the
 * source label was read from the one-shot `state` snapshot instead of the
 * `stats` that every event refreshes.
 */
import { describe, it, expect } from 'vitest';
import {
  clockTime,
  entryTime,
  fullTime,
  outcomeLabel,
  OUTCOME_OPTIONS,
  SOURCE_PENDING,
  sourceLabel,
  spokenTime,
  tagline,
} from '../src/components/labels.js';
import type { StatsDto } from '../src/shared/protocol';

function stats(over: Partial<StatsDto> = {}): StatsDto {
  return {
    running: true,
    source: 'demo:synthetic',
    sourceError: null,
    analyses: 12,
    descriptions: 7,
    noResult: 0,
    empty: 0,
    lastLatencyMs: 210,
    stored: 42,
    runtime: {
      sourceKind: 'demo',
      device: '',
      intervalSec: 4,
      model: 'qwen3-vl:2b-instruct',
      tashkeelModel: 'qwen3-vl:4b-instruct',
      tashkeelEngine: 'ichkil',
      tashkeelLocal: { installed: false, ready: false, failed: false, loading: false, detail: '' },
      ollamaUrl: 'http://127.0.0.1:11434',
      hazardCheckEvery: 6,
      dedup: true,
      recording: true,
      tashkeel: true,
      historyLimit: 2000,
      speak: false,
      settingsFile: '/home/test/.privatic/settings.db',
    },
    ...over,
  };
}

describe('sourceLabel', () => {
  it('uses the live source from stats', () => {
    expect(sourceLabel(stats(), 'demo (starting…)')).toBe('demo:synthetic');
  });

  it('falls back to the state snapshot before the engine has a source', () => {
    expect(sourceLabel(null, 'demo (starting…)')).toBe('demo (starting…)');
  });

  it('falls back to a neutral placeholder when nothing is known', () => {
    expect(sourceLabel(null)).toBe(SOURCE_PENDING);
    expect(sourceLabel(null, '')).toBe(SOURCE_PENDING);
  });
});

describe('tagline', () => {
  it('joins the pipeline with arrows', () => {
    expect(tagline(['demo:synthetic', 'qwen3-vl:2b-instruct', 'your voice'])).toBe(
      'demo:synthetic → qwen3-vl:2b-instruct → your voice',
    );
  });

  it('skips empty parts instead of printing dangling arrows', () => {
    expect(tagline(['demo', '', null, undefined, 'your voice'])).toBe('demo → your voice');
  });

  it('is an empty string when there is nothing to say', () => {
    expect(tagline([null, undefined, ''])).toBe('');
  });
});

describe('outcomeLabel', () => {
  it('names every outcome an analysis can have', () => {
    expect(OUTCOME_OPTIONS).toEqual(['description', 'no-result', 'empty', 'deduped', 'error']);
    for (const outcome of OUTCOME_OPTIONS) {
      expect(outcomeLabel(outcome)).not.toBe(outcome);
      expect(outcomeLabel(outcome)).toMatch(/[a-z]/);
    }
  });

  it('shows an unknown outcome as-is so an older database is still readable', () => {
    expect(outcomeLabel('timed-out')).toBe('timed-out');
    expect(outcomeLabel('')).toBe('');
  });
});

describe('clockTime', () => {
  it('prints 24-hour time with seconds, so rows can be matched to real events', () => {
    const at = new Date(2026, 0, 2, 3, 4, 5).getTime();
    const text = clockTime(at);
    expect(text).not.toMatch(/[AP]\s?M/i);
    expect(text.replace(/\D/g, '')).toBe('030405');
  });

  it('keeps seconds, which is what distinguishes two frames in a row', () => {
    expect(clockTime(new Date(2026, 0, 2, 23, 59, 58).getTime()).replace(/\D/g, '')).toBe('235958');
  });
});

describe('entryTime', () => {
  const captured = new Date(2026, 0, 2, 9, 8, 7).getTime();

  it('uses the spoken time when the row reached speech', () => {
    const spoken = new Date(2026, 0, 2, 9, 8, 9).getTime();
    expect(entryTime({ capturedAt: captured, spokenAt: spoken })).toBe(clockTime(spoken));
  });

  it('falls back to the capture time when the frame was never spoken', () => {
    // A deduplicated or failed analysis stores 0 here; most rows in a recording
    // are those, and a 0 stamp would render as the epoch.
    expect(entryTime({ capturedAt: captured, spokenAt: 0 })).toBe(clockTime(captured));
  });
});

describe('spokenTime', () => {
  it('says plainly that a frame that never reached speech has no spoken time', () => {
    expect(spokenTime(0)).toBe('Not spoken');
    expect(spokenTime(0)).not.toMatch(/\d/);
  });

  it('prints the full local date and time once there is one', () => {
    const at = new Date(2026, 0, 2, 9, 8, 9).getTime();
    expect(spokenTime(at)).toBe(fullTime(at));
  });
});
