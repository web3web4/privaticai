// The board page: draws what view.mjs lays out and sends every change to the server, which runs the
// same functions as plans.mjs. The page keeps no rule of its own beyond which buttons to offer.
import {
  ALL,
  COLUMNS,
  NEXT,
  PRIORITIES,
  ageDays,
  ageText,
  dropAnchor,
  esc,
  filtering,
  lanesOf,
  layout,
  overview,
  repoLabel,
  stripFront,
  targets,
} from "./view.mjs";
import { createRenderer } from "./markdown.mjs";

// The page has a window, so raw HTML inside an artifact is cleaned rather than escaped.
const markdown = createRenderer(window);

const token = (/#([0-9a-f]{8,})/.exec(location.hash) ?? [])[1] ?? "";
// A note may carry its priority as a tag: "[critical] fix the login page".
const tagSource = `\\[(${PRIORITIES.join("|")})\\]`;
const PRIORITY_TAG = new RegExp(tagSource, "i");
const PRIORITY_TAGS = new RegExp(tagSource, "gi");
const $ = (id) => document.getElementById(id);
const ui = { q: "", cats: new Set(), prios: new Set(), blocked: false, manual: new Map() };
let data = { cards: [], categories: [], notes: { entries: [] }, version: "" };
let drawer = null; // { path, file, card, editing }
let dragging = null; // { path, status }
let promoting = null; // { n, sha } while the new-card dialog promotes a note
// The repository on screen, by id, or ALL. Null until the server names the one it started in.
let repo = new URLSearchParams(location.search).get("repo");
let repos = []; // what GET /api/repos says about each repository

const isAll = () => repo === ALL;
// What the server says about the token in this URL. The token changes at every start, so a tab or a
// bookmark left over from an earlier board is read-only, and must say so before a POST does.
let tokenOk = false;
let tokenWarned = false;
const canWrite = () => tokenOk && data.writable === true;
// Hidden until the server says this repository may be written, so no write control flashes up.
document.body.classList.add("ro");

// True when the server accepted this page's token. Returns whether the answer changed, since the
// caller decides when to redraw. A token that the current board rejects is worth one toast: the
// person has a URL that looks right.
function noteToken(payload) {
  const ok = payload?.tokenOk === true;
  if (ok) tokenWarned = false;
  else if (token && !tokenWarned) {
    tokenWarned = true;
    toast("This URL's token is not the one this board is running with, so the board is read-only. Open the URL the terminal printed.", "warn");
  }
  if (ok === tokenOk) return false;
  tokenOk = ok;
  return true;
}

async function api(path, body) {
  const init = { headers: { "x-token": token } };
  const one = repo && !isAll();
  if (body !== undefined) {
    init.method = "POST";
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(one ? { ...body, repo } : body);
  } else if (one) path += `${path.includes("?") ? "&" : "?"}repo=${encodeURIComponent(repo)}`;
  const res = await fetch(path, init);
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(payload.error || res.statusText), { status: res.status });
  return payload;
}

function toast(text, tone = "") {
  const t = $("toast");
  t.textContent = text;
  t.className = `show ${tone}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = ""), tone === "bad" ? 9000 : tone === "warn" ? 7000 : 2600);
}

function fail(error) {
  toast(error.message || String(error), "bad");
  if (error.status !== 409) return;
  // A refresh would replace the editor and lose the text being written; warn instead.
  if (drawer?.editing) $("edit-warning").hidden = false;
  else refresh(true);
}

// ---------------------------------------------------------------- loading and live refresh

async function load() {
  const want = repo;
  let next;
  if (isAll()) {
    const across = await api("/api/overview");
    noteToken(across);
    const trees = across.repos;
    const broken = trees.filter((t) => t.error).map((t) => `${t.id}: ${t.error}`);
    next = { cards: trees.flatMap((t) => t.cards.map((c) => ({ ...c, repo: t.id }))), trees, categories: [], notes: { entries: [] }, version: versionOfAll(), writable: false, broken };
  } else {
    next = await api("/api/board");
    noteToken(next);
  }
  // The person may have picked another repository while this one loaded.
  if (want !== repo) return;
  data = next;
  render();
}

const versionOfAll = () => repos.map((r) => `${r.id}:${r.version ?? r.error}`).join(" ");

async function loadRepos() {
  const r = await api("/api/repos");
  noteToken(r);
  repos = r.repos;
  if (repo === null || (!isAll() && !repos.some((x) => x.id === repo))) {
    if (repo !== null) toast(`No repository "${repo}" on this board; showing ${r.start}.`, "warn");
    repo = r.start;
    history.replaceState(null, "", `?repo=${encodeURIComponent(repo)}${location.hash}`);
  }
  renderPicker();
}

function renderPicker() {
  const pick = $("repo");
  document.body.classList.toggle("one", repos.length < 2);
  const sum = (k) => repos.reduce((n, r) => n + (r.counts?.[k] ?? 0), 0);
  const options = [
    `<option value="${ALL}">all repositories · ${sum("doing")} doing · ${sum("review")} review</option>`,
    ...repos.map((r) => `<option value="${esc(r.id)}" title="${esc(r.path)}${r.reason ? ` (read-only: ${esc(r.reason)})` : ""}">${esc(repoLabel(r))}</option>`),
  ].join("");
  // Rebuilding an open select closes it under the pointer; only rebuild when a line changed.
  if (pick.dataset.options !== options) {
    pick.innerHTML = options;
    pick.dataset.options = options;
  }
  pick.value = repo;
}

async function selectRepo(id) {
  if (id === repo) return;
  repo = id;
  history.pushState(null, "", `?repo=${encodeURIComponent(id)}${location.hash}`);
  await showRepo();
}

async function showRepo() {
  closeDrawer();
  Object.assign(ui, { q: "", blocked: false });
  ui.cats.clear();
  ui.prios.clear();
  ui.manual.clear();
  $("q").value = "";
  renderPicker();
  await load();
}

async function refresh(force = false) {
  await load();
  if (drawer && (force || !drawer.editing)) await openDrawer(drawer.path, { keepScroll: true }).catch(() => closeDrawer());
}

// What the drawer shows, so a change by someone else redraws it.
const signature = (c) => JSON.stringify([c.path, c.sha, c.priority, c.owner, c.reviewer, c.blocked, c.depends, c.moves.length]);

let pollFailed = false;
async function poll() {
  try {
    const r = await api("/api/repos");
    // The board may have been restarted with a new token since the page loaded.
    const changed = noteToken(r);
    repos = r.repos;
    renderPicker();
    if (pollFailed) toast("Board server is back.");
    pollFailed = false;
    $("live").className = "live on";
    const version = isAll() ? versionOfAll() : repos.find((r) => r.id === repo)?.version;
    if ((version !== data.version || changed) && !dragging && !document.querySelector("dialog[open]")) {
      await load();
      // Follow the card by its file name: an agent may have moved it to another column.
      const after = drawer && data.cards.find((c) => c.file === drawer.file);
      if (drawer && !after) closeDrawer();
      else if (drawer && signature(after) !== signature(drawer.card)) {
        const field = document.activeElement;
        const typing = $("drawer").contains(field) && /^(INPUT|SELECT|TEXTAREA)$/.test(field.tagName);
        if (drawer.editing) $("edit-warning").hidden = false;
        // Redrawing now would throw away what is being typed; saving sends only the changed fields.
        else if (typing) toast("This card changed on disk while you were typing.", "warn");
        else await openDrawer(after.path, { keepScroll: true });
      }
    }
  } catch {
    if (!pollFailed) toast("Lost the board server. Start board.mjs again; the page reconnects.", "bad");
    pollFailed = true;
    $("live").className = "live off";
  }
}

// ---------------------------------------------------------------- board

function render() {
  // Between picking "all repositories" and its data arriving, there is nothing to draw yet.
  if (isAll() && !data.trees) return;
  const columns = isAll() ? overview(data.trees, ui) : layout(data, ui);
  document.body.classList.toggle("ro", !canWrite());
  document.body.classList.toggle("all", isAll());
  document.title = `${isAll() ? "all repositories" : repo} · task-plans`;
  // A redraw replaces the note box; keep what is being typed in it, and the focus.
  const typing = $("note-text");
  const draft = typing?.value ?? "";
  const focused = typing && document.activeElement === typing;
  $("board").innerHTML = columns.map(column).join("");
  if ($("note-text")) $("note-text").value = draft;
  if (focused) $("note-text")?.focus();
  const counts = columns
    .filter((c) => c.key !== "notes")
    .map((c) => `${c.title} ${c.wip ? `${c.total}/${c.wip.limit}` : c.total}`)
    .join("  ·  ");
  const modes = [];
  if (isAll()) modes.push(`across ${data.trees.length} repositories${data.broken.length ? `  ·  unreadable: ${data.broken.join("; ")}` : ""}`);
  // A token this board rejects stops every write, in every view, so it is named even across repositories.
  if (!tokenOk) modes.push(token ? "read-only: this URL's token is not the one this board printed" : "read-only");
  else if (!isAll() && !data.writable) modes.push(`read-only: ${data.reason}`);
  const mode = modes.map((m) => `  ·  ${m}`).join("");
  $("counts").textContent = counts + mode;
  renderChips();
}

function column(c) {
  const n = filtering(ui) && c.count !== c.total ? `${c.count}/${c.total}` : String(c.total);
  const wip = c.wip ? `<span class="wip${c.wip.over ? " over" : ""}" title="work in progress limit">${c.total}/${c.wip.limit}</span>` : "";
  const label = `<span class=dot></span><span class=name>${esc(c.title)}</span>${wip || `<span class=n>${esc(n)}</span>`}`;
  const head = c.togglable
    ? `<button type=button class=colhead data-col=${c.key} aria-expanded=${c.open && !c.folded}>${label}<span class=caret aria-hidden=true>${c.open && !c.folded ? "−" : "+"}</span></button>`
    : `<span class=colhead>${label}</span>`;
  let body;
  if (c.key === "notes") body = notesBody(c);
  else if (!c.items.length) body = c.open ? `<p class=empty>${filtering(ui) ? "no match" : "empty"}</p>` : "";
  else if (c.byRepo) {
    body = lanesOf(c.items, "repo")
      .map((lane) => `<p class="lane repo">${esc(lane.key)}</p>${lane.cards.map(card).join("")}`)
      .join("");
  } else if (c.lanes) {
    body = lanesOf(c.items)
      .map((lane) => `<p class="lane p-${esc(lane.key.toLowerCase())}">${lane.key === "none" ? "no priority" : esc(lane.key)}</p>${lane.cards.map(card).join("")}`)
      .join("");
  } else body = c.items.map(card).join("");
  const more = c.folded ? `<button type=button class=more data-col=${c.key}>show ${c.hidden} more</button>` : "";
  const classes = ["col", c.rail && "rail", c.rail && c.open && "open"].filter(Boolean).join(" ");
  return `<section class="${classes}" data-status=${c.key}><h2>${head}</h2><div class=cards>${body}${more}</div></section>`;
}

function card(c) {
  const days = ageDays(c);
  const flags = [
    c.priority ? `<span class="prio p-${esc(c.priority.toLowerCase())}">${esc(c.priority)}</span>` : "",
    c.blocked ? `<span class=flag-blocked title="${esc(c.blocked)}">blocked</span>` : "",
    c.waitingOn?.length ? `<span class=flag-wait title="waits on: ${esc(c.waitingOn.map((d) => d.summary).join("; "))}">waits on ${c.waitingOn.length}</span>` : "",
    days !== null ? `<span class=age title="in this column since ${esc(c.since ?? c.created)}">${ageText(days)}</span>` : "",
  ].join("");
  const meta = [
    c.category ? `<b class=cat>${esc(c.category)}</b>` : "",
    `<span>${esc(c.slug)}</span>`,
    c.owner ? `<span title=owner>@${esc(c.owner)}</span>` : "",
    c.reviewer ? `<span title=reviewer>review: @${esc(c.reviewer)}</span>` : "",
    c.issue ? `<span>#${esc(c.issue)}</span>` : "",
    c.pr ? `<span>PR ${esc(c.pr)}</span>` : "",
  ].join("");
  const plan = c.stepsTotal
    ? `<div class=plan><meter min=0 max=${c.stepsTotal} value=${c.stepsDone}></meter><span>${c.stepsDone}/${c.stepsTotal}</span></div>`
    : "";
  const moves = (NEXT[c.status] ?? []).map((to) => `<button type=button data-act=move data-to=${to}>${to}</button>`).join("");
  const where = c.repo ? ` data-repo="${esc(c.repo)}"` : "";
  return `<article class=card data-path="${esc(c.path)}" data-status=${c.status}${where} draggable=${canWrite() ? "true" : "false"}>
    ${flags ? `<div class=flags>${flags}</div>` : ""}
    <button type=button class=title data-act=open>${esc(c.summary || c.slug)}</button>
    <div class=meta>${meta}</div>${plan}
    <div class="acts w"><span class=mv>move</span>${moves}</div></article>`;
}

function notesBody(c) {
  const add = `<form id=note-form class="note-add w"><input id=note-text placeholder="add a note" aria-label="new note"><button>add</button></form>`;
  if (!c.open) return "";
  let section;
  const items = c.items
    .map((note) => {
      const head = note.section && note.section !== section ? `<p class=lane>${esc(note.section)}</p>` : "";
      section = note.section;
      return `${head}<article class="card note" data-n=${note.n}><p>${markdown.renderInline(note.text)}</p>
        <div class="acts w"><button type=button data-act=promote>promote</button><button type=button data-act=drop>drop</button></div></article>`;
    })
    .join("");
  return add + (items || `<p class=empty>${filtering(ui) ? "no match" : "no notes"}</p>`);
}

function renderChips() {
  const cats = data.categories ?? [];
  for (const c of ui.cats) if (!cats.includes(c)) ui.cats.delete(c);
  const count = (pred) => data.cards.filter(pred).length;
  $("cats").innerHTML = cats
    .map((c) => `<button type=button class=chip data-cat="${esc(c)}" aria-pressed=${ui.cats.has(c)}>${esc(c)}<i>${count((x) => x.category === c)}</i></button>`)
    .join("");
  const open = (x) => x.status !== "done";
  $("prios").innerHTML = [...PRIORITIES, "none"]
    .map((p) => `<button type=button class="chip p-${p.toLowerCase()}" data-prio=${p} aria-pressed=${ui.prios.has(p)}>${p}<i>${count((x) => open(x) && (x.priority ?? "none") === p)}</i></button>`)
    .join("");
  $("only-blocked").setAttribute("aria-pressed", String(ui.blocked));
  $("clear").hidden = !filtering(ui);
}

// ---------------------------------------------------------------- drawer

function closeDrawer() {
  drawer = null;
  $("drawer").dataset.open = "false";
}

function cardInColumn(path) {
  const c = data.cards.find((x) => x.path === path);
  const column = c ? data.cards.filter((x) => x.status === c.status) : [];
  return { c, column, index: column.findIndex((x) => x.path === path) };
}

async function openDrawer(path, { keepScroll = false } = {}) {
  const c = await api(`/api/card?path=${encodeURIComponent(path)}`);
  const scroll = $("dbody").scrollTop;
  drawer = { path: c.path, file: c.file, card: c, editing: false };
  $("drawer").dataset.open = "true";
  const where = c.status === "deferred" ? "todo/deferred" : `${c.status}/${c.category}`;
  $("dhead").innerHTML = `<div><b>${esc(c.summary || c.slug)}</b><p class=meta>${esc(where)} · ${esc(c.file)}</p></div>
    <button type=button data-act=close aria-label="close">close</button>`;
  const cats = (data.categories ?? []).map((x) => `<option${x === c.category ? " selected" : ""}>${esc(x)}</option>`).join("");
  const moveTo = targets(c.status).map((s) => `<button type=button data-act=move data-to=${s}>${s}</button>`).join("");
  const { column, index } = cardInColumn(c.path);
  const order =
    c.status === "done"
      ? ""
      : `<h3 class=lbl>Order</h3><div class="row w">
        <button type=button data-act=order data-how=top ${index <= 0 ? "disabled" : ""}>top</button>
        <button type=button data-act=order data-how=up ${index <= 0 ? "disabled" : ""}>up</button>
        <button type=button data-act=order data-how=down ${index >= column.length - 1 ? "disabled" : ""}>down</button>
        <button type=button data-act=order data-how=bottom ${index >= column.length - 1 ? "disabled" : ""}>bottom</button>
        <span class=meta>${index + 1} of ${column.length} in ${esc(c.status)}</span></div>`;
  const prio = ["none", ...PRIORITIES].map((p) => `<option${(c.priority ?? "none") === p ? " selected" : ""}>${p}</option>`).join("");
  const deps = c.depends
    .map((file) => data.cards.find((x) => x.file === file))
    .filter(Boolean)
    .map((d) => `<li><button type=button class=link data-goto="${esc(d.path)}">${esc(d.summary)}</button> <span class=meta>${esc(d.status)}</span></li>`)
    .join("");
  const steps = c.steps
    .map((s) => `<li><label><input type=checkbox data-n=${s.n}${s.done ? " checked" : ""}${canWrite() ? "" : " disabled"}> <span class=${s.done ? "done-step" : ""}>${markdown.renderInline(s.text)}</span></label></li>`)
    .join("");
  const born = c.moves[0] && !c.moves[0].from ? c.moves[0] : null;
  const history = [
    `<li><span class=meta>${esc(c.created ?? "")}</span> created${born ? ` in <b>${esc(born.to)}</b>` : ""}${c.createdBy ? ` by ${esc(c.createdBy)}` : ""}</li>`,
    ...c.moves.slice(born ? 1 : 0).map((m) => `<li><span class=meta>${esc(m.at)}</span> ${esc(m.from ?? "?")} → <b>${esc(m.to)}</b>${m.by ? ` by ${esc(m.by)}` : ""}</li>`),
  ].join("");
  $("dbody").innerHTML = `
    <div class="row w"><span class=lbl>move to</span>${moveTo}
      <label class=meta>category <select id=to-category>${cats}</select></label></div>
    ${order}
    <h3 class=lbl>Board</h3>
    <div class=grid>
      <label>priority <select id=f-priority>${prio}</select></label>
      <label>owner <input id=f-owner value="${esc(c.owner ?? "")}" placeholder="who holds it"></label>
      <label class=wide>blocked <input id=f-blocked value="${esc(c.blocked ?? "")}" placeholder="what it waits for; empty when not blocked"></label>
      <label>reviewer <input id=f-reviewer value="${esc(c.reviewer ?? "")}" placeholder="who reviews it"></label>
      <label class=wide>depends on <input id=f-depends value="${esc(dependsText(c))}" placeholder="slugs, comma separated"></label>
    </div>
    ${deps ? `<ul class=deps>${deps}</ul>` : ""}
    <div class="row w"><button type=button data-act=save-board class=primary>save board fields</button></div>
    <h3 class=lbl>Fields</h3>
    <div class=grid>
      <label class=wide>summary <input id=f-summary value="${esc(c.summary ?? "")}"></label>
      <label>issue <input id=f-issue value="${esc(c.issue ?? "")}" inputmode=numeric></label>
      <label>pr <input id=f-pr value="${esc(c.pr ?? "")}" inputmode=numeric></label>
    </div>
    <div class="row w"><button type=button data-act=save-fields class=primary>save fields</button></div>
    <h3 class=lbl>Plan <span class=meta>${c.stepsDone}/${c.stepsTotal}</span></h3>
    <ul id=steps>${steps || "<li class=empty>no checklist items under ## Plan</li>"}</ul>
    <form id=plan-form class="row w"><input id=plan-text placeholder="add a Plan item" aria-label="new Plan item"><button>add</button></form>
    <h3 class=lbl>History</h3><ul class=history>${history}</ul>
    <h3 class=lbl>File <button type=button data-act=edit class="w small">edit file</button></h3>
    <div id=file><div class=md>${markdown.render(stripFront(c.content))}</div></div>`;
  if (keepScroll) $("dbody").scrollTop = scroll;
}

// A slug names only a card not yet done, so a dependency that is done is written by its file name.
function dependsText(c) {
  return c.depends
    .map((file) => {
      const dep = data.cards.find((x) => x.file === file);
      return dep && dep.status !== "done" ? dep.slug : file.replace(/\.md$/, "");
    })
    .join(", ");
}

function editFile() {
  drawer.editing = true;
  $("file").innerHTML = `<p id=edit-warning class=warn hidden>The file changed on disk while you were editing. Saving will be refused; copy your text, then reload.</p>
    <textarea id=f-content spellcheck=false aria-label="file content">${esc(drawer.card.content)}</textarea>
    <div class=row><button type=button data-act=save-file class=primary>save file</button><button type=button data-act=cancel-edit>cancel</button></div>`;
  $("f-content").focus();
}

// ---------------------------------------------------------------- actions

async function moveCard(path, to, extra = {}) {
  const body = { path, status: to, ...extra };
  const r = await api("/api/move", body);
  if (r.stale?.length) toast(`Moved to ${to}, but ${r.stale.length} path(s) still name the old folder:\n${r.stale.join("\n")}`, "warn");
  else toast(`moved to ${to}`);
  await load();
  if (drawer) await openDrawer(r.to).catch(() => closeDrawer());
}

async function orderCard(how) {
  const { column, index } = cardInColumn(drawer.path);
  const body = { path: drawer.path };
  if (how === "top") body.top = true;
  else if (how === "bottom") body.bottom = true;
  else if (how === "up") body.before = column[index - 1].path;
  else body.after = column[index + 1].path;
  await api("/api/order", body);
  await refresh(true);
}

// A card in the view across repositories opens in its own repository, where it can be changed.
async function openCard(el) {
  const card = el.closest(".card[data-path]");
  if (card.dataset.repo) await selectRepo(card.dataset.repo);
  return openDrawer(card.dataset.path);
}

async function act(name, el) {
  const path = el.closest("[data-path]")?.dataset.path ?? drawer?.path;
  switch (name) {
    case "open":
      return openCard(el);
    case "close":
      return closeDrawer();
    case "move": {
      const current = data.cards.find((c) => c.path === path);
      const picked = el.closest("#drawer") ? $("to-category")?.value : undefined;
      const extra = {};
      if (el.dataset.to !== "deferred" && picked && (current?.status === "deferred" || picked !== current?.category)) extra.category = picked;
      return moveCard(path, el.dataset.to, extra);
    }
    case "order":
      return orderCard(el.dataset.how);
    case "save-board": {
      // Only the fields changed here are sent, so a field an agent set meanwhile is not overwritten.
      const c = drawer.card;
      const was = { priority: c.priority ?? "none", owner: c.owner ?? "", reviewer: c.reviewer ?? "", blocked: c.blocked ?? "", depends: dependsText(c) };
      const body = { path };
      for (const name of Object.keys(was)) if ($(`f-${name}`).value.trim() !== was[name]) body[name] = $(`f-${name}`).value;
      if (Object.keys(body).length === 1) return toast("nothing changed");
      await api("/api/set", body);
      toast("board fields saved");
      return refresh(true);
    }
    case "save-fields":
      await api("/api/edit", { path, sha: drawer.card.sha, summary: $("f-summary").value, issue: $("f-issue").value, pr: $("f-pr").value });
      toast("fields saved");
      return refresh(true);
    case "edit":
      return editFile();
    case "cancel-edit":
      drawer.editing = false;
      return openDrawer(path, { keepScroll: true });
    case "save-file":
      await api("/api/write", { path, sha: drawer.card.sha, content: $("f-content").value });
      toast("file saved");
      drawer.editing = false;
      return refresh(true);
    case "promote":
      return openNewDialog(data.notes.entries.find((e) => e.n === Number(el.closest("[data-n]").dataset.n)));
    case "drop": {
      const n = Number(el.closest("[data-n]").dataset.n);
      const note = data.notes.entries.find((e) => e.n === n);
      if (!confirm(`Remove this note from notes.md?\n\n${note.text.slice(0, 300)}`)) return;
      await api("/api/notes/drop", { n, sha: data.notes.sha });
      toast("note removed");
      return load();
    }
  }
}

// ---------------------------------------------------------------- dialogs

function openNewDialog(note) {
  promoting = note ? { n: note.n, sha: data.notes.sha } : null;
  const form = $("new-form");
  form.reset();
  $("new-title").textContent = note ? "Promote a note to a card" : "New card";
  $("n-category").innerHTML = (data.categories ?? []).map((c) => `<option>${esc(c)}</option>`).join("");
  $("n-priority").innerHTML = ["none", ...PRIORITIES].map((p) => `<option>${p}</option>`).join("");
  $("n-status-row").hidden = Boolean(note);
  if (note) {
    const plain = note.text.replace(PRIORITY_TAGS, "").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
    $("n-summary").value = (/^.+?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain).slice(0, 120);
    $("n-context").value = note.raw;
    $("n-priority").value = PRIORITY_TAG.exec(note.text)?.[1]?.toLowerCase() ?? "none";
  }
  $("new-dialog").showModal();
  $("n-summary").focus();
}

async function submitNew(event) {
  event.preventDefault();
  const body = {
    category: $("n-category").value,
    summary: $("n-summary").value,
    slug: $("n-slug").value.trim() || undefined,
    priority: $("n-priority").value,
    context: $("n-context").value,
  };
  const made = promoting ? await api("/api/notes/promote", { ...body, ...promoting }) : await api("/api/new", { ...body, status: $("n-status").value });
  $("new-dialog").close();
  toast(`created ${made.path}`);
  await load();
  await openDrawer(made.path);
}

async function openStats() {
  const s = await api("/api/stats");
  const cell = (k, v) => `<div class=stat><b>${esc(v)}</b><span>${esc(k)}</span></div>`;
  const list = (title, rows) =>
    rows.length ? `<h3 class=lbl>${title}</h3><ul class=deps>${rows.map((r) => `<li><button type=button class=link data-goto="${esc(r.path)}">${esc(r.summary)}</button> <span class=meta>${esc(r.extra)}</span></li>`).join("")}</ul>` : "";
  const days = (n) => (n === null ? "–" : `${n}d`);
  $("stats-body").innerHTML = `
    <div class=stats>${COLUMNS.filter((c) => c !== "notes").map((c) => cell(c, s.columns[c])).join("")}</div>
    <div class=stats>${[...PRIORITIES, "none"].map((p) => cell(`open ${p}`, s.priority[p])).join("")}</div>
    <div class=stats>${cell("finished, 7 days", s.finished.lastWeek)}${cell(`finished, ${s.days} days`, s.finished.inWindow)}${cell("median cycle", days(s.cycleDays))}${cell("median lead", days(s.leadDays))}</div>
    ${s.unrecorded ? `<p class=meta>${s.unrecorded} card(s) in done/ have no recorded move and are left out of the time-based numbers.</p>` : ""}
    ${list("Blocked", s.blocked.map((b) => ({ ...b, extra: b.blocked })))}
    ${list("Waiting on another card", s.waiting.map((w) => ({ ...w, extra: w.on.join("; ") })))}
    ${list("Longest in doing and review", s.aging.map((a) => ({ ...a, extra: `${a.status}, ${a.days}d` })))}
    ${list("Latest moves", s.recent.map((m) => ({ ...m, extra: `${m.at}, ${m.by ?? "-"}: ${m.from ?? "new"} → ${m.to}` })))}`;
  $("stats-dialog").showModal();
}

// ---------------------------------------------------------------- events

document.addEventListener("click", (e) => {
  const t = e.target;
  const chip = t.closest("[data-cat],[data-prio]");
  if (chip) {
    const [set, key] = chip.dataset.cat !== undefined ? [ui.cats, chip.dataset.cat] : [ui.prios, chip.dataset.prio];
    if (set.has(key)) set.delete(key);
    else set.add(key);
    return render();
  }
  const col = t.closest("[data-col]");
  if (col) {
    const c = layout(data, ui).find((x) => x.key === col.dataset.col);
    ui.manual.set(c.key, c.rail ? !c.open : c.folded);
    return render();
  }
  const opener = t.closest("[data-goto]");
  if (opener) {
    t.closest("dialog")?.close();
    return openDrawer(opener.dataset.goto).catch(fail);
  }
  const button = t.closest("button[data-act]");
  if (button) return act(button.dataset.act, button).catch(fail);
  const cardEl = t.closest(".card[data-path]");
  if (cardEl && !t.closest("input,select,textarea,a")) return openCard(cardEl).catch(fail);
});

document.addEventListener("change", async (e) => {
  const box = e.target.closest("#steps input[type=checkbox]");
  if (!box) return;
  try {
    await api("/api/step", { path: drawer.path, sha: drawer.card.sha, n: Number(box.dataset.n), state: box.checked ? "done" : "open" });
    await refresh(true);
  } catch (error) {
    box.checked = !box.checked;
    fail(error);
  }
});

document.addEventListener("submit", async (e) => {
  const form = e.target;
  if (form.id === "new-form") return submitNew(e).catch(fail);
  e.preventDefault();
  try {
    if (form.id === "plan-form") {
      const text = $("plan-text").value.trim();
      if (!text) return;
      await api("/api/plan", { path: drawer.path, sha: drawer.card.sha, text });
      await refresh(true);
      $("plan-text")?.focus();
    } else if (form.id === "note-form") {
      const text = $("note-text").value.trim();
      if (!text) return;
      await api("/api/notes/add", { text });
      toast("note added");
      await load();
      $("note-text")?.focus();
    }
  } catch (error) {
    fail(error);
  }
});

$("repo").addEventListener("change", (e) => selectRepo(e.target.value).catch(fail));
window.addEventListener("popstate", () => {
  repo = new URLSearchParams(location.search).get("repo") ?? repo;
  showRepo().catch(fail);
});
$("q").addEventListener("input", (e) => {
  ui.q = e.target.value;
  render();
});
$("only-blocked").addEventListener("click", () => {
  ui.blocked = !ui.blocked;
  render();
});
$("clear").addEventListener("click", clearFilters);
$("new").addEventListener("click", () => openNewDialog());
$("stats-btn").addEventListener("click", () => openStats().catch(fail));
$("new-cancel").addEventListener("click", () => $("new-dialog").close());
$("stats-close").addEventListener("click", () => $("stats-dialog").close());
$("validate").addEventListener("click", async () => {
  try {
    const r = await api("/api/check");
    $("log").textContent = r.lines.length ? r.lines.join("\n") : `OK  ${r.scope} artifact(s)`;
    $("logbox").open = true;
    toast(r.lines.length ? `check: ${r.lines.length} problem(s)` : "check: no problems", r.lines.length ? "bad" : "");
  } catch (error) {
    fail(error);
  }
});

function clearFilters() {
  ui.q = "";
  ui.cats.clear();
  ui.prios.clear();
  ui.blocked = false;
  ui.manual.clear();
  $("q").value = "";
  render();
}

// `/` and `n` work from anywhere except a field being typed in. Escape steps back one level:
// an open dialog closes itself, then the drawer, then the filters. It does not ask where the
// focus is, because clicking a card moves it.
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName ?? "");
  if (e.key === "/" && !typing) {
    e.preventDefault();
    $("q").focus();
  } else if (e.key === "n" && !typing && canWrite() && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    openNewDialog();
  } else if (e.key === "g" && !typing && repos.length > 1 && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    $("repo").focus();
  } else if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
    if (drawer?.editing) return;
    if (drawer) closeDrawer();
    else if (filtering(ui)) clearFilters();
  }
});

// ---------------------------------------------------------------- drag and drop

function mark() {
  let m = $("drop-mark");
  if (!m) {
    m = document.createElement("div");
    m.id = "drop-mark";
  }
  return m;
}

function anchorFor(colEl, y) {
  const boxes = [...colEl.querySelectorAll(".card[data-path]")]
    .filter((el) => el.dataset.path !== dragging?.path)
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { path: el.dataset.path, top: r.top, height: r.height, el };
    });
  const anchor = dropAnchor(boxes, y);
  return { anchor, boxes };
}

function dropColumn(e) {
  const col = e.target.closest?.(".col");
  return col && col.dataset.status !== "notes" && dragging ? col : null;
}

document.addEventListener("dragstart", (e) => {
  const el = e.target.closest?.(".card[data-path]");
  if (!el || !canWrite()) return;
  dragging = { path: el.dataset.path, status: el.dataset.status };
  e.dataTransfer.setData("text/plain", el.dataset.path);
  e.dataTransfer.effectAllowed = "move";
  el.classList.add("dragging");
});

document.addEventListener("dragend", (e) => {
  e.target.closest?.(".card")?.classList.remove("dragging");
  mark().remove();
  document.querySelectorAll(".dragover").forEach((el) => el.classList.remove("dragover"));
  dragging = null;
});

document.addEventListener("dragover", (e) => {
  const col = dropColumn(e);
  document.querySelectorAll(".dragover").forEach((el) => el !== col && el.classList.remove("dragover"));
  if (!col) return;
  e.preventDefault();
  col.classList.add("dragover");
  const { anchor, boxes } = anchorFor(col, e.clientY);
  if (col.dataset.status === "done" || !boxes.length) return mark().remove();
  const target = anchor.before ? boxes.find((b) => b.path === anchor.before).el : null;
  if (target) target.before(mark());
  else boxes[boxes.length - 1].el.after(mark());
});

document.addEventListener("drop", async (e) => {
  const col = dropColumn(e);
  if (!col) return;
  e.preventDefault();
  const { anchor } = anchorFor(col, e.clientY);
  const { path, status } = dragging;
  const to = col.dataset.status;
  mark().remove();
  col.classList.remove("dragover");
  try {
    if (to === status) {
      if (to === "done" || (!anchor.before && !anchor.after)) return;
      await api("/api/order", { path, ...anchor });
      await refresh(true);
    } else {
      await moveCard(path, to, to === "done" ? {} : anchor);
    }
  } catch (error) {
    fail(error);
  } finally {
    dragging = null;
  }
});

loadRepos()
  .then(load)
  .catch(fail);
setInterval(poll, 2500);
