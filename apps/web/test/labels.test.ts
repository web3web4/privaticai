/**
 * The strings the HUD derives from server data.
 *
 * Small, but they carry one bug that already happened once: the header showed
 * "<kind> (starting…)" while the engine was happily narrating, because the
 * source label was read from the one-shot `state` snapshot instead of the
 * `stats` that every event refreshes.
 */
import { describe, it, expect } from 'vitest';
import { SOURCE_PENDING, sourceLabel, tagline } from '../src/components/labels.js';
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
