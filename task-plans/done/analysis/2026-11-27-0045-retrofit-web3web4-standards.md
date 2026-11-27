---
created: 2026-11-27 00:45
created_by: '[AI: Copilot SDK]'
issue:
pr:
edits:
  - date: 2026-11-27 00:45
    author: '[AI: Copilot SDK]'
  - date: 2026-11-27 06:45
    author: '[AI: Copilot SDK]'
  - date: 2026-11-27 06:52
    author: '[AI: Copilot SDK]'
  - date: 2026-11-27 06:55
    author: '[AI: Copilot SDK]'
---

# Retrofit the web3web4 engineering standards onto privaticai

## Context

The organisation keeps its engineering standards in `web3web4/.github`;
`engineering-standards/templates/AGENTS-init.md` is the setup guide, and
`templates/AGENTS-template.md` is the target shape of a repo's `AGENTS.md`.
`privaticai` predates both: it has a hand-written `AGENTS.md`, no
`.agents/skills/`, no `skills-lock.json`, no CI, and no `agents-instructions/`.

This is a **retrofit onto a working repo**, not a greenfield init. Three rules
governed every judgement below:

1. Where an existing convention is _deliberate and working_ it wins over the
   template; the divergence is recorded with a recommendation, never silently
   normalised.
2. Truthful `AGENTS.md` content is kept and re-ordered into the template's
   section order — not rewritten.
3. A command that fails today is **reported**, not deleted, and not papered
   over by editing unrelated code.

Phases: (1) read-only gap analysis with every command executed, (2) apply
AGENTS-init steps 1–2 and capture this artifact, (3) review deeply, implement
the rest, re-run the gates. No git write operations at any point (R1/S5 in
`docs/REQUIREMENTS.md`).

## Plan

### Apply second-review findings

- [x] Correct the step and checklist inventory, dotenv evidence, architecture summary, and diff-review guidance.
- [x] Run the applicable quality gates, record results, and complete the artifact.

### Second review

- [x] Review the staged retrofit against the template, source code, and prior requirements.
- [x] Record findings and verify the review artifact.

### Follow-up review

- [x] Review all retrofit changes for accuracy, useful durable guidance, and session-specific commentary.
- [x] Correct misleading statements and remove unnecessary wording without changing project behavior.
- [x] Verify the documentation and workflow changes, record findings, and complete the artifact.

### Procedure 3 quality bar (adapted to this repo)

- [x] Shared skills installed from `web3web4/.github` with a portable
      `skills-lock.json` (`sourceType: "github"`, never `"local"`)
- [x] `task-plans/` matches the skill's full directory contract
- [x] `AGENTS.md` passes `agents-md-check.yml` in the template's section order,
      with an exact `## Commands` heading whose `pnpm` tokens exist in the root
      `package.json`
- [x] `agents-instructions/README.md` + at least one topic file registered in its
      Index table
- [x] `.github/workflows/standards.yml` wires `skills-drift`, `agents-md` and an
      `actionlint` job; `actionlint` passes locally
- [x] `AGENTS-init.md` is **not** present in the repo root (CI fails when it is)
- [x] Env loading: real gap closed (`.gitignore` + documented example), divergence
      from the dotenv-cli standard recorded rather than half-applied
- [x] `pnpm typecheck` 4/4, `pnpm build` 3/3, `pnpm test` 292/292, and
      `node packages/cli/dist/main.js --demo --once --plain --mute` exit 0
- [x] `ps -eo pid,etime,command | grep -E "dist/main|next-server|ffmpeg|/usr/bin/say"`
      empty when finished (S2 — never `killall`, it silences VoiceOver)

### Phase 1 — gap table

AGENTS-init steps:

| #   | Step                                                    | Status today | What the repo actually does                                                                                                                                                                                                                |
| --- | ------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Shared skills in `.agents/skills/` + `skills-lock.json` | **missing**  | no `.agents/`, no lock file                                                                                                                                                                                                                |
| 2   | `task-plans/` scaffold                                  | **partial**  | only `todo/`, `todo/features/`, `done/features/`, `todo/scratch.md`, `todo/backlog.md`; no `doing/`, no `fixes/`/`analysis/`, no `deferred/`, no `others/prompts/`                                                                         |
| 3   | `AGENTS.md` from the template                           | **partial**  | rich hand-written file (10.4 KB) with all the right facts, but bespoke headings — `## Commands that matter`, `## Rules for agents working here`, `## Gotchas that cost hours` — and no `## Project Type`, `## Development Rules`, `## Git` |
| 4   | `agents-instructions/` (README + topic files)           | **missing**  | knowledge lives in `docs/ARCHITECTURE.md`, `docs/DESIGN-DECISIONS.md` (D1–D28), `docs/HANDOVER.md` — richer than the template, wrong address for an agent                                                                                  |
| 5   | Combined `.github/workflows/standards.yml`              | **missing**  | no `.github/` at all — never had one, locally, in `git log --all`, or on the remote (`GET /repos/web3web4/privaticai/contents/.github/workflows` → 404)                                                                                    |
| 6   | Install `dotenv-cli` and use the root environment file  | **missing**  | CLI reads the inherited environment; Next.js loads its app-local environment file. No `dotenv-cli` dependency or script wrappers                                                                                                           |
| 7   | `README.md` contributor hints                           | **partial**  | §5 "Scripts you'll actually use" and §8 "Documentation map" already exist; the pointer at the top and the agent-skills note do not                                                                                                         |

Checklist items:

| Checklist item                                                                                                      | Status today       | Note                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------- |
| Install and commit shared skills and lock file                                                                      | **missing**        | Skills and lock file were absent; Git writes were prohibited                                          |
| Scaffold `task-plans/`                                                                                              | **partial**        | See step 2                                                                                            |
| Fill `AGENTS.md` with the required project sections                                                                 | **partial**        | Project information existed, but required section names and order differed                            |
| Run every command under `## Commands` and confirm it passes                                                         | **partial**        | Build, typecheck, tests and demo passed; doctor failed, and not every documented command was verified |
| Copy and fill `agents-instructions/architecture-reference.md`                                                       | **missing**        | Existing architecture and decision docs held the underlying information                               |
| Add combined `standards.yml` with both reusable jobs and `actionlint`; delete older standalone workflows if present | **missing**        | No workflows existed, including either standalone file                                                |
| Point `CLAUDE.md` to the skills for Claude Code projects                                                            | **not applicable** | No Claude Code project configuration was identified                                                   |
| Install `dotenv-cli` and update app scripts                                                                         | **missing**        | See step 6 and the environment divergence below                                                       |
| Apply optional README hints                                                                                         | **partial**        | Existing script and documentation sections lacked the agent-skills pointer                            |
| Adapt architecture guidance and development rules for non-development projects                                      | **not applicable** | This is a software development project                                                                |
| Remove the setup-guide line from `AGENTS.md`                                                                        | **present**        | The hand-written file never had that line                                                             |
| Delete the root copy of `AGENTS-init.md`                                                                            | **present**        | No root copy existed                                                                                  |

### Phase 1 — command matrix (all executed 2026-11-27, macOS arm64, node v22.22.0, pnpm 10.32.1)

| Command                                                       | Result                                                                                                                                            |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`                                              | **pass** 4/4 tasks (forced uncached)                                                                                                              |
| `pnpm build`                                                  | **pass** 3/3; Turbopack prints Edge-runtime warnings about `process.arch` / `process.exit` from the instrumentation graph — warnings only, exit 0 |
| `pnpm test`                                                   | **pass** 292/292 uncached (core 136 · cli 38 · web 118)                                                                                           |
| `node packages/cli/dist/main.js --demo --once --plain --mute` | **pass** exit 0, one sentence produced                                                                                                            |
| `pnpm devices`, `pnpm run demo/once/start -- …`               | **pass** exit 0                                                                                                                                   |
| `pnpm lint`                                                   | **does not exist** — no `lint` script in the root or any package, no ESLint config anywhere, and Next 16.4.6 removed `next lint`                  |
| `pnpm format`                                                 | **does not exist** — no Prettier anywhere                                                                                                         |
| `pnpm doctor`                                                 | **broken (two distinct failures)** — see below                                                                                                    |
| `actionlint`                                                  | **exit 3** "no project was found" — no `.github/workflows` directory (binary is installed at `/opt/homebrew/bin/actionlint`)                      |
| `npx --yes markdownlint-cli2`                                 | not installed locally; the org workflow runs it via `npx` on CI                                                                                   |

`pnpm doctor` — reported, **not** deleted, **not** worked around by touching unrelated code:

1. Bare `pnpm doctor` is shadowed by pnpm's own built-in `doctor` command. It
   prints a single `WARN` and exits **0**: a silent no-op that _looks_ like a
   passing environment check.
2. `pnpm run doctor` runs the root script
   `pnpm --filter privaticai doctor`, whose inner `doctor` is shadowed the same
   way, so `--recursive` semantics leak out: `ERROR  Unknown option: 'recursive'`,
   exit 1.
3. Working forms, both verified: `pnpm --filter privaticai run doctor` (exit 0,
   "All checks passed. Run: pnpm start") and `node packages/cli/dist/main.js --doctor`.
   `pnpm --filter privaticai exec privatic --doctor` does **not** work — the
   `privatic` bin is not linked inside the filter scope.
4. Consequence for CI: `agents-md-check.yml`'s script verifier skips `doctor` as
   a pnpm builtin, and it skips `pnpm --filter …` lines. So a `## Commands`
   section that mentions `pnpm doctor` cannot be caught by CI. Any fix needs a
   human decision (rename the script, e.g. `check`, or document only the scoped
   form) — it is out of scope for a standards retrofit and is flagged instead.

### Phase 2 — steps applied

1. `npx skills add web3web4/.github --skill task-plans --skill prompt-authoring-guide --copy -a github-copilot -y`
   → `.agents/skills/task-plans/SKILL.md`, `.agents/skills/prompt-authoring-guide/SKILL.md`,
   `skills-lock.json` (`source: "web3web4/.github"`, `sourceType: "github"`,
   `skillPath: skills/<name>`, `commit: da204f294627afebbd1338645bd8542fcd07b35d`,
   `computedCommit` matches). Verified against the live upstream, not just the
   local clone: the blob hash of upstream `skills/task-plans/SKILL.md` on
   `main` (`gh api`) equals the installed copy's `git hash-object`, and the
   recorded commit equals both `origin/main` and the live `refs/heads/main`.
   `diff -ru` against `_.github/skills/*` is clean for both skills →
   the `skills-drift` job will be green on the first push.
2. Full `task-plans/` scaffold: `doing/{fixes,features,analysis}`,
   `done/{fixes,analysis}`, `todo/{fixes,analysis,deferred}`,
   `others/prompts`. Existing `todo/scratch.md` and `todo/backlog.md` and the
   two pre-existing plan documents were preserved untouched.

### Phase 3 — migration steps (implemented)

1. `AGENTS.md` → template section order. Section mapping (content preserved verbatim unless stated):
   - `## Project Overview` ← "What this is (30 seconds)" + the pipeline diagram
   - `## Project Status` ← new; POC-shipped status from `docs/HANDOVER.md`, pointer to `docs/BACKLOG.md`
   - `## Project Type` ← new; `Development — TypeScript` (exact string required by `agents-md-check`)
   - `## Project Structure` ← "The three packages" table + subpath rule
   - `## Architecture & Stack` → `agents-instructions/architecture-reference.md`
   - `## Development Rules` (+ `### Non-negotiables`) ← "Rules for agents working here" 1–11
   - `## AI Agent Workflow` ← task-plans system + `docs/` documentation map
   - `## Reasoning & Pushback`, `## Writing Style` ← repo facts, kept short
   - `## Dev Scripts` ← the fast self-tests / live-but-quiet / web curls (the
     "used constantly" block that today sits in the commands section)
   - `## Commands` ← **exact heading** required by the checker's `awk` range;
     current `## Commands that matter` yields an empty block and fails CI
   - `## Git` ← new; branch/commit conventions plus the standing no-git-without-asking rule
   - `## Gotchas that cost hours`, `## Environment this was verified on` kept as
     additional sections (the checker only requires presence, not exclusivity)
   - Not added: `pnpm lint` / `pnpm format` (they do not exist), a
     `**Setup guide:**` line (banned placeholder), `AGENTS-init.md` (banned).
2. `agents-instructions/README.md` (Index table) + `architecture-reference.md`
   (Tech Stack / Patterns / Architectural Decisions) distilled from
   `docs/ARCHITECTURE.md`, `docs/DESIGN-DECISIONS.md` and the template's starting points.
3. `.github/workflows/standards.yml`: reusable `skills-drift` + `agents-md` jobs
   (org `.github` repo), `verifyScripts: true` so the `## Commands` section is
   machine-checked against the root `package.json`, plus an `actionlint` job
   modelled on the org's own consumer workflow.
4. Env loading: close the real half of the gap (`.gitignore` currently has **no**
   `.env` rules) and record the rest as a divergence — see below.
5. `README.md`: add the agent-skills pointer per `templates/README.md`; leave the
   existing §5/§8 tables alone.
6. Re-run every gate, check for orphaned processes, fill in `Outcome`, move to
   `done/analysis/`.

### Divergences from the org standard (flagged, not normalised)

| Standard                                           | Repo reality                                                                                                    | Verdict / recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ESLint + Prettier, `pnpm lint:fix` / `pnpm format` | no linter or formatter at all; Next 16 removed `next lint`                                                      | **Gap, not divergence.** Recommendation: add a flat-config ESLint (typescript-eslint) + Prettier in a _separate_ change — touching 100+ files is not a standards retrofit, and inventing `pnpm lint` in `AGENTS.md` would make the CI script check pass on a command that does nothing useful                                                                                                                                                                                |
| Supabase                                           | none, and deliberately: R1 is local-first, no cloud, no account                                                 | **Keep.** Local Ollama + local TTS is the product                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Tailwind                                           | none; `apps/web` uses global CSS                                                                                | **Keep** unless the web HUD is redesigned                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Zod                                                | none; validation is hand-rolled in `packages/cli/src/config.ts` with typed flags                                | **Keep.** A Zod dep in core would break rule 5 (core has exactly **1** runtime dependency, `sharp`, which is what makes the mobile port a port)                                                                                                                                                                                                                                                                                                                              |
| Vercel                                             | self-hosted `next start`                                                                                        | **Keep** — deploying to Vercel contradicts local-first                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `dotenv-cli` + one root `.env.local`               | no dotenv; CLI reads inherited `process.env`, while Next.js loads `apps/web/.env.local`                         | **Partial adoption.** Ignore local env files and document the existing behavior; the dependency and wrappers remain missing. The org standard says v11+ tolerates an absent file and passes root values to the web command. Recommendation: evaluate a separate migration with tests for missing files, precedence, direct app commands, and existing app-local configurations before changing behavior. The previous rationale that the standard cannot work was incorrect. |
| `docs/DEVELOPMENT.md`                              | `docs/REQUIREMENTS` / `ARCHITECTURE` / `DESIGN-DECISIONS` / `VERIFICATION` / `HANDOVER` / `BACKLOG`             | **Keep.** Richer than the template's single file; `AGENTS.md`'s documentation map and `agents-instructions/README.md` point at it                                                                                                                                                                                                                                                                                                                                            |
| Vite / Vitest for everything                       | Vitest (matches), plus Next.js App Router in `apps/web` and strict TS with `noUncheckedIndexedAccess` (matches) | no action                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Rationale

**Why the section order is worth changing at all.** `agents-md-check.yml` is not
cosmetic: it requires an exact `## Commands` heading for its script verifier
(`awk '/^## Commands[[:space:]]*$/…'`) and requires `## Project Type` to match
one of the three allowed options. The current file therefore _fails_ the org's
own CI as "The '## Commands' section is empty". Re-ordering is the minimum change
that makes the repo checkable, and it is safe because the checker only tests for
the presence of sections — the 11 rules, 7 gotchas, environment table and
documentation map all survive as-is.

**Why skills are installed through the CLI rather than copied by hand.** A
hand-copy produces a lock file with `sourceType: "local"` or none at all, which
the `skills-drift` job rejects outright. Installing from `web3web4/.github`
records the upstream commit, so CI diffs the installed tree against the real
upstream tree instead of a stale snapshot. The upstream was verified against the
live GitHub `main` (not just the local clone) precisely so the first CI run
cannot fail on drift.

**Why `docs/` beats `agents-instructions/` on content but loses on address.**
An agent that has not been told about `docs/DESIGN-DECISIONS.md` will happily
re-add a `if (mode === …)` branch in a host and break D15/D16. So the two
highest-consequence documents — the stack/pattern baseline and the "don't do
this" list — are lifted into `agents-instructions/architecture-reference.md`
where the template says an agent looks, and that file links back to `docs/` for
the full ADRs rather than duplicating them.

**Why the `doctor` failure is reported instead of fixed.** It is a real,
user-facing, documented command (`README.md` §5/§7, `docs/REQUIREMENTS.md` A3,
CLI `helpText()`), and it fails only because pnpm reserves the name. Both
available fixes — rename the script, or drop it from the documented set — change
behaviour or delete a documented command, and the second is explicitly out of
bounds ("a command that fails today gets reported, not deleted"). It also
demands a human call about the CLI's own help text, which advertises
`pnpm start -- --doctor`. Recording it with the exact working invocations keeps
the failure visible and actionable; silently renaming would hide a pnpm name
collision that also lurks behind `pnpm list` / `pnpm update`.

**Why no `skills-drift.yml` / `agents-md.yml` deletion happened.** That Checklist
item assumes a repo that adopted the earlier split workflows. `privaticai` never
had any `.github/`, so the "already compliant" trap does not apply: the
combined `standards.yml` is created from the current standard, and the deletion
half of the item is recorded as moot rather than quietly skipped.

## Outcome

The seven AGENTS-init steps were assessed and applicable changes implemented.
Some checklist items are not applicable or were only partially adopted; the
divergences and remaining work are recorded above and below.

Created:

- `.agents/skills/task-plans/SKILL.md`, `.agents/skills/prompt-authoring-guide/SKILL.md`
  and `skills-lock.json` (`sourceType: "github"`, upstream commit `da204f2`); both
  skill files blob-hash-verified against live upstream `main`
- `task-plans/` completed to the skill's full contract (`doing/`, `fixes/`,
  `analysis/`, `todo/deferred/`, `others/prompts/`)
- `.github/workflows/standards.yml` — reusable `skills-drift` + `agents-md` jobs
  (`verifyScripts: true`, explicit `requiredSections`) plus an `actionlint` job;
  `actionlint` exit 0
- `agents-instructions/README.md` (Index table) + `architecture-reference.md`
  (tech stack, patterns, key decisions, the divergence record)
- `.env.example` — optional environment-variable examples for both hosts

Modified:

- `AGENTS.md` — template section order, exact `## Commands` heading, all still-true
  content kept; passes a local replica of `agents-md-check.yml` (failed sections 0,
  unresolved `pnpm` tokens 0, banned strings 0) and markdownlint clean
- `.gitignore` — `.env*` ignore rules with `!.env.example` (verified with
  `git check-ignore`: `.env`, `.env.local`, `.env.production.local` and
  `apps/web/.env.local` ignored; `.env.example` not)
- `README.md` — contributor pointer near the top (AGENTS.md, skills + refresh
  command, `task-plans/` flow, `.env.example`) and an `agents-instructions/` row
  in the §8 documentation map; §5/§7 left alone
- `task-plans/todo/backlog.md` — now a true `todo/` index (empty, with the format
  documented) plus a pointer to where the retrofit filed;
  `task-plans/todo/scratch.md` — the four new stray findings

Verified by execution on 2026-11-27 (macOS arm64, node v22.22.0, pnpm 10.32.1):
`turbo run typecheck build test --force` → 9/9 tasks, 0 cached (typecheck 4,
build 3 — Next.js compiled all 8 routes — test 2); vitest re-run per package:
core 136, cli 38, web 118 = 292 passed.
`node packages/cli/dist/main.js --demo --once --plain --mute` → exit 0, one
description produced. `pnpm --filter privaticai run doctor` → exit 0. Orphan check
(`ps -eo pid,etime,command`) shows no leftover `next-server`, `ffmpeg` or
`/usr/bin/say` from this session. No git write operation was performed.

### Notes

**Standards deviations:**

1. **`dotenv-cli` + root `.env.local` — partial adoption.** Ignore rules and an
   example were added, but the dependency and script wrappers were not. The
   standard's intended npm tool was not executed in this review. A migration
   needs to account for existing app-local files and environment precedence.
2. **No markdownlint job in `standards.yml`.** The org config against the authored
   markdown yields 41 pre-existing violations (30 × MD040), and a `**/*.md` glob
   reaches nested `node_modules` markdown that `--gitignore` does not exclude. The
   job would be red on day one and the fix is a prose sweep of `docs/`, out of
   scope here. `AGENTS.md` and `agents-instructions/` are clean and a lint job is a
   backlog item in `todo/scratch.md`.

**Follow-ups filed in `todo/scratch.md`** (not yet artifacts, so absent from the
backlog index per the skill's rule that the index lists artifacts): the shadowed
`doctor` script (needs a rename decision — `helpText()`, README §5/§7 and
`docs/REQUIREMENTS.md` A3 all advertise it), the markdownlint sweep + config, and
the fact that CI runs no typecheck/build/test.

**A checker trap worth knowing:** the `agents-md-check` script verifier extracts
every `pnpm <token>` inside `## Commands` — including inside prose — and requires
each to be a root script. Writing the words "there is no `pnpm lint`" in that
section fails CI. `AGENTS.md` phrases the absence without the literal tokens; keep
it that way.

### Follow-up review

- Next.js 16 removed the `next lint` command, not ESLint. The upgrade detail
  did not help agents run this project's gates, so it was removed from
  `AGENTS.md`. See the [Next.js upgrade guide](https://nextjs.org/docs/app/guides/upgrading/version-16).
- Removed session history and unsupported claims from workflow comments and
  current guidance, while retaining this artifact's historical gap analysis.
- Corrected `.env.example`: copying the old version changed the automatic
  thinking reserve, the ffmpeg search order was reversed, the question was
  duplicated, `NO_COLOR` was missing, and several descriptions were inaccurate.
- Added the working doctor invocation next to the broken command in the README;
  the failing command remains documented. No application behavior was changed.
- The previous report incorrectly claimed README and HANDOVER were markdownlint
  clean; both had pre-existing violations. The reusable GitHub workflows have
  not been executed on GitHub in this review.
- Verification: `pnpm typecheck`, `pnpm build`, and `pnpm test` passed using
  Turbo's cache; `pnpm run once -- --demo --plain --mute` produced a description.
  The local workflow syntax check, shared-skills comparison, and AGENTS command
  check passed.

### Second review findings

1. **Environment-loading decision relied on incorrect evidence.** The original
   divergence table and Notes claimed `dotenv-cli` fails when its env file is missing and
   that the org's wrapper cannot pass root values to the web app. The
   [org standard](../../../../_.github/engineering-standards/env-loading.md) says
   v11+ ignores a missing file and wraps the web command explicitly; the
   [dotenv-cli v11 source](https://github.com/entropitor/dotenv-cli/blob/v11.0.0/cli.js)
   calls `dotenv.config` without checking its returned error, then starts the
   child command. The executable currently named `dotenv` on this machine belongs
   to Python, not the npm `dotenv-cli` package. Re-evaluate the divergence using
   the intended tool and preserve existing behavior; the present rationale is
   not sufficient evidence for rejecting the standard.
2. **The requested gap table is incomplete.** Step 6 above says stack-specific
   skills, but the actual step 6 is installing `dotenv-cli`. Checklist rows for
   testing every Commands entry, installing dotenv and updating scripts, the
   conditional Claude Code item, and removing the setup-guide line are absent.
   The divergence table mentions dotenv separately, but that does not supply the
   requested step-by-step and checklist statuses.
3. **The architecture summary describes nonexistent logging APIs and misstates
   hazard deduplication.** `getLogger()` and `redact()` are not in
   [`logger.ts`](../../../packages/core/src/logger.ts); the actual helpers are
   `createLogger()` and `redactUrl()` in `sources/ffmpeg.ts`. The summary also
   says hazards are exempt from deduplication, but
   [`engine.ts`](../../../packages/core/src/pipeline/engine.ts) disables only the
   fuzzy layer for high-priority events; exact-key suppression and the minimum
   gap remain in [`dedup.ts`](../../../packages/core/src/pipeline/dedup.ts).
   Correct this before agents use it to change logging or hazard behavior.
4. **The prescribed diff review misses uncommitted changes.** The command in
   [`AGENTS.md`](../../../AGENTS.md) compares `main...HEAD` only. On the current
   `main` branch it returned an empty diff while all retrofit changes were
   staged. Include both staged and unstaged changes in the review procedure,
   as well as the branch comparison when applicable.

Review scope: staged retrofit changes, the attached `.gitignore` snapshot,
the org template and environment standard, and the relevant production source.
No application or staged content was changed in this review.

Verification: typecheck, build, and tests passed from Turbo's cache; the demo
produced a description. `actionlint`, staged diff whitespace, and artifact
Markdown checks passed. The npm `dotenv-cli` was not executed in this review.

### Second-review corrections

- Corrected the step and checklist inventory and replaced the unsupported
  dotenv claims with the documented standard and a migration recommendation.
  The existing environment-loading behavior remains unchanged.
- Corrected the logging and hazard de-duplication guidance and expanded the
  diff-review instructions to include branch, staged, unstaged, and untracked
  changes.
- `pnpm typecheck`, `pnpm build`, and `pnpm test` passed from Turbo's cache;
  the demo produced one description and `actionlint` passed. The process check
  found only unrelated VS Code spell-checker processes. No Git command was run.
- Editor diagnostics reported existing Markdown table-style and duplicate
  heading warnings; the architecture reference had no reported problems.
