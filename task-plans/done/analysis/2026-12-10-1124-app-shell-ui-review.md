---
created: 2026-12-10 11:24
created_by: Strata (unsloth-q8_0)
summary: 'Review of the app-shell pass: it holds; five browser-only defects and one coverage gap found and fixed.'
edits:
  - date: 2026-12-18 07:12
    author: '[AI: Copilot SDK]'
---

## Question

Did the app-shell pass (`task-plans/done/features/2026-12-09-2210-web-app-shell-ui.md`)
hold up — end to end, and in the details the unit tests do not reach?

## Method

- Three read-only audits over the working tree: the DOM and accessibility bar, the host
  wiring and state flow, and plan-versus-code coverage.
- Every audit claim was then verified first-hand before anything was changed: the built
  page in Chrome at 1440 × 900, real key events, a real SSE stream, DOM captures, and a
  stand-in Ollama that returns fixed Arabic so the mixed-script ladder could be walked on
  demand. An audit finding that did not reproduce was written down and dropped.
- Full gates at the end.

## Outcome

The pass holds. Seven routes inside one shell, each page owning the settings for what it
shows, no collapse anywhere, each control on exactly one page, and `/settings` and
`/history` replaced rather than aliased (both answer 404). The accessibility bar holds on
a **cold** page — before any command, with no stored setup — which is the state the
original pass did not measure.

But the pass shipped five things only a running browser shows, and one coverage gap. All
six are fixed here.

## Defects confirmed and fixed

1. **The page's keyboard handler stole the keyboard.** It ate `Tab`, and it took
   `Space`, `Enter` and the arrows away from whatever control had focus; `Space` had no
   `preventDefault()`, so every "Describe now" from the keyboard also scrolled the page.
   `use-hud.ts` now decides through `keyFacts()`, and `belongsToControl()` (exported from
   `remote-keys.ts`) leaves the keys of a focused control to that control. Measured after
   the fix: `Tab` always moves focus, `Space` and `g` act on the page, everything is
   silent inside a text control.
1. **A refused frame could not be shown.** The caption branch cleared the "Not spoken"
   card unconditionally, and the caption of a `retried` frame carries the same frame
   number as the refusal — so the card vanished the instant it appeared. `status.ts` now
   has `spokenRetiresDiscarded()`, called only from the caption branch: only a **later**
   frame's spoken sentence retires the card; a silent frame or a mode change leaves it
   where it is.
1. **The counters never moved without the record.** In `server/session.ts` the stats push
   rode on the record path, so with `PRIVATIC_RECORD=0` the status line kept
   `Looked · said 0 · 0` and a stale latency forever — which made "nothing was spoken for
   this frame" impossible to verify from the page. Every analysed frame now pushes stats
   whether or not a store is open. Observed with the record off: `1 → 5 → 15 → 22`.
1. **`aria-hidden` was too wide** in `discarded-card.tsx`. It now covers the struck-through
   refusal and nothing else, so a screen-reader user hears which outcome happened, in
   which mode, on which frame, without being asked to read Latin letters through an
   Arabic voice.
1. **Key hints were unreadable.** `<kbd>` at `0.75em` inside already-small print rendered
   at 11–12 px. `globals.css` gives it a floor, `max(0.75em, 14px)`; the smallest text on
   every route is now at least 14 px.
1. **Nothing tested what the engine tells a page.** The relay from engine events to the
   subscribed clients was private and untested, which is exactly how defect 3 survived.
   `WebSession.relay(engine)` is now public and
   `apps/web/test/session.test.ts` fires the engine events through it: six tests, 42 in
   that file.

The review also required work the pass left half-done: the timing card existed on both `/`
and `/modes` (now only `/modes`, with its `pace` chip in the status line), `AskBox` was
rendered twice on `/`, `tagline()` in `labels.ts` was dead code, `frame-view.tsx` had a
device note that nothing pointed at (`aria-describedby="device-note"`), navigating did not
move focus to the new page's heading, `/diagnostics` had no key legend, and several
comments plus the README keyboard and status prose described the old pages.

## Findings that did not survive verification

- **"The web host should start the engine on load."** Pre-existing and deliberate, and
  already written down: README §1 says loading a page never opens a camera, press
  **Start**, and `docs/VERIFICATION.md` §10a is the boot state before any command. A UI
  pass is not where that lifecycle decision changes. No code change.
- **"A Reconnect control is missing"** (the plan item). `EventSource` reconnects by
  itself and the link chip reports it, so a button would only reload the page. The real
  feature needs `reconnect()` in the hook **and** a server half; both are already
  independent items in `todo/scratch.md`.
- **"A stored change might not reach the page."** Saved `interval=2` and `hazard=10` on
  `/modes` landed as `stats.runtime.intervalSec: 2` and `hazardCheckEvery: 10`, and the
  `Every 2 s` and pace chips followed.
- **"A page might be reachable under two names."** Grep plus a real 404 for `/settings`
  and `/history`; `apps/web/test/shell.test.ts` locks the route table.

## What is still not proven

- A tab that subscribes **after** a refusal sees nothing about it: `StateDto` carries
  `caption` but no `discarded`, and the engine emits one `discarded` per distinct raw
  answer per process. Parked in `todo/scratch.md`.
- Narrow viewports are read from the CSS, not measured: the browser tool here has no
  viewport emulation. That check is still open, and it was open before this review.
- Windows and Linux remain unrun on real hardware, as stated in `AGENTS.md`.

## Evidence

- Gates on the current tree: typecheck 10 tasks, build 6 tasks, **880 tests** (core 334 ·
  cli 166 · web 291 · remote 53 · history 22 · settings 14), eslint clean, Prettier
  clean, markdownlint 0 issues, and `pnpm run once -- --demo --plain --mute` exit 0.
- Cold-page measurements, the keyboard probe matrix, and the verbatim "Not spoken" DOM for
  all three outcomes (`pruned`, `rejected`, `retried`): `docs/VERIFICATION.md`,
  "App-shell UI review pass deltas (2026-12-10)".

## Files the review changed

`apps/web/src/components/use-hud.ts`, `remote-keys.ts`, `status.ts`,
`discarded-card.tsx`, `frame-view.tsx`, `app-shell.tsx`, `status-bar.tsx`,
`boards/diagnostics.tsx`, `boards/live.tsx`, `globals.css`, `labels.ts`,
`apps/web/src/server/session.ts`, `apps/web/test/session.test.ts`, plus `README.md`,
`AGENTS.md`, `agents-instructions/architecture-reference.md`, `docs/VERIFICATION.md` and
the two `todo/` lists.
