// The three ways a command fails. Each maps to one exit code and one HTTP status, in plans.mjs
// and board.mjs alike, so a failure means the same thing on the command line and on the page.

/** Bad arguments: exit 2, HTTP 400. */
export class UsageError extends Error {}

/** A rule refused the change, or a check found a problem; nothing was written: exit 1, HTTP 422. */
export class Refused extends Error {}

/** The file changed since the caller read it (`--sha`); nothing was written: exit 3, HTTP 409. */
export class Conflict extends Error {}

export function exitCodeOf(error) {
  if (error instanceof UsageError) return 2;
  if (error instanceof Conflict) return 3;
  if (error instanceof Refused) return 1;
  return null;
}
