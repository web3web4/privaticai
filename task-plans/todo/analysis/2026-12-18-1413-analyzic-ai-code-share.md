---
created: 2026-12-18 14:13
created_by: 'Copilot (Claude Sonnet 5)'
summary: 'Which AnalyzicAI code is worth sharing with PrivaticEye, and where each shared piece must live'
issue:
pr:
---

## Context

Both repos are in the same org and solve overlapping problems from scratch. PrivaticEye
(`packages/core`, `cli`, `history`, `settings`, `remote`, `apps/web`) is a local-first
assistive-vision engine. AnalyzicAI (`packages/ai-core`, `ai-ui-library`, `shared-platform`,
`apps/analyzicai`, `apps/solidicai`, `apps/uxicai`) is a pre-alpha multi-provider analysis
platform. Both ship a logger, an error type, an LLM provider abstraction, a design system,
a docs site, ESLint and tsconfig presets, and the vendored `task-plans` skill.

This assessment decides what is worth merging, what is worth copying as an idea, and what
must stay apart. Licenses are out of scope — the user unifies them freely.

## Verdict

**No shared runtime code between the two repos.** Their founding constraints contradict each
other: PrivaticEye's is a core with exactly one runtime dependency and no cloud; AnalyzicAI's
shared packages are the plumbing of a hosted Supabase SaaS. The real duplication is not in
`packages/`, it is in repo tooling, and the fix for that belongs in `web3web4/.github` — not
in either app.

| AnalyzicAI                                                                        | PrivaticEye equivalent                                     | Share?                                                                              |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `ai-core` `BaseAIProvider` keyed on `apiKey` + Zod result                         | `llm/endpoint.ts`, `vision/ollama.ts`, `llm/transcribe.ts` | No — it assumes a paid cloud key, model tiers and cross-provider convergence (D9)   |
| `shared-platform/utils/logger.ts` reads `process.env` at import                   | `core/src/logger.ts` refuses to                            | No                                                                                  |
| `shared-platform/utils/errors.ts`                                                 | `core/src/errors.ts`                                       | Ideas below                                                                         |
| `shared-platform/utils/formatting.ts`                                             | CLI `formatLevel`, web `status.ts` `cost()` / `duration()` | No — the web form uses `Intl.NumberFormat`, and `zh` needs different digit grouping |
| `shared-platform/utils/image.ts` (browser `FileReader` + canvas)                  | `core/src/sources/imageUtil.ts` (`sharp`)                  | No — different sides of the wire; D20 forbids a second image path                   |
| `shared-platform/config/env.ts` (Supabase, tiers, `ENCRYPTION_KEY`)               | `apps/web/src/server/settings.ts`, `packages/settings`     | No                                                                                  |
| `shared-platform/utils/{cors,rate-limit}.ts` (`uxic.ai` / `solidic.ai` origins)   | same-origin web app in `apps/web/src/server/http.ts`       | Not now — a landing domain would want its own small rules                           |
| `shared-platform/api-handlers/` (tier-gated proxy)                                | web routes                                                 | No — one local provider, no gating                                                  |
| `ai-ui-library` (`ScoreBadge`, `ProviderSelector`, `ApiKeyInput`, `AnalysisCard`) | `components/ui.tsx` (six primitives), `ui-protocol.ts`     | No — different product, different palette (D25)                                     |
| `shared-platform/styles/{index,utilities}.css`                                    | `apps/web/src/app/globals.css`                             | Ideas below                                                                         |
| `apps/analyzicai` marketing site                                                  | `2026-12-17-2220-landing-page-site.md`                     | Read the structure, not the code                                                    |
| ESLint, tsconfig, `task-plans`, CI                                                | the same, forked                                           | Yes — through `.github`                                                             |

## The two ideas worth taking

1. **Split the shown message from the logged one.** AnalyzicAI's `AppError` carries
   `userMessage` and `internalMessage` plus a `statusCode`. PrivaticEye already does the
   harder half better: `explainError()` unwraps the undici `.cause` and strips credentials
   from URLs, `addLogSecret()` scrubs log lines, routes never echo an upstream body. The gap
   is one unverified path — `apps/web/src/server/http.ts` responds `json({ error: message })`
   with the same shape for a 400 and a 500, and a 500 message can come from deeper than
   validation. Check that a server error never carries an Ollama response body to the browser.
   A 400 naming the real field helps a screen-reader user; a 500 carrying an upstream stack
   helps nobody.
2. **Metric-matched `@font-face` fallbacks.** AnalyzicAI's `styles/index.css` gives Inter's
   fallback font a matched `ascent-override`, `descent-override` and `size-adjust`, which
   removes the layout shift when the webfont lands. The landing page is a static site over a
   CDN and declares no `@font-face` today. Take the technique into
   `2026-12-17-2220-landing-page-site.md` Step 1 — the technique, not the file.

## The landing page: closest overlap, still no import

`apps/analyzicai` is the nearest neighbour. Same stack (Next 16 + Tailwind 4), same shape
(Hero, Features, How It Works, Apps Showcase, CTA, Footer, Navigation), one product per app.
It also answers the one hard requirement the landing artifact states: `ClientPage.tsx` is a
server component that renders client components, so prerendering works without
`output: 'export'`.

Read it before writing that plan; do not import it. It is built on `framer-motion`,
`@react-three/fiber`, `three` and `tsparticles`, while the landing artifact keeps animation
to CSS that degrades to nothing. Two of its habits are the wrong example here: no AnalyzicAI
app sets `output: 'export'`, so the artifact's "Vercel prerenders real HTML" assumption needs
verifying against the deployment the user picks; and 4 of its 7 sections carry no `aria-`
attribute at all, which is not a standard to inherit on a product a blind person will read
with VoiceOver.

## The real consolidation: tooling, in `web3web4/.github`

This is where the effort is actually duplicated, and no product code has to move for it.

1. **The `task-plans` skill has silently forked.** PrivaticEye's copy is byte-identical to
   `_.github/skills/task-plans`. AnalyzicAI's vendored copy has no `scripts/` folder at all —
   `plans.mjs` is absent, so its artifact template cannot be checked — and its
   `skills-lock.json` is `version: 1` (no commit pin, no `installMode`) against PrivaticEye's
   `version: 2`. Both of its installed skills differ from upstream, which is exactly what the
   drift check exists to catch.
2. **Publish `@web3web4/eslint-config`.** PrivaticEye's `eslint.config.mjs` records that the
   package is not published yet and that the file itself is the shared config. AnalyzicAI runs
   `eslint-config-next` only, so the org's TypeScript rules — `no-explicit-any`, the
   unused-vars args pattern, the `no-console` allowlist — apply in one repo and not the other.
3. **Publish one `tsconfig.base` per runtime target.** PrivaticEye: ES2022 + `NodeNext`,
   `noUncheckedIndexedAccess`, `noImplicitOverride`, declaration and source maps. AnalyzicAI:
   ES2017 + `dom` + `bundler`, `noEmit`, no `noUncheckedIndexedAccess` — so permissive that
   its own `ai-core` re-declares a strict block. A `node-library` and a `next-app` base in
   `.github` would end both the drift and the re-declaration.
4. **Adopt the missing root scripts and CI.** AnalyzicAI has no root `format` / `format:check`
   (no prettier config at all), no `lint:md`, and `.github/workflows/` holds only
   `skills-drift.yml` — no CI quality matrix. Its one clean head start is the pnpm `catalog:`
   in `pnpm-workspace.yaml` (next, react, zod, typescript, eslint, tailwind share one version
   per line); PrivaticEye should copy that idea.

## And before reaching across repos: PrivaticEye's own duplication

The `--remote` and translation work created duplication inside PrivaticEye that no shared
package would fix, because each copy is a UI, not a library:

- The cue's meaning is written twice, in `packages/cli/src/cue.ts` and
  `apps/web/src/components/cue.ts`, although `cueFor()` in `packages/remote/src/state.ts` is
  already the neutral decision. A phrase table per host is right; a second meaning table is not.
- The duration string is written twice, in `packages/cli/src/history.ts` and
  `apps/web/src/components/status.ts`.
- `packages/cli/src/logger.ts` is the same injectable-sink shape core uses. That one is not
  duplication — it is injection, and it stays.

## Plan

- [x] Read both workspaces: every `packages/*` and `apps/*`, plus configs, CI and skills locks.
- [x] Compare the LLM layer, logger, errors, formatting, image handling, env, CORS and
      rate-limit, design system and marketing app, module by module.
- [x] Record the decision and the reason for each module.
- [x] Route the two ideas worth taking to the artifacts that can use them.
- [x] Verify the landing-page overlap and the two risks inside it (`output: 'export'`,
      missing `aria-`).
- [x] Write the tooling consolidation as an actionable list for `web3web4/.github`.
- [x] Record PrivaticEye's own cross-host duplication as a backlog candidate.
- [ ] Add the duplicate-meaning-table item to `task-plans/todo/scratch.md`.

## Rationale

Three assumptions this verdict rests on:

- **AnalyzicAI stays cloud.** It targets "complicated and critical analysis", and
  multi-provider convergence is its feature, not an accident. If it later gains a local
  provider, the shared piece would be an endpoint URI validator — which PrivaticEye already
  has (`llm/endpoint.ts`) and AnalyzicAI has no reason to want yet.
- **The dependency budget is non-negotiable.** Anything pulled from `shared-platform` drags
  `@supabase/supabase-js`, `next/server`, `tailwind-merge` or `@paper-design/shaders` into a
  package whose portability depends on importing none of them (D14). Same reasoning as D26
  (no `@privatic/browser`) and D39: a package is shared only when both consumers need it.
- **The org repo is the right home for the presets.** ESLint, tsconfig, prettier and CI
  diverged precisely because no upstream source existed. `_.github` already hosts the
  engineering standards, and both repos already carry the `skills-lock.json` and workflow
  plumbing to consume them.

---

## Outcome

[What was done and why, concisely. Filled when the work moves to done/]
