---
created: 2026-12-19 16:52
created_by: 'Claude Sonnet 5.5'
summary: 'Unify the quality gates of PrivaticEye and AnalyzicAI, keeping the better config for each check'
issue:
pr:
---

## Context

The two repos grew up separately and their quality gates drifted apart: AnalyzicAI typechecked with a looser `tsconfig`, had an ESLint config that silently passed almost everything, no Prettier discipline, no markdownlint, and no CI for the gates. PrivaticEye had the tighter set. The follow-up to the consolidation call (option C — stay apart) was to make the two repos check code the same way, so a commit that passes in one repo passes in the other. For every check, keep the better config and port it; fix what the stricter rules then report.

## Plan

- [x] Inventory every check config in both repos and measure each baseline (errors before, errors after porting)
- [x] Prettier: adopt PrivaticEye's `.prettierrc.json` in AnalyzicAI and reformat the whole repo (user chose full unify)
- [x] TypeScript: unify strictness — `noUncheckedIndexedAccess` + `noImplicitOverride` in AnalyzicAI's `tsconfig.base.json`, every package tsconfig extends the base; fix all resulting strict-type errors (user chose fix-now)
- [x] ESLint: port PrivaticEye's baseline rules onto AnalyzicAI's Next.js presets, add the relaxation globs, `eslint-config-prettier` last; fix every error, keep warnings
- [x] markdownlint: port `.markdownlint-cli2.jsonc` + `lint:md` script to AnalyzicAI, fix all violations in live docs
- [x] CI: give AnalyzicAI the PrivaticEye `ci.yml` quality matrix; merge the two `standards.yml` files; `actionlint` both repos
- [x] Note in PrivaticEye docs that core keeps exactly 1 dependency today, while a future hosted web service on the engine can use the org stack (Supabase, Next.js, Vercel)
- [x] Final quality gates green in both repos

## Rationale

PrivaticEye is the newer repo with the tighter gates; AnalyzicAI is the more mature product but its checks were loose in places. "Better" was decided per check by measuring, not by age:

| Check        | Winner                                              | What moved                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prettier     | PrivaticEye                                         | `.prettierrc.json` copied to AnalyzicAI; whole AnalyzicAI tree reformatted. `.prettierignore` extended with `.turbo/` and `*.tsbuildinfo`.                                                                                                                                                                                                                                                                                                                                             |
| TypeScript   | PrivaticEye                                         | AnalyzicAI's `tsconfig.base.json` gains `noUncheckedIndexedAccess` + `noImplicitOverride`; every package/app tsconfig now extends the base (`ai-core` needed `"noEmit": false` to keep its build). Next.js keeps its own config in the app dirs — that is framework, not drift. All strict-type errors fixed in place (narrowing, not casts).                                                                                                                                          |
| ESLint       | PrivaticEye rules on AnalyzicAI's framework presets | `eslint.config.mjs` rewritten: Next.js core + a11y presets kept (they belong to the apps), PrivaticEye's baseline rules layered on, relaxation globs for generated/noisy paths, `eslint-config-prettier` last so Prettier owns formatting. All errors fixed; warn-level findings (no-console, no-img-element, exhaustive-deps) kept as warnings — same stance as PrivaticEye. `lint:fix` added (`pnpm -r exec eslint . --fix`; `pnpm -r lint -- --fix` breaks on pnpm's literal `--`). |
| markdownlint | PrivaticEye                                         | `.markdownlint-cli2.jsonc` copied to AnalyzicAI + `lint:md` script + devDep. AnalyzicAI's config adds a top-level `ignores` array (`task-plans/**`, `archive/**`, `.agents/**`) because its frozen-record docs live under those paths; the `.markdownlint-cli2ignore` file is not honoured by v0.24.2. Fence languages (`text`/`bash`/`ts`/`css`), one H1 per file, `<!-- -->` separators between adjacent GitHub alert blockquotes (MD028).                                           |
| CI           | PrivaticEye                                         | AnalyzicAI gains `ci.yml`: the same matrix (build · typecheck · lint · format:check · lint:md · test) on Node 22 with `pnpm/action-setup`. This required adding the missing `packageManager` field to AnalyzicAI's root `package.json`. `standards.yml` merged both ways: AnalyzicAI gains the explicit agents-md inputs + the markdownlint job, PrivaticEye gains `workflow_dispatch`; AnalyzicAI keeps its 3-skill drift list. `actionlint` green in both.                           |

Exceptions left in place deliberately:

- AnalyzicAI builds with `turbo`, PrivaticEye with `pnpm -r` + per-package tsc. Different monorepo shapes; both green. Not unified.
- AnalyzicAI tests with jest in `apps/uxicai` only; PrivaticEye uses vitest per package. Test runners are a project decision, not a check config. CI runs `pnpm -r test` in both, and dotenv-cli tolerates a missing `.env.local`, so CI needs no secrets.
- PrivaticEye does **not** copy AnalyzicAI's `ignores` array: PrivaticEye lints its own `task-plans/` and passes.

## Outcome

All five checks are unified and both repos pass the full matrix.

- **Prettier**: AnalyzicAI now uses PrivaticEye's config; the repo was reformatted in one pass. `format:check` green.
- **TypeScript**: AnalyzicAI typechecks at PrivaticEye's strictness (`strict` + `noUncheckedIndexedAccess` + `noImplicitOverride`, every package extends the base). Every error surfaced by the stricter flags was fixed by narrowing; no `any` was introduced except one documented case below.
- **ESLint**: AnalyzicAI's flat config is now PrivaticEye's baseline plus the Next.js presets its apps need. Zero errors; the remaining findings are warnings, matching PrivaticEye's stance.
- **markdownlint**: AnalyzicAI gained the config, the script, and a clean live-docs tree (fence languages, single H1, alert-blockquote separators). Its config additionally ignores `task-plans/**`, `archive/**` and `.agents/**`.
- **CI**: AnalyzicAI has the same `ci.yml` quality matrix as PrivaticEye; the two `standards.yml` files are merged (same jobs, repo-appropriate inputs); `actionlint` passes in both. AnalyzicAI gained `packageManager` and a `lint:fix` script on the way.
- **Docs note (PrivaticEye)**: `AGENTS.md`, `agents-instructions/architecture-reference.md` and the org-stack decision in `docs/DESIGN-DECISIONS.md` now say the Supabase/Vercel exclusion and the dependency counts bind the shipped local-first path and the library packages — a future hosted web service built on the engine can use the org stack (Supabase, Next.js, Vercel) while the local path stays offline-capable.

One documented escape hatch: `packages/ai-core/src/model-tiers.ts` keeps `from(table: string): any` with a targeted `no-explicit-any` disable and a WHY comment — a structurally typed copy of the Supabase query chain makes TypeScript exceed its instantiation depth (TS2589) at real-client call sites. This restores the shape the repo shipped with.

### Notes

- The AnalyzicAI changes are uncommitted; git belongs to the user. The tree was clean before this task.
- AnalyzicAI's `AGENTS.md` "Automation context" note was rewritten — the gates now run in CI; the `## Commands` section lists `pnpm lint:fix` and `pnpm lint:md`, which the agents-md workflow validates against root scripts.
- Both repos then moved to the same minimal Prettier config — `singleQuote`, `printWidth: 100`, `singleAttributePerLine: true`. The keys that were dropped (`semi`, `trailingComma`, `arrowParens`, `endOfLine`) already match Prettier 3 defaults, so removing them changes nothing; `singleAttributePerLine` does, and both trees were reformatted for it.
- To re-check parity: diff `.prettierrc.json`, `.markdownlint-cli2.jsonc`, `tsconfig.base.json` strict flags, and the two `ci.yml` files; run the quality matrix in both repos.
