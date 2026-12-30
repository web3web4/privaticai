/**
 * The channels a room can be shown in, and what each column holds.
 *
 * This lives apart from the component for the same reason `caption-lines.ts`
 * does: the rule is the piece that can be wrong in a way nobody sees, and it has
 * nothing to do with React. Two channels that would carry the same sentence under
 * the same name make the table show one sentence twice, and React refuses to
 * render the list at all when two rows share a key.
 */
import type { VarietyDto } from '../shared/protocol';

/**
 * One language a room can be shown in, and how to ask the server for it.
 *
 * `id` is the wire format: the `!` is what makes a channel the channel's *answer*
 * rather than the room's own words, and it is part of the id so the same variety
 * can be on show twice. Derived from the server's variety list for exactly the
 * reason the mode picker is: a client component cannot read core's tables.
 */
export interface ChannelOption {
  id: string;
  /** What the row says. */
  label: string;
  /** The variety's own name for itself, shown beside the label. */
  native: string;
  /** Why this cell exists — a listener reads this when the two rows differ. */
  hint: string;
}

/**
 * Every channel a room speaking `room` can be shown in.
 *
 * The room's own words come first and are one row, named after the room: a source
 * channel shows the words exactly as the speech model heard them, so a room
 * speaking Egyptian Arabic has Egyptian words in that column. For a presenter
 * tuning the rewrite rule that is the whole point — the two columns can be read
 * against each other.
 *
 * A dialect room's standard form is a row of its own (`ar!` for an Egyptian room).
 * It costs no model call: the session already computed that sentence once for the
 * room, and every other language is translated from it.
 *
 * A channel that would produce exactly the same sentence as the room's own row is
 * left out. Offering it would let a presenter put one sentence on the screen twice
 * under two names, which looks to a listener like two different things.
 */
export function channelOptions(
  room: VarietyDto | undefined,
  varieties: readonly VarietyDto[],
): ChannelOption[] {
  if (!room) return [];
  const dialect = room.standard !== room.id;
  const options: ChannelOption[] = [
    {
      id: room.id,
      label: 'As the room said it',
      native: room.nativeName,
      hint: dialect
        ? `The words exactly as they were heard, before they are turned into ${nameOf(varieties, room.standard)}.`
        : 'The sentence as it was heard.',
    },
  ];
  if (dialect) {
    options.push({
      id: `${room.standard}!`,
      label: nameOf(varieties, room.standard),
      native: nameOf(varieties, room.standard),
      hint: `The room's own words, written in ${nameOf(varieties, room.standard)}.`,
    });
  }
  for (const variety of varieties) {
    // The room's own variety, and the standard variety of a dialect room, are
    // already offered above: as a target either one would be the same sentence
    // under the same name twice.
    if (variety.id === room.id || (dialect && variety.id === room.standard)) {
      continue;
    }
    options.push({
      id: `${variety.id}!`,
      label: nameOf(varieties, variety.id),
      native: variety.nativeName,
      hint: `The sentence in ${nameOf(varieties, variety.id)}.`,
    });
  }
  return options;
}

/** The name a variety is called on the page; the id when the list has no such row. */
export function nameOf(varieties: readonly VarietyDto[], id: string): string {
  return varieties.find((variety) => variety.id === id)?.name ?? id;
}

/**
 * What one column holds, under its language name.
 *
 * Three different things can be on show, and a reader who has opened two of them
 * has to know which is which: the words as they were heard, the room's own words
 * rewritten into the standard variety, and a real translation. Only the last is
 * a translation, and calling a rewrite one would tell a reader that nothing was
 * changed when they compare it against the heard column.
 */
export function channelKind(
  channel: { mode: string; variety: string },
  room: VarietyDto | undefined,
): string {
  if (channel.mode === 'source') return 'as the room said it';
  if (room && room.standard !== room.id && channel.variety === room.standard)
    return 'standard form';
  return 'translation';
}
