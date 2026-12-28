/**
 * Ollama treats a name without a tag as `:latest`, so two spellings can be one
 * model. Client-safe: no import.
 */
export function sameModel(a: string, b: string): boolean {
  const tagged = (name: string) =>
    /:[^/]*$/.test(name) ? name : `${name}:latest`;
  return tagged(a) === tagged(b);
}
