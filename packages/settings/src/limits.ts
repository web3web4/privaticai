/**
 * The numbers that bound what a host may accept, shared by the two hosts and by
 * the store's own schema so no host can accept a value another host would
 * refuse.
 *
 * A separate module with no `node:sqlite` import: a host may need a number
 * without opening a database.
 */

/** Newest analyses the record keeps; older ones are deleted. */
export const HISTORY_LIMIT_MAX = 100_000;

/**
 * How long a rewritten system prompt may be. A prompt is a paragraph a person
 * writes, so it is long but not unlimited; the store refuses a longer row and a
 * host must refuse the request before writing one.
 */
export const MAX_PROMPT = 4000;
