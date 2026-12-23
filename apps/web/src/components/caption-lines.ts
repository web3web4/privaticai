/**
 * The shape of the caption table: one row per part of the room, one column per
 * language.
 *
 * This lives apart from the component because the grouping is the one piece of
 * the view that can be wrong in a way nobody sees. Two languages of one sentence
 * arrive as two events with two sequence numbers, so a plain list shows one
 * sentence of the room twice and a listener reads the room as having said it
 * twice. Nothing here touches React, so the rule is testable directly.
 */
import type { CaptionRecord, SessionGap } from '@web3web4/privatic-core/types';

/** One row: one part of the room, and whatever each language made of it. */
export interface CaptionRowData {
  segment: number;
  /** When the part of the room started. */
  saidAt: number;
  /** Which cell holds which caption, by channel id. A missing cell is pending. */
  cells: Map<string, CaptionRecord>;
}

export type CaptionLine =
  { kind: 'row'; row: CaptionRowData } | { kind: 'gap'; gap: SessionGap };

/**
 * The captions grouped into one row per part of the room, newest first.
 *
 * Rows are ordered by segment number rather than by time: several parts of the
 * room can carry the same start time when the room talks over a silence, and the
 * segment number is the order the room was actually read in. A gap takes the
 * middle of the range it covers, which is where the hole belongs.
 */
export function buildCaptionLines(
  captions: readonly CaptionRecord[],
  gaps: readonly SessionGap[],
  limit: number,
): CaptionLine[] {
  const rows = new Map<number, CaptionRowData>();
  for (const caption of captions) {
    const row = rows.get(caption.segment);
    if (row) {
      row.cells.set(caption.channel, caption);
      row.saidAt = Math.min(row.saidAt, caption.saidAt);
    } else {
      rows.set(caption.segment, {
        segment: caption.segment,
        saidAt: caption.saidAt,
        cells: new Map([[caption.channel, caption]]),
      });
    }
  }

  const lines: CaptionLine[] = [...rows.values()].map((row) => ({
    kind: 'row' as const,
    row,
  }));
  for (const gap of gaps) {
    lines.push({ kind: 'gap', gap });
  }
  return lines
    .sort((left, right) => linePosition(right) - linePosition(left))
    .slice(0, limit);
}

function linePosition(line: CaptionLine): number {
  if (line.kind === 'row') return line.row.segment;
  return (line.gap.firstSegment + line.gap.lastSegment) / 2;
}

/**
 * The columns of the table, in the order a reader meets them.
 *
 * The words as the room said them lead, so the reader can see what a translation
 * was made from; after them, each language in the order the person running the
 * session opened them.
 */
export function captionColumns<T extends { mode: string }>(
  channels: readonly T[],
): T[] {
  return [
    ...channels.filter((channel) => channel.mode === 'source'),
    ...channels.filter((channel) => channel.mode !== 'source'),
  ];
}
