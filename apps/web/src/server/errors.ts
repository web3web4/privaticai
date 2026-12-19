/**
 * The one error a route handler translates by kind rather than by message.
 *
 * A refusal is not a failure: the server works, the request is well formed, and
 * what is missing is a state the user has to change — recording is off, so there
 * is nothing to erase; the conversation is switched off on this server. Throwing
 * this instead of a plain `Error` is how the session says so without knowing
 * anything about HTTP, and how a route answers 409 without matching on the words
 * inside a message.
 */
export class RefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RefusedError';
  }
}

/**
 * Whether a thrown value is a refusal. The name check is not redundant: a route
 * may catch a refusal that came from a module holding its own copy of the class,
 * and mistaking one for a crash would tell the user the server broke.
 */
export function isRefusal(err: unknown): err is RefusedError {
  return (
    (err instanceof RefusedError || err instanceof Error) &&
    err.name === 'RefusedError'
  );
}
