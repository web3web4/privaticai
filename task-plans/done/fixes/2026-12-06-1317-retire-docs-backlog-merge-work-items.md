---
created: 2026-12-06 13:17
created_by: Copilot (Claude, VS Code)
edits:
  - date: 2026-12-06 13:17
    author: Copilot (Claude, VS Code)
---

## Context

`docs/BACKLOG.md` mixes two kinds of content: work items and a "Already done —
don't re-do these" history section. The user's standing rules say the opposite:
live docs describe what IS, and work items live in `task-plans/todo/backlog.md`
(ordered next work) or `task-plans/todo/scratch.md` (small independent
observations). `docs/BACKLOG.md` should go, with its content redistributed.

Done-state facts are already covered elsewhere: the "Already done" list is the
project status, which `AGENTS.md` → Project Status, `docs/HANDOVER.md` and
`docs/DESIGN-DECISIONS.md` already carry. Nothing is lost by dropping it.

## Plan

- [x] Move every still-open work item from `docs/BACKLOG.md` into
      `task-plans/todo/backlog.md`, keeping the priority order (P0 → P4) and the
      _why_ / _where to start_ for each item.
- [x] Fold the small, one-line-only items into `task-plans/todo/scratch.md`
      instead, so the index is not padded with trivia.
- [x] Delete `docs/BACKLOG.md`.
- [x] Re-point every reference: `README.md` doc map, `AGENTS.md` (Project Status + Documentation Map), `docs/HANDOVER.md`, `docs/DESIGN-DECISIONS.md`
      (D16 "see BACKLOG", D24 "documented in BACKLOG"),
      `task-plans/todo/backlog.md` + `scratch.md` cross-links.
- [x] Fix the wording in `AGENTS.md` / `README.md` that describes the doc as
      "ordered next work" so it points at `task-plans/todo/backlog.md`.
- [x] Continue the interrupted sweep: drop the task-shaped prose the user
      quoted from `docs/BRANDING.md` (`## Domains` note), plus the
      "yet / pending publication / applicable-later / To adopt it" phrasing in
      `docs/DESIGN-DECISIONS.md` and
      `agents-instructions/architecture-reference.md`. The work behind those
      sentences is now tracked in `task-plans/todo/backlog.md`, so removing it
      from the live docs loses nothing.
- [x] Gates: `pnpm exec prettier --write <touched>`, `pnpm lint:md`,
      `pnpm format:check`, `pnpm typecheck`,
      `node packages/cli/dist/main.js --demo --once --plain --mute`.

## Rationale

Two destinations, chosen by size:

- `task-plans/todo/backlog.md` — the ordered list of next work. Items with real
  substance (why it matters, where to start) go here.
- `task-plans/todo/scratch.md` — small independent observations. A one-line
  nitpick does not deserve a backlog row.

`task-plans/todo/backlog.md` is documented as the index of artifacts currently in
`todo/`. It becomes that plus the ordered next-work list, so its header text has
to change; the artifact-index line format stays.

## Outcome

`docs/BACKLOG.md` is gone. Its roadmap is now `task-plans/todo/backlog.md`
(P0 outside with a blind user · P1 usable while walking · P2 platform
completion · P3 engineering hygiene); ten small items went to
`task-plans/todo/scratch.md`. The "Already done" and P0.5 sections were dropped
as duplicates of `docs/HANDOVER.md` and D27.

Every pointer was re-pointed: `AGENTS.md` (Project Status, doc map),
`README.md` (repo tree, doc map, task-plans row), `docs/DESIGN-DECISIONS.md`
(D16, D24, D29), `docs/HANDOVER.md`. A repo-wide grep finds no reference to the
deleted file outside this artifact and closed `done/` artifacts.

The doc-hygiene sweep the user asked for is finished across all live docs. The
"pending / applicable-later / pending publication / not adopted yet" clusters in
`docs/DESIGN-DECISIONS.md` D29 and
`agents-instructions/architecture-reference.md` are now present-tense statements
of the current decision; `docs/BRANDING.md` lost the DNS-not-pointed and
unowned-domain notes; the two new rules are recorded in `AGENTS.md` →
Documentation location.

### Notes

- Three `scratch.md` bullets inherited from the old backlog asserted things the
  code does not do (`FrameSource.recent(n)`, a D28 frame ring, dedup keeping
  description history, ducking attributed to D29). Rewritten against the actual
  code.
- `docs/ARCHITECTURE.md`, `docs/REQUIREMENTS.md` and `docs/VERIFICATION.md` were
  checked and left alone: their forward-looking words are requirement text,
  a quoted UI string, or a genuine extension point, not work items.
- Left as-is deliberately: `docs/HANDOVER.md` "Two things are still not proven"
  (an accuracy statement, not a task) and `docs/BRANDING.md` → "Names available
  to mint" (a naming option list, not a to-do).
