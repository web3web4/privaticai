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
  VarietyId,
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
 * A column of the table: one stage a part of the room goes through. It is heard,
 * a dialect is turned into its standard form, and that form is translated.
 */
export interface TableColumn extends SessionChannel {
  stage: 'heard' | 'standard' | 'translation';
  /** Whether the session captions into it. The standard form has a column either way. */
  onShow: boolean;
}

/**
 * The columns in the order the work happens, so a reader sees what each was made
 * from. Translations keep the order the person running the session opened them.
 *
 * `standard` is the standard variety of a dialect room, else `undefined`. A
 * listener who follows one language gets that column alone.
 */
export function tableColumns(
  channels: readonly SessionChannel[],
  standard: VarietyId | undefined,
  following: boolean,
): TableColumn[] {
  const columns = channels.map((channel): TableColumn => ({
    ...channel,
    stage:
      channel.mode === 'source'
        ? 'heard'
        : channel.variety === standard
          ? 'standard'
          : 'translation',
    onShow: true,
  }));
  const at = (stage: TableColumn['stage']) =>
    columns.filter((column) => column.stage === stage);
  const made = at('standard');
  if (
    standard !== undefined &&
    !following &&
    made.length === 0 &&
    at('translation').length > 0
  ) {
    made.push({
      id: `${standard}!`,
      variety: standard,
      mode: 'target',
      stage: 'standard',
      onShow: false,
    });
  }
  return [...at('heard'), ...made, ...at('translation')];
}

/** The silence that ended a part of the room, which no column worked for. */
export function rowWait(
  cells: Iterable<CaptionRecord>,
): StepTiming | undefined {
  for (const caption of cells) {
    const wait = caption.sharedSteps.find(
      (step) => step.step === 'end-of-speech',
    );
    if (wait) return wait;
  }
  return undefined;
}

/** What one row shows in one column. */
export interface TableCell {
  /** The caption of the column's own channel. */
  caption?: CaptionRecord;
  /** The caption this cell reached the screen with: its own, or the first answer. */
  arrived: CaptionRecord;
  /** The sentence, when there is one to show. */
  text?: string;
  /** Why the room's dialect has no standard form, when it has none. */
  standardRule?: string;
  /**
   * The work of this column's stage, and of any earlier stage that has no column
   * here, so that no time of the row goes unshown.
   */
  steps: readonly StepTiming[];
}

/** The shared steps that make the standard form of a dialect. */
const STANDARD_STEPS: ReadonlySet<PipelineStep> = new Set([
  'rewrite',
  'vowelling',
]);

/** A cell, or `undefined` while nothing that belongs in it has arrived. */
export function tableCell(
  row: CaptionRowData,
  column: TableColumn,
  columns: readonly TableColumn[],
): TableCell | undefined {
  const caption = column.onShow ? row.cells.get(column.id) : undefined;
  // Without a channel of its own, the standard form is read from the first answer
  // made from it. The `!` marks a channel that answers the room.
  const from =
    caption ??
    (column.onShow
      ? undefined
      : [...row.cells.values()]
          .filter((other) => other.channel.endsWith('!'))
          .sort((left, right) => left.seq - right.seq)[0]);
  if (!from) return undefined;

  const has = (stage: TableColumn['stage']) =>
    columns.some((other) => other.stage === stage);
  const shared = from.sharedSteps.filter(
    (step) => step.step !== 'end-of-speech',
  );
  const heard = shared.filter((step) => !STANDARD_STEPS.has(step.step));
  const standard = shared.filter((step) => STANDARD_STEPS.has(step.step));
  // The standard form's time goes to its own column, or to each translation when
  // there is none. Without a column for the words heard, their time goes there too.
  const takesStandard =
    column.stage === 'standard' ||
    (column.stage === 'translation' && !has('standard'));
  const takesHeard =
    column.stage === 'heard' || (takesStandard && !has('heard'));
  const earlier = [
    ...(takesHeard ? heard : []),
    ...(takesStandard ? standard : []),
  ];
  // A refused standard form leaves only the room's words, which have a column.
  const text =
    caption?.text ??
    (from.standardRule === undefined ? from.source : undefined);
  return {
    ...(caption ? { caption } : {}),
    arrived: from,
    ...(text === undefined ? {} : { text }),
    ...(from.standardRule === undefined
      ? {}
      : { standardRule: from.standardRule }),
    steps: [...earlier, ...(caption?.steps ?? [])],
  };
}

/**
 * Whether this is the standard-form channel showing the room's own words because
 * no standard form was made.
 */
export function isUnmadeStandard(
  caption: CaptionRecord,
  varieties: readonly { id: string; standard: string }[],
): boolean {
  const room = varieties.find((row) => row.id === caption.roomVariety);
  return (
    caption.standardRule !== undefined && caption.variety === room?.standard
  );
}
