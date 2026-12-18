---
created: 2026-12-18 07:13
created_by: '[AI: Copilot SDK]'
summary: 'Fix the eight artifacts that break the task-plans template, and align the project files with the updated skill'
issue:
pr:
edits:
  - date: 2026-12-18 07:26
    author: '[AI: Copilot SDK] (review of the plan, second pass)'
  - date: 2026-12-18 07:42
    author: '[AI: Copilot SDK] (check after the push)'
---

## Context

The `task-plans` skill gained `scripts/plans.mjs` (`list`, `new`, `check`) and dropped the hand-kept artifact index (source: `web3web4/.github`, `task-plans/done/features/2026-12-17-2225-task-plans-script-and-simplification.md`). A whole-tree `check` here reported 8 problems in older `done/` artifacts, and nothing stopped new ones.

## Plan

- [x] Give the two artifacts without frontmatter a frontmatter block built from their own header lines: `ring-keyboard-mapping` (`Created`, `Edits`) and `two-language-conversation` (`Date`). Drop the `Status`, `Category` and self-path lines; the folder carries both. No `created_by` was invented where the file did not record one.
- [x] Remove the status written inside `arabic-speech-correctness` (frontmatter `status: done`) and `bluetooth-ring-remote` (`**Status:** complete` in the Outcome).
- [x] Give the two analyses without `## Outcome` one. `app-shell-ui-review`'s `## Verdict` is its outcome, so the heading was renamed. `split-narrative-and-bug-catalogue` is a frozen record, so its Outcome names the task that wrote it and where the current state lives.
- [x] Add `summary:` to the two artifacts that `list` showed with no line at all (`app-shell-ui-review`, `arabic-vlm-choice`), taken from each file's own verdict.
- [x] Add an `edits` entry to every artifact changed here.
- [x] Fix two stale paths that still pointed into `doing/` for `2026-12-07-1706-web-camera-switch-feature-parity.md`, which is in `done/`: `docs/VERIFICATION.md` and `task-plans/todo/scratch.md`.
- [x] Keep the problems from coming back: `plans.mjs check` under `AGENTS.md` → `Commands` and in the automation note, and a `task-plans` job in `.github/workflows/standards.yml`.
- [x] Confirm the project files already match the skill: `AGENTS.md` (the list is state, not work; `backlog.md` is the ordered work list and indexes nothing; the quality rules that used to come from the skill's checklist), `agents-instructions/README.md`, `todo/backlog.md`, and the vendored skill folder (byte-identical with the source).

Second pass, after a review of the plan:

- [x] Stale paths are a class of problem, not two instances: the folder is the status, so every move breaks every path that names the old folder. `check` now reports them, with the current path (`web3web4/.github`, artifact `2026-12-18-0726-stale-artifact-paths-and-ci.md`). The vendored skill folder is mirrored from the source again.
- [x] The `task-plans` CI job existed only here; no other consumer would get it. It is now the reusable `task-plans-check.yml` in `web3web4/.github`, and `standards.yml` here calls it.
- [x] `scratch.md`: remove the `StatsDto.runtime` entry. The first pass fixed its path but left "plan not yet started", while `WebSession.stats()` returns `runtime` (`apps/web/src/server/session.ts`) and the web components read it. The finding is resolved.
- [x] `docs/VERIFICATION.md`: the intro line touched in the first pass said "now has" and "no longer"; it states the current state only.
- [x] `AGENTS.md` → `Commands`: the `check` comment names the path rule.

---

## Outcome

`node .agents/skills/task-plans/scripts/plans.mjs check` reports OK for the whole tree, and `list` shows a summary or title for every artifact. Stale artifact paths are now found by `check`, here and in every consumer, and CI runs `check` through the org's reusable workflow, so neither problem can build up unseen again.

Gates: `actionlint` clean, Prettier clean on every touched file, `pnpm lint:md` clean. Only Markdown and one workflow changed, so `pnpm typecheck` and the demo smoke run were not repeated: no code they cover changed.

After the push: upstream `main` has the skill and `task-plans-check.yml`, the vendored skills match it, and `skills-drift`, `agents-md` and `task-plans` pass on CI. CI's `format:check` then failed, because Prettier checked the vendored `plans.mjs`. `.agents/skills` is now in `.prettierignore`: reformatting it would break `skills-drift`. CI's `test` failed in `packages/settings` too, as it did on the 2026-12-12 push: `openSettings` with a path under `/proc` timed out on Linux. A Linux container (`node:22`) shows the cause: `mkdir(path, { recursive: true })` under `/proc` never settles, so the fault is in Node on a pseudo-filesystem, not in `openSettings`. The test now uses a regular file as the parent folder: the same container rejects it at once with `ENOTDIR`, and `openSettings` turns that into a `failure`. All gates in `AGENTS.md` → `Commands` pass locally, including the demo smoke run. The full Vitest suite was not run on Linux; the next CI run confirms it.

### Notes

- Release order: commit and push `web3web4/.github` first. Until then, `skills-drift` fails here (the vendored skill is newer than `main`, and `skills-lock.json` holds the old `computedHash`), and the `task-plans` job fails because `task-plans-check.yml` does not exist upstream yet. After the push, run `npx skills update task-plans` here: it refreshes the hash and should leave the files unchanged.
- Do not run `npx skills update` before that push: it fetches `web3web4/.github@main` and would revert the vendored copy.
- `split-narrative-and-bug-catalogue` says "Eleven came from…" but lists 6 + 4 + 4. It is a frozen record, so the wording was left as written.
- The `[AI: …]` author form is used by several agents across both repositories, so it was kept.
