/**
 * The one number that bounds how much disk the record may use, shared by the
 * two hosts and by the store's own schema so no host can accept a value another
 * host would refuse.
 *
 * A separate module with no `node:sqlite` import: a host may need the number
 * without opening a database.
 */

/** Newest analyses the record keeps; older ones are deleted. */
export const HISTORY_LIMIT_MAX = 100_000;
