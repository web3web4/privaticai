/**
 * When a room that is being sent has actually gone quiet.
 *
 * A browser may stop handing over microphone samples while a tab is in the
 * background, when the machine sleeps, or when the audio device is taken by
 * another app. None of those are a reason to stop the capture, and all of them
 * look the same from here: the audio clock stopped delivering buffers. So this
 * decides what to do about that — say so once, ask the browser to restart the
 * clock, and say nothing more until either the room returns or a whole new
 * stall has to be chased.
 *
 * Pure and free of the DOM so the rule can be read and tested on its own;
 * `use-room-audio.ts` owns the clock and the audio context.
 */

/** How long without a buffer counts as the room having gone quiet. */
export const STALL_MS = 3000;

/**
 * How often to ask the browser to restart the audio clock while it stays quiet.
 * Long enough that a device which needs a moment is not poked repeatedly, short
 * enough that a stall someone else caused is chased while the talk is still on.
 */
export const RESUME_COOLDOWN_MS = 5000;

/** What a watcher remembers between ticks. */
export interface StallWatch {
  /** When the browser last handed over audio. */
  lastAudioAt: number;
  /** Whether the page has been told this stall happened. */
  warned: boolean;
  /** When the browser was last asked to restart the clock. */
  lastResumeAt: number;
}

/** What one tick of the watcher decided. */
export interface StallTick {
  watch: StallWatch;
  /** Whether the page should say the room has gone quiet. */
  quiet: boolean;
  /** Whether to ask the browser to restart the audio clock. */
  resume: boolean;
}

/** A watcher for a capture that has just opened. */
export function startWatch(now: number): StallWatch {
  // `lastResumeAt` starts one cooldown in the past so the first stall is nudged
  // at once instead of waiting for a cooldown that has not begun.
  return {
    lastAudioAt: now,
    warned: false,
    lastResumeAt: now - RESUME_COOLDOWN_MS,
  };
}

/**
 * The browser handed over audio. A stall that the page already reported is
 * over: the room is back, and the warning about it has to leave the page with
 * it, whether or not anyone did anything about it.
 */
export function hearAudio(watch: StallWatch, now: number): StallWatch {
  return { ...watch, lastAudioAt: now, warned: false };
}

/**
 * One look at a running capture.
 *
 * The warning is raised once per stall rather than once per tick: a person
 * reading a table of captions does not want it rewritten every second, and the
 * resume attempts carry on underneath it for as long as the room stays quiet.
 * When samples return, the same call clears the warning, so a stall the browser
 * recovered from on its own leaves nothing behind on the page.
 */
export function tickWatch(watch: StallWatch, now: number): StallTick {
  const quiet = now - watch.lastAudioAt >= STALL_MS;
  if (!quiet) {
    if (!watch.warned) return { watch, quiet: false, resume: false };
    return {
      watch: { ...watch, warned: false },
      quiet: false,
      resume: false,
    };
  }
  const due = now - watch.lastResumeAt >= RESUME_COOLDOWN_MS;
  return {
    watch: {
      ...watch,
      warned: true,
      lastResumeAt: due ? now : watch.lastResumeAt,
    },
    quiet: true,
    resume: due,
  };
}
