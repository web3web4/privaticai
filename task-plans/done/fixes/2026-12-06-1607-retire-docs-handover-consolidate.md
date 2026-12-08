---
created: 2026-12-06 16:07
created_by: Copilot (GPT-5.x, Copilot SDK in VS Code)
---

## Context

`docs/HANDOVER.md` (284 lines) was written on 2026-11-26, the day after the
library/web monorepo split. It has since drifted into three kinds of content that
do not belong in `docs/`: a dated migration narrative, a bug catalogue that
duplicates `VERIFICATION.md` and D27, and pending-work phrasing ("still not
proven", "the first thing to revisit", "if you ever add"). `AGENTS.md` now carries
two rules that this file violates: live docs describe what the system **is**, and
work items live only under `task-plans/`.

The task is to delete the file and move everything still worth keeping to the
place it actually belongs, then re-point every reference.

## Plan

- [x] **Content audit** — walk all 284 lines, mark each block as duplicate,
      obsolete, or unique, and name its destination. Verify every claim against
      the code before moving it (a moved claim that is wrong becomes a permanent
      wrong claim).
- [x] **Dated record** (`task-plans/done/analysis/`) — preserve the split
      narrative and the eleven-bug catalogue as a dated analysis artifact,
      pointing at D27 for the four core defects instead of repeating them.
- [x] **Operational traps** (`agents-instructions/gotchas-reference.md`) — the
      process, camera, tooling and host-behaviour traps an agent hits while
      working here. Register it in `agents-instructions/README.md` and
      `AGENTS.md` per that folder's own contract.
- [x] **Design traps** (`docs/DESIGN-DECISIONS.md`) — append the decisions that
      are genuinely decisions (generated ffmpeg argv as a behavioural surface;
      strict argv vs forgiving env) as new `D` entries; update the `D1–D29`
      range strings.
- [x] **Work items** (`task-plans/todo/scratch.md`) — the rough edges that
      survived verification; drop the obsolete ones.
- [x] **Delete `docs/HANDOVER.md` and re-point every live reference** —
      `docs/REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, `docs/VERIFICATION.md`,
      `README.md`, `AGENTS.md`. Dated records under `task-plans/done/` keep their
      wording.
- [x] **Failure handling** — nothing may be lost. Anything deleted must exist
      somewhere else first; a duplicate is dropped, not paraphrased into a second
      slightly-different copy.
- [x] **Interface quality** — `AGENTS.md`, `README.md` and `docs/ARCHITECTURE.md`
      opening lines must still route a newcomer correctly with the file gone.
- [x] **Comment hygiene / prose** — no "moved from HANDOVER" markers in the
      receiving files; no references to the deleted file outside the archives.
- [x] **Quality gates** — `pnpm exec prettier --write` on touched files,
      `pnpm lint:md`, `pnpm format:check`, `pnpm typecheck`, and
      `node packages/cli/dist/main.js --demo --once --plain --mute`.
- [x] **Reference sweep** — `grep -rn HANDOVER` repo-wide; the only hits left are
      dated `task-plans/done/*` records.

## Rationale

_Why the work is split this way rather than moved wholesale._

Two destination questions were genuinely open and the user decided them:

- **The split narrative and the bug catalogue → `task-plans/done/analysis/`.**
  Keeping them in `docs/` would leave `docs/` with a dated "what changed in the
  split" section, which is a record, not a description. `docs/` stays
  forward-looking; the history becomes a dated artifact next to the other review
  records.
- **The gotchas → split.** Design traps (a decision with consequences) fold into
  `docs/DESIGN-DECISIONS.md`; operational traps (process leftovers, tooling
  quirks, host behaviour, test recipes) go to a new
  `agents-instructions/gotchas-reference.md`. The distinction is the one
  `agents-instructions/README.md` already draws: `docs/` is the why of the system,
  `agents-instructions/` is the static how-to for an agent working in it.

Verification findings that changed the plan:

- `### Four pre-existing core defects (D27)` is a **verbatim duplicate of D27**,
  including the "push a frame with a **new** `seq`" lesson. It is deleted, not
  moved.
- The rough edge "The web HUD has no keyboard shortcuts" is **obsolete** —
  `apps/web/src/components/use-hud.ts` binds mode keys, `Tab`, ` ` and `m` on
  `window` `keydown`. It is not carried forward.
- The rough edge about the `WebSession` singleton is already recorded twice in
  D21 and D25, and `scratch.md` already tracks making it a map. Not carried.
- Roughly 20 of the 39 gotchas are already covered by D3/D4/D8/D9/D10/D11/D12/
  D21/D23/D25 or by `AGENTS.md`'s own gotcha list. The new file holds what is
  unique and cross-references the rest rather than duplicating it.
- `docs/ARCHITECTURE.md:201` documents `POST /api/command` as `{ ok, state }`; the
  route returns `{ ok: true }` only (`apps/web/src/app/api/command/route.ts:26`) —
  the state arrives over SSE. HANDOVER had it right, so this plan corrects the
  architecture doc rather than carrying a wrong line forward.

---

## Outcome

`docs/HANDOVER.md` is deleted. Everything worth keeping is in the place its kind
belongs:

- **Dated record** — `task-plans/done/analysis/2026-12-06-1607-split-narrative-and-bug-catalogue.md`
  holds the split narrative and the eleven-bug catalogue, and points at D27 for the
  four core defects instead of restating them.
- **Design traps** — `docs/DESIGN-DECISIONS.md` gained **D30** (the generated
  ffmpeg argv is a behavioural surface) and **D31** (strict flags, forgiving
  environment values). The `D1–D29` range strings in `AGENTS.md` and
  `agents-instructions/architecture-reference.md` now read `D1–D31`.
- **Operational traps** — new `agents-instructions/gotchas-reference.md`,
  registered in `agents-instructions/README.md`'s Index and pointed at from
  `AGENTS.md`'s gotcha section and Documentation Map. It cross-references
  D3/D4/D8/D9/D10/D11/D18/D21/D23/D26 rather than copying them.
- **Work items** — the three rough edges that survived verification are bullets in
  `task-plans/todo/scratch.md`.
- **References** — `AGENTS.md`, `README.md` (repo tree + doc map),
  `docs/ARCHITECTURE.md`, `docs/REQUIREMENTS.md` and `docs/VERIFICATION.md` no
  longer mention the file. `grep -rn HANDOVER` now hits only dated records under
  `task-plans/done/`.

Gates: markdownlint 0 issues over 25 files, `pnpm format:check` clean, `pnpm
typecheck` 4/4, `node packages/cli/dist/main.js --demo --once --plain --mute` exit
0, and no leftover `dist/main` / `next-server` / `ffmpeg` / `say` processes.

### Notes

- Dropped as duplicates rather than moved: the "What state this is in" and "What
  'done' looked like" sections (both are `VERIFICATION.md` and `AGENTS.md` content),
  the "two things still not proven" block (backlog P0 and P2), and ~20 gotchas
  already covered by existing `D` entries or `AGENTS.md`.
- Dropped as obsolete: "The web HUD has no keyboard shortcuts" —
  `apps/web/src/components/use-hud.ts` binds the mode keys, `Tab`, ` ` and `m`; and
  the `WebSession` singleton rough edge, already D21/D25 plus a scratch bullet.
- Fixed one doc/code disagreement found while fact-checking:
  `docs/ARCHITECTURE.md` documented `POST /api/command → { ok, state }`, but the
  route returns `{ ok: true }` and the state arrives over SSE.
- `docs/ARCHITECTURE.md` deliberately does **not** link
  `agents-instructions/gotchas-reference.md`; `docs/` stays free of a dependency on
  the agent folder, and `AGENTS.md` is the file that routes agents.
- No git operations; the changes are left for the user to review and commit.
