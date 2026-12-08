/**
 * The couple of strings the HUD derives from server data.
 *
 * They live apart from the components because the interesting part is *when*
 * each one appears, and that is worth testing without a DOM. In particular the
 * source label: the state snapshot arrives before the engine has opened a
 * source, so the placeholder is normal on first paint and must be replaced by
 * the live label the moment the engine reports one.
 */
import { SOURCE_PENDING, type StatsDto } from '../shared/protocol';

/**
 * Re-exported so components can import all of their labels from one place. The
 * real definition lives in `shared/protocol.ts`, which the server also uses to
 * build `StatsDto.source` — one string, one place.
 */
export { SOURCE_PENDING };

/**
 * Where the frames are coming from, preferring the live value from `stats`
 * because `state` is only sent when a tab connects.
 */
export function sourceLabel(stats: StatsDto | null | undefined, fallback?: string): string {
  // `||`, not `??`: an empty source id is as uninformative as a missing one.
  return stats?.source || fallback || SOURCE_PENDING;
}

/**
 * How each recorded outcome reads in the history views.
 *
 * A stored row is for someone inspecting the system, so the words say what
 * happened to the frame rather than what the engine counted. Unknown values are
 * shown as-is: a file written by an older build still has to be readable.
 */
const OUTCOME_LABEL: Record<string, string> = {
  description: 'described',
  'no-result': 'nothing to say',
  empty: 'no usable text',
  deduped: 'same as previous',
  error: 'model failed',
};

export function outcomeLabel(outcome: string): string {
  return OUTCOME_LABEL[outcome] ?? outcome;
}

/** Filter choices, in the order an analysis reaches them. */
export const OUTCOME_OPTIONS: string[] = Object.keys(OUTCOME_LABEL);

/**
 * Wall-clock time of an event, 24-hour with seconds.
 *
 * A stored row is matched against what really happened in the room, so seconds
 * matter and a 12-hour clock would not survive a glance.
 */
export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/**
 * When a stored row happened: the moment it was spoken, or the moment it was
 * captured when it never reached speech.
 *
 * `spokenAt` is 0 for a frame that was not spoken — same as the previous one,
 * nothing to say, or a failed call — which is most of what the record keeps.
 * Rendering that stamp would print the epoch, so the capture time stands in.
 */
export function entryTime(entry: { capturedAt: number; spokenAt: number }): string {
  return clockTime(entry.spokenAt || entry.capturedAt);
}

/** Full local date and time, for the detail view where the day matters. */
export function fullTime(ms: number): string {
  return new Date(ms).toLocaleString();
}

/** When a row reached speech, or an explicit note that it never did. */
export function spokenTime(ms: number): string {
  return ms ? fullTime(ms) : 'Not spoken';
}

/** "one thing → another thing → a third thing" for the header tagline. */
export function tagline(parts: (string | null | undefined)[]): string {
  return parts.filter((p): p is string => Boolean(p && p.trim())).join(' → ');
}
