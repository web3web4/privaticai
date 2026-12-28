import { describe, expect, it } from 'vitest';
import {
  missingNumbers,
  splitSentences,
} from '../src/conversation/sentences.js';

describe('splitSentences', () => {
  it('cuts at the end of a sentence in both scripts', () => {
    expect(
      splitSentences('The talk starts very soon. Please take your seats now.'),
    ).toEqual(['The talk starts very soon.', 'Please take your seats now.']);
    expect(
      splitSentences('هل وصل الجميع إلى القاعة؟ سنبدأ المحاضرة بعد قليل.'),
    ).toHaveLength(2);
  });

  it('does not cut after a title or an ordinal', () => {
    for (const whole of [
      'After the break Dr. Weber will present the study.',
      'Die Aufnahmen erscheinen dann am 5. März im Netz.',
    ]) {
      expect(splitSentences(whole)).toEqual([whole]);
    }
  });

  it('keeps a short sentence with its neighbour', () => {
    expect(splitSentences('Okay. We will start the session now.')).toEqual([
      'Okay. We will start the session now.',
    ]);
    expect(splitSentences('We will start the session now. Thanks.')).toEqual([
      'We will start the session now. Thanks.',
    ]);
  });
});

describe('missingNumbers', () => {
  it('accepts other separators and Arabic-Indic digits', () => {
    expect(
      missingNumbers('1,000 people at 9:15', '1.000 Leute um 9.15 Uhr'),
    ).toEqual([]);
    expect(missingNumbers('Room 62 opens', 'تفتح الغرفة ٦٢')).toEqual([]);
  });

  it('names a number that changed or was dropped', () => {
    expect(missingNumbers('62 people for 18 months', '26 Leute')).toEqual([
      '62',
      '18',
    ]);
  });
});
