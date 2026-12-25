// Flow numbers from the recorded moves. A card moved without plans.mjs has no record of when, so
// it is counted where it is, but left out of every time-based number rather than guessed.
import { PRIORITIES, parseStamp } from "./card-data.mjs";
import { COLUMNS } from "./tree.mjs";

const DAY = 24 * 60 * 60 * 1000;
const ACTIVE = ["todo", "doing", "review"];

export function daysBetween(from, to) {
  const a = parseStamp(from);
  const b = typeof to === "string" ? parseStamp(to) : to;
  return a && b ? Math.max(0, (b - a) / DAY) : null;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

function round(n) {
  return Math.round(n * 10) / 10;
}

/** The latest recorded moves across every card, newest first: what the agents did while nobody watched. */
export function activityOf(cards, limit = 20) {
  let seq = 0;
  return cards
    .flatMap((card) => (card.moves ?? []).map((m) => ({ at: m.at, by: m.by ?? null, from: m.from ?? null, to: m.to, path: card.path, summary: card.summary, seq: seq++ })))
    .sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq)
    .slice(0, limit)
    .map(({ seq: _seq, ...move }) => move);
}

export function computeStats(cards, { now = new Date(), days = 30 } = {}) {
  const columns = Object.fromEntries(COLUMNS.map((c) => [c, cards.filter((card) => card.status === c).length]));
  const active = cards.filter((card) => ACTIVE.includes(card.status));
  const priority = Object.fromEntries([...PRIORITIES, "none"].map((p) => [p, active.filter((c) => (c.priority ?? "none") === p).length]));
  const brief = (card) => ({ path: card.path, summary: card.summary, status: card.status });
  const blocked = active.filter((c) => c.blocked).map((c) => ({ ...brief(c), blocked: c.blocked }));
  const waiting = active.filter((c) => c.waitingOn?.length).map((c) => ({ ...brief(c), on: c.waitingOn.map((d) => d.summary) }));
  const aging = cards
    .filter((c) => c.status === "doing" || c.status === "review")
    .map((c) => ({ ...brief(c), days: c.since ? round(daysBetween(c.since, now)) : null }))
    .filter((c) => c.days !== null)
    .sort((a, b) => b.days - a.days)
    .slice(0, 5);
  const cutoff = now - days * DAY;
  const finished = cards.filter((c) => c.status === "done" && c.since && parseStamp(c.since) >= cutoff);
  const cycle = [];
  const lead = [];
  for (const card of finished) {
    const started = card.moves?.find((m) => m.to === "doing")?.at;
    if (started) cycle.push(daysBetween(started, card.since));
    if (card.created) lead.push(daysBetween(card.created, card.since));
  }
  return {
    days,
    columns,
    priority,
    blocked,
    waiting,
    aging,
    finished: { inWindow: finished.length, lastWeek: finished.filter((c) => parseStamp(c.since) >= now - 7 * DAY).length },
    cycleDays: median(cycle.filter((n) => n !== null)),
    leadDays: median(lead.filter((n) => n !== null)),
    unrecorded: cards.filter((c) => c.status === "done" && !c.since).length,
    recent: activityOf(cards, 8),
  };
}

export function formatActivity(moves) {
  return moves.map((m) => `${m.at}  ${m.by ?? "-"}  ${m.from ?? "(new)"} -> ${m.to}  ${m.path}`);
}

export function formatStats(s) {
  const out = [];
  out.push(COLUMNS.map((c) => `${c} ${s.columns[c]}`).join("  "));
  out.push(`open by priority: ${[...PRIORITIES, "none"].map((p) => `${p} ${s.priority[p]}`).join("  ")}`);
  const unrecorded = s.unrecorded ? ` (${s.unrecorded} in done/ have no recorded move and are not counted)` : "";
  out.push(`finished: ${s.finished.lastWeek} in 7 days, ${s.finished.inWindow} in ${s.days} days${unrecorded}`);
  const days = (n) => (n === null ? "no data" : `${n} days`);
  out.push(`median cycle (doing -> done): ${days(s.cycleDays)}   median lead (created -> done): ${days(s.leadDays)}`);
  for (const b of s.blocked) out.push(`blocked  ${b.path}  ${b.blocked}`);
  for (const w of s.waiting) out.push(`waiting  ${w.path}  on: ${w.on.join("; ")}`);
  for (const a of s.aging) out.push(`age ${a.days}d  ${a.status}  ${a.path}`);
  if (s.recent.length) out.push("recent moves (plans.mjs log shows more):", ...formatActivity(s.recent).map((l) => `  ${l}`));
  return out;
}
