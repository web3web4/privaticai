/**
 * The couple of strings the HUD derives from server data.
 *
 * They live apart from the components because the interesting part is *when*
 * each one appears, and that is worth testing without a DOM. In particular the
 * source label: the state snapshot arrives before the engine has opened a
 * source, so the placeholder is normal on first paint and must be replaced by
 * the live label the moment the engine reports one.
 */
import type {
  ConversationTurn,
  SpokenLanguage,
} from '@web3web4/privatic-core/types';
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
 * How each turn reads on a page.
 *
 * A turn is for the two people who spoke, so the words say what happened to
 * their sentence rather than what the engine counted: `language-mismatch` is
 * "wrong language" to the person whose exchange it was. Unknown values are shown
 * as-is, so a turn written by an older build is still readable.
 */
const TURN_OUTCOME_LABEL: Record<string, string> = {
  ok: 'answered',
  silent: 'nothing said',
  none: 'no sentence',
  'language-mismatch': 'wrong language',
  'too-much': 'more than a translation',
  timeout: 'ran out of time',
  error: 'model failed',
};

export function turnOutcomeLabel(outcome: string): string {
  return TURN_OUTCOME_LABEL[outcome] ?? outcome;
}

/**
 * The two lines of one exchange, in the order they happened: what was said, then
 * what it came back as. The language each is in travels with it, because two
 * people read this page and only one of them reads each line.
 *
 * The second line is missing when nothing came back, and then nothing is claimed:
 * no line is invented for the language the answer did not arrive in.
 */
export function turnLines(
  turn: ConversationTurn,
  directions: LanguageDirections,
): TurnLine[] {
  const lines: TurnLine[] = [];
  if (turn.text.trim()) {
    lines.push({
      language: turn.heard,
      text: turn.text,
      role: 'said',
      dir: directions.get(turn.heard) ?? 'ltr',
    });
  }
  if (turn.translation?.trim()) {
    lines.push({
      language: turn.answer,
      text: turn.translation,
      role: 'means',
      dir: directions.get(turn.answer) ?? 'ltr',
    });
  }
  return lines;
}

export type TextDirection = 'rtl' | 'ltr';

/**
 * Which way each language the server offered is written.
 *
 * The table is the server's because it is the same one the caption card follows;
 * a second list here would be a second answer to the same question. A stored row
 * carries only a language code, so the record pages need the direction of a
 * language the live HUD is not speaking right now — which is every row written
 * before the last switch. Codes the server did not offer are absent.
 */
export type LanguageDirections = ReadonlyMap<string, TextDirection>;

export function languageDirections(
  choices: readonly { code: SpokenLanguage; rtl: boolean }[],
): LanguageDirections {
  return new Map(
    choices.map((option) => [option.code, option.rtl ? 'rtl' : 'ltr']),
  );
}

/**
 * How a stored sentence must be tagged so a screen reader reads it in the
 * language it was written in.
 *
 * The page around it is English, so the tag belongs on the row and not on the
 * document. A row whose language this build does not offer — one written by an
 * older file, or an empty field — is left untagged, which is how such a row
 * reads today; a wrong direction is worse than none.
 */
export function rowTextTag(
  language: string,
  directions: LanguageDirections,
): { lang: string; dir: TextDirection } | Record<string, never> {
  const dir = directions.get(language);
  return dir ? { lang: language, dir } : {};
}

export interface TurnLine {
  language: SpokenLanguage;
  text: string;
  role: 'said' | 'means';
  /** Which way this line is written, so a mixed exchange is legible both ways. */
  dir: TextDirection;
}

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
export function entryTime(entry: {
  capturedAt: number;
  spokenAt: number;
}): string {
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
