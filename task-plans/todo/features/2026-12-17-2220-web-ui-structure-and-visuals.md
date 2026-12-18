---
created: 2026-12-17 22:20
created_by: '[AI: OpenCode]'
summary: 'Re-group the eight web pages around what a person is doing, give a phone a way to navigate, then rebuild the visual layer.'
issue:
pr:
edits:
  - date: 2026-12-17 23:01
    author: Copilot (Claude Sonnet 5)
---

## Context

The web host has eight pages, added one feature at a time, and the navigation is a flat list
of them. That list no longer describes the product: **Live**, **Modes** and **Talk** are
things you do; **Voice**, **Ring** and **Setup** are things you configure; **Record** and
**Diagnostics** are evidence about the machine. A new person sees eight equal words and has
to guess which three are safe to touch.

Two smaller problems, both found by reading the code:

- **the phone navigation is a row of pills you can scroll sideways, and nothing says so.**
  `.app-rail ul` is a flex row with `overflow-x: auto` at every width and becomes a sticky
  column only at `@media (min-width: 900px)` in
  `../../../apps/web/src/app/globals.css`. The links themselves are fine — full-width pills
  with a 44px minimum height — but a horizontally scrollable row gives no visual hint that
  more names are off-screen, and the section you are in is the only clue. The problem is
  discoverability, not a missing menu.
- **the visual layer has no system.** Every font size is written per element: 130 arbitrary
  `text-[0.Nrem]` utilities across 21 files, 17 distinct values from `0.68rem` to `1.9rem`,
  with no scale and no documented floor. Because the root is 18px (20px at 900px and above),
  the smallest is about 12.2px — not unreadably small, but `0.68rem`, `0.72rem`, `0.74rem`,
  `0.75rem` and `0.78rem` are five near-identical steps nobody chose. Layout has one
  breakpoint, 900px, used consistently; that is not the weak point — the sizes and the spacing
  are.

This is one artifact in two phases, because the second depends on the first: restructure
first, then restyle. Doing it the other way round means restyling a structure that is about
to move.

## What exists already (checked before planning)

The web UI is unusually well placed for this, and the plan depends on it:

- **`../../../apps/web/src/components/nav.ts` is the only source** of what navigation is.
  `NavSection` is the row type, `NAV` the array, `CLOSED` the closed-feature copy per gated
  feature, `railSections({ talk })` the rail rows under the current gate (as `RailEntry`,
  each with its `closed` line), `isActive(href, pathname)` the current-page test and
  `sectionFor(pathname)` the heading lookup. No component counts the pages and no test
  hardcodes a route. The headings come from `MODES` / `MODE_ORDER`, imported from
  `@web3web4/privatic-core/modes`, so a renamed mode cannot keep a stale title.
- **Three pure modules carry all the decisions**: `nav.ts`, `status.ts`
  (`statusItems(input: StatusInput)` builds the status line, one row per live fact, plus
  `modeLabel()`, `duration()` and `ringLabel()`) and `labels.ts` / `ring-layout.ts` for words
  and control positions.
- **`../../../apps/web/test/shell.test.ts` locks the invariants** in Node with no DOM: every
  `NAV` href has a `page.tsx` that renders `<AppShell`, the rail order equals `NAV`, and
  `statusItems` output. It reads source text rather than rendering, so it cannot check
  anything about how a page looks.
- **`../../../apps/web/src/components/ui.tsx` is the whole UI vocabulary**: `Section`,
  `Switch`, `Pill`, `Stat`, `Note`, `Notices`, and the `field()` form helper. Eight boards
  under `components/boards/`, each a client component, each reading the same `useHud()` store
  (`use-hud.ts`); it is the only store and the only connection in the client.
- **`vitest.config.ts` runs `environment: 'node'` with no DOM and no React testing
  library.** Nothing in CI can see a pixel. That single fact governs how this task must be
  done — see Rationale.

## Plan

### Phase 4a — Structure

Group the navigation, make it reachable on a phone, and change nothing about how a page
looks.

- [ ] Add a `group` field to `NavSection` in `nav.ts` and one `NavGroup` label per group.
      Propose three: **Now** (Live) · **Doing** (Modes, Talk, Voice, and `/translate` when
      `2026-12-17-2220-phone-translation-surface.md` lands) · **This machine** (Setup, Record,
      Diagnostics). A group is a place to find a page, not a new concept in the protocol.
- [ ] Derive the group order from the first appearance of each group in `NAV`, the way
      `MODE_ORDER` is derived from `MODES`. Do not add a second array of group names: a list
      that can disagree with `NAV` is how the rail starts lying. `RailEntry` is what the shell
      renders, so it carries the group too; `railSections()` stays the only place the feature
      gate is applied.
- [ ] Render the group label in the rail at every width. It comes from the static `NAV`
      array, never from the gate: `railSections({ talk })` only marks a row closed, it never
      adds or removes a row, so the structure a server-rendered page ships with is always the
      structure the client hydrates. The same rule already keeps the shell a component rather
      than a Root Layout — a client page cannot receive `children` from a layout.
- [ ] Make the phone row say what it is. It already works — every section is one tap or a
      swipe away — so try the cheap affordances before replacing it: a group label in front of
      each run of names, a fade or a second visible half-pill at the scroll edge so more names
      read as off-screen, and `aria-label` on the list. Only if those fail to make it obvious
      in a VoiceOver pass and on a real phone, fall back to a native disclosure in the header
      — a `<details>` element listing the same grouped rows needs no focus trap and no
      JavaScript to open. Do not build a bottom tab bar: it forces a "which four of these
      eight" decision and duplicates the list.
- [ ] Keep the rail's keyboard behaviour, the skip link, and the always-on status line exactly
      as they are. The status line is the one element that must never be hidden, on any width.
- [ ] Extend `shell.test.ts` in its existing style rather than adding a new harness: every
      `NAV` href still has a page rendering `<AppShell`, every entry has a `group`, the group
      order matches first appearance, and no page renders the rail without the shell.
- [ ] Small consistency, same phase: rename nothing and move nothing. The formatters are
      already in the pure modules — `duration()` in `status.ts`, and `clockTime()`,
      `entryTime()`, `fullTime()` and `spokenTime()` in `labels.ts` — and `use-hud.ts` is a
      hook in a file named for it. If a group label makes one more formatting decision
      necessary, it goes in one of those two files, not in a component.

### Phase 4b — Visual layer

Same pages, same information, a system behind the pixels.

- [ ] **Type scale as tokens.** Define the steps in `globals.css` under `@theme` and replace
      the 130 arbitrary `text-[0.Nrem]` utilities with them. Seven of the seventeen values are
      one-off or near-duplicates (`0.68`, `0.72`, `0.74`, `0.75`, `0.78`, `0.82`, `0.85rem`);
      collapsing them is the point. Keep sizes in `rem`: the root is 18px, 20px from 900px up,
      precisely so a person who raises the browser text size scales the whole HUD. State the
      floor as a token and check it in `rem`, not in pixels — at this root the current
      smallest is already about 12.2px, so the task is one documented floor, not a rescue.
- [ ] **Space and radius as tokens**, so a panel's padding is not decided per component. The
      existing `--radius-card` and `--breakpoint-hud` are already tokens; the rest simply never
      got names. `--breakpoint-hud` is declared and never used, so give it a use or let the
      scale replace it.
- [ ] **One layout vocabulary** in `ui.tsx` (`Panel`, `Stack`, `Inline`, and a grid helper that
      takes a breakpoint name instead of a raw pixel value). Layout stays in CSS: the app
      already has exactly one breakpoint, 900px, written in `globals.css` twice, and no
      component reads `window.innerWidth`. The task is to name that breakpoint once and keep
      it the only one — not to unify four different ones.
- [ ] **Respond to the media features the platform offers.** `prefers-reduced-motion: reduce`
      is already handled globally in `globals.css` (animation and transition durations clamped
      for every element), so re-check it rather than rewrite it, and note that nothing in a
      component uses an `animate-` or `transition-` utility today. `forced-colors` has no rule
      and is the real gap: the rail marks a closed feature with `opacity`, and the status pills
      carry tone by colour. There is no `prefers-contrast` rule either — say so in the page
      rather than assuming one exists. Keep the palette as it is; it is hex
      (`--color-bg` … `--color-error` in `@theme`), and any move to another colour space is a
      separate decision with its own contrast audit.
- [ ] **The caption is untouchable**: it is the primary output for a user who cannot see the
      screen, so the rebuild may not shrink it, move it, or make it depend on a colour
      contrast that AA fails. Verify it at the widest and narrowest supported width.
- [ ] Work **one page at a time**, Live first, and do not ship a half-migrated page: a page
      where three components use tokens and four do not looks worse than either state.
- [ ] No new dependency for the restyle. Tailwind 4 through `@tailwindcss/postcss` and CSS
      custom properties are the current stack and are enough; a component library would
      replace the accessibility work with someone else's, which is the opposite of the point.

### Verification, both phases

- [ ] `pnpm --filter @web3web4/privatic-web build && pnpm --filter @web3web4/privatic-web start`,
      then walk **every** route in `NAV` at three widths — about 390 px, about 700 px, and a
      desktop width over 900 px — recording what changed in this file. There is no automated
      safety net, so a documented pass is the substitute, and it belongs here rather than in
      the live docs.
- [ ] Navigate the whole app with **no pointer**: keyboard only, and a pass with VoiceOver.
      One pass at a phone width (about 390 px) with the grouped rail, on a real phone if one is
      reachable.
- [ ] `node .agents/skills/task-plans/scripts/plans.mjs check` reports no problem in this
      artifact.
- [ ] The repo gates: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`,
      `pnpm format`, `pnpm lint:md`, plus `pnpm run once -- --demo --plain --mute`.
- [ ] Check `stat -f %Sm apps/web/.next/BUILD_ID` against the running `next-server` before
      trusting anything you see: a stale bundle looks like a redesign that did nothing.

### Quality bar for this task

- [ ] **Boundary validation** — nothing new crosses the boundary. A `group` field is a UI
      concept and stays in `nav.ts`, not in `protocol.ts`.
- [ ] **Type safety** — `NavGroup` is a union, `NavSection['group']` is not optional, and no
      component casts a `NavSection` or a `RailEntry`.
- [ ] **UI state** — anything the pages show that can change at runtime keeps coming from
      `stats.runtime`, unchanged by a restyle. A redesign that reads `state.settings.*` again
      is how a chip gets stuck on "starting…".
- [ ] **Failure handling** — every existing error surface survives: `Note` / `Notices`, the
      connection state, the closed-feature line, the empty states in Record and Talk. A
      prettier page with one lost error message is a regression, not a redesign.
- [ ] **Interface quality** — this **is** the interface-quality task: 320 px, 200% zoom,
      keyboard-only, VoiceOver, visible focus, and no information by colour alone.
- [ ] **Code organization** — every decision stays in a pure module (`nav.ts`, `status.ts`,
      `labels.ts`, `ring-layout.ts`). Components render; they do not decide.
- [ ] **Testing** — extend `shell.test.ts` as above. Do **not** add jsdom or a browser test
      runner for this: it is a new dev dependency and a second way to test the web app, and it
      still would not tell you whether the page looks right.
- [ ] **Comment hygiene** — comment only where the WHY is non-obvious, e.g. why a breakpoint
      has its value.

## Rationale

**Why structure before visuals.** Every restyle decision is "what does this element need",
and the answer changes when a page moves into a group and gains a phone path. Doing visuals
first means doing them twice.

**Why a `group` field instead of a separate section table.** `nav.ts` is already the single
source of navigation, and `shell.test.ts` locks that no component or test invents its own
list. A second table would be a second thing to update, and the rail would drift the way a UI
drifts when it shows the value the server started with.

**Why an affordance before a new control.** A bottom bar is the faster control for
one-handed use, and it may be the right answer later. But it requires choosing four pages out
of eight, and that choice is a product decision about what matters that nobody has made yet.
The row of pills already fits eight sections and needs no new behaviour; what it lacks is a
hint that it scrolls. Fixing that with a label and an edge fade is cheaper than either a
disclosure or a tab bar, and both remain available without touching `nav.ts`.

**Why no DOM test runner.** Vitest here runs in Node, and `shell.test.ts` deliberately reads
source text: it can prove the rail matches `NAV`, and it cannot prove anything about layout.
Adding jsdom would let a test assert that an element exists, which is not the risk. The risk
is that a 12 px label, a token that fails contrast, or a status line squeezed into three
lines at 500 px reaches a blind or low-vision user — and only a documented human pass catches
that. The mitigation is a written verification pass and keeping decisions in pure modules,
not a test framework.

**Why not a component library.** Every candidate brings its own focus rings, colour tokens and
motion, and each has to be re-audited for this audience. The handful of primitives in
`ui.tsx` plus tokens are enough to remove the duplication, and they keep the accessibility
choices explicit and local.

**Depends on:** nothing for 4a. **Blocks:** the translation page in
`2026-12-17-2220-phone-translation-surface.md` needs the phone navigation from 4a, so do 4a
first — that is the ordering constraint between these two artifacts. 4b should land before
the screenshots are taken for `2026-12-17-2220-landing-page-site.md`, so the site shows the
current UI.

---

## Outcome

[Filled when the work moves to done/]

### Notes

Corrected against the code on 2026-12-17; the plan was written from the brief and several of
its premises were never measured:

- **Phone navigation was not missing.** Below 900 px the rail is one scrollable row of pills,
  each at least 44 px, with a comment in `globals.css` saying so. The brief asked for a
  disclosure on the belief that a phone had no navigation at all, so 4a became an
  affordance and a group split, with `<details>` kept as a fallback.
- **The type is not 9 px.** The root is 18 px (20 px from 900 px up), so the smallest declared
  size, `text-[0.68rem]`, renders at about 12.2 px. The real problem is 130 uses across 17
  values in 21 files with no scale and no documentation — a consistency and auditability gap,
  not a floor that has already collapsed.
- **One breakpoint, not a missing one.** `globals.css` has exactly two media queries: the 900 px
  layout (twice) and `prefers-reduced-motion`. There is no JavaScript width check anywhere in
  `src/` (`innerWidth` does not appear). `--breakpoint-hud: 900px` is declared and never used.
- **`prefers-reduced-motion` was already handled**, globally, with a second rule for
  `scroll-behavior`. The media query that is genuinely absent from the stylesheet is
  `forced-colors`, which a Windows High Contrast reader needs; `prefers-contrast` is absent
  too, and the palette is hex, not `oklch`.
- Names were wrong in the brief and are fixed here: `NAV` entries carry `needs` (not `kind`) and
  are `NavSection` (not `NavKey`); `nav.ts` has `railSections`/`isActive`/`sectionFor` but no
  `navFor`; the status builder is `statusItems(input)` with a `StatusInput` field named `status`;
  `hud.tsx` does not exist (`use-hud.ts` is the client side of the HUD); there are eight boards,
  not nine; `MODE_BY_KEY` is in core, and the web picker builds from `MODES` and `MODE_ORDER`.
