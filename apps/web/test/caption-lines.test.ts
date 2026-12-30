/**
 * The caption table's grouping, tested where it is written.
 *
 * A row is one part of the room, not one caption event: two languages of one
 * sentence arrive as two events with two sequence numbers, and a view that
 * treated each as its own row would show the room as having spoken twice. The
 * gap rows matter for the same reason — a hole in the transcript must not read
 * as a sentence nobody said.
 */
import { describe, it, expect } from 'vitest';
import type {
  CaptionRecord,
  SessionChannel,
  SessionGap,
} from '@web3web4/privatic-core/types';
import {
  buildCaptionLines,
  isUnmadeStandard,
  rowWait,
  tableCell,
  tableColumns,
  type TableColumn,
} from '../src/components/caption-lines.js';

const ROOM_START = 1_700_000_000_000;

function caption(over: Partial<CaptionRecord> = {}): CaptionRecord {
  return {
    seq: 1,
    segment: 1,
    saidAt: ROOM_START,
    channel: 'de!',
    variety: 'de',
    roomVariety: 'ar-eg',
    source: 'محطة أتوبيس.',
    text: 'Eine Bushaltestelle.',
    rewritten: true,
    outcome: 'ok',
    latencyMs: 900,
    steps: [],
    sharedSteps: [],
    transcribeModel: 'qwen3-vl:2b-instruct',
    translateModel: 'qwen3-vl:2b-instruct',
    ...over,
  };
}

function gap(over: Partial<SessionGap> = {}): SessionGap {
  return {
    at: ROOM_START + 30_000,
    segments: 2,
    firstSegment: 2,
    lastSegment: 3,
    reason: 'overflow',
    channels: ['ar', 'de!'],
    ...over,
  };
}

describe('the caption table rows', () => {
  it('puts every language of one part of the room in one row', () => {
    const lines = buildCaptionLines(
      [
        caption({ seq: 1, channel: 'ar', text: 'محطة أتوبيس' }),
        caption({
          seq: 2,
          channel: 'de!',
          text: 'Eine Bushaltestelle.',
          saidAt: ROOM_START + 400,
        }),
      ],
      [],
      80,
    );
    expect(lines).toHaveLength(1);
    const only = lines[0];
    if (!only || only.kind !== 'row') throw new Error('expected one row');
    expect([...only.row.cells.keys()]).toEqual(['ar', 'de!']);
    // The time printed is when the room said it, not when a language answered.
    expect(only.row.saidAt).toBe(ROOM_START);
  });

  it('keeps the room in order, newest part first', () => {
    const lines = buildCaptionLines(
      [
        caption({ seq: 3, segment: 3 }),
        caption({ seq: 1, segment: 1, saidAt: ROOM_START }),
        caption({ seq: 2, segment: 2, saidAt: ROOM_START + 60_000 }),
      ],
      [],
      80,
    );
    expect(
      lines.map((line) => (line.kind === 'row' ? line.row.segment : 'gap')),
    ).toEqual([3, 2, 1]);
  });

  it('orders by the part of the room, not by the clock', () => {
    // The room talked over a silence, so two parts share a start time. The
    // segment number is the order the room was read in; the clock is not.
    const lines = buildCaptionLines(
      [
        caption({ seq: 5, segment: 5, saidAt: ROOM_START }),
        caption({ seq: 4, segment: 4, saidAt: ROOM_START }),
      ],
      [],
      80,
    );
    expect(
      lines.map((line) => (line.kind === 'row' ? line.row.segment : 'gap')),
    ).toEqual([5, 4]);
  });

  it('places a gap where the missing parts were', () => {
    const lines = buildCaptionLines(
      [caption({ seq: 1, segment: 1 }), caption({ seq: 4, segment: 4 })],
      [gap()],
      80,
    );
    expect(
      lines.map((line) =>
        line.kind === 'row' ? `row ${line.row.segment}` : 'gap',
      ),
    ).toEqual(['row 4', 'gap', 'row 1']);
  });

  it('keeps the newest parts when there are more than fit', () => {
    const many = Array.from({ length: 30 }, (_unused, index) =>
      caption({ seq: index + 1, segment: index + 1 }),
    );
    const lines = buildCaptionLines(many, [], 8);
    expect(lines).toHaveLength(8);
    expect(lines[0]?.kind === 'row' && lines[0].row.segment).toBe(30);
    expect(lines[7]?.kind === 'row' && lines[7].row.segment).toBe(23);
  });

  it('says nothing when the room has not been heard', () => {
    expect(buildCaptionLines([], [], 80)).toEqual([]);
  });
});

const HEARD: SessionChannel = {
  id: 'ar-eg',
  variety: 'ar-eg',
  mode: 'source',
};
const STANDARD: SessionChannel = { id: 'ar!', variety: 'ar', mode: 'target' };
const GERMAN: SessionChannel = { id: 'de!', variety: 'de', mode: 'target' };

describe('the caption table columns', () => {
  const ids = (columns: readonly TableColumn[]) =>
    columns.map((column) => column.id);

  it('follows the order of the work: heard, standard form, translations', () => {
    expect(ids(tableColumns([GERMAN, STANDARD, HEARD], 'ar', false))).toEqual([
      'ar-eg',
      'ar!',
      'de!',
    ]);
  });

  it('gives the standard form a column when its channel is closed', () => {
    const columns = tableColumns([HEARD, GERMAN], 'ar', false);
    expect(columns.map((c) => [c.id, c.stage, c.onShow])).toEqual([
      ['ar-eg', 'heard', true],
      ['ar!', 'standard', false],
      ['de!', 'translation', true],
    ]);
  });

  it('adds none for a follower, a room with no dialect, or no translation', () => {
    expect(ids(tableColumns([GERMAN], 'ar', true))).toEqual(['de!']);
    expect(ids(tableColumns([HEARD, GERMAN], undefined, false))).toEqual([
      'ar-eg',
      'de!',
    ]);
    expect(ids(tableColumns([HEARD], 'ar', false))).toEqual(['ar-eg']);
  });
});

describe('where each time of a row is shown', () => {
  const wait = { step: 'end-of-speech', ms: 700 } as const;
  const hear = { step: 'hear', ms: 900 } as const;
  const rewrite = { step: 'rewrite', ms: 300 } as const;
  const marks = { step: 'vowelling', ms: 50 } as const;
  const answer = { step: 'answer', ms: 500 } as const;
  const heard = caption({
    channel: 'ar-eg',
    variety: 'ar-eg',
    text: 'انا رايح',
    sharedSteps: [wait, hear],
  });
  const german = caption({
    source: 'أَنَا ذَاهِبٌ',
    sharedSteps: [wait, hear, rewrite, marks],
    steps: [answer],
  });

  function shown(
    cells: CaptionRecord[],
    channels: readonly SessionChannel[],
    following = false,
  ) {
    const line = buildCaptionLines(cells, [], 1)[0];
    if (line?.kind !== 'row') throw new Error('expected one row');
    const columns = tableColumns(channels, 'ar', following);
    return Object.fromEntries(
      columns.map((column) => [
        column.id,
        tableCell(line.row, column, columns)?.steps.map((s) => s.step),
      ]),
    );
  }

  it('puts each time under the stage that spent it', () => {
    const standard = caption({
      channel: 'ar!',
      variety: 'ar',
      sharedSteps: [wait, hear, rewrite, marks],
    });
    const expected = {
      'ar-eg': ['hear'],
      'ar!': ['rewrite', 'vowelling'],
      'de!': ['answer'],
    };
    expect(shown([heard, standard, german], [HEARD, STANDARD, GERMAN])).toEqual(
      expected,
    );
    // The same numbers when the standard form has no channel of its own.
    expect(shown([heard, german], [HEARD, GERMAN])).toEqual(expected);
  });

  it('moves a stage without a column into the next one, never dropping it', () => {
    expect(shown([german], [GERMAN])).toEqual({
      'ar!': ['hear', 'rewrite', 'vowelling'],
      'de!': ['answer'],
    });
    expect(shown([german], [GERMAN], true)).toEqual({
      'de!': ['hear', 'rewrite', 'vowelling', 'answer'],
    });
  });

  it('leaves the wait for quiet to the first column', () => {
    expect(rowWait([heard, german])).toEqual(wait);
    expect(rowWait([caption()])).toBeUndefined();
  });

  it('waits for an answer before it fills the standard form', () => {
    expect(shown([heard], [HEARD, GERMAN])).toEqual({
      'ar-eg': ['hear'],
      'ar!': undefined,
      'de!': undefined,
    });
  });

  it('shows the standard sentence, or only why there is none', () => {
    const columns = tableColumns([HEARD, GERMAN], 'ar', false);
    const cell = (answered: CaptionRecord) => {
      const line = buildCaptionLines([heard, answered], [], 1)[0];
      if (line?.kind !== 'row' || !columns[1])
        throw new Error('expected a row');
      return tableCell(line.row, columns[1], columns);
    };
    expect(cell(german)?.text).toBe('أَنَا ذَاهِبٌ');

    const refused = cell(
      caption({ source: 'انا رايح', standardRule: 'the model refused' }),
    );
    expect(refused?.standardRule).toBe('the model refused');
    expect(refused?.text).toBeUndefined();
  });

  it('tells a missing standard form from a refused translation', () => {
    const varieties = [{ id: 'ar-eg', standard: 'ar' }];
    const standardRule = 'the model refused to rewrite it';
    expect(
      isUnmadeStandard(caption({ variety: 'ar', standardRule }), varieties),
    ).toBe(true);
    expect(isUnmadeStandard(caption({ standardRule }), varieties)).toBe(false);
  });
});
