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
  captionColumns,
  columnSteps,
  columnTiming,
  rowWaitQuiet,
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

describe('the caption table columns', () => {
  it('leads with the room’s own words', () => {
    expect(
      captionColumns([
        { id: 'de!', mode: 'target' },
        { id: 'ar', mode: 'source' },
        { id: 'tr!', mode: 'target' },
      ]).map((channel) => channel.id),
    ).toEqual(['ar', 'de!', 'tr!']);
  });

  describe('a column’s own steps', () => {
    const source: SessionChannel = {
      id: 'ar-eg',
      variety: 'ar-eg',
      mode: 'source',
    };
    const translation: SessionChannel = {
      id: 'de!',
      variety: 'de',
      mode: 'target',
    };
    const standard: SessionChannel = {
      id: 'ar!',
      variety: 'ar',
      mode: 'target',
    };
    const timed = caption({
      channel: 'ar!',
      variety: 'ar',
      postTranscriptionMs: 350,
      steps: [
        { step: 'upload', ms: 30 },
        { step: 'end-of-speech', ms: 700 },
        { step: 'queue', ms: 20 },
        { step: 'hear', ms: 900 },
        { step: 'rewrite', ms: 300 },
        { step: 'vowelling', ms: 50 },
        { step: 'speech-start', ms: 100 },
      ],
    });

    it('gives a translation only the work after the words were known', () => {
      expect(columnSteps(timed, translation).map((step) => step.step)).toEqual([
        'rewrite',
        'vowelling',
        'speech-start',
      ]);
      expect(columnSteps(timed, standard).map((step) => step.step)).toEqual([
        'rewrite',
        'vowelling',
        'speech-start',
      ]);
    });

    it('keeps the recording steps in the room’s own column', () => {
      expect(columnSteps(timed, source).map((step) => step.step)).toEqual([
        'upload',
        'queue',
        'hear',
        'rewrite',
        'vowelling',
        'speech-start',
      ]);
    });

    it('still hides the shared waits when no hearing step was recorded', () => {
      const withoutHearing = {
        ...timed,
        steps: timed.steps.filter((step) => step.step !== 'hear'),
      };
      expect(
        columnSteps(withoutHearing, translation).map((step) => step.step),
      ).toEqual(['rewrite', 'vowelling', 'speech-start']);
    });

    it('adds up its own steps, and names the one that closed it', () => {
      const timing = columnTiming(timed, translation);
      // 300 + 50 + 100, not the 900 the engine stored for the whole sentence.
      expect(timing.totalMs).toBe(450);
      expect(timing.last?.step).toBe('speech-start');
      // The listener's wait is the stored end-to-end number, kept beside it.
      expect(timing.sinceStartMs).toBe(900);
      expect(timed.steps).toHaveLength(7);
    });

    it('counts the recording steps in the room’s own total', () => {
      // 30 + 20 + 900 + 300 + 50 + 100: its own work, without the wait for quiet.
      expect(columnTiming(timed, source).totalMs).toBe(1_400);
      expect(columnTiming(timed, source).sinceStartMs).toBe(900);
    });

    it('falls back to the stored post-transcription time with no steps', () => {
      const timing = columnTiming({ ...timed, steps: [] }, standard);
      expect(timing.steps).toEqual([]);
      expect(timing.totalMs).toBe(350);
      expect(timing.last).toBeUndefined();
      expect(timing.sinceStartMs).toBe(900);
    });

    it('gives the room’s own column one number when it has no steps', () => {
      const { postTranscriptionMs: _missing, ...older } = timed;
      const timing = columnTiming({ ...older, steps: [] }, source);
      // Its own span is the end-to-end one, so there is nothing second to show.
      expect(timing.totalMs).toBe(older.latencyMs);
      expect(timing.sinceStartMs).toBe(older.latencyMs);
    });

    it('does not pass an end-to-end time off as a translation’s own', () => {
      const { postTranscriptionMs: _missing, ...older } = timed;
      expect(columnTiming({ ...older, steps: [] }, standard).totalMs).toBe(
        undefined,
      );
      // The room's own column starts at the speaker's pause, so the stored
      // end-to-end time is its own span.
      expect(columnTiming({ ...older, steps: [] }, source).totalMs).toBe(
        older.latencyMs,
      );
    });

    it('hands the wait for quiet to the row, from whichever cell has it', () => {
      const translationCell = caption({
        channel: 'de!',
        steps: [{ step: 'speech-start', ms: 100 }],
      });
      const sourceCell = caption({ ...timed, channel: 'ar-eg' });
      expect(rowWaitQuiet([translationCell, sourceCell])?.ms).toBe(700);
      expect(rowWaitQuiet([translationCell])).toBeUndefined();
    });
  });

  it('leaves a one-column room alone', () => {
    expect(captionColumns([{ id: 'ar', mode: 'source' }])).toEqual([
      { id: 'ar', mode: 'source' },
    ]);
  });
});
