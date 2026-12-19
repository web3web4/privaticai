---
created: 2026-12-18 14:13
created_by: 'Copilot (Claude Sonnet 5)'
summary: 'Which AnalyzicAI code is worth sharing with PrivaticEye, and where each shared piece must live'
issue:
pr:
edits:
  - date: 2026-12-18 17:31
    author: 'GitHub Copilot (Claude Opus 5)'
---

## Context

Both repos are Web3Web4 TypeScript monorepos that solve overlapping slices of the same
problem: a local model behind a small API, a browser UI, and a marketing site. AnalyzicAI is
pre-alpha and aimed at multi-provider consensus analysis; PrivaticEye is a working POC aimed
at local assistive vision. Before either repo grows a second consumer, it is worth knowing
what is genuinely common, and what only looks common.

The question came from the landing-page task: AnalyzicAI already ships a brand site, so it is
natural to ask whether PrivaticEye should reuse it, or reuse one of its packages, instead of
starting from nothing.

## Question

Which code in `/Users/funcy/repos/web3web4/AnalyzicAI.ai` should be shared with or reused by
PrivaticEye, and where would each shared piece have to live?

## Method

Read both workspaces end to end rather than sampling: every file under
`AnalyzicAI.ai/packages/{ai-core,shared-platform,ai-ui-library}/src`, the three apps
(`analyzicai`, `uxicai`, `solidicai`), both `tsconfig.base.json`, both ESLint and Prettier
configs, both CI folders, the org repo `web3web4/_.github`, and `skills-lock.json` in both.
Then diffed the pairs that claim to be the same thing: the two loggers, the two error
helpers, the two env validators, the two style token sets, the two date formatters, the two
`standards.yml`, the vendored skills.

No file in either repo was modified by this task.

## Findings

Very little code should move, and none of it should move as a shared package. The two
products share a company and a coding standard, not an architecture. The genuinely common
things are already standards-level (the org repo), and each of the two or three real code
overlaps is worth less than the coupling a shared package would create.

### 1. What cannot be shared, and why

| AnalyzicAI code                                                                                                                                                                                                                                                                                    | Why it cannot live in PrivaticEye                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai-core` — `BaseProvider`, `orchestrator.ts` (468 lines, consensus plus cross-modal audit), `model-tiers.ts`, `providers/{openai,anthropic,gemini}.ts`                                                                                                                                            | Its whole purpose is multi-provider consensus across cloud LLMs. PrivaticEye has exactly one provider, `OllamaVision`, and Non-negotiable 2 keeps `packages/core` at one runtime dependency. `model-tiers.ts` reads model configuration from a Supabase `model_configurations` table; PrivaticEye's models come from a local `ollama list`. |
| `shared-platform` auth — `auth/{middleware,admin,api-keys,crypto,rate-limit,tiers,admin-rate-limit}.ts`, `supabase/{client,server}.ts`, `components/{SocialAuthProviders,ApiKeysForm,ApiKeysPromptCard,NoApiKeysPrompt}.tsx`, `pages/{AdminUsersPage,SettingsPage,WaitlistPage,SuspendedPage}.tsx` | PrivaticEye has no accounts, no quotas, no API keys and no admin plane. `docs/REQUIREMENTS.md` says local-first, and the deploy analysis already decided the org cloud stays out. Importing this means a Supabase dependency in an app whose contract is "no credentials, nothing leaves the machine".                                      |
| `packages/ai-ui-library` — `AnalysisCard`, `ScoreBadge`, `ProviderSelector`, `RetryPanel`, `ResultsPageClient`, `BusinessSectorSelector`, `ApiKeyInput`                                                                                                                                            | These render a scored verdict from several providers. PrivaticEye has no scores, no provider choice in the UI, and styles with one global stylesheet plus `apps/web/src/components/ui.tsx`. Nothing in the package is a plain primitive, so nothing would drop in.                                                                          |
| `shared-platform/{api-handlers/*,utils/cors.ts}`                                                                                                                                                                                                                                                   | Route handlers for a multi-tenant deployed API and a same-origin guard written for it. `apps/web/src/server/http.ts` already does the same job for these routes (`json`, `badRequest`, `internalError`, the 409 refusal, the same-origin 403), and core must stay free of `next/server`.                                                    |
| the `analyzicai` brand site                                                                                                                                                                                                                                                                        | Not a package, it is an app. See §3 for what is worth taking from it.                                                                                                                                                                                                                                                                       |

A structural note decides all of the above: every AnalyzicAI package `exports` points at
`./src/*.ts`, not `dist/`, and `shared-platform` imports `next/server` and `@supabase/*` from
inside its utils. Neither repo publishes to npm (`npm view privaticai` is a 404), so a shared
package today would mean a workspace dependency on source that drags the cloud stack into the
engine.

### 2. Real overlaps, small, each with a better home

| Overlap                                                                                                                                      | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared-platform/src/utils/logger.ts` against `packages/core/src/logger.ts`                                                                  | Do not adopt. The AnalyzicAI logger is a `console.*` wrapper that reads `LOG_LEVEL` at import time and prefixes a context string. PrivaticEye's is strictly richer: a replaceable `LogSink`, per-namespace `createLogger`, `addLogSecret` scrubbing, `logTimestamp`, and the rule that only `logger.ts` may write. PrivaticEye's is the one worth copying from.                                                                                                                                                                                                                                                                                                 |
| `shared-platform/src/utils/errors.ts` — `AppError` with `userMessage`, `internalMessage`, `statusCode`                                       | The one idea worth taking. PrivaticEye splits the same concern across two files: `packages/core/src/errors.ts` (`explainError`, `dropUrlCredentials`) produces an honest message, and `apps/web/src/server/http.ts` decides what a caller sees. What it lacks is one type that keeps "safe to show" apart from "safe to log". If that gap is ever closed it belongs in the web host's `server/` directory, because core may not know HTTP status codes.                                                                                                                                                                                                         |
| `shared-platform/src/hooks/useImageUpload.ts` plus `apps/uxicai/src/lib/capture/screen-capture.ts` (media capture, canvas, `toBlob`, base64) | The only genuine source-level overlap with a real PrivaticEye need: the upload-fed `FrameSource` that Phase 6 of `task-plans/doing/analysis/2026-12-07-1012-deploy-online-bring-your-own-local-ai.md` calls for, and that the phone artifact keeps out of scope. Do not copy it now. Theirs is a multi-file drop-zone upload with SVG rasterising and browser-side-only size checks; the assistive path needs the server-side caps the app already has, and `apps/web/src/components/use-talk.ts` already owns a browser media capture with the constraints this product needs. Read it when Phase 6 starts.                                                    |
| `shared-platform/src/config/env.ts` — Zod parse at startup, fail fast                                                                        | Already the practice here, and better: `apps/web/src/server/settings.ts` validates with Zod and layers stored settings over the environment (`flag > stored > environment`, D36), which AnalyzicAI has no equivalent of. Nothing to take.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `shared-platform/src/utils/formatting.ts`                                                                                                    | Only `formatDateTime` overlaps `apps/web/src/components/labels.ts` (`fullTime`). The rest is currency, file size and `getScoreColor`, which takes a `ThemeVariant` — a union of the two other product's brand names baked into a shared util. That is the kind of "which surface am I on" branch `AGENTS.md` forbids in a host.                                                                                                                                                                                                                                                                                                                                 |
| `shared-platform/src/styles/tokens.css`                                                                                                      | **The practice is worth stealing, not the palette.** Every foreground token carries its measured contrast ratio as a comment — `--fg-primary: #ffffff; /* 21:1 on bg-900 */`, `17.8:1`, `13.6:1`, `8.3:1`. That is exactly what phase 4b of `task-plans/doing/features/2026-12-17-2220-web-ui-structure-and-visuals.md` needs for `apps/web/src/app/globals.css`. The colours themselves are a different brand (purple `#C044FF`, cyan `#00FFD1` on a near-black `#04040a`) and must not come near the `#101014` / `#4da3ff` HUD. `styles/tokens.ts` is a hand-maintained copy that claims to "mirror `tokens.css` exactly" — a drift risk, not a model to copy. |

### 3. Worth taking from the brand site, without taking its code

`task-plans/todo/features/2026-12-17-2220-landing-page-site.md` should read
`AnalyzicAI.ai/apps/analyzicai` as a worked example of house style, not as a base to fork.
The app is small — one page composed in `src/app/page.tsx` from `Navigation`, `Hero`,
`HowItWorks`, `Features`, `AppsShowcase`, `CTA` and `Footer`, plus
`src/components/animations/` and `src/components/three/`.

- Copy: the section order and the split of the page into one component per section, and the
  two documents that fixed the company voice, `docs/BRAND_IDENTITY.md` and
  `docs/ANALYZICAI_LANDING.md`, which the landing-page artifact can hold against
  this repo's own `docs/BRANDING.md`.
- Copy: the absence of analytics and of a tag manager. There is none, which is the right
  precedent for a product whose pitch is local-first.
- Do not copy: `src/app/layout.tsx` loads `Cascadia_Mono` from `next/font/google`. That is a
  request to Google Fonts on every first visit, which would contradict the landing page's own
  claim that the product runs on your machine. Use the system font stack the app already ships
  in `apps/web/src/app/globals.css`.
- Do not copy: the animation stack — `three`, `@react-three/fiber`, `@react-three/drei`,
  `@tsparticles/engine`, `@tsparticles/react`, `@tsparticles/slim` and `framer-motion`. Seven
  render dependencies for a one-page brochure whose deploy target must stay static, and a
  scroll-driven animation layer (`src/lib/scroll-config.ts`) that fights the reduced-motion
  behaviour a blind or low-vision reader needs.

### 4. Where consolidation actually belongs: the org repo

`web3web4/_.github` is already the shared place, and the drift between the two repos is the
real finding. The skills both repos install are byte-identical (`diff -rq` clean for
`task-plans` and `prompt-authoring-guide`), which proves the mechanism works. Everything that
was not published as a skill has drifted.

| Item                      | State across the two repos                                                                                                                                                                                    | Note                                                                                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@web3web4/eslint-config` | Unpublished. `eslint.config.mjs` says so in a comment near the top and carries the whole config itself; AnalyzicAI uses `eslint-config-next` instead.                                                         | Publishing it is the single highest-leverage item: the two repos enforce different rules today, and the org README already lists the preset as the standard.                                                                                                            |
| `standards.yml`           | Two hand-edited copies. AnalyzicAI's has a `skills` `workflow_dispatch` input; PrivaticEye's has `requiredSections` and `verifyScripts` inputs plus a markdownlint job that AnalyzicAI's copy lost.           | The org repo ships the same file a third way, split across `standards.yml`, `skills-drift.yml`, `agents-md-check.yml` and `task-plans-check.yml`. Reinstalling from the org deletes local edits, which is the point of the drift check, and it needs an owner decision. |
| markdownlint              | PrivaticEye has `.markdownlint-cli2.jsonc` and `pnpm lint:md`. AnalyzicAI has no dependency, no config and no job.                                                                                            | The org publishes `.markdownlint.jsonc`, so this is adoption, not authoring.                                                                                                                                                                                            |
| Vendored skills           | AnalyzicAI installs `local-llm-delegation`; PrivaticEye does not.                                                                                                                                             | `local-llm-delegation` is squarely on-topic for a local-first product. Install it with `npx skills`, never by copying the folder.                                                                                                                                       |
| Test runner               | PrivaticEye runs vitest in every package. AnalyzicAI runs jest in `apps/uxicai` only, has one integration test file, and its other six workspace members have no `test` script at all.                        | Align on vitest. It needs no Node polyfills, which matters for the WASM plan the deploy analysis rejected, and this repo already has working configs.                                                                                                                   |
| `tsconfig.base.json`      | PrivaticEye: `ES2022`, `NodeNext`, `declaration` and `declarationMap`, `noUncheckedIndexedAccess`, `noImplicitOverride`. AnalyzicAI: `ES2017`, `bundler`, `dom`, `noEmit`, no `noUncheckedIndexedAccess`.     | Not a bug — a library base and an app base. Do not force one onto the other; publish two named presets if anything.                                                                                                                                                     |
| Prettier                  | `printWidth` 100 and `singleQuote` here; defaults and double quotes there. In `.prettierignore`, AnalyzicAI excludes `task-plans/` because its checker validates those files, while PrivaticEye formats them. | A deliberate policy difference, not drift to fix silently. Pick one org-wide or document the split.                                                                                                                                                                     |
| pnpm catalog              | AnalyzicAI pins `next`, `react`, `zod` and `tailwindcss` once with `catalog:` in `pnpm-workspace.yaml`. PrivaticEye repeats versions per package.                                                             | A cheap, non-invasive adoption item for PrivaticEye.                                                                                                                                                                                                                    |

### 5. What the deploy plan already ruled out

`task-plans/doing/analysis/2026-12-07-1012-deploy-online-bring-your-own-local-ai.md` already
decided: self-host rather than Vercel, no WASM, no Ollama-in-the-browser, no WebGPU build,
and the engine stays out of the browser bundle. Any consolidation that would pull Supabase,
shared Next.js server handlers, or a cloud provider into `packages/core` contradicts that
decision. This analysis does not reopen it.

## Verdict

Share the standard, not the source.

- Move today: nothing.
- Adopt, as org-repo work: the published ESLint preset, markdownlint, the
  `local-llm-delegation` skill, one workflow copy of `standards.yml`, one test runner, and the
  pnpm `catalog:`.
- Borrow as ideas, in place: the `userMessage` / `internalMessage` split (web host only), the
  upload-fed frame capture (when Phase 6 of the deploy artifact starts), and the landing
  page's tone and structure minus its webfont request and animation stack.
- Reject: `ai-core`, all auth, tier and quota code, `ai-ui-library`, and the AnalyzicAI
  logger.

### Notes

- The four open feature artifacts (`2026-12-17-2220-*`) do not need any of this. The landing
  page can read the AnalyzicAI brand site for style, and nothing blocks on the org work.
- The org-repo adoption items are a decision for whoever owns `web3web4/_.github`, not
  PrivaticEye work. Parked in `task-plans/todo/scratch.md` rather than opened as artifacts.
- Not verified: whether `@web3web4/eslint-config` exists somewhere as an unpublished package.
  The org README lists it under "planned or missing", and this machine has no npm access.
- Nothing in `AnalyzicAI.ai` was changed. Both repos are private and UNLICENSED with the same
  copyright holder, so no licensing obstacle blocks a later reversal of any verdict.

---

## Outcome

Both workspaces were read end to end and compared file by file. The verdict is **share the
standard, not the source**: nothing in AnalyzicAI should be imported into PrivaticEye, because
its three packages are built on multi-provider cloud consensus, Supabase accounts and a scored
verdict UI, and none of that is a thing PrivaticEye has or may acquire. The real overlap is
the coding standard, and that overlap is already failing in both directions — the vendored
skills stay byte-identical through `npx skills`, while the ESLint config, `standards.yml`,
markdownlint, the test runner and Prettier settings have each drifted into a private copy.

Three things are worth taking and are recorded above with the file they would land in: the
`userMessage` / `internalMessage` split (web host only), the measured contrast ratio written
next to every colour token (phase 4b of the UI artifact), and the brand site's tone and section
order minus its Google-hosted webfont and seven-dependency animation stack. No file changed in
either repo, and no code was imported.
