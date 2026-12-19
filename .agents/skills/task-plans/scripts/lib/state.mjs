// task-plans/board.json: what a person or an agent decides about a card, kept apart from the
// artifact so an agent working on the task does not read it. One JSON object keyed by the
// artifact's file name, which a move never changes.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Refused, UsageError } from "./errors.mjs";
import { STATE_FILE, shaOf } from "./tree.mjs";

export const PRIORITIES = ["critical", "high", "medium", "low"];
const FIELDS = ["priority", "rank", "owner", "reviewer", "blocked", "depends", "moves"];
const RANK_GAP = 1000;

export function statePath(root) {
  return join(root, STATE_FILE);
}

/** Every entry by file name, plus what could not be read, which `check` reports. */
export function readState(root) {
  const path = statePath(root);
  const entries = new Map();
  const problems = [];
  if (!existsSync(path)) return { entries, problems, sha: null };
  const bytes = readFileSync(path);
  const text = bytes.toString("utf8");

  let board;
  try {
    board = JSON.parse(text);
  } catch {
    problems.push({ card: null, message: "not a JSON object of cards" });
    return { entries, problems, sha: shaOf(bytes) };
  }
  if (!board || typeof board !== "object" || Array.isArray(board)) {
    problems.push({ card: null, message: "not a JSON object of cards" });
    return { entries, problems, sha: shaOf(bytes) };
  }

  for (const card of duplicateCards(text)) problems.push({ card, message: `${card} is in the board more than once` });
  for (const [card, entry] of Object.entries(board)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      problems.push({ card, message: "not a JSON object" });
      continue;
    }
    for (const message of entryProblems(entry)) problems.push({ card, message });
    entries.set(card, { ...entry, file: card });
  }
  return { entries, problems, sha: shaOf(bytes) };
}

// JSON.parse keeps only the last of several entries that share a key and never reports the others,
// so a hand-merged board can quietly lose a card's moves. Only the text can see the duplicate.
function duplicateCards(text) {
  const seen = new Set();
  const doubles = new Set();
  let depth = 0;
  let inString = false;
  let escaped = false;
  let token = "";
  let key = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') {
        inString = false;
        if (depth === 1) key = token;
      } else token += ch;
      continue;
    }
    if (ch === '"') {
      inString = true;
      token = "";
    } else if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") depth -= 1;
    else if (ch === ":" && depth === 1 && key !== null) {
      if (seen.has(key)) doubles.add(key);
      else seen.add(key);
      key = null;
    }
  }
  return doubles;
}

/**
 * The state to change and write back. A board that cannot be read (a merge marker, a card named
 * twice, a bad value) would be dropped or merged by the rewrite, so the write is refused and
 * nothing changes until the file is fixed.
 */
export function readStateForWrite(root) {
  const state = readState(root);
  if (state.problems.length) {
    const lines = state.problems.slice(0, 5).map((p) => `  ${p.card ? `${p.card}: ` : ""}${p.message}`);
    throw new Refused(
      `${STATE_FILE} has ${state.problems.length} problem(s); writing now would lose data. Nothing was written.\n${lines.join("\n")}\nFix the file (after a git merge, keep one entry per card with both sides' moves), then try again.`,
    );
  }
  return state;
}

function entryProblems(entry) {
  const problems = [];
  for (const key of Object.keys(entry)) if (!FIELDS.includes(key)) problems.push(`unknown field "${key}"`);
  if (entry.priority !== undefined && !PRIORITIES.includes(entry.priority))
    problems.push(`priority must be one of ${PRIORITIES.join(", ")}`);
  if (entry.rank !== undefined && !(Number.isInteger(entry.rank) && entry.rank > 0)) problems.push("rank must be a positive whole number");
  for (const name of ["owner", "reviewer", "blocked"]) {
    if (entry[name] !== undefined && (typeof entry[name] !== "string" || !entry[name].trim())) problems.push(`${name} must be non-empty text`);
  }
  if (entry.depends !== undefined && !(Array.isArray(entry.depends) && entry.depends.every((d) => typeof d === "string"))) {
    problems.push("depends must be a list of artifact file names");
  }
  if (entry.moves !== undefined && !(Array.isArray(entry.moves) && entry.moves.every(validMove))) {
    problems.push('moves must be a list of {"at", "to"} objects, with "from" and "by" optional');
  }
  return problems;
}

function validMove(move) {
  return Boolean(move) && typeof move === "object" && typeof move.at === "string" && typeof move.to === "string";
}

// Cards are keyed by file name, sorted by name, so the board reads oldest card first. An entry
// with nothing left in it is dropped; so is one whose artifact no longer exists.
export function writeState(root, entries, known) {
  const board = {};
  for (const file of [...entries.keys()].sort()) {
    if (known && !known.has(file)) continue;
    const entry = tidy(entries.get(file));
    if (Object.keys(entry).length) board[file] = entry;
  }
  const path = statePath(root);
  if (!Object.keys(board).length && !existsSync(path)) return;
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(board, null, 2)}\n`);
  renameSync(temp, path);
}

function tidy(entry) {
  const out = {};
  for (const key of FIELDS) {
    const value = entry[key];
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value) && !value.length) continue;
    out[key] = value;
  }
  return out;
}

export function entryOf(entries, file) {
  if (!entries.has(file)) entries.set(file, { file });
  return entries.get(file);
}

export function parsePriority(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text || text === "none") return undefined;
  if (!PRIORITIES.includes(text)) throw new UsageError(`Priority must be one of ${PRIORITIES.join(", ")}, or none.`);
  return text;
}

export function stamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return { file: `${day}-${pad(now.getHours())}${pad(now.getMinutes())}`, text: `${day} ${pad(now.getHours())}:${pad(now.getMinutes())}` };
}

/** "YYYY-MM-DD HH:mm" in local time, as the scripts write it. */
export function parseStamp(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(text ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)) : null;
}

export function recordMove(entry, move) {
  entry.moves = [...(entry.moves ?? []), Object.fromEntries(Object.entries(move).filter(([, v]) => v))];
}

/** When the card entered the column it is in now, if a recorded move says so. */
export function since(entry, status) {
  const last = entry?.moves?.[entry.moves.length - 1];
  return last && last.to === status ? last.at : null;
}

const priorityIndex = (card) => (card.priority ? PRIORITIES.indexOf(card.priority) : PRIORITIES.length);

/**
 * A column's order. Open columns: priority, then the rank a person gave by dragging, then oldest
 * first, so an unsorted queue is first come, first served. `done`: the newest finished first.
 */
export function sortColumn(cards, status) {
  if (status === "done") {
    const key = (card) => card.since ?? card.created ?? "";
    return [...cards].sort((a, b) => key(b).localeCompare(key(a)) || b.file.localeCompare(a.file));
  }
  return [...cards].sort(
    (a, b) =>
      priorityIndex(a) - priorityIndex(b) ||
      (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
      a.file.localeCompare(b.file),
  );
}

/**
 * Places `card` in `column` (sorted, without the card) before or after `anchor`, or at the top
 * or bottom of its own priority group. A card dropped next to another takes that card's priority:
 * that is what dropping it into another lane means. Returns the entries it changed.
 */
export function placeCard(entries, card, column, { before, after, top }) {
  const own = entryOf(entries, card.file);
  const anchor = before ?? after;
  const priority = (anchor ? anchor.priority : own.priority) ?? undefined;
  const lane = column.filter((c) => (c.priority ?? undefined) === priority);
  let index;
  if (anchor) {
    index = lane.findIndex((c) => c.file === anchor.file);
    if (index === -1) throw new UsageError("The card to place it next to is not in the same column.");
    if (after) index += 1;
  } else {
    index = top ? 0 : lane.length;
  }
  own.priority = priority;
  const ranks = lane.map((c) => c.rank);
  const prev = index > 0 ? ranks[index - 1] : 0;
  const next = index < lane.length ? ranks[index] : undefined;
  const allRanked = ranks.every((r) => Number.isInteger(r));
  // One line changes when there is room between the neighbours; otherwise the lane is renumbered.
  if (allRanked && next === undefined && (index === 0 || Number.isInteger(prev))) {
    own.rank = prev + RANK_GAP;
    return [own];
  }
  if (allRanked && Number.isInteger(next) && next - prev > 1) {
    own.rank = prev + Math.floor((next - prev) / 2);
    return [own];
  }
  const order = [...lane.slice(0, index), card, ...lane.slice(index)];
  return order.map((c, i) => {
    const entry = entryOf(entries, c.file);
    entry.rank = (i + 1) * RANK_GAP;
    return entry;
  });
}
