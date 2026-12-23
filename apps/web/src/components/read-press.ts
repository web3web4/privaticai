/**
 * What one "read the camera" press accepts as its own answer, and the line it
 * shows when it gets none.
 *
 * The server gives a forced analysis no id: `POST /api/describe` answers
 * `{state:'described'}` at once, before the model has run. The answer arrives
 * later, over the same stream that carries the standing loop's sentences, and
 * `useHud` keeps only the newest caption of any mode. So a page that pressed
 * the button has to decide for itself which caption is its answer, and it has
 * to decide it without trusting the mode alone: the standing loop can be set to
 * `read` on `/`, and then every loop sentence looks like an answer.
 *
 * Two things make a caption the press's own. It is a `read` caption for a frame
 * analysed after the press. Or it is a `read` caption for the very frame the
 * engine had already reached — a press analyses the current frame again, so the
 * frame count can stand still — whose words differ from the sentence already on
 * screen. That second rule is also what stops the caption that was on screen
 * when the person pressed from being taken as the new answer. When the engine
 * re-reads an unmoved sign it produces the same words, files them away as a
 * duplicate and emits nothing at all; that is correct behaviour, not a failure,
 * and only the clock can say so.
 *
 * All of it is pure and DOM-free, so a test can drive the whole state machine
 * with two clock readings and no browser.
 */

import type { CaptionDto, SilentDto } from '../shared/protocol';

/**
 * How long to wait for the read to answer. The CLI states the same number for a
 * `--question` answer: a small vision model on a laptop GPU needs about twenty
 * seconds for a turn, and one reading of a sign is worth that wait.
 */
export const READ_WAIT_MS = 20_000;

/** A press that is still waiting for its answer. */
export interface ReadWait {
  /**
   * How many frames the engine had analysed when the press happened. A later
   * analysis — the press's own, or the standing loop's — carries a bigger
   * number. `null` when this tab had not seen a frame count yet.
   */
  readonly frame: number | null;
  /** The words on screen at that moment, so an unmoved sign is not an answer. */
  readonly shown: string | null;
  /** The moment of the press, in whichever clock the page passes to `readEnd`. */
  readonly at: number;
}

/** What to remember at the moment of the press. */
export function readWait(
  frameSeq: number | null,
  caption: CaptionDto | null,
  at: number,
): ReadWait {
  return { frame: frameSeq, shown: caption?.text.trim() || null, at };
}

/** Whether one caption is this press's answer. */
export function readAccepts(wait: ReadWait, caption: CaptionDto | null) {
  if (!caption || caption.mode !== 'read') return false;
  const text = caption.text.trim();
  if (!text) return false;
  if (wait.frame === null || caption.frameSeq > wait.frame) return true;
  return text !== wait.shown;
}

/** How one `read` press ended. */
export type ReadEnd =
  /** A sentence arrived that belongs to this press. */
  | 'answered'
  /** The camera is still looking. */
  | 'waiting'
  /** The model was given the picture and returned nothing readable. */
  | 'unusable'
  /** The model looked and found no words. */
  | 'no-result'
  /** The deadline passed with no event at all. */
  | 'quiet'
  /** No live camera, so there was never a picture to read. */
  | 'no-camera';

/**
 * The ending of one press, given the moment of the press, a later moment, and
 * what the stream has produced between them.
 */
export function readEnd(args: {
  /** The press being waited for, or `null` when none is in flight. */
  wait: ReadWait | null;
  caption: CaptionDto | null;
  /** The last "looked and found nothing", as it arrived. */
  silent: SilentDto | null;
  /** Whether a live camera was open when the press happened. */
  camera: boolean;
  /** Now, in the same clock readings as `wait.at`. */
  at: number;
}): ReadEnd {
  if (!args.camera) return 'no-camera';
  if (!args.wait) return 'quiet';
  if (readAccepts(args.wait, args.caption)) return 'answered';
  // A press clears the last "nothing", so any that is on screen now is newer
  // than the press and is about it.
  if (args.silent && args.silent.mode === 'read') {
    return args.silent.reason === 'empty' ? 'unusable' : 'no-result';
  }
  if (args.at - args.wait.at < READ_WAIT_MS) return 'waiting';
  return 'quiet';
}

/**
 * The line that explains an ending that brought no new sentence, saying only
 * why — the page puts its own link to Setup beside it. `waiting` and `answered`
 * have nothing to explain; the page words those itself.
 */
export function readStopLine(end: ReadEnd, sourceKind: string | null): string {
  switch (end) {
    case 'no-camera':
      return sourceKind === 'demo'
        ? 'The demo source draws its own pictures, so there are no real words in front of it.'
        : sourceKind === 'file'
          ? 'This is a replay of saved pictures, so there is nothing in front of the camera.'
          : 'No camera is open, so there is nothing to read.';
    case 'unusable':
      return 'The model was given the picture and sent back nothing readable. Hold the camera closer to the words and press again.';
    case 'no-result':
      return 'The camera looked and found no words. The sign may be too far away, too small, or blurred.';
    case 'quiet':
      return 'Nothing came back. The camera may not have moved since the last reading, or the model had nothing new to say. Move closer to the words and press again.';
    case 'answered':
    case 'waiting':
      return '';
  }
}
