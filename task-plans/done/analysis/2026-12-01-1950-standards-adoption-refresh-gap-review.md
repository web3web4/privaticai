---
created: 2026-12-01 19:50
created_by: Copilot (standards retrofit re-audit)
edits:
  - date: 2026-12-06 08:54
    author: Copilot (plan execution)
  - date: 2026-12-06 09:06
    author: Copilot (upstream-citation rule follow-up)
---

# Standards adoption refresh — gap review

## Context

The brief was to retrofit the `web3web4` engineering standards onto this repo, phase 1 read-only, with an
explicit instruction to double-check whether the work had already been done, and to look in
`.github/workflows/` for a standalone `skills-drift.yml` or `agents-md.yml` predating the combined
`standards.yml`.

**The retrofit is already done.** Commit `324ef41 feat: Retrofit the web3web4 engineering standards and
apply markdown formatting` (2026-11-27) closed it. Two earlier artifacts record it:
`task-plans/done/features/2026-11-27-0741-adopt-web3web4-standards-full.md` (the adoption) and
`task-plans/done/analysis/2026-11-27-0844-review-standards-adoption.md` (a point-by-point audit with 5
defects found and fixed). This artifact does not repeat them — it is a delta review against the standard
as it exists today.

**What moved since.** The vendored copy was taken at upstream commit `da204f2` (2026-11-27). Upstream
`d706f51` "reorganize engineering standards into adoption, conventions, and per-standard folders"
(2026-12-01) restructured the tree and added a new org-wide `conventions/preferred-stack.md`. `AGENTS-init.md`
step 6 became "Apply the conventions" (it used to be "Install dotenv-cli", which moved to
`conventions/env-loading.md`), and the templates now live under `engineering-standards/adoption/templates/`.
None of those moves change what this repo must contain — with one exception, the stale path in divergence 1.

## Plan

- [x] Fix the one stale upstream path in the repo: `agents-instructions/architecture-reference.md:32`
      cites `engineering-standards/local-llm.md`; upstream moved it to `engineering-standards/local-llm/README.md`.
- [x] Add the `web3web4/.github` standards URL to that same line so the reference survives the next
      upstream move. `docs/DESIGN-DECISIONS.md:677` names the repo rather than a file, so it needs nothing.
- [x] Re-run the gates after the edit: `pnpm lint:md`, `pnpm format:check`, plus one
      `pnpm run once -- --demo --plain --mute`. The edit is Markdown-only, so `typecheck`, `build`,
      `lint` and `test` are unaffected — state that rather than claim a full re-run that did not happen.
- [x] Move this artifact to `done/analysis/`, add a dated Outcome, and record the result: compliant
      against the current standard, one path fix, no workflow, dependency, or config change.

Nothing else in the plan requires your approval to be safe — but per the brief, phase 3 waits for it.

## Rationale

**The workflow consolidation the brief asked me to flag is not applicable, and cannot be: the old files
never existed.** I checked `git log --all --name-status -- .github/workflows/` and listed
`.github/workflows/` in every commit on every ref in this repo's history — only `ci.yml` and
`standards.yml` have ever appeared, nothing was deleted, and there is one branch (`main`). The GitHub API
confirms the remote has the same two files. `.github/workflows/standards.yml` is already the combined form
(`skills-drift`, `agents-md` with inputs, `markdownlint`, `actionlint`). `actionlint -color` exits 0 locally.

**Phases 2's permitted steps (AGENTS-init steps 1 and 2) were already complete, so phase 2 wrote nothing
but this artifact.** Both skills are tracked in git and byte-identical to the upstream tip
(`diff -r .agents/skills/task-plans <standards>/skills/task-plans` and the same for
`prompt-authoring-guide`, both empty), and `git log da204f2..HEAD -- skills/task-plans
skills/prompt-authoring-guide` in the upstream checkout returns nothing — the reorganisation did not touch
either skill. `npx skills update` would be a no-op, `skills-lock.json` needs no refresh, and the
`skills-drift` CI job passes unchanged. The `task-plans/` scaffold is complete: all nine status/category
directories, `todo/deferred/`, `others/prompts/`, `todo/scratch.md`, `todo/backlog.md`.

### Divergences from the template — each with a recommendation

| #   | Divergence                                                                                                                                                                                                                                                                     | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `agents-instructions/architecture-reference.md:32` cites `engineering-standards/local-llm.md`, a path upstream deleted when it moved the standard into `engineering-standards/local-llm/`. It is the only stale upstream path anywhere in the repo outside `task-plans/done/`. | **Fix (the only substantive change).** Point at `engineering-standards/local-llm/README.md` with the full `github.com/web3web4/.github` URL so the next reorganisation does not silently break it.                                                                                                                                                                                                                                                                                          |
| 2   | `.github/workflows/standards.yml` has a fourth job, `markdownlint`, which the template's three-job block does not define.                                                                                                                                                      | **Keep.** It is a superset of the standard, it is green, and nothing else lints Markdown in CI (`ci.yml` does not). Extra coverage is not drift.                                                                                                                                                                                                                                                                                                                                            |
| 3   | The quality matrix lives in a separate `ci.yml` rather than inside `standards.yml`.                                                                                                                                                                                            | **Keep.** The standard only requires `standards.yml` to carry the three standard jobs. Separating build/test from standards checks is a reasonable split and both files pass `actionlint`.                                                                                                                                                                                                                                                                                                  |
| 4   | `AGENTS.md` appends three sections after the template's last one: `Environment This Was Verified On`, `Gotchas That Cost Hours`, `Documentation Map`.                                                                                                                          | **Keep, no reorganisation.** The template's own order — Overview, Status, Type, Architecture & Stack, Development Rules (+ Non-negotiables), AI Agent Workflow, Reasoning & Pushback, Writing Style, Dev Scripts, Commands, Git — is already followed exactly, so the brief's "reorganise into the template's section order" is a no-op. `agents-md-check.yml` requires presence only, and the file passes. I read each appended section; all three are still true, so none may be deleted. |
| 5   | The `task-plans/` leaf directories contain `.gitkeep` files; AGENTS-init step 2 says "No need to add `.gitkeep`".                                                                                                                                                              | **Keep.** They make the scaffold survive a fresh clone. The init note says it is unnecessary, not wrong; removing them would make a clone lose every empty directory.                                                                                                                                                                                                                                                                                                                       |
| 6   | `conventions/preferred-stack.md` is new upstream, and this repo diverges from it on Supabase, Vercel, Playwright, shared auth, the published ESLint preset, and Husky.                                                                                                         | **Already compliant, change nothing.** `agents-instructions/architecture-reference.md` has a "Divergences from the org preferred stack" section that documents each with its reason, which is exactly what that convention's deviation clause asks for. This is a case where the repo was already doing the new requirement before the requirement was written down.                                                                                                                        |
| 7   | `adoption/templates/README.md` offers an optional status badge, "only if the project's maturity isn't obvious from context".                                                                                                                                                   | **Recommend against adding it.** `README.md` opens with the proof-of-concept scope, and the root `package.json` is `"private": true`. The other three README hints (contributor pointer to `AGENTS.md`, quick start, structure table) are already present. So the optional step is satisfied except for the badge, which would add noise for no signal.                                                                                                                                     |
| 8   | `local-llm-delegation` is not installed, and `skills-drift.yml`'s default skill list is `task-plans prompt-authoring-guide`, so the workflow does not require it.                                                                                                              | **Keep as is.** Deliberate opt-in non-adoption, already documented in `agents-instructions/architecture-reference.md` — that is the line whose path needs fixing in divergence 1. Do not "fix" this by installing the skill; `standards.yml` would then need a `skills:` input for no benefit.                                                                                                                                                                                              |

## Evidence

All commands run from the repo root on 2026-12-01 (Node v22.22.0, pnpm 10.32.1, branch `main`, clean tree).

| Command / check                                                                           | Result                                                                                                                       |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`                                                                          | pass — 4/4 tasks                                                                                                             |
| `pnpm build`                                                                              | pass — 3/3 tasks                                                                                                             |
| `pnpm test`                                                                               | pass — 294 tests (core 136 · cli 40 · web 118)                                                                               |
| `pnpm lint`                                                                               | pass                                                                                                                         |
| `pnpm format:check`                                                                       | pass                                                                                                                         |
| `pnpm lint:md`                                                                            | pass — 21 files, 0 issues                                                                                                    |
| `pnpm run once -- --demo --plain --mute`                                                  | pass, exit 0 — one frame produced one sentence                                                                               |
| `pnpm run doctor`                                                                         | pass — ffmpeg 9.0.2, `avfoundation`, 2 devices, Ollama reachable, `qwen3-vl:2b-instruct` with vision, TTS `say` (184 voices) |
| `actionlint -color`                                                                       | pass, exit 0 (installed at `/opt/homebrew/bin/actionlint`)                                                                   |
| `git log --all --name-status -- .github/workflows/` + per-commit `git ls-tree`            | only `ci.yml` and `standards.yml` in all history                                                                             |
| `gh api repos/web3web4/privaticai/contents/.github/workflows`                             | 2 files, matches local                                                                                                       |
| `diff -r` vendored skills vs upstream tip                                                 | identical for both skills                                                                                                    |
| `git -C ../_.github log da204f2..HEAD -- skills/task-plans skills/prompt-authoring-guide` | empty                                                                                                                        |

Two caveats on the gate results. Turbo reported cache hits, so the gates are cached-green rather than a
cold re-run; the 2026-11-27 review artifact did an uncached run, and nothing in this repo has changed
since. And `pnpm lint:md` is declared as `markdownlint-cli2 "**/*.md"` in the root `package.json` while CI
runs bare `pnpm exec markdownlint-cli2` and relies on `.markdownlint-cli2.jsonc` for the globs — both
resolve to the same file set, and the previous review accepted the difference.

### Checklist item status

| `AGENTS-init.md` Checklist item                                                     | Status  | Today                                                                         |
| ----------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| Shared skills installed and committed                                               | present | `.agents/skills/` + `skills-lock.json`, tracked, upstream source              |
| Scaffolded `task-plans/`                                                            | present | all directories + `scratch.md` + `backlog.md`                                 |
| AGENTS.md filled in (Overview, Status, Type, Rules, Commands, Git)                  | present | all six plus nine extra sections, no placeholders                             |
| Every `## Commands` entry exists and passes                                         | present | all 7 verified above; `agents-md` job re-checks with `verifyScripts: true`    |
| `agents-instructions/architecture-reference.md`                                     | present | Tech Stack, Divergences, Patterns, Decisions, Pre-commit & CI                 |
| `standards.yml` with the three jobs; old `skills-drift.yml`/`agents-md.yml` deleted | present | four jobs; the old files never existed, so deletion is N/A                    |
| _(Claude Code)_ `CLAUDE.md` → `.agents/skills/`                                     | n/a     | no `CLAUDE.md`, no `.claude/` directory                                       |
| Applied each fitting convention                                                     | present | `env-loading` applied; `preferred-stack` divergences documented               |
| _(optional)_ README hints                                                           | present | contributor pointer, quick start, structure table; badge deliberately omitted |
| _(non-dev)_ no `agents-instructions/`                                               | n/a     | this is a development repo                                                    |
| "Setup guide" line removed from `AGENTS.md`                                         | present | not in the file                                                               |
| `AGENTS-init.md` copy deleted from repo root                                        | present | never copied in — which is what the `agents-md` check requires                |

## Outcome

Executed on 2026-12-06. The repo is compliant against the current standard; one line changed, no workflow,
dependency, or config change.

`agents-instructions/architecture-reference.md:32` now links the
[local-LLM standard](https://github.com/web3web4/.github/blob/main/engineering-standards/local-llm/README.md)
by full URL instead of citing the deleted `engineering-standards/local-llm.md`. The URL returns HTTP 200
(`gh api repos/web3web4/.github/contents/engineering-standards/local-llm/README.md`), and
`grep -rn "engineering-standards/local-llm\.md\|engineering-standards/env-loading\.md\|engineering-standards/templates"`
over the repo returns nothing outside `task-plans/done/`, so it was the last stale upstream path.

Gates re-run after the edit: `pnpm lint:md` (22 files, 0 issues), `pnpm format:check` (clean), and
`pnpm run once -- --demo --plain --mute` (exit 0, one frame produced one sentence). No leftover
`ffmpeg`/`say`/`dist/main` processes. `pnpm typecheck` (4/4), `pnpm lint` and `pnpm test` (294) were also
run and pass, all on the Turbo cache — the change is Markdown-only and touches nothing they compile.

### Notes

- **One extra defect, found and fixed while editing that line:** it ended "it stays a per-machine choice
  (documented in `README.md`)", but `README.md` never mentions the `local-llm` standard or
  `local-llm-delegation`. The statement lives in `docs/DESIGN-DECISIONS.md` D29, so the pointer now names
  D29 instead of a file that does not carry it.
- Divergences 2–8 were confirmed, not changed, exactly as recommended above. The two vendored skills are
  still byte-identical to upstream tip (`diff -r` against a `d706f51` checkout, empty for both), so
  `skills-drift` stays green and `skills-lock.json` needs nothing.
- `pnpm lint:md` reports 22 files where the table above said 21 — the extra file is this artifact.

### Follow-up (2026-12-06 09:06) — the citation rule, made durable

The step 1 fix repaired one link. The scratch entry filed alongside it asked for the general rule, so it is
now written down instead of left as a parked note.

- **Rule added** to `agents-instructions/architecture-reference.md` (section "Divergences from the org
  preferred stack"): cite a file in `web3web4/.github` by full
  `https://github.com/web3web4/.github/blob/main/<path>` URL, never a bare repo-relative path. A bare path
  does not even name the repo, so no check can tell it is stale; a full URL makes a moved target a
  detectable 404. It is not in `AGENTS.md`: it applies only when editing an org-repo citation, which is too
  rare to cost tokens in every session.
- **Sweep result**: the rule is already satisfied everywhere else. The only live references to the org repo
  outside `task-plans/` are the fixed line, the repo-root link in
  `agents-instructions/README.md`, the `npx skills add web3web4/.github` command in `README.md`, the two
  `uses:` lines in `.github/workflows/standards.yml`, and `source` in `skills-lock.json` — all stable
  by shape. No further edit was needed. Upstream itself already links this way in
  `AGENTS-init.md` and the `agents-instructions/` templates, so the rule matches, not invents, the
  convention.
- **Scratch entry removed** from `task-plans/todo/scratch.md`; the rule lives in `architecture-reference.md`
  now, so the note would only duplicate it.
- Verified all five upstream URLs cited by this repo's docs return HTTP 200 via
  `gh api -i repos/web3web4/.github/contents/<path>`.
