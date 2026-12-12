---
created: 2026-12-11 12:25
created_by: '[AI: Claude]'
issue:
pr:
edits:
  - date: 2026-12-11 14:05
    author: Strata - unsloth-q8_0
  - date: 2026-12-12 14:10
    author: Strata - unsloth-q8_0
---

## Context

The user reports "after some changes, it is flickering again" — the web app, on the
dev server (`pnpm web`), the whole page. The fix of
[2026-12-09-2056-hud-frame-flicker.md](./2026-12-09-2056-hud-frame-flicker.md) is
still in the tree:
`apps/web/src/components/frame-view.tsx` keeps one `<img>` alive in a box that
reserves its own `aspect-ratio`. What has changed since is the host: eight routes,
each a server `page.tsx` rendering a client board inside `<AppShell>` (nav rail +
always-on status line).

Two different things can flicker and they have different causes: the layout moves
under a stable document, or the document is replaced. The user's answer to which one
they see was "the whole page".

## Plan

- [x] Confirm the surface: dev or built host, reload or layout movement.
- [x] Measure every board with frames flowing — `layout-shift` with its sources,
      `<img>` mounts, document loads — and rule the 2026-12-09 cause in or out.
- [x] Rule the reload loop in or out for a closed conversation, and separate it from
      any layout movement.
- [x] Close the rail hydration defect: the first client render must not disagree with
      the served HTML about which sections exist.
- [x] Decide what a closed feature looks like in the rail (user's choice: **list it,
      greyed out**, so the rail never changes size).
- [x] Lock the new invariant in `apps/web/test/shell.test.ts`.
- [x] Keep live docs in step: `docs/ARCHITECTURE.md`, `docs/DESIGN-DECISIONS.md`,
      `docs/VERIFICATION.md`.
- [x] Quality gates: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`,
      `pnpm format`, `pnpm lint:md`, `pnpm run once -- --demo --plain --mute`.

## Rationale

**The rail was the mismatch.** `app-shell.tsx` built the rail with
`navSections({ talk })`, which removes the section whose feature this server closed.
Every web route is prerendered — `.next/prerender-manifest.json` lists all eight — so
the served HTML always says the conversation is open (`hud.runtime` is null during
that pass) while a server started with `PRIVATIC_TALK=0` says otherwise in its first
snapshot. The document arrives with eight rail rows, the browser's first render has
seven, and React answers that disagreement by throwing the document away and drawing
the page again. In dev, the dev server then reloads it: about twenty page loads a
second, the whole page flashing. The dev console said so — `Hydration failed because
the server rendered text didn't match the client. As a result this tree will be
regenerated on the client` — and pointed at the nav rail, with `/talk` present on one
side and absent on the other.

**Measured, same tab, same server, only the rail differing** (full table in
`docs/VERIFICATION.md` → rail pass):

| Rail                            | Host         | DOM rows (HTML has 8) | Documents, 12 s, one tab |
| ------------------------------- | ------------ | --------------------- | ------------------------ |
| dropped the closed row (before) | `next dev`   | 7, `/talk` gone       | +263                     |
| lists it, muted (after)         | `next dev`   | 8                     | +0                       |
| dropped the closed row (before) | `next start` | 7, `/talk` gone       | +0, once per load        |
| lists it, muted (after)         | `next start` | 8                     | +0                       |

**Two readings that cost time, and are worth keeping:**

- A document rate is a product reading, not a traffic reading. The looping tab drove
  22 page loads a second; the same server with zero attached tabs served 0 in 12 s.
  So count `GET / 200` with exactly one tab attached: above ~1/s the page is redrawing
  itself. (An earlier reading in this artifact blamed the browser tooling for a
  similar storm; with the tabs closed the rate was not 0 then, which is what made the
  loop look client-independent. It was a page the tooling had not released.)
- Fixing the code does not stop a loop that is already running: restoring the rail
  under a live dev server left the storm going. The after-measurement needs a fresh
  server and a fresh tab.

**Why the fix changes a row's look and not its existence.** Any element list or text
in the shell that depends on a runtime value re-creates this bug, because the
prerendered document cannot know the value. Attributes are the only safe surface:
React patches them without discarding the document. So `railSections()` always
returns all eight entries and a closed one carries `closed: '<reason>'`, which the
rail renders as `data-closed`, `aria-disabled="true"` and a `title`. The route stays
mounted, so a bookmarked `/talk` still explains itself instead of failing to load.

**Alternatives rejected.** Keeping the row but rendering it as plain text (a
non-link) changes the element list — same bug. Gating the whole shell behind the
first snapshot (a spinner) trades a flash for a blank page and hides the rail from
someone who has not yet got a snapshot. Making the pages dynamic
(`force-dynamic`) so the server can render the live rail is a host-wide change to
how the app is served, for a row that costs one CSS rule.

## Outcome

A feature the server closed no longer leaves the nav rail; it is listed like every
other section, muted to the opacity a disabled control already uses, with the reason
in its tooltip. The whole-page redraw that came with removing the row is gone,
measured before and after in both hosts.

This closed the mismatch, **not** the reload storm the user was seeing: that was the
dev bundler. See "Correction" at the end.

- `apps/web/src/components/nav.ts` — `navSections()` (which filtered) is now
  `railSections(open): RailEntry[]`, which maps every `NAV` entry to
  `{ href, label, closed }`; the words for a closed feature live in a `CLOSED` table
  next to the sections they describe, so nav stays the single source of rail wording.
- `apps/web/src/components/app-shell.tsx` — renders all entries and puts the closed
  state on the `<Link>` as `data-closed`, `aria-disabled` and `title`.
- `apps/web/src/app/globals.css` — `a[data-closed]:not([aria-current='page']) {
opacity: 0.45 }`, placed after the hover rule and written so the section you are
  standing in is still shown as current while it is closed.
- `apps/web/test/shell.test.ts` — the rail test now locks the new invariant: all
  eight hrefs whatever the server closed, only `/talk` marked, its reason naming
  `PRIVATIC_TALK`, and every other row unmarked.
- Live docs updated where they stated the old behaviour: `docs/ARCHITECTURE.md`
  (module table), `docs/DESIGN-DECISIONS.md` (D40 and the cross-reference in D24's
  hydration trap), `docs/VERIFICATION.md` (the `PRIVATIC_TALK=0` paragraph plus a new
  dated pass section with the numbers and a re-run recipe).

Verified in dev and in a production build with `PRIVATIC_TALK=0`, one attached tab,
all eight routes: eight rows each, `/talk` at `opacity: 0.45` with `data-closed`,
`aria-disabled="true"` and its reason; standing on `/talk` it is still the current
section; zero `Hydration` lines, zero compiles, no document growth over 12 s. With
the conversation open, no row carries the closed attributes and every row is at
`opacity: 1` — an open server renders exactly the rail it rendered before.

Gates: `pnpm typecheck` 10/10, `pnpm build` 6/6, `pnpm test` 1155 passed (web 401),
`pnpm lint`, `pnpm format:check`, `pnpm lint:md` 0 issues, `pnpm run once -- --demo
--plain --mute` exit 0, plus `--mode guide` producing a spoken sentence.

### Notes

- **The one-time load jump is still there, and it is not this bug.** Every page load
  shifts once at ~35 ms — 0.31–0.34 CLS, 0.56 on `/diagnostics`. Its sources are the
  status line and what hangs below it: the served header holds two chips (`Engine`,
  `Link`), the hydrated one holds nine, so the header grows from one row to four and
  `div.app-body` drops 43 px. This is the "one-time load jump" the 2026-12-09 pass
  left untouched; reserving the status line's height is its own change and is now
  written up in `task-plans/todo/scratch.md`, together with a follow-up to guard the
  shell's element list against a runtime answer in general (the rail rule is only
  locked for the rail, and `next start` logs nothing when the rule is broken).
- The user manages Git; nothing was staged or committed. All of this sits on top of
  an already-uncommitted tree.

## Correction (2026-12-12): the reload storm was Next's dev bundler

The user's next report after this fix was "Still flikering". The rail mismatch was real
and is still fixed; the page reloading dozens of times a second was not it. That is a
known Next 16.4.x defect, open upstream as
[vercel/next.js#100251](https://github.com/vercel/next.js/issues/100251) and
[#100267](https://github.com/vercel/next.js/issues/100267).

**What it is.** `next dev` restores a persisted dev cache (`apps/web/.next/dev/cache`).
After a dev-server restart, the root entry chunk list that restored cache answers with
differs from the one the running server would serve, so a page session's first HMR
subscribe is answered with `type: "restart"` — and Next's client implements `restart` as
`window.location.reload()`. The first HMR event of one client is broadcast to every
client, so each fresh document subscribes and is reloaded again: a loop, not an event.

**Evidence from this project** (recorded in `docs/VERIFICATION.md` → "Turbopack dev reload
loop"):

- the pushed message names `static/chunks/apps_web_1anvha4rlo79g._.js`; the upstream
  payload names `static/chunks/_1anvha4rlo79g._.js` — the same `1anvha4rlo79g` chunk-list
  id, the prefix being the app's directory;
- a 125 584-line dev log holding 33 151 `✓ Compiled in 1ms` lines and the repeating
  `GET /api/events` → `GET /` → `✓ Compiled in 1ms` cycle at about 22 documents a second;
- **0 console errors** while it ran, and `updatedModules: []` in `.next/trace`: nothing in
  the app was failing and no module had actually changed;
- suppressing `Location.prototype.reload` in an injected probe stopped the storm instantly;
  the same server with no tab attached served 0 documents in 12 s.

**Ruled out by measurement** before the upstream match: this project's app code (the same
storm ran in a fresh copy of the tree at `/tmp/web-fresh`, no `.env.local`, and in a tree
with `instrumentation.ts` and `next.config.ts` renamed away); the generated
`.next/dev/types/*.d.ts` (deleted, returns within one reload; replacing `tsconfig.json`
changed nothing); a second dev server on the same project; the two-generation cache `T0`
(kept and the loop continued); and the `next-env.d.ts` build↔dev flip. Bisecting `.next` —
subsets from 75% down to 3% of its files, plus types-only and cache-only arms — gave 0
loops, so the trigger is not reproducible from cache contents alone.

Upstream's controls say what the loop needs beyond a restart over a warm cache: **client-side
navigations in the tab before the restart** and **a route handler compiled by the restarted
server before the tab reconnects**, and it lands on about the third or fourth attempt. With
those ingredients here, five restart attempts with the cache enabled produced 0 loops; their
own control is that with `experimental.turbopackFileSystemCacheForDev: false` it did not loop
in 8 attempts.

**The fix**: `experimental.turbopackFileSystemCacheForDev: false` in
`apps/web/next.config.ts`, reason in the code comment. Deleting `apps/web/.next` is the
manual version. Verified after: 0 `.sst` files in the dev cache, all eight routes 200,
three dev restarts that hit a route handler first served 1 document with 0 `Compiled` lines
each, and one attached tab that had clicked through three pages stayed on the same document
for 24 s with the SSE stream open.

**What that changes in the Outcome above**: the `+263` → `+0` documents-per-12 s table was
measured with this loop running, and the after-state run had no SSE subscriber — a loop
needs one. Those numbers describe the loop, not the rail. The rail's own before/after
stands: 7 DOM rows against 8 in the served HTML, the tree regenerated and error #418 in
dev, versus 8 rows kept and no message. Nothing in the rail fix is undone, and the
`shell.test.ts` invariant, D40 and `docs/ARCHITECTURE.md` stay as written.

**What the flag costs** (same machine, four boots each, 2026-12-12): `✓ Ready` prints in
~170 ms either way, and the first `GET /` after it measured 0.8–1.0 s with
`turbopackFileSystemCacheForDev: false` and 1.0–1.2 s with `true`. Nothing measurable.

**Closed**: the flag is in `apps/web/next.config.ts` with the reason in its comment; the
same reason is in `agents-instructions/gotchas-reference.md` and README §7, and the record
is `docs/VERIFICATION.md` → "Turbopack dev reload loop". Gates after the change: typecheck
10/10, build 6/6, 1155 tests (core 419 · cli 173 · web 401 · remote 112 · history 36 ·
settings 14), lint, `format:check`, markdownlint 0 issues, and
`pnpm run once -- --demo --plain --mute` exit 0. The 527 MB copy of `.next` used for the
bisection and the fresh tree at `/tmp/web-fresh` are deleted. When Next fixes
[vercel/next.js#100251](https://github.com/vercel/next.js/issues/100251), delete the flag.
