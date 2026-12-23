/**
 * The channel list a room is offered in, and the name each column carries.
 *
 * The table is keyed on the channel id, and the server's wire format lets one
 * variety appear twice — `ar` for the words as heard, `ar!` for the answer. In an
 * Egyptian room both of those are Standard Arabic, so nothing in the id stops the
 * list from offering the same sentence twice under one name; React then refuses to
 * render the checkbox list at all. These tests hold the one rule that prevents it:
 * one row per id.
 */
import { describe, it, expect } from 'vitest';
import {
  channelKind,
  channelOptions,
  nameOf,
} from '../src/components/conference-channels.js';
import type { VarietyDto } from '../src/shared/protocol.js';

const VARIETIES: VarietyDto[] = [
  {
    id: 'en',
    name: 'English',
    nativeName: 'English',
    language: 'en',
    standard: 'en',
  },
  {
    id: 'de',
    name: 'German',
    nativeName: 'Deutsch',
    language: 'de',
    standard: 'de',
  },
  {
    id: 'ar',
    name: 'Standard Arabic',
    nativeName: 'العربية الفصحى',
    language: 'ar',
    standard: 'ar',
  },
  {
    id: 'ar-eg',
    name: 'Egyptian Arabic',
    nativeName: 'المصرية',
    language: 'ar',
    standard: 'ar',
  },
];

function variety(id: string): VarietyDto {
  const found = VARIETIES.find((entry) => entry.id === id);
  if (!found) throw new Error(`no such variety in the fixture: ${id}`);
  return found;
}

function ids(options: ReturnType<typeof channelOptions>): string[] {
  return options.map((option) => option.id);
}

describe('channelOptions', () => {
  it('offers nothing before the server has named the room', () => {
    expect(channelOptions(undefined, VARIETIES)).toEqual([]);
  });

  it('offers one row per channel id in a dialect room', () => {
    const options = channelOptions(variety('ar-eg'), VARIETIES);
    const list = ids(options);
    expect(new Set(list).size).toBe(list.length);
  });

  it('puts the room’s own words first and its standard form second', () => {
    expect(
      ids(channelOptions(variety('ar-eg'), VARIETIES)).slice(0, 2),
    ).toEqual(['ar-eg', 'ar!']);
  });

  it('does not offer the standard variety of a dialect room as a translation', () => {
    // `ar` would be the heard words under the wrong name and `ar!` is already
    // offered as the rewrite, so a third row could only repeat one of them.
    const list = ids(channelOptions(variety('ar-eg'), VARIETIES));
    expect(list.filter((id) => id === 'ar' || id === 'ar!')).toEqual(['ar!']);
  });

  it('translates a dialect room into every other language', () => {
    expect(ids(channelOptions(variety('ar-eg'), VARIETIES))).toEqual([
      'ar-eg',
      'ar!',
      'en!',
      'de!',
    ]);
  });

  it('offers no rewrite row in a standard room, and no duplicate there either', () => {
    const list = ids(channelOptions(variety('en'), VARIETIES));
    expect(new Set(list).size).toBe(list.length);
    expect(list).toEqual(['en', 'de!', 'ar!', 'ar-eg!']);
  });

  it('names the room’s own row by what it is, not by its language', () => {
    const [own] = channelOptions(variety('ar-eg'), VARIETIES);
    expect(own?.label).toBe('As the room said it');
    expect(own?.native).toBe('المصرية');
  });

  it('falls back to the id when the server’s list has no such variety', () => {
    expect(nameOf(VARIETIES, 'tr')).toBe('tr');
    expect(nameOf(VARIETIES, 'de')).toBe('German');
  });
});

describe('channelKind', () => {
  it('calls a source channel the words as the room said them', () => {
    expect(
      channelKind({ mode: 'source', variety: 'ar-eg' }, variety('ar-eg')),
    ).toBe('as the room said it');
  });

  it('calls the standard form of a dialect room a rewrite, not a translation', () => {
    expect(
      channelKind({ mode: 'target', variety: 'ar' }, variety('ar-eg')),
    ).toBe("the room's words, rewritten");
  });

  it('calls every other column a translation', () => {
    expect(
      channelKind({ mode: 'target', variety: 'de' }, variety('ar-eg')),
    ).toBe('translation');
    expect(channelKind({ mode: 'target', variety: 'ar' }, variety('ar'))).toBe(
      'translation',
    );
  });

  it('still labels a column when the room is unknown', () => {
    expect(channelKind({ mode: 'target', variety: 'de' }, undefined)).toBe(
      'translation',
    );
  });
});
