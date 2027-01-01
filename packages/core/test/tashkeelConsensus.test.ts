import { describe, expect, it } from 'vitest';
import { consensusVowelled } from '../src/vision/tashkeelConsensus.js';

const PLAIN = 'كتب';

describe('tashkeel consensus', () => {
  it('keeps the marks two engines agree on and reports the rest', () => {
    const { text, report } = consensusVowelled(PLAIN, ['كَتَبَ', 'كَتِبَ']);
    expect(text).toBe('كَتبَ');
    expect(report).toEqual({
      engines: 2,
      letters: 3,
      lettersVowelled: 2,
      disagreements: 1,
      disputedWords: [PLAIN],
    });
  });

  it('takes two of three, and nothing from a three-way split', () => {
    const { text } = consensusVowelled(PLAIN, ['كُتِبَ', 'كُتِبُ', 'كَتِبِ']);
    expect(text).toBe('كُتِب');
  });

  it('lets two bare letters outvote a mark', () => {
    const { text, report } = consensusVowelled(PLAIN, ['كتَب', 'كتَب', 'كُتَب']);
    expect(text).toBe('كتَب');
    expect(report.disagreements).toBe(0);
  });

  it('reads a shadda before or after its vowel as the same mark', () => {
    const { text, report } = consensusVowelled('مر', [
      'مَر\u0651\u064E',
      'مَر\u064E\u0651',
    ]);
    expect(text).toBe('مَر\u064E\u0651');
    expect(report.disagreements).toBe(0);
  });

  it('leaves the marks, digits and punctuation of the text as they are', () => {
    const { text } = consensusVowelled('مُحمد: 3 مرات!', [
      'مَحَمد 3 مَرات',
      'مَحَمد ٣ مَرات',
    ]);
    expect(text).toBe('مُحَمد: 3 مَرات!');
  });

  it('counts no answer that changed a letter', () => {
    const { text, report } = consensusVowelled(PLAIN, ['كَتَبَ', 'كَتَمَ']);
    expect(text).toBe('كَتَبَ');
    expect(report.engines).toBe(1);
  });

  it('uses the preferred answer only where no reading has a majority', () => {
    const answers = ['كَتَبِ', 'كُتِبُ', 'كُتَبِ', 'كَتِبِ'];
    expect(consensusVowelled(PLAIN, answers, answers[1]).text).toBe('كُتِبِ');
    expect(consensusVowelled(PLAIN, answers).text).toBe('كتبِ');
  });

  it('ignores a preferred answer that was not counted', () => {
    expect(consensusVowelled(PLAIN, ['كَتَبَ', 'كُتِبِ'], 'كَتَمَ').text).toBe(PLAIN);
    expect(consensusVowelled(PLAIN, [], 'كَتَبَ').text).toBeNull();
  });

  it('uses the preferred bare reading in a three-way split', () => {
    const answers = ['كَتَبَ', 'كُتَبَ', 'كتَبَ'];
    expect(consensusVowelled(PLAIN, answers, answers[2]).text).toBe('كتَبَ');
  });

  it('does not replace existing marks even when the preferred answer differs', () => {
    expect(consensusVowelled('كُتب', ['كَتَبَ', 'كُتِبِ'], 'كَتَبَ').text).toBe('كُتَبَ');
  });
});
