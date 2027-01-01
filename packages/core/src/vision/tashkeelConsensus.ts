/**
 * Where the local engines agree, that mark is the answer.
 *
 * The same consonants admit several valid readings, and each engine carries the
 * biases of its training data. When no reading has a strict majority, the
 * preferred engine decides; without its answer, the original mark remains.
 *
 * Only marks are compared, letter by letter against the plain text, never the
 * returned strings. A letter takes the marks that more than half of the engines
 * put there. Mark order is normalised first, because a shadda before or after its vowel
 * is the same reading. Marks the plain text already carries are kept, and no
 * other character of it changes.
 */

import { canonical, letterMarks, mapLetters } from './tashkeelGuards.js';

export interface ConsensusReport {
  /** Engines whose answer was counted. */
  engines: number;
  /** Letters in the plain text. */
  letters: number;
  /** Letters that end up with a mark. */
  lettersVowelled: number;
  /** Letters where no reading had a majority. */
  disagreements: number;
  /** The plain words that hold those letters. */
  disputedWords: string[];
}

export interface ConsensusResult {
  /** The merged text, or `null` when no answer could be counted. */
  text: string | null;
  report: ConsensusReport;
}

/** One comparable reading of a letter, with marks in Unicode canonical order. */
function reading(marks: string): string {
  return [...new Set(marks)].join('').normalize('NFD');
}

/** The reading more than half of the votes share, or `null`. */
function majority(votes: readonly string[]): string | null {
  for (const vote of votes) {
    if (votes.filter((other) => other === vote).length * 2 > votes.length) {
      return vote;
    }
  }
  return null;
}

export function consensusVowelled(
  plain: string,
  answers: readonly string[],
  preferredAnswer?: string,
): ConsensusResult {
  const base = plain;
  // An answer that changed a letter cannot be aligned by position.
  const counted = answers
    .filter((answer) => canonical(answer) === canonical(base))
    .map((answer) => letterMarks(answer.replace(/\u0640/gu, '')));
  const preferred =
    preferredAnswer !== undefined &&
    answers.includes(preferredAnswer) &&
    canonical(preferredAnswer) === canonical(base)
      ? letterMarks(preferredAnswer.replace(/\u0640/gu, ''))
      : undefined;
  const report: ConsensusReport = {
    engines: counted.length,
    letters: 0,
    lettersVowelled: 0,
    disagreements: 0,
    disputedWords: [],
  };

  const text = base.replace(/\S+/gu, (word) => {
    let disputed = false;
    const merged = mapLetters(word, (letter, own) => {
      const index = report.letters++;
      const choice = majority(
        counted.map((marks) => reading(marks[index] ?? '')),
      );
      if (choice === null) {
        report.disagreements++;
        disputed = true;
      }
      const selected =
        choice ?? (preferred ? reading(preferred[index] ?? '') : null);
      const extends_ =
        selected !== null && [...own].every((mark) => selected.includes(mark));
      const marks = extends_ ? selected : own;
      if (marks) report.lettersVowelled++;
      return letter + marks;
    });
    if (disputed) report.disputedWords.push(word);
    return merged;
  });

  return { text: counted.length === 0 ? null : text, report };
}
