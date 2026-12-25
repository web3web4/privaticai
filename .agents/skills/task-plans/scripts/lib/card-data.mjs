// task-plans/card-data/: what the board tracks about a card, kept apart from the artifact so an
// agent working on the task does not read it. One JSON file per card, named after the artifact's
// file name, which a move never changes. Two branches conflict in git only when both changed the
// same card.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Refused, UsageError } from "./errors.mjs";
import { CARD_DATA_DIR } from "./tree.mjs";

export const PRIORITIES = ["critical", "high", "medium", "low"];
const TEXT_FIELDS = ["owner", "ownerSession", "reviewer", "reviewerSession", "blocked"];
const FIELDS = ["priority", "rank", ...TEXT_FIELDS, "depends", "moves"];
const RANK_GAP = 1000;
// For a person who opens the folder. Short lines, so any repository's markdownlint accepts it.
const README = `# Card data

The cards are the \`.md\` files in the status folders. This folder holds what
the board tracks about them, one file per card. Commit it with the cards:
priority, owner, dependencies and history live only here.

Only \`plans.mjs\` writes these files. Edit one by hand only to resolve a git
conflict.
`;

function cardDataFileOf(root, card) {
  return join(root, CARD_DATA_DIR, `${card.replace(/\.md$/, "")}.json`);
}

export function cardDataFiles(root) {
  const dir = join(root, CARD_DATA_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json") && !name.startsWith("."))
    .sort()
    .map((name) => join(dir, name));
}

// Reads take no lock, so another process may delete a file between the listing and the read.
function textOf(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Every entry by artifact file name, plus what could not be read, which `check` reports. */
export function readCardData(root) {
  const entries = new Map();
  const problems = [];
  // One file holding every card would be ignored, and its owners and priorities silently lost.
  const single = join(root, "board.json");
  if (existsSync(single)) {
    problems.push({
      card: null,
      path: single,
      message: `card data is one file per card: write each entry to ${CARD_DATA_DIR}/<card file name without .md>.json, then delete this file`,
    });
  }
  for (const path of cardDataFiles(root)) {
    const text = textOf(path);
    if (text === null) continue;
    const card = `${basename(path, ".json")}.md`;
    let entry;
    try {
      entry = JSON.parse(text);
    } catch {
      entry = null;
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      problems.push({ card, path, message: "not a JSON object" });
      continue;
    }
    // Reads go on with the valid fields; every write is refused until the file is fixed.
    for (const [field, message] of entryProblems(entry)) {
      problems.push({ card, path, message });
      delete entry[field];
    }
    entries.set(card, { ...entry, file: card });
  }
  return { entries, problems };
}

/**
 * The card data to change and write back. A file that cannot be read (a merge marker, a bad value)
 * would be dropped by the rewrite, so the write is refused and nothing changes until it is fixed.
 */
export function readCardDataForWrite(root) {
  const data = readCardData(root);
  if (data.problems.length) {
    const lines = data.problems.slice(0, 5).map((p) => `  ${basename(p.path)}: ${p.message}`);
    throw new Refused(
      `Card data has ${data.problems.length} problem(s); acting on it could lose data. Nothing was written.\n${lines.join("\n")}\nFix it (after a git merge, keep both sides' moves), then try again.`,
    );
  }
  return data;
}

function entryProblems(entry) {
  const problems = [];
  for (const key of Object.keys(entry)) if (!FIELDS.includes(key)) problems.push([key, `unknown field "${key}"`]);
  if (entry.priority !== undefined && !PRIORITIES.includes(entry.priority))
    problems.push(["priority", `priority must be one of ${PRIORITIES.join(", ")}`]);
  if (entry.rank !== undefined && !(Number.isInteger(entry.rank) && entry.rank > 0)) problems.push(["rank", "rank must be a positive whole number"]);
  for (const name of TEXT_FIELDS) {
    if (entry[name] !== undefined && (typeof entry[name] !== "string" || !entry[name].trim())) problems.push([name, `${name} must be non-empty text`]);
  }
  if (entry.depends !== undefined && !(Array.isArray(entry.depends) && entry.depends.every((d) => typeof d === "string"))) {
    problems.push(["depends", "depends must be a list of artifact file names"]);
  }
  if (entry.moves !== undefined && !(Array.isArray(entry.moves) && entry.moves.every(validMove))) {
    problems.push(["moves", 'moves must be a list of {"at", "to"} objects, with "from", "by" and "session" optional']);
  }
  return problems;
}

function validMove(move) {
  return Boolean(move) && typeof move === "object" && typeof move.at === "string" && typeof move.to === "string";
}

// Only a changed card's file is written, and only an entry that was emptied loses its file. Data
// whose card is not found stays for `check` to report: the card may only be in the wrong folder.
export function writeCardData(root, entries) {
  for (const [card, value] of entries) {
    const entry = tidy(value);
    const path = cardDataFileOf(root, card);
    if (!Object.keys(entry).length) {
      rmSync(path, { force: true });
      continue;
    }
    const text = `${JSON.stringify(entry, null, 2)}\n`;
    if (textOf(path) === text) continue;
    mkdirSync(join(root, CARD_DATA_DIR), { recursive: true });
    const readme = join(root, CARD_DATA_DIR, "README.md");
    if (!existsSync(readme)) writeFileSync(readme, README);
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, text);
    renameSync(temp, path);
  }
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
