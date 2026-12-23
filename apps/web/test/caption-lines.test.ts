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
import type { CaptionRecord, SessionGap } from '@web3web4/privatic-core/types';
import {
  buildCaptionLines,
  captionColumns,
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

  it('leaves a one-column room alone', () => {
    expect(captionColumns([{ id: 'ar', mode: 'source' }])).toEqual([
      { id: 'ar', mode: 'source' },
    ]);
  });
});
