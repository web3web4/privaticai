---
created: 2026-11-27 08:44
created_by: Copilot (GPT-5.x, Copilot SDK in VS Code)
---

## Context

The standards-alignment change (`task-plans/done/features/2026-11-27-0741-adopt-web3web4-standards-full.md`)
declared the repo fully compliant with the web3web4/.github company standards.
This task is the requested full overall and detailed review: a point-by-point
audit of that adoption against every document in `web3web4/.github`
(`engineering-standards/`, `templates/`, `.github/workflows/`), plus an
uncached re-run of every quality gate, plus an internal-consistency sweep of
the repo's own docs.

## Plan

- [x] Re-run all quality gates uncached (typecheck, build, lint, format:check,
      lint:md, test, demo smoke) — all green (`/tmp/review-gates.log`)
- [x] Read every org standard doc in full and check each requirement against
      the repo (env-loading, local-llm, adoption-prompts, AGENTS-init,
      templates README, engineering-standards README)
- [x] Verify the three CI integrations: vendored skills byte-identical +
      `skills-lock.json` (skills-drift), `standards.yml` matches the prescribed
      reusable-workflow trio, `agents-md-check.yml` logic simulated locally
      against our `AGENTS.md` (placeholders, sections, `## Commands` tokens)
- [x] env-loading.md point-by-point: dotenv wrappers, root `.env.example`,
      `.gitignore`, no per-app `.env*` files
- [x] Internal-consistency sweep: stale D-number references, stale line counts
      in `docs/ARCHITECTURE.md` §3 (all table rows verified against `wc -l`),
      stale test counts
- [x] Fix every defect found (see Outcome)
- [x] Re-run markdown gates after doc fixes (`format:check`, `lint:md`)

## Rationale

The org's actual standard set is smaller than the adoption artifact's
structure suggested: `engineering-standards/README.md` lists exactly **two**
active standards (`env-loading.md`, `local-llm.md`), plus AGENTS/templates,
the task-plans/prompt-authoring skills, and two reusable workflows. Code-quality
tooling expectations come from `templates/AGENTS-init.md` ("Preferred Stack"),
not from a `code-quality.md` — that file does not exist upstream. That was the
adoption artifact's one factual citation error.

`local-llm.md` is explicitly opt-in and governs agent-side delegation on the
developer's machine — a per-machine choice, not a repo requirement. Privaticai
had never recorded a decision either way; the correct treatment is a documented
non-adoption, not silent absence.

---

## Outcome

Full audit completed; every org requirement checked against the repo; five
defects found and fixed.

Compliance summary (audited this pass):

| Standard                                                                                        | Status                                                                                                            |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `env-loading.md` (dotenv-cli, root `.env.local`, shell wins, missing file tolerated)            | Compliant — wrappers, `.env.example`, `.gitignore`, no stray `.env*`                                              |
| `local-llm.md` (opt-in)                                                                         | Documented non-adoption (now recorded in divergences + D29)                                                       |
| AGENTS template + `agents-md-check.yml`                                                         | Compliant — simulated the workflow's exact greps locally: passes                                                  |
| `skills-drift.yml`                                                                              | Compliant — vendored skills byte-identical, `skills-lock.json` records the github source                          |
| `standards.yml` reusable trio + actionlint                                                      | Compliant (markdownlint runs via pnpm-exec with config globs; functionally identical to the org's bare `npx` job) |
| Preferred-stack tooling (ESLint 9, Prettier, Zod, Tailwind v4, Vitest, markdownlint, CI matrix) | Compliant — all gates uncached-green                                                                              |
| Preferred-stack cloud parts (Supabase, Vercel, auth, Playwright)                                | Documented applicable-later (local-first POC)                                                                     |

Defects found and fixed:

1. Adoption artifact §2 cited nonexistent `engineering-standards/code-quality.md`
   → heading now states the real source (AGENTS-init "Preferred Stack").
2. `AGENTS.md` and `agents-instructions/architecture-reference.md` still said
   "D1–D28" after D29 was added → both now "D1–D29".
3. `docs/ARCHITECTURE.md` §3 header prose was stale (5611/3622) while all 49
   table rows verified correct → header now 5963 lines / 50 files (49 rows,
   shell row covers two) and 3757 test lines / 14 files, dated 2026-11-27.
4. No applicability decision for the opt-in `local-llm` standard existed
   anywhere → added to `agents-instructions/architecture-reference.md`
   divergences and to D29's "what stays out".
5. Prettier-formats-Markdown vs the org's own no-Prettier-for-docs habit was
   unjustified in the record → one sentence in D29 explaining the rule is
   scoped to the standards repo and our combo (markdownlint structure +
   Prettier wrapping) is compliant.

Post-fix gates: `format:check` and `lint:md` re-run green (markdown-only edits);
full uncached matrix was green before the fixes and nothing functional changed.

### Notes

- The org's `agents-md-check.yml` normalizes `pnpm run x` → `pnpm x` and skips
  pnpm builtins; all 10 command tokens under our `## Commands` resolve to root
  scripts. The known `pnpm doctor` shadowing quirk is why docs consistently say
  `pnpm run doctor`.
- `docs/ARCHITECTURE.md` §3 also lists `globals.css` (not TypeScript); the
  header now says so explicitly instead of pretending the row count is tidy.
- No other repo-visible change was warranted; the org repo itself remains the
  source of truth and nothing here needs an upstream PR.
