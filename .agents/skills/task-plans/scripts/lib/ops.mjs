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
  readCardData,
  readCardDataForWrite,
  recordMove,
  since,
  sortColumn,
  stamp,
  cardDataFiles,
  writeCardData,
} from "./card-data.mjs";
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
    ownerSession: entry?.ownerSession ?? null,
    reviewer: entry?.reviewer ?? null,
    reviewerSession: entry?.reviewerSession ?? null,
    blocked: entry?.blocked ?? null,
    depends: entry?.depends ?? [],
    moves: entry?.moves ?? [],
    since: since(entry, a.status),
  };
}

/** Every card in board order: by column, then each column's own order. */
export function cards(root, statuses = COLUMNS) {
  return settled(() => readCards(root, statuses));
}

// Reads take no lock, so a card can be renamed between the listing and the read; then list again.
function settled(read) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return read();
    } catch (error) {
      if (error.code !== "ENOENT" || attempt === 5) throw error;
    }
  }
}

function readCards(root, statuses) {
  const { artifacts } = collect(root);
  const { entries } = readCardData(root);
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
  return settled(() => {
    const a = findArtifact(root, ref);
    const card = cards(root).find((c) => c.file === a.file && c.status === a.status);
    const { text } = readText(a.path);
    return { ...card, content: text, steps: stepsOf(text) };
  });
}

function guard(path, sha, what = "The file") {
  if (sha !== undefined && sha !== null && sha !== "" && readText(path).sha !== sha) {
    throw new Conflict(`${what} changed since it was read. Nothing was written.`);
  }
}

const handOverOf = (moves) => moves?.findLast((m) => m.to === "review");

// A move that did the work: it took the card to work on it, or handed it over. A reviewer's
// return, and a change of category, are neither.
const authored = (m) =>
  m.from !== m.to && (m.to === "review" || (m.to === "doing" && (!m.from || m.from === "todo" || m.from === DEFERRED)));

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

function createOp(root, { category, slug, summary, by, session, status = "doing", priority, context, now = new Date() }) {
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

  const { entries } = readCardDataForWrite(root);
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
  if (status === "doing") {
    entry.owner = author;
    entry.ownerSession = session;
  }
  recordMove(entry, { at: time.text, to: status, by: author, session });
  writeCardData(root, entries);
  return { path: rel(root, path) };
}

function moveOp(root, { ref, status, category, by, session, before, after, now = new Date() }) {
  if (!COLUMNS.includes(status)) throw new UsageError(`Unknown status "${status}". Use ${COLUMNS.join(", ")}.`);
  const a = findArtifact(root, ref);
  if (status === DEFERRED) {
    if (category) throw new UsageError("deferred/ has no category folders.");
    if (a.status !== "todo") throw new UsageError("deferred/ sits under todo/; only an artifact in todo/ can be deferred.");
  }
  const { entries } = readCardDataForWrite(root);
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
  // Everything that can refuse does so before the card is renamed.
  if (before && after) throw new UsageError("Name one neighbour: before or after.");
  if (before || after) {
    if (status === "done") throw new Refused("done/ is ordered by when the work finished; it has no manual order.");
    const neighbour = findArtifact(root, before || after);
    if (neighbour.status !== status || neighbour.file === a.file) throw new UsageError(`The card to place it next to is not in ${status}/. Nothing was moved.`);
  }
  mkdirSync(folder, { recursive: true });
  renameSync(a.path, destination);

  // A change of category alone is not a step in the work: the card keeps its data.
  if (status !== a.status) {
    const entry = entryOf(entries, a.file);
    recordMove(entry, { at: stamp(now).text, from: a.status, to: status, by: who, session, category: status === DEFERRED ? a.category : undefined });
    delete entry.rank;
    // Taking a card from the queue makes the mover its owner. A card returned from review or
    // reopened from done keeps its author, who continues the work: the reviewer never becomes it.
    if (status === "doing") {
      if (a.status === "todo" || a.status === DEFERRED) {
        Object.assign(entry, { owner: who || undefined, ownerSession: who ? session : undefined });
      } else if (!entry.owner) {
        const author = a.status === "review" ? handOverOf(entry.moves) : { by: who, session };
        Object.assign(entry, { owner: author?.by, ownerSession: author?.session });
      }
    }
    if (a.status === "review") {
      delete entry.reviewer;
      delete entry.reviewerSession;
    }
    // A card that finished or was handed back no longer waits on the answer it was blocked for.
    if (NEEDS_OUTCOME.has(status) || a.status === "review") delete entry.blocked;
    try {
      writeCardData(root, entries);
    } catch (error) {
      renameSync(destination, a.path);
      throw error;
    }
  }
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
  const { entries } = readCardDataForWrite(root);
  const entry = entryOf(entries, a.file);
  if (priority !== undefined) {
    const level = parsePriority(priority);
    if (level !== entry.priority) delete entry.rank;
    entry.priority = level;
  }
  // A session id belongs to the worker named, so it goes when the name changes.
  for (const [field, value] of [["owner", owner], ["reviewer", reviewer]]) {
    if (value === undefined) continue;
    const name = oneLine(field, value) || undefined;
    if (name !== entry[field]) delete entry[`${field}Session`];
    entry[field] = name;
  }
  if (blocked !== undefined) entry.blocked = oneLine("blocked", blocked) || undefined;
  if (depends !== undefined) {
    const refs = (Array.isArray(depends) ? depends : String(depends).split(",")).map((r) => String(r).trim()).filter(Boolean);
    const files = [...new Set(refs.map((r) => findArtifact(root, r, artifacts).file))];
    if (files.includes(a.file)) throw new UsageError("A card cannot depend on itself.");
    const loop = files.find((file) => reaches(entries, file, a.file));
    if (loop) throw new UsageError(`${loop} already depends on this card, directly or through others; the two would wait for each other forever.`);
    entry.depends = files;
  }
  writeCardData(root, entries);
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
  const { entries } = readCardDataForWrite(root);
  placeCard(entries, card, others, { before: anchorOf(before), after: anchorOf(after), top, bottom });
  writeCardData(root, entries);
  const placed = cards(root, [a.status]);
  return { path: rel(root, a.path), position: placed.findIndex((c) => c.file === a.file) + 1, of: placed.length, priority: entries.get(a.file)?.priority ?? null };
}

const ready = (c) => !c.blocked && !c.waitingOn.length;

// A session id settles whether two marks are the same worker when both sides have one, so a
// worker cannot become someone else by changing --by. Without it only the name can.
const sameWorker = (name, session, who) => (session && who.session ? session === who.session : name === who.by);

// Whoever holds the card, or ever worked on it or handed it over, may not review it.
function wrote(c, who) {
  return sameWorker(c.owner, c.ownerSession, who) || c.moves.some((m) => authored(m) && sameWorker(m.by, m.session, who));
}

function assign(root, card, fields) {
  const { entries } = readCardDataForWrite(root);
  Object.assign(entryOf(entries, card.file), fields);
  writeCardData(root, entries);
}

function nothing(queue, where, category) {
  if (!queue.length) return `${where} is empty${category ? ` for ${category}` : ""}.`;
  const blocked = queue.filter((c) => c.blocked).length;
  const waiting = queue.filter((c) => !c.blocked && c.waitingOn.length).length;
  return `Nothing in ${where} is ready: ${blocked} blocked, ${waiting} waiting on another card${where === "review/" ? ", the rest are yours or already have a reviewer" : ""}.`;
}

/**
 * The next card to work on. First the card this session already holds under this name (in doing/,
 * or under review). Else, in the person's order, the top of todo/ that is neither blocked nor
 * waiting, or for a reviewer the top of review/ that someone else wrote and nobody reviews.
 * `claim` takes the card in the same locked step, so two agents never get the same one.
 *
 * `resume` also takes over a card held under this name by another session: after a restart, or in
 * a harness with no session id. It is opt-in because agents name themselves after their model, so
 * that other session may be working on the card right now.
 */
function nextOp(root, { column = "todo", category, by, session, claim = false, resume = false } = {}) {
  if (column !== "todo" && column !== "review") throw new UsageError("next takes todo (the default) or review.");
  const who = { by: oneLine("by", by), session };
  if ((claim || resume || column === "review") && !who.by) {
    throw new UsageError(`next ${column === "review" ? "review" : claim ? "--claim" : "--resume"} needs --by: the name you work under.`);
  }
  // Blocks, dependencies and owners decide what may be offered, so unreadable data offers nothing.
  readCardDataForWrite(root);
  const mine = (c) => !category || c.category === category;
  const heldIn = (list, field) => {
    const named = list.filter((c) => who.by && c[field] === who.by);
    return named.find((c) => session && c[`${field}Session`] === session) ?? (resume ? named[0] : undefined);
  };
  const resumed = (card, field) => {
    const key = `${field}Session`;
    if (claim && card[key] !== (session ?? null)) assign(root, card, { [key]: session });
    return { ...card, [key]: claim ? (session ?? null) : card[key], action: "resume" };
  };
  if (column === "review") {
    const queue = cards(root, ["review"]).filter(mine);
    const held = heldIn(queue.filter((c) => ready(c) && !wrote(c, who)), "reviewer");
    if (held) return resumed(held, "reviewer");
    const card = queue.find((c) => ready(c) && !c.reviewer && !wrote(c, who));
    if (!card) throw new Refused(nothing(queue, "review/", category));
    if (!claim) return { ...card, action: "next" };
    assign(root, card, { reviewer: who.by, reviewerSession: session });
    return { ...card, reviewer: who.by, reviewerSession: session ?? null, action: "claimed" };
  }
  const held = heldIn(cards(root, ["doing"]).filter((c) => mine(c) && ready(c)), "owner");
  if (held) return resumed(held, "owner");
  const queue = cards(root, ["todo"]).filter(mine);
  const card = queue.find(ready);
  if (!card) throw new Refused(nothing(queue, "todo/", category));
  if (!claim) return { ...card, action: "next" };
  const moved = moveOp(root, { ref: card.path, status: "doing", by: who.by, session });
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
function notePromoteOp(root, { n, sha, category, summary, slug, priority, context, by, session, now = new Date() }) {
  const { notes: file, entry } = takeNote(root, n, sha);
  const firstSentence = /^.+?[.!?](?=\s|$)/.exec(plain(entry.text))?.[0] ?? plain(entry.text);
  const title = oneLine("summary", summary) || firstSentence.slice(0, 120);
  const tag = PRIORITY_TAG.exec(entry.text)?.[1]?.toLowerCase();
  const made = createOp(root, {
    category,
    slug: slug || slugify(title),
    summary: title,
    by,
    session,
    status: "todo",
    priority: priority ?? tag,
    context: context?.trim() ? context : entry.raw,
    now,
  });
  removeNote(file, entry);
  return { ...made, note: n };
}

/** How many things in the card data cannot be read; reads go on without them. */
export function dataProblems(root) {
  return readCardData(root).problems.length;
}

export function check(root, refs = []) {
  return settled(() => checkOnce(root, refs));
}

function checkOnce(root, refs) {
  const { problems, artifacts } = checkTree(root);
  if (!refs.length) return { lines: problems.map((p) => p.line), scope: artifacts.length };
  const wanted = new Set();
  for (const ref of refs) {
    const path = [resolve(ref), resolve(dirname(root), ref)].find((p) => existsSync(p));
    const known = [...artifacts.map((a) => a.path), ...problems.map((p) => p.path), ...cardDataFiles(root)];
    if (path && known.includes(realpathSync(path))) wanted.add(realpathSync(path));
    else wanted.add(findArtifact(root, ref, artifacts).path);
  }
  const lines = problems.filter((p) => wanted.has(p.path) || wanted.has(p.about)).map((p) => p.line);
  return { lines, scope: wanted.size };
}

/** Changes whenever a card, the card data or the notes change; the page polls it. */
export function version(root) {
  return settled(() => versionOnce(root));
}

function versionOnce(root) {
  const parts = [];
  for (const a of collect(root).artifacts) {
    const s = statSync(a.path);
    parts.push(`${a.path}:${s.size}:${s.mtimeMs}`);
  }
  for (const path of [...cardDataFiles(root), notesPath(root)]) {
    const s = statSync(path, { throwIfNoEntry: false });
    if (s) parts.push(`${path}:${s.size}:${s.mtimeMs}`);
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
