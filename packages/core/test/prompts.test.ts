import { describe, expect, it } from 'vitest';
import {
  isBareNone,
  isNone,
  MODE_BY_KEY,
  MODE_ORDER,
  MODES,
  normalize,
  resolvePrompt,
  systemPrompt,
} from '../src/vision/prompts.js';
import type { AssistMode } from '../src/types.js';

describe('MODES table', () => {
  it('is self-consistent with its derived helpers', () => {
    expect(MODE_ORDER).toEqual(Object.keys(MODES));
    for (const mode of MODE_ORDER) {
      const spec = MODES[mode];
      expect(spec.key).toBeTruthy();
      expect(MODE_BY_KEY[spec.key]).toBe(mode);
      expect(systemPrompt(mode)).toContain(spec.system ?? '');
    }
  });

  it('keeps exactly one high-priority mode (the hazard channel)', () => {
    expect(MODE_ORDER.filter((m) => MODES[m].priority === 'high')).toEqual(['hazard']);
  });

  it('gives every mode a unique keyboard key', () => {
    const keys = MODE_ORDER.map((m) => MODES[m].key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('resolvePrompt', () => {
  it('uses the user question only in ask mode', () => {
    expect(resolvePrompt('ask', '  where is the door?  ')).toBe('where is the door?');
    expect(resolvePrompt('hazard', 'ignore me')).toBe(MODES.hazard.prompt);
  });

  it('falls back to a generic question when ask has none', () => {
    expect(resolvePrompt('ask', '   ')).toMatch(/describe anything in view/i);
  });
});

describe('normalize', () => {
  it('strips framing preambles and markdown', () => {
    expect(normalize('I see **a red mug** on the table.')).toBe('A red mug on the table.');
    expect(normalize('The image shows a door')).toBe('A door');
    expect(normalize('  "there is a cat  on the mat" ')).toBe('A cat on the mat');
  });

  it('drops first-person framing that would be nonsense when spoken', () => {
    expect(normalize("I'm sitting in a chair")).toBe('Sitting in a chair');
    expect(normalize('It is standing by the window')).toBe('Standing by the window');
  });

  it('keeps ordinary sentences intact', () => {
    expect(normalize('A mug and a laptop')).toBe('A mug and a laptop');
    expect(normalize('')).toBe('');
  });

  it('collapses newlines into single spaces', () => {
    expect(normalize('one\ntwo   three\r\nfour')).toBe('One two three four');
  });
});

describe('isBareNone', () => {
  it.each(['none', 'None.', 'nothing', 'no text', 'there is nothing here', 'no ne'])(
    'treats %j as silence',
    (text) => expect(isBareNone(text)).toBe(true),
  );

  it('does not silence sentences that merely start with none', () => {
    expect(isBareNone('none of the doors are open, one is on the left')).toBe(false);
  });
});

describe('isNone', () => {
  it('accepts mode-shaped non-answers', () => {
    for (const text of [
      'no text',
      'No readable text',
      'no people',
      'no hazards',
      'i cannot see any doors',
    ]) {
      expect(isNone(text), text).toBe(true);
    }
  });

  it('keeps long cannot-answers, which usually carry detail', () => {
    expect(isNone('i cannot see a menu but there is a kettle on the shelf behind you')).toBe(false);
  });

  it('never silences a real description', () => {
    expect(isNone('A wooden door on the left')).toBe(false);
  });
});

describe('AssistMode contract', () => {
  it('exposes the modes the CLI and web UI assume', () => {
    const expected: AssistMode[] = ['guide', 'read', 'find', 'person', 'social', 'hazard', 'ask'];
    expect([...MODE_ORDER].sort()).toEqual([...expected].sort());
  });
});
