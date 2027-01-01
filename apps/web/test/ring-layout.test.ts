/**
 * The ring drawn on the two pages: which mode sits on which button, and which letters
 * a person is told that button sends.
 *
 * `apps/web` runs Vitest in Node, so the picture itself is checked in a browser. What
 * is checked here are the two mistakes a wrong picture is made of: a button that
 * claims a mode the map does not bind, and letters that are not the ones that button
 * sends. Both would send a person pressing the wrong thing on their finger.
 */
import { MODE_ORDER, MODES } from '@web3web4/privatic-core/modes';
import {
  REMOTE_PROFILES,
  remoteControls,
  type RemoteControl,
} from '@web3web4/privatic-remote';
import { describe, expect, it } from 'vitest';
import {
  modesWithoutAButton,
  RING_GROUPS,
  RING_KEY_CONTROLS,
  RING_MODES,
  ringLetters,
  type RingCell,
  type RingGroup,
  type RingKey,
} from '../src/components/ring-layout';
import type { ModeDto } from '../src/shared/protocol';

const MODES_SENT: ModeDto[] = MODE_ORDER.map((key) => ({
  key,
  label: MODES[key].label,
  hint: MODES[key].hint,
  keyHint: MODES[key].key,
}));

const ALL_KEYS: RingKey[] = RING_GROUPS.flatMap((group) => [...group.keys]);

function groupWith(id: RingGroup['id']): RingGroup {
  const found = RING_GROUPS.find((group) => group.id === id);
  if (!found) throw new Error(`no group ${id}`);
  return found;
}

/** A button found by one of the letters it sends, the way a person finds one. */
function keySending(letter: string): RingKey {
  const found = ALL_KEYS.find((key) =>
    key.codes.some((code) => code === `Key${letter}`),
  );
  if (!found) throw new Error(`no button sends ${letter}`);
  return found;
}

function placedModes(): RingCell[] {
  return ALL_KEYS.map((key) => key.cell);
}

function modesOnly(): string[] {
  return ALL_KEYS.flatMap((key) =>
    key.cell.kind === 'mode' ? [key.cell.mode] : [],
  );
}

describe('the arrangement on the page', () => {
  it('is the ring’s three groups, the front first', () => {
    // The order between groups is the page’s, not the device’s: docs/RING-MAP.md leads
    // with the gear because that is where the ring’s own labels start.
    expect(RING_GROUPS.map((group) => group.id)).toEqual([
      'front',
      'gear',
      'surface',
    ]);
  });

  it('puts the gear’s four directions in a diamond', () => {
    const gear = groupWith('gear');
    const at = (letter: string) => {
      const key = gear.keys.find((candidate) =>
        candidate.codes.includes(`Key${letter}`),
      );
      if (!key) throw new Error(`the gear has no ${letter} button`);
      return `${key.column}/${key.row}`;
    };
    expect(at('W')).toBe('2/1');
    expect(at('A')).toBe('1/2');
    expect(at('D')).toBe('3/2');
    expect(at('X')).toBe('2/3');
  });

  it('puts the top surface two by two and the front one above the other', () => {
    const surface = groupWith('surface');
    const front = groupWith('front');
    const at = (group: RingGroup, letter: string) => {
      const key = group.keys.find((candidate) =>
        candidate.codes.includes(`Key${letter}`),
      );
      if (!key) throw new Error(`${group.id} has no ${letter} button`);
      return `${key.column}/${key.row}`;
    };
    expect([
      at(surface, 'U'),
      at(surface, 'H'),
      at(surface, 'Z'),
      at(surface, 'J'),
    ]).toEqual(['1/1', '2/1', '1/2', '2/2']);
    expect(front.columns).toBe(1);
    expect([at(front, 'O'), at(front, 'L')]).toEqual(['1/1', '1/2']);
  });

  it('gives every mode one button, never two', () => {
    const placed = modesOnly();
    expect(new Set(placed).size).toBe(placed.length);
    expect(placed).toEqual([...RING_MODES]);
    expect(placed.length).toBe(7);
  });

  it('names no button after a mode the library does not have', () => {
    for (const mode of modesOnly()) expect(MODE_ORDER).toContain(mode);
  });

  it('leaves the front circle and the arrow as the two buttons that are not modes', () => {
    expect(placedModes().filter((cell) => cell.kind === 'mode').length).toBe(7);
    expect(keySending('O').cell).toEqual({ kind: 'mic' });
    expect(keySending('L').cell).toEqual({ kind: 'sentence' });
    expect(keySending('J').cell).toEqual({ kind: 'run' });
  });

  it('has no mode of the library without a button, today', () => {
    // A mode added later lands in the page’s “No button on the ring” group rather than
    // disappearing. When this fails, that is the choice to make again for the new mode.
    expect(modesWithoutAButton(MODES_SENT).map((mode) => mode.key)).toEqual([]);
  });
});

describe('the letters a button shows', () => {
  it('are the ones that button sends, for every button of the shipped map', () => {
    // The layout is the device, the map is the software: a letter that drifts between
    // them is a page telling a person to press something their ring does not send.
    for (const key of ALL_KEYS) {
      expect(ringLetters(key, RING_KEY_CONTROLS)).toBe(
        key.codes.map((code) => code.replace(/^Key/, '')).join(' then '),
      );
    }
  });

  it('follow a map of someone’s own', () => {
    const own: RemoteControl[] = [
      {
        code: 'KeyZ',
        codes: ['KeyZ', 'KeyT'],
        binding: { single: { action: 'mode', mode: 'hazard' } },
      },
    ];
    expect(ringLetters(keySending('W'), own)).toBe('Z then T');
  });

  it('say nothing about a button that map does not bind', () => {
    const own: RemoteControl[] = [
      {
        code: 'KeyZ',
        codes: ['KeyZ', 'KeyT'],
        binding: { single: { action: 'mode', mode: 'find' } },
      },
    ];
    expect(ringLetters(keySending('X'), own)).toBe('');
    // The front button is the ring's own letter, and a map that binds no action to it
    // must not print that letter as if pressing it did something.
    expect(ringLetters(keySending('O'), own)).toBe('');
  });

  it('name a button that answers with one code by that code', () => {
    const arrows: RemoteControl[] = [
      {
        code: 'ArrowRight',
        codes: ['ArrowRight'],
        binding: { single: { action: 'run' } },
      },
    ];
    expect(ringLetters(keySending('J'), arrows)).toBe('Right');
  });

  it('find the sentence button whatever word its map used for it', () => {
    const words: RemoteControl[] = [
      {
        code: 'MediaPlayPause',
        codes: ['MediaPlayPause'],
        binding: { single: { action: 'mute' } },
      },
    ];
    expect(ringLetters(keySending('L'), words)).toBe('Play/pause');
  });

  it('find the microphone button on either word its map used for it', () => {
    // The shipped map names the composite; a map written by hand may name one half of
    // it. Both are the same button on the same cell.
    const words: RemoteControl[] = [
      {
        code: 'KeyG',
        codes: ['KeyG'],
        binding: { single: { action: 'send' } },
      },
    ];
    expect(ringLetters(keySending('O'), words)).toBe('G');
  });

  it('are the shipped ring’s when the page drives no ring at all', () => {
    // With no ring chosen the picture is still the ring’s, and the page falls back to
    // this list; with a chosen map it passes that list instead.
    expect(
      ringLetters(keySending('W'), remoteControls(REMOTE_PROFILES['r1-keys'])),
    ).toBe('W then E');
  });
});
