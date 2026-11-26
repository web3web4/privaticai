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
export function sourceLabel(
  stats: StatsDto | null | undefined,
  fallback?: string,
): string {
  // `||`, not `??`: an empty source id is as uninformative as a missing one.
  return stats?.source || fallback || SOURCE_PENDING;
}

/** "one thing → another thing → a third thing" for the header tagline. */
export function tagline(parts: (string | null | undefined)[]): string {
  return parts.filter((p): p is string => Boolean(p && p.trim())).join(' → ');
}
