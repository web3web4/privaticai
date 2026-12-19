/**
 * The naming rules, because a map that is looked up under a different name than
 * the logger printed is a button that does nothing.
 */
import { describe, expect, it } from 'vitest';
import {
  areOpposite,
  charToCode,
  isMediaCode,
  normalizeCode,
} from '../src/codes.js';

describe('normalizeCode', () => {
  it('folds the spellings a map, a browser and a terminal each produce', () => {
    for (const spelling of [
      'ArrowUp',
      'arrow:up',
      'arrow-up',
      'ARROW_UP',
      'arrow up',
      'up',
    ]) {
      expect(normalizeCode(spelling)).toBe('ArrowUp');
    }
    for (const spelling of [
      'MediaPlayPause',
      'play-pause',
      'PlayPause',
      'media play pause',
    ]) {
      expect(normalizeCode(spelling)).toBe('MediaPlayPause');
    }
  });

  it('names a bare letter and digit as the key that produced them', () => {
    expect(normalizeCode('q')).toBe('KeyQ');
    expect(normalizeCode('V')).toBe('KeyV');
    expect(normalizeCode('7')).toBe('Digit7');
  });

  it('keeps a modifier, because Ctrl+C is not C', () => {
    expect(normalizeCode('ctrl+c')).toBe('Ctrl+KeyC');
    expect(normalizeCode('Shift+tab')).toBe('Shift+Tab');
    expect(normalizeCode('Alt+Enter')).toBe('Alt+Enter');
  });

  it('passes a code the logger printed straight through', () => {
    expect(normalizeCode('MediaTrackNext')).toBe('MediaTrackNext');
    expect(normalizeCode('F11')).toBe('F11');
    expect(normalizeCode('NonConvert')).toBe('NonConvert');
    expect(normalizeCode('  Enter  ')).toBe('Enter');
    expect(normalizeCode('')).toBe('');
  });

  it('names control bytes instead of returning them', () => {
    expect(normalizeCode('\t')).toBe('Tab');
    expect(normalizeCode('\r')).toBe('Enter');
    expect(normalizeCode('\x03')).toBe('Ctrl+KeyC');
  });
});

describe('charToCode', () => {
  it('names a character the way the browser names its key', () => {
    expect(charToCode('a')).toBe('KeyA');
    expect(charToCode('Z')).toBe('KeyZ');
    expect(charToCode(' ')).toBe('Space');
    expect(charToCode('\r')).toBe('Enter');
    expect(charToCode('\x7f')).toBe('Backspace');
    expect(charToCode('/')).toBe('/');
  });
});

describe('direction relationships', () => {
  it('knows the pairs that cancel each other', () => {
    expect(areOpposite('ArrowUp', 'ArrowDown')).toBe(true);
    expect(areOpposite('ArrowLeft', 'ArrowRight')).toBe(true);
    expect(areOpposite('ArrowUp', 'ArrowLeft')).toBe(false);
    expect(areOpposite('ArrowUp', 'ArrowUp')).toBe(false);
  });

  it('spots the keys a terminal usually swallows', () => {
    expect(isMediaCode('MediaPlayPause')).toBe(true);
    expect(isMediaCode('VolumeMute')).toBe(true);
    expect(isMediaCode('Enter')).toBe(false);
  });
});
