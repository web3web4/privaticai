/**
 * Add or replace the line that says two codes are one button.
 *
 * A map learned by pressing buttons needs this: the press answered with a second
 * letter, so the two halves have to stay one control. Re-pairing the same two codes
 * rewrites the same line instead of adding one, and a code already paired with a
 * third comes back as `null` — one half cannot belong to two buttons, and the caller
 * that hears `null` leaves the map alone instead of corrupting it.
 */
export function writeRemotePair(map: string, first: string, second: string): string | null {
  const a = normalizeCode(first);
  const b = normalizeCode(second);
  if (a === '' || b === '' || a === b) return null;
  const line = pairLine(a, b);
  const kept: string[] = [];
  for (const text of map.split(/\r?\n/)) {
    const parts = text.replace(/#.*$/, '').trim().split(/\s+/);
    if ((parts[0] ?? '').toLowerCase() !== 'pair') {
      kept.push(text);
      continue;
    }
    const [x, y] = [normalizeCode(parts[1] ?? ''), normalizeCode(parts[2] ?? '')];
    if (x === '' && y === '') continue;
    if ((x === a || x === b || y === a || y === b) && !(x === a && y === b)) return null;
    if (x === a && y === b) continue;
    kept.push(text);
  }
  const body = trimMap(kept.join('\n'));
  return `${body}${body ? '\n' : ''}${line}\n`;
}

/**
 * Unbinds one key — the short press, or the held one when `hold` is set — and
 * keeps every other line in order. A map left with no binding comes back as `''`,
 * which the parser reads as the built-in map: the same thing a person gets when
 * they clear the box themselves.
 */
