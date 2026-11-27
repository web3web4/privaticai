---
created: 2026-11-27 07:41
created_by: GitHub Copilot (Copilot SDK in VS Code)
---

## Context

`agents-instructions/architecture-reference.md` records one open standards gap:
"**No `dotenv-cli`**: the current host-specific environment loading differs from
the org standard". The earlier retrofit (`task-plans/done/analysis/2026-11-27-0045-retrofit-web3web4-standards.md`)
adopted the skills, the AGENTS.md contract and the `.env` ignore rules, but left
env loading partial and its own second review retracted the reason it had given
for skipping dotenv-cli.

The user asked to close that point **and any other standards gaps**, and then set
the governing principle for the whole repo:

> Apply a rule or practice if it is applicable. If it is not, document that it is
> not applicable because of a sine qua non requirement — or that it may become
> applicable later. The project is **local-first, not local-only**: Supabase/auth,
> Vercel deploy and a remote API (cloud or local server) may belong to a later
> version. Documentation, comments and implementation must reflect that.

So this task does two things: adopt every org standard that is applicable today,
and rewrite the divergence language from "we rejected this" into
"not applicable now / applicable later, and why".

## Plan

### 1. Env loading (the quoted gap) — `engineering-standards/env-loading.md`

- [x] Install `dotenv-cli` at the workspace root (`pnpm add -wD dotenv-cli`).
- [x] One root `.env.local` is the only env file. Wrap the scripts that boot a
      process: `apps/web` `dev`/`build`/`start` (`dotenv -e ../../.env.local -- next …`),
      `packages/cli` `dev`/`start`, and the root `dev`. Leave the
      argument-passing root wrappers (`demo`, `start`, `once`, `devices`) alone —
      pnpm injects a literal `--` into `pnpm run x -- --flag` at the first
      `--`, so a root-level `dotenv` wrapper there would eat the CLI flags.
      Document that a `.env.local` reaches the CLI through the inner script.
- [x] Rewrite `.env.example` for the root `.env.local` workflow (it currently
      tells people to copy it into `apps/web/`, which the standard forbids).
- [x] `.gitignore` already ignores `.env`/`.env.*`/`!.env.example`; verify only.
- [x] Verify by execution with a temporary root `.env.local`: missing file is
      tolerated; `OLLAMA_MODEL` / `PRIVATIC_SOURCE` from the file reach both
      hosts; an explicit shell variable still wins over the file.

### 2. Code quality tooling — no dedicated standard doc

There is no `engineering-standards/code-quality.md`; the org's code-quality
expectations live in `templates/AGENTS-init.md` ("Preferred Stack": ESLint,
Prettier, Zod, Tailwind, Vitest) and the task-plans quality bar.

- [x] ESLint 9 flat config per package (`packages/core`, `packages/cli`,
      `apps/web`) + root `lint` / `lint:fix` scripts. The org preset ("ESLint
      (shared config)") is **not published to npm** (`npm view
@web3web4/eslint-config` → 404), so each package configures directly and
      the missing shared preset is recorded in
      `agents-instructions/architecture-reference.md`.
- [x] Prettier at the root with an org-shaped config
      (semi, single quotes, trailing commas es5, 100 print width, 2-space,
      LF, `next` plugin) and `pnpm format` / `pnpm format:check`; reformat the
      whole repo in its own commit-sized step so review churn is isolated.
- [x] Zod: `apps/web` env parsing (`server/settings.ts`) and
      `packages/cli` flag/env coercion (`config.ts`) validate with a Zod schema.
      CLI `--help` stays generated from the `FLAGS` table (D17) — Zod backs the
      parsing, it does not replace the table.
- [x] Root `typecheck`, `lint`, `format`, `test` run in parallel in CI.

### 3. Markdown lint + CI (corrected after checking the org repo)

The org publishes only two reusable workflows (`skills-drift.yml`,
`agents-md-check.yml`); actionlint and markdownlint are copy-paste jobs that run
`npx`/a versioned upstream release, and the AGENTS.md template states CI runs the
full quality-gate pipeline on every push/PR. `standards.yml` here already matches
the prescribed trio; what is missing is the markdown gate and any CI for the code
gates.

- [x] Add a markdownlint job (same shape as the org's: `npx --yes markdownlint-cli2`)
      plus `.markdownlint-cli2.config.cjs` tuned for this repo's docs.
- [x] Add `.github/workflows/ci.yml`: install, build, typecheck, lint,
      format:check, test, on Node 22 (AGENTS.md template "Automation context").
- [x] Run the gates locally before finishing: `pnpm lint`, `pnpm format`,
      `pnpm typecheck`, `pnpm build`, `pnpm test`, `npx markdownlint-cli2`,
      `actionlint`.

### 4. Tailwind for the web host

The org "Preferred Stack" pairs Next.js with Tailwind CSS. No org doc prescribes
a build order, so Tailwind v4 goes in the normal way for Next 16
(`@tailwindcss/postcss`), which needs no extra turbo task.

- [x] Convert `apps/web/src/app/globals.css` (495 hand-written lines) to
      Tailwind v4 utilities, keeping the visual result and the accessibility
      properties it encodes (focus rings, `prefers-reduced-motion`, contrast).
- [x] Core and CLI are unaffected (no UI).

### 5. Documentation: applicable / not-applicable / applicable-later

- [x] `agents-instructions/architecture-reference.md`: replace the divergence
      table with an applicability table — adopted now, not applicable because of
      a non-negotiable requirement (core's 1 runtime dependency, `say`/`esbuild`
      packaging), or deferred to a later local-first→server version
      (Supabase auth, Vercel deploy, remote API, Playwright).
- [x] `AGENTS.md`: commands table gains `lint`/`format`; env-loading wording; a
      line stating local-first-not-local-only. Keep every literal `pnpm <name>`
      token under `## Commands` backed by a real root script — the CI checker
      greps prose too.
- [x] `README.md`: root `.env.local` instructions instead of `apps/web/.env.local`.
- [x] `docs/REQUIREMENTS.md` R1: restate as local-first (works offline, no
      account, no telemetry) rather than a blanket ban on server/cloud features
      in later versions.
- [x] `docs/DESIGN-DECISIONS.md`: new ADR for the standards adoption (dotenv-cli,
      ESLint/Prettier/Zod, Tailwind, CI) including why the Supabase/Vercel
      standards are "later", not "never".
- [x] `docs/ARCHITECTURE.md`, `docs/HANDOVER.md`, `docs/BACKLOG.md`,
      `docs/VERIFICATION.md`: remove/repair stale env-loading and "no linter"
      statements; add the new gates to the verification matrix.
- [x] Remove the now-false "No `dotenv-cli`" note the user quoted.

### 6. Boundary validation / type safety / failure handling / interface / organization / comments (org quality bar)

- [x] **Boundary validation** — every value crossing into the app from outside
      (`.env`, CLI argv, HTTP request params) is schema-validated with a
      actionable error message, no raw stack trace; the web `/api/*` routes keep
      returning structured errors.
- [x] **Type safety** — no new `any`/`as` escape hatches; Zod output types flow
      into the existing config types instead of being re-asserted.
- [x] **Failure handling** — a bad `.env.local` value, bad flag or bad request
      body fails loudly with the offending name; nothing fails silently.
- [x] **Interface quality** — CLI `--help`/error text stays accurate after the
      Zod change; web HUD visually unchanged after the Tailwind conversion.
- [x] **Code organization** — env parsing stays out of framework files
      (`next.config.ts` does not read `process.env`); domain logic untouched.
- [x] **Comment hygiene** — comments state WHY (local-first vs local-only, why a
      standard is deferred), never "removed X".
- [x] **Testing** — Zod schemas get dedicated unit tests (valid, invalid,
      out-of-range, empty-string handling); existing 292 tests keep passing
      (now 294 with the two new CLI cases).

## Rationale

**Why dotenv-cli now works and was skipped before.** `dotenv-cli` ≥11 silently
ignores a missing env file and does forward values to the wrapped command, so
the two objections recorded in the retrofit pass are wrong. dotenv also does not
overwrite variables already in the environment, which preserves the current
behaviour where an explicit shell variable wins — important for CI and for
`OLLAMA_URL` overrides.

**Why the root CLI wrappers are not dotenv-wrapped.** pnpm stops its own argv at
the first `--`, so in `pnpm run once -- --demo` a root script written as
`dotenv -e .env.local -- tsx …` receives `--demo` before its command and
`loadConfig()`'s `--` filter no longer lines up. The inner `packages/cli` script
is where the file is loaded; that also means `pnpm --filter privaticai start`
and a direct `tsx` call behave consistently.

**Why Tailwind is adopted despite the 1-dependency rule.** The rule in
`AGENTS.md` bounds the _runtime_ dependencies of `@web3web4/privatic-core`
(currently exactly one, `sharp`) because core is what gets ported to a phone.
`apps/web` is a host; Tailwind is a build-time dependency there, so both rules
survive untouched. This is exactly the "applicable to the host, not applicable
to the library" split the user asked to document.

**Why Supabase/Vercel/remote-API standards are "later", not "never".** R1 is a
sine qua non for the shipped POC: it must work with no account and no telemetry.
The user reframed the product as local-**first**, not local-only: a later
version may add auth, a deployed web app or a remote API. The standards are
therefore recorded as not applicable to the current deliverable and applicable
to a future phase, with the precondition written down (a phase that adds a
server or an account), instead of being marked as rejected.

**Known repo bug — fixed during completion.** `pnpm doctor` is shadowed by
pnpm's built-in doctor. The root script is now written
`pnpm --filter privaticai run doctor`, so `pnpm run doctor` executes the
application check (verified: full `✓` report, exit 0). Bare `pnpm doctor` can
never reach a script — pnpm owns that name — so all docs now say `pnpm run doctor`.

---

## Outcome

The repo now implements every web3web4 engineering standard that applies to a
local-first POC, and documents the rest as not-applicable or applicable-later
(D29). Delivered and verified 2026-11-27:

- **Env loading**: `dotenv-cli` loads one root `.env.local` in both hosts
  (shell env wins, missing file tolerated); `.env.example` rewritten for the
  root workflow.
- **Code quality**: root ESLint 9 flat config (`lint`/`lint:fix`), Prettier
  (`format`/`format:check`, whole repo reformatted), Zod boundary validation in
  both hosts (web `settings.ts`/`http.ts`, CLI `config.ts` env values; two new
  CLI tests, 38 -> 40).
- **Markdown + CI**: `.markdownlint-cli2.jsonc` + `lint:md`;
  `.github/workflows/ci.yml` quality matrix (build, typecheck, lint,
  format:check, lint:md, test, Node 22) alongside `standards.yml`; `actionlint`
  clean on both.
- **Tailwind v4** in the web host (`globals.css` 502 -> 126 lines, all
  components to utilities; visual result and accessibility properties
  preserved, verified via build + HTTP + screenshot + 118 web tests).
  DevDependency only - core stays at exactly one runtime dependency (`sharp`).
- **Docs**: divergence note removed; applicability table in
  `agents-instructions/architecture-reference.md`; D29 recorded; R1 restated
  local-first; AGENTS/README/ARCHITECTURE/HANDOVER/BACKLOG/VERIFICATION
  refreshed (294 tests, new gates, `pnpm run doctor`).
- **Bonus fix**: the root `doctor` script now works via `pnpm run doctor`
  (the old "known repo bug" is gone).

Quality gates (2026-11-27): typecheck 4/4, build 3/3, lint clean, format:check
clean, lint:md 0 issues, tests 294 (core 136, cli 40, web 118),
`--demo --once --plain --mute` exit 0, process table clean afterwards.

### Notes

- **Deferred by design** (documented in D29 / architecture-reference):
  Supabase + Vercel + remote-deploy standards (need a server/account phase);
  Playwright E2E (applicable-later, the manual section 10f stays hand-run); the
  shared `@web3web4/eslint-config` preset (unpublished - this repo's root flat
  config is the shared config until it ships); Husky hooks (optional in the org
  standard; CI enforces the same gates).
- **Dependency footprint**: Zod in the two hosts, Tailwind + PostCSS in the web
  host, all as devDependencies where they belong; core untouched.
- The whole-repo Prettier reformat touches ~56 files; review the format-only
  changes as one isolated step (D29 consequences).
- `next-env.d.ts` is in `.prettierignore` (Next-generated file).
