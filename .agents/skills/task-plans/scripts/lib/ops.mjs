// Every command, as a function. plans.mjs parses arguments and prints; board.mjs answers HTTP.
// Both call these, so the command line and the page follow the same rules. A function returns
// data or throws UsageError, Refused or Conflict (errors.mjs); it never prints.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { checkTree, stalePaths, staleLine } from "./check.mjs";
import { locked } from "./lock.mjs";
import { Conflict, Refused, UsageError } from "./errors.mjs";
import {
  addStep,
  fileProblems,
  frontmatter,
  outcomeFilled,
  placeholderProblems,
  setFrontmatter,
  setStep,
  stepsOf,
  summaryOf,
  template,
  validateFields,
} from "./markdown.mjs";
import { addNote, notesPath, readNotes, removeNote, takeNote } from "./notes.mjs";
import { activityOf, computeStats } from "./stats.mjs";
import {
  entryOf,
  parsePriority,
  placeCard,
  PRIORITIES,
  readState,
  readStateForWrite,
  recordMove,
  since,
  sortColumn,
  stamp,
  statePath,
  writeState,
} from "./state.mjs";
import {
  COLUMNS,
  DEFERRED,
  NEEDS_OUTCOME,
  OPEN,
  SLUG,
  collect,
  findArtifact,
  folderOf,
  readText,
  rel,
  shaOf,
} from "./tree.mjs";

// A note may carry its priority as a tag: "[critical] fix the login page".
const tagSource = `\\[(${PRIORITIES.join("|")})\\]`;
const PRIORITY_TAG = new RegExp(tagSource, "i");
const PRIORITY_TAGS = new RegExp(tagSource, "gi");

function createdOf(fields, file) {
  if (fields.created) return fields.created;
  const m = /^(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})-/.exec(file);
  return m ? `${m[1]} ${m[2]}:${m[3]}` : null;
}

function cardOf(root, a, entry) {
  const { text, sha } = readText(a.path);
  const fields = frontmatter(text) ?? {};
  const steps = stepsOf(text);
  return {
    status: a.status,
    category: a.category,
    file: a.file,
    path: rel(root, a.path),
    slug: a.slug,
    created: createdOf(fields, a.file),
    createdBy: fields.created_by || null,
    summary: summaryOf(text),
    issue: fields.issue || null,
    pr: fields.pr || null,
    stepsDone: steps.filter((s) => s.done).length,
    stepsTotal: steps.length,
    sha,
    priority: entry?.priority ?? null,
    rank: entry?.rank ?? null,
    owner: entry?.owner ?? null,
    reviewer: entry?.reviewer ?? null,
    blocked: entry?.blocked ?? null,
    depends: entry?.depends ?? [],
    moves: entry?.moves ?? [],
    since: since(entry, a.status),
  };
}

/** Every card in board order: by column, then each column's own order. */
export function cards(root, statuses = COLUMNS) {
  const { artifacts } = collect(root);
  const { entries } = readState(root);
  const all = artifacts.map((a) => cardOf(root, a, entries.get(a.file)));
  const byFile = new Map(all.map((c) => [c.file, c]));
  for (const card of all) {
    card.waitingOn = card.depends
      .map((file) => byFile.get(file))
      .filter((dep) => dep && dep.status !== "done")
      .map((dep) => ({ file: dep.file, path: dep.path, summary: dep.summary, status: dep.status }));
  }
  return statuses.flatMap((status) => sortColumn(all.filter((c) => c.status === status), status));
}

export function show(root, ref) {
  const a = findArtifact(root, ref);
  const card = cards(root).find((c) => c.file === a.file && c.status === a.status);
  const { text } = readText(a.path);
  return { ...card, content: text, steps: stepsOf(text) };
}

function guard(path, sha, what = "The file") {
  if (sha !== undefined && sha !== null && sha !== "" && readText(path).sha !== sha) {
    throw new Conflict(`${what} changed since it was read. Nothing was written.`);
  }
}

function saveState(root, entries) {
  writeState(root, entries, new Set(collect(root).artifacts.map((a) => a.file)));
}

// Whether following `depends` from `from` arrives at `target`.
function reaches(entries, from, target, seen = new Set()) {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return (entries.get(from)?.depends ?? []).some((dep) => reaches(entries, dep, target, seen));
}

function oneLine(name, value) {
  const text = String(value ?? "").trim();
  if (/[\r\n]/.test(text)) throw new UsageError(`${name} must be one line.`);
  return text;
}

function createOp(root, { category, slug, summary, by, status = "doing", priority, context, now = new Date() }) {
  if (!SLUG.test(slug ?? "")) throw new UsageError(`Slug must be lowercase words joined by hyphens: ${slug ?? ""}`);
  const text = oneLine("summary", summary);
  if (!text) throw new UsageError("A new artifact needs a summary: one line that says what the task is.");
  const author = oneLine("by", by);
  if (!author) throw new UsageError("A new artifact needs --by: your model name and version, or your name.");
  if (status !== "todo" && status !== "doing") throw new UsageError("A new artifact starts in todo/ or doing/.");
  const level = parsePriority(priority);
  const { artifacts, categories } = collect(root);
  if (!categories.has(category)) {
    const known = [...categories].sort().join(", ") || "none";
    throw new UsageError(`Unknown category "${category}". Categories here: ${known}. If AGENTS.md names a new one, create task-plans/todo/${category}/ first.`);
  }
  const open = artifacts.find((a) => OPEN.has(a.status) && a.slug === slug);
  if (open) throw new Refused(`"${slug}" is already open: ${rel(root, open.path)}. One task, one artifact.`);

  const { entries } = readStateForWrite(root);
  const folder = folderOf(root, status, category);
  // Git does not keep empty folders, so a fresh clone can lack this one.
  mkdirSync(folder, { recursive: true });
  const time = stamp(now);
  const path = join(folder, `${time.file}-${slug}.md`);
  try {
    writeFileSync(path, template({ created: time.text, by: author, summary: text, context }), { flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") throw new Refused(`${rel(root, path)} already exists.`);
    throw error;
  }
  const entry = entryOf(entries, `${time.file}-${slug}.md`);
  if (level) entry.priority = level;
  if (status === "doing") entry.owner = author;
  recordMove(entry, { at: time.text, to: status, by: author });
  saveState(root, entries);
  return { path: rel(root, path) };
}

function moveOp(root, { ref, status, category, by, before, after, now = new Date() }) {
  if (!COLUMNS.includes(status)) throw new UsageError(`Unknown status "${status}". Use ${COLUMNS.join(", ")}.`);
  const a = findArtifact(root, ref);
  if (status === DEFERRED) {
    if (category) throw new UsageError("deferred/ has no category folders.");
    if (a.status !== "todo") throw new UsageError("deferred/ sits under todo/; only an artifact in todo/ can be deferred.");
  }
  const { entries } = readStateForWrite(root);
  const who = oneLine("by", by);
  // deferred/ has no category folders, so the move into it records the category to return to.
  const remembered = entries.get(a.file)?.moves?.findLast((m) => m.to === DEFERRED && m.category)?.category;
  const target = status === DEFERRED ? null : category || a.category || remembered;
  if (status !== DEFERRED && !target) throw new UsageError("This artifact is in todo/deferred/ with no recorded category; name the category to move it back to.");
  if (target !== null && !SLUG.test(target)) throw new UsageError(`Category must be lowercase words joined by hyphens: ${target}`);

  const folder = folderOf(root, status, target);
  const from = rel(root, a.path);
  if (dirname(a.path) === resolve(folder)) return { from, to: from, unchanged: true, owner: entries.get(a.file)?.owner ?? null, stale: [] };
  if (NEEDS_OUTCOME.has(status)) {
    const text = readFileSync(a.path, "utf8");
    if (!outcomeFilled(text)) throw new Refused(`${from} has no filled ## Outcome. Write it before the move to ${status}/; nothing was moved.`);
    const unfilled = placeholderProblems(text, status);
    if (unfilled.length) throw new Refused(`${from}: ${unfilled.join("; ")}. Fix it before the move to ${status}/; nothing was moved.`);
  }
  const destination = join(folder, a.file);
  if (existsSync(destination)) throw new Refused(`${rel(root, destination)} already exists; the move would overwrite it.`);
  mkdirSync(folder, { recursive: true });
  renameSync(a.path, destination);

  const entry = entryOf(entries, a.file);
  recordMove(entry, { at: stamp(now).text, from: a.status, to: status, by: who, category: status === DEFERRED ? a.category : undefined });
  delete entry.rank;
  // Taking a card from the queue makes the mover its owner. A card returned from review or reopened
  // from done keeps its owner: the author continues the work.
  if (status === "doing" && who && (a.status === "todo" || a.status === DEFERRED || !entry.owner)) entry.owner = who;
  if (a.status === "review") delete entry.reviewer;
  // A card that finished or was handed back is no longer waiting on the answer it was blocked for.
  if (NEEDS_OUTCOME.has(status) || a.status === "review") delete entry.blocked;
  saveState(root, entries);
  if (before || after) orderOp(root, { ref: rel(root, destination), before, after });

  const real = resolve(destination);
  const stale = stalePaths(root, collect(root).artifacts)
    .filter((s) => resolve(s.target) === real)
    .map((s) => staleLine(root, s));
  return { from, to: rel(root, destination), stale };
}

function editOp(root, { ref, fields, sha }) {
  validateFields(fields);
  if (!Object.keys(fields).length) throw new UsageError("Name at least one field to change: summary, issue or pr.");
  const a = findArtifact(root, ref);
  guard(a.path, sha);
  const next = setFrontmatter(readText(a.path).text, fields);
  if (next === null) throw new Refused(`${rel(root, a.path)} has no frontmatter block to edit.`);
  writeFileSync(a.path, next);
  return { path: rel(root, a.path), fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.trim()])) };
}

function stepOp(root, { ref, n, state, sha }) {
  if (!Number.isInteger(n) || n < 1) throw new UsageError("step counts Plan items from 1.");
  if (state !== undefined && state !== "done" && state !== "open") throw new UsageError(`Unknown state "${state}". Use done or open.`);
  const a = findArtifact(root, ref);
  guard(a.path, sha);
  const { text } = readText(a.path);
  const steps = stepsOf(text);
  if (!steps.length) throw new Refused(`${rel(root, a.path)} has no "- [ ]" items under ## Plan.`);
  const item = steps.find((s) => s.n === n);
  if (!item) throw new Refused(`${rel(root, a.path)} has ${steps.length} Plan item(s); there is no item ${n}.`);
  if (state === undefined || item.done === (state === "done")) return { n, done: item.done, text: item.text, changed: false };
  writeFileSync(a.path, setStep(text, n, state));
  return { n, done: state === "done", text: item.text, changed: true };
}

function addPlanItemOp(root, { ref, text, sha }) {
  const item = oneLine("A Plan item", text);
  if (!item) throw new UsageError("A Plan item needs text.");
  const a = findArtifact(root, ref);
  guard(a.path, sha);
  const next = addStep(readText(a.path).text, item);
  if (next === null) throw new Refused(`${rel(root, a.path)} has no ## Plan section.`);
  writeFileSync(a.path, next);
  return { n: stepsOf(next).length, text: item };
}

function writeOp(root, { ref, content, sha }) {
  if (!sha) throw new UsageError("write needs --sha: the sha the file had when you read it.");
  if (typeof content !== "string" || !content.trim()) throw new UsageError("write needs the new content of the file.");
  const a = findArtifact(root, ref);
  guard(a.path, sha);
  const problems = fileProblems(content, a.status);
  if (problems.length) throw new Refused(`Not written. ${rel(root, a.path)} would break the template: ${problems.join("; ")}.`);
  writeFileSync(a.path, content);
  return { path: rel(root, a.path), sha: shaOf(Buffer.from(content, "utf8")) };
}

/** Board fields. A field left undefined is kept; an empty value clears it. */
function setOp(root, { ref, priority, owner, reviewer, blocked, depends }) {
  if ([priority, owner, reviewer, blocked, depends].every((v) => v === undefined)) {
    throw new UsageError("Name at least one field to set: priority, owner, reviewer, blocked or depends.");
  }
  const { artifacts } = collect(root);
  const a = findArtifact(root, ref, artifacts);
  const { entries } = readStateForWrite(root);
  const entry = entryOf(entries, a.file);
  if (priority !== undefined) {
    const level = parsePriority(priority);
    if (level !== entry.priority) delete entry.rank;
    entry.priority = level;
  }
  if (owner !== undefined) entry.owner = oneLine("owner", owner) || undefined;
  if (reviewer !== undefined) entry.reviewer = oneLine("reviewer", reviewer) || undefined;
  if (blocked !== undefined) entry.blocked = oneLine("blocked", blocked) || undefined;
  if (depends !== undefined) {
    const refs = (Array.isArray(depends) ? depends : String(depends).split(",")).map((r) => String(r).trim()).filter(Boolean);
    const files = [...new Set(refs.map((r) => findArtifact(root, r, artifacts).file))];
    if (files.includes(a.file)) throw new UsageError("A card cannot depend on itself.");
    const loop = files.find((file) => reaches(entries, file, a.file));
    if (loop) throw new UsageError(`${loop} already depends on this card, directly or through others; the two would wait for each other forever.`);
    entry.depends = files;
  }
  saveState(root, entries);
  const { file: _file, moves: _moves, ...fields } = entries.get(a.file);
  return { path: rel(root, a.path), ...fields };
}

function orderOp(root, { ref, before, after, top, bottom }) {
  if ([before, after, top, bottom].filter(Boolean).length !== 1) throw new UsageError("order needs one of --before CARD, --after CARD, --top, --bottom.");
  const { artifacts } = collect(root);
  const a = findArtifact(root, ref, artifacts);
  if (a.status === "done") throw new Refused("done/ is ordered by when the work finished; it has no manual order.");
  const column = cards(root, [a.status]);
  const card = column.find((c) => c.file === a.file);
  const others = column.filter((c) => c.file !== a.file);
  const anchorOf = (r) => {
    if (!r) return undefined;
    const target = findArtifact(root, r, artifacts);
    const found = others.find((c) => c.file === target.file);
    if (!found) throw new UsageError(`${rel(root, target.path)} is not in ${a.status === DEFERRED ? "todo/deferred" : a.status}/ with this card.`);
    return found;
  };
  const { entries } = readStateForWrite(root);
  placeCard(entries, card, others, { before: anchorOf(before), after: anchorOf(after), top, bottom });
  saveState(root, entries);
  const placed = cards(root, [a.status]);
  return { path: rel(root, a.path), position: placed.findIndex((c) => c.file === a.file) + 1, of: placed.length, priority: entries.get(a.file)?.priority ?? null };
}

const ready = (c) => !c.blocked && !c.waitingOn.length;
const authorOf = (c) => c.owner ?? c.moves.findLast((m) => m.to === "review")?.by ?? null;

function nothing(queue, where, category) {
  if (!queue.length) return `${where} is empty${category ? ` for ${category}` : ""}.`;
  const blocked = queue.filter((c) => c.blocked).length;
  const waiting = queue.filter((c) => !c.blocked && c.waitingOn.length).length;
  return `Nothing in ${where} is ready: ${blocked} blocked, ${waiting} waiting on another card${where === "review/" ? ", the rest are yours or held by another reviewer" : ""}.`;
}

/**
 * The next card to work on, in the person's order. For a worker (`todo`): with `by`, first a card
 * that worker holds in doing/ and can continue (returned from review, or no longer blocked), then
 * the top of todo/ that is neither blocked nor waiting. For a reviewer (`review`): first a card it
 * already reviews, then the top of review/ that someone else wrote and nobody reviews. `claim`
 * takes the card in the same locked step, so two agents never get the same one.
 */
function nextOp(root, { column = "todo", category, by, claim = false } = {}) {
  if (column !== "todo" && column !== "review") throw new UsageError("next takes todo (the default) or review.");
  const who = oneLine("by", by);
  if ((claim || column === "review") && !who) throw new UsageError(`next ${column === "review" ? "review" : "--claim"} needs --by: the name you work under.`);
  const mine = (c) => !category || c.category === category;
  if (column === "review") {
    const queue = cards(root, ["review"]).filter(mine);
    const resume = queue.find((c) => c.reviewer === who);
    if (resume) return { ...resume, action: "resume" };
    const card = queue.find((c) => ready(c) && !c.reviewer && authorOf(c) !== who);
    if (!card) throw new Refused(nothing(queue, "review/", category));
    if (!claim) return { ...card, action: "next" };
    setOp(root, { ref: card.path, reviewer: who });
    return { ...card, reviewer: who, action: "claimed" };
  }
  if (who) {
    const resume = cards(root, ["doing"]).find((c) => mine(c) && c.owner === who && ready(c));
    if (resume) return { ...resume, action: "resume" };
  }
  const queue = cards(root, ["todo"]).filter(mine);
  const card = queue.find(ready);
  if (!card) throw new Refused(nothing(queue, "todo/", category));
  if (!claim) return { ...card, action: "next" };
  const moved = moveOp(root, { ref: card.path, status: "doing", by: who });
  return { ...cards(root, ["doing"]).find((c) => c.file === card.file), action: "claimed", stale: moved.stale };
}

export function stats(root, { days = 30, now = new Date() } = {}) {
  if (!Number.isInteger(days) || days < 1) throw new UsageError("--days needs a positive whole number.");
  return computeStats(cards(root), { days, now });
}

export function activity(root, { limit = 20 } = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new UsageError("-n needs a positive whole number.");
  return activityOf(cards(root), limit);
}

export function notes(root) {
  const { entries, sha } = readNotes(root);
  return { sha, entries: entries.map(({ n, section, text, raw }) => ({ n, section, text, raw })) };
}

function noteAddOp(root, { text }) {
  return { n: addNote(root, text) };
}

function noteDropOp(root, { n, sha }) {
  const { notes: file, entry } = takeNote(root, n, sha);
  removeNote(file, entry);
  return { n, text: entry.text };
}

function plain(text) {
  return text
    .replace(PRIORITY_TAGS, "")
    .replace(/[*_`]/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugify(text) {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .split("-")
      .filter(Boolean)
      .slice(0, 6)
      .join("-") || "note"
  );
}

/** Turns note N into a todo card and removes it from notes.md. A `[high]` tag in it is its priority. */
function notePromoteOp(root, { n, sha, category, summary, slug, priority, context, by, now = new Date() }) {
  const { notes: file, entry } = takeNote(root, n, sha);
  const firstSentence = /^.+?[.!?](?=\s|$)/.exec(plain(entry.text))?.[0] ?? plain(entry.text);
  const title = oneLine("summary", summary) || firstSentence.slice(0, 120);
  const tag = PRIORITY_TAG.exec(entry.text)?.[1]?.toLowerCase();
  const made = createOp(root, {
    category,
    slug: slug || slugify(title),
    summary: title,
    by,
    status: "todo",
    priority: priority ?? tag,
    context: context?.trim() ? context : entry.raw,
    now,
  });
  removeNote(file, entry);
  return { ...made, note: n };
}

export function check(root, refs = []) {
  const { problems, artifacts, strays } = checkTree(root);
  if (!refs.length) return { lines: problems.map((p) => p.line), scope: artifacts.length };
  const wanted = new Set();
  for (const ref of refs) {
    const path = [resolve(ref), resolve(dirname(root), ref)].find((p) => existsSync(p));
    const known = [...artifacts.map((a) => a.path), ...strays.map((s) => s.path), statePath(root)];
    if (path && known.includes(realpathSync(path))) wanted.add(realpathSync(path));
    else wanted.add(findArtifact(root, ref, artifacts).path);
  }
  const lines = problems.filter((p) => wanted.has(p.path) || wanted.has(p.about)).map((p) => p.line);
  return { lines, scope: wanted.size };
}

/** Changes whenever a card, the board state or the notes change; the page polls it. */
export function version(root) {
  const parts = [];
  for (const a of collect(root).artifacts) {
    const s = statSync(a.path);
    parts.push(`${a.path}:${s.size}:${s.mtimeMs}`);
  }
  for (const path of [statePath(root), notesPath(root)]) {
    if (existsSync(path)) {
      const s = statSync(path);
      parts.push(`${path}:${s.size}:${s.mtimeMs}`);
    }
  }
  return shaOf(Buffer.from(parts.sort().join("\n"))).slice(0, 16);
}

export function categories(root) {
  return [...collect(root).categories].sort();
}

// Every write runs under the lock, so agents working in parallel never lose each other's changes.
export const create = locked(createOp);
export const move = locked(moveOp);
export const edit = locked(editOp);
export const step = locked(stepOp);
export const addPlanItem = locked(addPlanItemOp);
export const write = locked(writeOp);
export const set = locked(setOp);
export const order = locked(orderOp);
export const next = locked(nextOp);
export const noteAdd = locked(noteAddOp);
export const noteDrop = locked(noteDropOp);
export const notePromote = locked(notePromoteOp);
