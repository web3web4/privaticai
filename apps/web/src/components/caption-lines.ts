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
import type {
  CaptionRecord,
  PipelineStep,
  SessionChannel,
  SessionGap,
  StepTiming,
} from '@web3web4/privatic-core/types';

/** One row: one part of the room, and whatever each language made of it. */
export interface CaptionRowData {
  segment: number;
  /** When the part of the room started. */
  saidAt: number;
  /** How long its slice of audio is. */
  audioMs?: number;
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
        ...(caption.audioMs !== undefined ? { audioMs: caption.audioMs } : {}),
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

/** The step that belongs to the table row, not to any one language. */
const WAIT_FOR_QUIET = 'end-of-speech';

/** The work every language shares, all of it done before the words were known. */
const SHARED_STEPS: readonly PipelineStep[] = [
  WAIT_FOR_QUIET,
  'upload',
  'decode',
  'queue',
];

/**
 * The steps a language column owns.
 *
 * A column is one language's work on a part of the room: the wait for quiet
 * belongs to the row, and everything before it is the same for every language,
 * so a column shows the work that started when the words were known. The words
 * as the room said them keep the steps only they went through — the recording
 * upload and the queue — because that is what made their own transcription.
 */
export function columnSteps(
  caption: CaptionRecord,
  channel: SessionChannel,
): readonly StepTiming[] {
  if (channel.mode === 'source') {
    return caption.steps.filter((step) => step.step !== WAIT_FOR_QUIET);
  }
  const hearing = caption.steps.findIndex((step) => step.step === 'hear');
  return hearing >= 0
    ? caption.steps.slice(hearing + 1)
    : caption.steps.filter((step) => !SHARED_STEPS.includes(step.step));
}

/** The wait for quiet of a part of the room, which every column shares. */
export function rowWaitQuiet(
  cells: Iterable<CaptionRecord>,
): StepTiming | undefined {
  for (const caption of cells) {
    const wait = caption.steps.find((step) => step.step === WAIT_FOR_QUIET);
    if (wait) return wait;
  }
  return undefined;
}

/** What one column of one caption shows: its steps, and their total. */
export interface ColumnTiming {
  /** Each step measured from the end of the one before it. */
  steps: readonly StepTiming[];
  /** Time from the words being known until this column's output was spoken. */
  totalMs: number | undefined;
  /** The step that closed the column, shown beside the total. */
  last: StepTiming | undefined;
  /**
   * Time from the speech stopping until this column's output was spoken, the
   * same in every column of the row: it counts the wait for quiet the row shows
   * and the work every column shares.
   */
  sinceStartMs: number | undefined;
}

/**
 * A column's timings, with the total added up from its own steps.
 *
 * The sum, not the latency the engine stored: that one starts when the speech
 * stops, so it counts the wait for quiet, which the row shows, and the work
 * every column shares. Both numbers are shown, since they answer different
 * questions: how long this language took, and how long the listener waited.
 *
 * Every column starts its own work when the words are known, so both counts
 * start there. The end-to-end number is kept as it is stored, because that is
 * the span a record without steps has: nothing separates the wait from the work.
 */
export function columnTiming(
  caption: CaptionRecord,
  channel: SessionChannel,
): ColumnTiming {
  const steps = columnSteps(caption, channel);
  if (steps.length === 0) {
    // Nothing to add up: a record from before steps were kept. A translation
    // column falls back on the number its own span always meant; the room's own
    // column has no separate number to show.
    return {
      steps,
      totalMs:
        channel.mode === 'source'
          ? caption.latencyMs
          : caption.postTranscriptionMs,
      last: undefined,
      sinceStartMs: caption.latencyMs,
    };
  }
  return {
    steps,
    totalMs: steps.reduce((total, step) => total + step.ms, 0),
    last: steps.at(-1),
    sinceStartMs: caption.latencyMs,
  };
}
