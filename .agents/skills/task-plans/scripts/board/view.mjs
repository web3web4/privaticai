// The board's view model: what each column shows for given data and filters. Pure functions with no
// DOM, so the same file runs in the page and in the Node tests. Rendering an artifact is
// ./markdown.mjs, which needs a window to sanitise the HTML inside it.

export const PRIORITIES = ["critical", "high", "medium", "low"];
// Screen order: the notes pile, the flow of work left to right, and the parked pile at the edge.
export const COLUMNS = ["notes", "todo", "doing", "review", "done", "deferred"];
export const RAILS = ["notes", "deferred"];
// done grows without bound; folded, it shows its newest few.
export const FOLDED = { done: 3 };
// The next steps a card offers as buttons. Dragging and the drawer reach every allowed column.
export const NEXT = { todo: ["doing"], doing: ["review"], review: ["done", "doing"], done: ["doing"], deferred: ["todo"] };
export const TITLES = { notes: "notes", todo: "todo", doing: "doing", review: "review", done: "done", deferred: "deferred" };
// The picker's value for the view across every repository; never a repository id, which has no `*`.
export const ALL = "*";
// What the view across repositories shows: the work in flight, the part that needs a person's eye.
export const OVERVIEW = ["doing", "review"];

/** Where a card may be moved to from `status`; the server enforces the same rule. */
export function targets(status) {
  if (status === "deferred") return ["todo"];
  const all = ["todo", "doing", "review", "done"].filter((s) => s !== status);
  return status === "todo" ? [...all, "deferred"] : all;
}

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const DAY = 24 * 60 * 60 * 1000;

export function parseStamp(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(text ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)) : null;
}

/** Days in the current column. A card waiting in todo/ counts from its creation. */
export function ageDays(card, now = new Date()) {
  const from = card.since ?? (card.status === "todo" || card.status === "deferred" ? card.created : null);
  const start = parseStamp(from);
  return start ? Math.max(0, Math.floor((now - start) / DAY)) : null;
}

export function ageText(days) {
  if (days === null || days === undefined) return "";
  if (days < 1) return "today";
  if (days < 14) return `${days}d`;
  return `${Math.floor(days / 7)}w`;
}

export function searchText(card) {
  return [card.slug, card.summary, card.category, card.path, card.owner, card.blocked, card.priority].filter(Boolean).join(" ").toLowerCase();
}

/**
 * Whether a card passes the filters. A category or priority chip speaks only about cards that
 * can have one, so a deferred card (no category) is not hidden by a category chip.
 */
export function matches(card, ui) {
  const q = (ui.q ?? "").trim().toLowerCase();
  if (q && !searchText(card).includes(q)) return false;
  if (ui.cats?.size && card.category && !ui.cats.has(card.category)) return false;
  if (ui.prios?.size && !ui.prios.has(card.priority ?? "none")) return false;
  if (ui.blocked && !card.blocked && !card.waitingOn?.length) return false;
  return true;
}

export function noteMatches(note, ui) {
  const q = (ui.q ?? "").trim().toLowerCase();
  if (ui.cats?.size || ui.prios?.size || ui.blocked) {
    if (!q) return false;
  }
  return !q || `${note.section ?? ""} ${note.text}`.toLowerCase().includes(q);
}

export function filtering(ui) {
  return Boolean((ui.q ?? "").trim() || ui.cats?.size || ui.prios?.size || ui.blocked);
}

/** Consecutive cards with the same priority (or another field), so a column can label its lanes. */
export function lanesOf(cards, field = "priority") {
  const lanes = [];
  for (const card of cards) {
    const key = card[field] ?? "none";
    if (!lanes.length || lanes[lanes.length - 1].key !== key) lanes.push({ key, cards: [] });
    lanes[lanes.length - 1].cards.push(card);
  }
  return lanes;
}

/**
 * Every column's content. Openness comes from three sources, in order: the person's own click
 * (`ui.manual`), then a filter that matched something in the column, then the column's default.
 */
export function layout(data, ui) {
  const busy = filtering(ui);
  return COLUMNS.map((key) => {
    const rail = RAILS.includes(key);
    const isNotes = key === "notes";
    const all = isNotes ? (data.notes?.entries ?? []) : (data.cards ?? []).filter((c) => c.status === key);
    const items = all.filter((item) => (isNotes ? noteMatches(item, ui) : matches(item, ui)));
    const fold = FOLDED[key];
    const manual = ui.manual?.get(key);
    const asked = busy && items.length > 0;
    const open = rail ? (manual ?? asked) : true;
    const expanded = fold ? (manual ?? asked) : true;
    const shown = !open ? [] : fold && !expanded ? items.slice(0, fold) : items;
    const lanes = !isNotes && key !== "done" && items.some((c) => c.priority);
    const wip = key === "doing" && data.wip ? { limit: data.wip, over: all.length > data.wip } : null;
    return {
      key,
      title: TITLES[key],
      rail,
      open,
      folded: Boolean(fold) && !expanded && items.length > fold,
      hidden: items.length - shown.length,
      total: all.length,
      count: items.length,
      items: shown,
      lanes,
      wip,
      togglable: rail || (Boolean(fold) && (items.length > fold || manual !== undefined)),
    };
  });
}

/**
 * The view across repositories: `doing` and `review` of each one, each card tagged with its
 * repository and kept in that repository's order, so a column reads as one lane per repository.
 */
export function overview(repos, ui) {
  return OVERVIEW.map((key) => {
    const all = repos.flatMap((r) => (r.cards ?? []).filter((c) => c.status === key).map((c) => ({ ...c, repo: r.id })));
    const items = all.filter((c) => matches(c, ui));
    return { key, title: TITLES[key], rail: false, open: true, folded: false, hidden: 0, total: all.length, count: items.length, items, lanes: false, byRepo: true, wip: null, togglable: false };
  });
}

/** The picker's line for one repository: its id and the work that is open in it. */
export function repoLabel(r) {
  const c = r.counts;
  const parts = c ? [`${c.doing} doing`, `${c.review} review`, c.blocked ? `${c.blocked} blocked` : ""].filter(Boolean) : ["unreadable"];
  return `${r.id} · ${parts.join(" · ")}${r.writable ? "" : " · read-only"}`;
}

/** Where a dragged card lands: before the first card whose middle is below the pointer. */
export function dropAnchor(boxes, y) {
  for (const box of boxes) if (y < box.top + box.height / 2) return { before: box.path };
  return boxes.length ? { after: boxes[boxes.length - 1].path } : {};
}

// The Fields section already shows summary, issue and pr, so the preview starts at the prose.
export function stripFront(text) {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  return m ? text.slice(m[0].length) : text;
}
