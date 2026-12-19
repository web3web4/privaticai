---
created: 2026-12-19 13:24
created_by: 'Copilot (Claude Opus 5)'
summary: 'Independent re-check of the AnalyzicAI code-sharing analysis: what holds, what is wrong, and the reuse candidates the first pass missed'
issue:
pr:
---

## Context

`task-plans/done/analysis/2026-12-18-1413-analyzic-ai-code-share.md` answered "which AnalyzicAI
code should be shared with PrivaticEye". Its headline verdict — share the standard, not the
source — is one a reader could act on. The distrust of it was specific enough to be worth
testing: the analysis was produced in one pass by another agent, and several of its per-item
findings decide real work (phase 4b of the UI artifact, phase 6 of the deploy artifact, the
org-repo items parked in `task-plans/todo/scratch.md`).

This artifact re-derives the answer from both codebases. It does not read the old artifact for
facts; it reads the files, and grades the old claims afterwards.

## Question

The same question, answered independently: what should move between
`/Users/funcy/repos/web3web4/AnalyzicAI.ai` and this repo, in either direction, and where would
each piece live. Plus the question the old artifact never asked — whether AnalyzicAI is a sound
thing to consolidate _onto_ — and the one this repo owns: what inside PrivaticEye is duplicated
enough to be worth consolidating on its own.

## Plan

- [x] Inventory both workspaces from the filesystem (file list and line counts), not from a prior
      summary: AnalyzicAI `packages/{ai-core,ai-ui-library,shared-platform}/src` and its three
      apps; this repo's `packages/*` and `apps/web`.
- [x] Re-read, from source, every AnalyzicAI file the old artifact made a specific claim about,
      and this repo's counterpart for each.
- [x] Grade each old claim — holds, overstated, or wrong — with the file and line that decides it.
- [x] Check the question of _direction_: does AnalyzicAI contain a local-model path this repo
      needs, or does this repo contain one AnalyzicAI lacks?
- [x] Measure the duplication _inside_ AnalyzicAI, to test whether it is a safe consolidation
      target at all.
- [x] Re-verify the org-level claims against `web3web4/_.github` as it is on disk, including
      `engineering-standards/conventions/preferred-stack.md`, and close the one caveat the old
      artifact left open (`@web3web4/eslint-config`).
- [x] Look for consolidation candidates inside this repo, which the old artifact did not look for.
- [x] Write the verdict, name what the old artifact should be corrected to say, and fix the
      affected entry in `task-plans/todo/scratch.md`.

No file in `AnalyzicAI.ai` was modified. Nothing in this repo's code or `docs/` changed; the only
writes are this artifact and one scratch entry.

## Rationale

### 1. The direction of reuse is the opposite of what the question assumes

The question is "what can PrivaticAI take from AnalyzicAI". For the one problem the two products
genuinely share — talking to a model the user points at themselves — this repo is the mature side:

- `packages/core/src/llm/endpoint.ts` (119 lines) holds `redactEndpoint`, `redactSecrets`,
  `authHeaders` (Bearer normalisation), `isUnreachable` and `unreachable`,
  `isPrivateNetworkAddress` and `tokenMayTravelTo` (a credential never leaves the machine's own
  network), `REASONING_VARIANTS` and `isReasoningModel`.
- `packages/core/src/vision/ollama.ts` handles the thinking reserve: a model that spends its whole
  output budget thinking gets one retry with a bigger `num_predict`, inside the caller's overall
  deadline.
- `tools/health.ts` and `checkEnvironment()` probe ffmpeg, the endpoint, the model, the devices and
  the speech engines.

AnalyzicAI has none of this. Searched whole-repo, local models appear exactly once, in a comment
(`packages/ai-core/src/providers/openai.ts:80`, "OpenAI-compatible servers (e.g. Ollama)"). The
only path to a local server is `OPENAI_BASE_URL` (`providers/openai.ts:19`) aimed at an
OpenAI-compatible endpoint: no Ollama-native client, no reasoning-model handling, no endpoint
redaction, and no policy about sending an API token to a private address. Its provider classes
hardcode `https://api.anthropic.com/v1` and read tier models from Supabase (`model-tiers.ts` reads
the `model_configurations` table).

So if a shared "talk to the user's own model" module is ever extracted in this org, this repo is
the donor. The old artifact came close once, for the logger only ("PrivaticEye's is the one worth
copying from"), and then still framed every other item as something to take.

### 2. The AnalyzicAI UI kit cannot be imported, for a reason the old artifact did not give

The old artifact dismissed `ai-ui-library` because it renders scored verdicts. True, and not the
strongest reason:

- Every generic primitive in `shared-platform/src/components/` is brand-branched.
  `EmptyState.tsx` takes `variant?: ThemeVariant` defaulting to `"uxic"` and returns different
  Tailwind class strings per branch. So do `GlassCard`, `LoadingState`, `StatusBadge`,
  `StatusBanner`, `ApiKeysForm`, `NoApiKeysPrompt`, `SocialAuthProviders`, and five files in
  `ai-ui-library`.
- `ThemeVariant` is `"uxic" | "solidic"` — the names of the _other two_ products — declared in
  `shared-platform/src/utils/formatting.ts:5` and duplicated in
  `ai-ui-library/src/utils/formatting.ts:5`. A shared util whose union members are product names
  is exactly the "which surface am I on" branch `AGENTS.md` forbids in a host.
- The classes are Tailwind utilities plus project utilities (`glass-card`, `btn-primary`, defined
  in `shared-platform/src/styles/utilities.css`). This repo's web host has one global stylesheet
  and no Tailwind, so "drop in a component" cannot happen.
- `apps/web/src/components/ui.tsx` (134 lines) already ships the equivalents — `Section`,
  `Switch`, `Pill`, `Stat`, `Note`, `Notices` — with ARIA roles and 44px touch targets.

Any idea would have to be re-implemented as `ui.tsx` components, so there is nothing to import,
not even a shape.

### 3. The highest-rated "borrow" item is a downgrade

The old artifact's single "idea worth taking" was `shared-platform/src/utils/errors.ts`: `AppError`
with `userMessage`, `internalMessage`, `statusCode`. Read against this repo's code it is weaker:

| Concern                        | AnalyzicAI `utils/errors.ts` (174 lines)                                                                                      | PrivaticEye                                                                                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which message may reach a user | Two fields on one class, and the internal message is also `Error.message`, so it reaches stack traces and any generic handler | `apps/web/src/server/errors.ts` and `server/http.ts`: a refusal is a named class (`RefusedError` → 409), everything else is mapped by the transport |
| What decides leakage           | `process.env.NODE_ENV`                                                                                                        | Which layer writes: core explains (`core/src/errors.ts` `explainError`, `dropUrlCredentials`), the host chooses                                     |
| Secrets in free text           | Not handled                                                                                                                   | `core/src/logger.ts` `addLogSecret` scrubs every record; `llm/endpoint.ts` `redactSecrets` strips tokens from messages                              |
| Status codes in the domain     | `statusCode` on the base class                                                                                                | Core may not know HTTP; the 409 decision sits in the web host, where it belongs                                                                     |

`RefusedError` is matched by `err.name`, not `instanceof` alone, so a refusal crossing a module
boundary still maps to 409. Adopting `AppError` would give one host two competing error contracts
for no new capability. **Drop the item.** If a real gap appears later, it is one small "safe to
show versus safe to log" helper in `apps/web/src/server/`, and it does not need AnalyzicAI to
think of it.

### 4. The upload hook is worth reading later, and it cannot be lifted

`shared-platform/src/hooks/useImageUpload.ts` (256 lines) stays the right thing to read when phase
6 of `task-plans/doing/analysis/2026-12-07-1012-deploy-online-bring-your-own-local-ai.md` starts,
and "do not copy it now" holds. Add the reasons the old pass did not check:

- Its size caps (10 MB / 50 MB) are browser-only, which the server-side-caps rule here already
  rejects as sufficient.
- It builds ids with `Math.random()`, uses non-null assertions (`ctx!`, `b!`), and `Modal.tsx`
  mutates `document.body.style.overflow`. `noUncheckedIndexedAccess` plus the strict ESLint config
  here would refuse it.
- `apps/uxicai/src/lib/capture/screen-capture.ts` (76 lines) is a second, independent
  implementation of the same job in the same repo, so it is not even one thing to lift.
- The assistive path needs the server-side limits, and `apps/web/src/components/use-talk.ts`
  already owns the one browser capture this product uses (`getUserMedia` audio with
  `MediaRecorder`).

### 5. AnalyzicAI is not a safe place to consolidate onto

The old pass compared this repo against AnalyzicAI file by file but never measured AnalyzicAI
against itself. Measured:

- `packages/shared-platform/src/utils/formatting.ts` (115 lines) versus
  `packages/ai-ui-library/src/utils/formatting.ts` (105): a `diff` shows the only content
  difference is `formatFileSize`. `ThemeVariant` is declared in both.
- `errors.ts` in three places, `models.ts` in three (two are re-export shims),
  `ResultsPageClient.tsx` in three (236 lines in the package plus a thin wrapper per app).
- `styles/tokens.ts` documents itself as a hand-maintained mirror of `tokens.css`.
- Two dev-server logs are tracked in git (`apps/solidicai/logs/next-development.log`,
  `apps/uxicai/logs/next-development.log`; both are 66-byte stubs with no secrets, but the ignore
  rule does not cover that path).
- Test state: one integration test file under
  `packages/ai-core/src/domains/ux-analysis/__tests__/` and one jest file in `apps/uxicai`.

That is not an argument against AnalyzicAI's product. It answers "should shared code be extracted
here": code that carries three copies of itself is not the base for a shared library.

### 6. The one practice from AnalyzicAI that is genuinely better

`packages/ai-core/src/base-provider.ts` (522 lines) supports `ENABLE_API_LOGGING`: every model call
gets its own folder containing the prompt pair, the raw request object, the raw response object,
the input images written as real files, and a human-readable `.txt`. It logs _before_ parsing, and
logs again on a parse failure, so the raw text that failed is still on disk.

This repo keeps the better-shaped record — `AnalysisRecord` in `packages/core/src/types.ts` carries
the verbatim `system` and `prompt`, model, mode, language, source, frame sequence, latency, output
text, error and the original image bytes, in one SQLite file through `packages/history`. Two things
the other design has and this one does not, both cheap and safe for a local-first product:

1. **The raw wire response.** `AnalysisRecord.text` is post-normalisation output, so a call that
   normalisation threw away leaves no trace. `tools/prompt-lab/` measures prompts, but only over
   frames it saved earlier.
2. **Raw text kept when the parse or the dedup rejects it.** A refused or malformed answer reaches
   `error`/`text` after processing, not verbatim.

Worth one scratch item, not worth importing `base-provider.ts`: its logging is a module-scope
`require("fs")` guarded by `process.versions.node`, it uses bare `console.warn`, and it reads env
inside constructors — all three banned in `packages/core`. Its `rawRequest`/`rawResponse` are built
per provider and carry no headers (`providers/openai.ts` builds the body separately from the
`fetch` call), so nothing leaks a key today; recording those fields here would need the redaction
this repo already has.

### 7. Org-level claims, re-checked against `web3web4/_.github` on disk

| Claim in the old artifact                                                     | Re-check                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@web3web4/eslint-config` unpublished, left as "not verified"                 | Resolved as a fact. `eslint.config.mjs` says so in its header comment, and nothing in `_.github` publishes or mentions a preset package — `conventions/preferred-stack.md` and the adoption template both only say "ESLint (shared config)". The item stands; the caveat can be retired.                                                                                                                                       |
| "The org README lists the preset as the standard"                             | Only partly. `_.github/README.md` lists five folders and no package; the standard is one line in `conventions/preferred-stack.md`. That README has no "planned or missing" list.                                                                                                                                                                                                                                               |
| "The org publishes `.markdownlint.jsonc`, so this is adoption, not authoring" | True. `_.github/.markdownlint.jsonc` exists and `_.github/.github/workflows/standards.yml` has a markdownlint job. AnalyzicAI has no config, no dependency and no job.                                                                                                                                                                                                                                                         |
| "The org ships the same `standards.yml` a third way, split across four files" | True, and it changes the framing. `_.github/.github/workflows/` holds `standards.yml`, `skills-drift.yml`, `agents-md-check.yml` and `task-plans-check.yml`, and `engineering-standards/README.md` tells consumers to call the reusable ones from their own `standards.yml`. This repo's copy already follows that pattern, so the drift is in the inputs and the extra local markdownlint job — not three copies of one file. |
| "Align on vitest"                                                             | Needs a correction. AnalyzicAI's `AGENTS.md` records jest as its runner, so it is a stated deviation, not drift. The org standard already says Vitest, which means the honest item is "AnalyzicAI deviates from the org standard and documents it" — their call, not a fix here.                                                                                                                                               |
| Vendored skills are byte-identical, "the proof that publishing beats copying" | Half true, and it weakens its own argument. `diff -rq .agents/skills` is clean, but the two `skills-lock.json` files pin different upstream commits (this repo `da204f2…` / `fe55691…`, AnalyzicAI both `f0162dc…`), and AnalyzicAI's two shared entries omit the `installMode` field this repo's carry. Identical content today, not identical pin.                                                                           |
| The Prettier difference is "a deliberate policy difference"                   | Agreed, and documented on their side: AnalyzicAI's `.prettierignore` excludes `task-plans/` because its checker validates those files. This repo formats them instead.                                                                                                                                                                                                                                                         |
| pnpm `catalog:` is "a cheap, non-invasive adoption item"                      | Confirmed. AnalyzicAI pins its shared dependencies once under `catalog:` in `pnpm-workspace.yaml`; this repo's file contains only the `packages:` list.                                                                                                                                                                                                                                                                        |

**The correction the whole org section is missing:**
`_.github/engineering-standards/conventions/preferred-stack.md` names Supabase for backend and auth
and Vercel for deployment as the org default. A blanket "adopt the org standard" is therefore not
available to this repo, and it does not need to be: `docs/REQUIREMENTS.md` states local-first as
product behaviour and explicitly leaves the engineering stack open, and the org convention asks for
each deviation to be written down per line in `agents-instructions/architecture-reference.md`,
which is done. The org shortlist must be limited to stack-neutral items, which is §9.

### 8. What the first pass got right, and the slips worth naming

Confirmed unchanged: the `ai-core` / auth / `ai-ui-library` / route-handler table, the `exports`
pointing at `./src/*.ts` (checked in all three `package.json` files), the `model_configurations`
lookup, the brand-site section list and its seven animation dependencies (`three`,
`@react-three/fiber`, `@react-three/drei`, `@tsparticles/{engine,react,slim}`, `framer-motion`),
`apps/analyzicai/src/app/layout.tsx:2` importing `Cascadia_Mono` from `next/font/google`, the
absence of analytics or a tag manager anywhere in the brand site, the contrast-ratio comments in
`shared-platform/src/styles/tokens.css` (`21:1`, `17.8:1`, `13.6:1`, `8.3:1` on the foreground
tokens), `orchestrator.ts` at 468 lines of consensus, `fullTime` in
`apps/web/src/components/labels.ts`, and `docs/BRAND_IDENTITY.md` plus `docs/ANALYZICAI_LANDING.md`
as the two voice documents.

Two slips, because they are the pattern to distrust: paths cited that do not exist at those paths
(`docs/INTEGRATION-EXAMPLE-DBIO.md`, an `apps/ai/api/analysis-status/[analysisId]/route.ts`,
`docs/seo/`, `docs/uxicai/seo-keyword-strategy.md`, `docs/features/FEATURE-AUDIT-2026-06-17.md`),
and `useAnalysisProgress.ts` described as SSE when it is a 2-second `setInterval` poll. Anything in
that artifact whose path was not checked with `ls` should be read as unverified. Every path named
here was checked that way.

### 9. The verdict

**Move today: nothing, in either direction.** Both conclusions of the old artifact that matter —
import no AnalyzicAI package, and put no shared package between the two apps — survive. What
changes is what stays on the list.

Adopt here, stack-neutral, each a one-file change that needs nobody else:

1. pnpm `catalog:` in `pnpm-workspace.yaml` for `typescript`, `eslint`, `zod`, `next`, `react`.
2. The `local-llm-delegation` skill through `npx skills`, with the longer `skills:` input passed to
   `skills-drift.yml`. On-topic for a local-first product and free.
3. Re-pin the vendored skills so both repos point at one upstream commit.

Adopt as an idea, in place, with the file it lands in:

1. The measured contrast ratio written next to each colour token — phase 4b of
   `task-plans/doing/features/2026-12-17-2220-web-ui-structure-and-visuals.md`, in
   `apps/web/src/app/globals.css`. The palette stays out.
2. Raw model output kept when normalisation or dedup rejects it — its own small phase in
   `packages/history`, not now.
3. The landing page reads the AnalyzicAI brand site for section order and tone, minus the
   Google-hosted webfont and the animation stack, as
   `task-plans/todo/features/2026-12-17-2220-landing-page-site.md` already assumes.

Rejected, one line each: `ai-core` (cloud consensus, Supabase model tiers); all auth, quota and
API-key code (Supabase, and this product has no accounts); `ai-ui-library` (brand-branched,
Tailwind-bound, `ui.tsx` already covers it); `utils/errors.ts` (`AppError` is weaker than what is
here); the AnalyzicAI logger (a `console.*` wrapper versus a sink-and-scrub logger);
`config/env.ts` (no settings layer); `useImageUpload.ts` (browser-only caps, strict-mode
violations, duplicated in place); `auth/rate-limit.ts` (Supabase queries, deliberately fails open);
`repairTruncatedJSON` and the JSON-extraction strategies (the contract here is one short spoken
sentence, never JSON).

One asymmetry nobody had written down: this repo has no rate limiting in the web host at all — no
429, no throttle anywhere in `apps/web/src`. That follows from binding to `127.0.0.1`, and it stops
being deliberate the day phase 6 of the deploy artifact serves a stranger. It belongs to that
artifact, not to this comparison.

### 10. What inside PrivaticEye is actually duplicated

"What can be consolidated" has an answer this repo can act on alone, and the old pass never looked:

- A real candidate: `apps/web/src/components/history-api.ts` and
  `apps/web/src/components/sources-api.ts` hand-roll the same five steps — `fetch` with an
  `accept: application/json` header, catch and return "Could not reach the server.",
  `res.json().catch(() => null)`, pass the server's `error` through or fall back to "Could not read
  X (HTTP n).", then check one shape field. One typed `getJson<T>(url, fallback, isT)` helper in
  `apps/web/src/components/` removes three copies of that prose and keeps each shape check where it
  belongs. Small, self-contained, testable without a network.
- Not duplication, said now so nobody consolidates it later: `packages/cli/src/cue.ts` against
  `apps/web/src/components/cue.ts` (three `RemoteCue` meanings, two transports, two vocabularies);
  `packages/cli/src/doctor.ts` against `apps/web/src/server/health.ts` (both render the core
  `HealthReport` for a different surface); `packages/cli/src/language.ts` against
  `packages/core/src/conversation/language.ts` (similar names, different jobs — CLI speech-voice
  naming versus conversation language detection). Each pair is the host boundary working as
  designed: the shared logic is already in core, and only the wording differs on purpose.

## Outcome

Re-derived from both codebases with no reliance on the artifact under review. Its two load-bearing
conclusions hold: no AnalyzicAI package is importable into this repo, and no shared package belongs
between the two apps. Four corrections came out of the re-check.

1. **Direction reversed.** AnalyzicAI has no local-model path beyond `OPENAI_BASE_URL` and one
   comment. This repo owns the local-LLM client, the endpoint and secret redaction, the
   private-network credential rule and the thinking-reserve retry. Any future "talk to the user's
   own model" extraction starts here.
2. **Its highest-rated borrow item is a downgrade** and is dropped: `AppError` keeps the internal
   message in `Error.message` and decides leakage on `NODE_ENV`, while this repo already separates
   the two by layer, scrubs secrets from every log record, and keeps status codes out of core.
3. **Two reasons were missing** for things already rejected: every AnalyzicAI primitive is branched
   on `ThemeVariant = "uxic" | "solidic"` and bound to Tailwind utilities, and the repo carries its
   own duplication (`formatting.ts` twice, differing only by `formatFileSize`;
   `errors.ts`, `models.ts` and `ResultsPageClient.tsx` three times each) — so it is not a sound
   consolidation target.
4. **The org section needed the standard's content, not just its existence:** `preferred-stack.md`
   names Supabase and Vercel, so wholesale adoption is closed to a local-first product. The live
   list is `catalog:`, the `local-llm-delegation` skill and one shared skills pin — markdownlint is
   already done here, and vitest is already the org standard. The "byte-identical skills" argument
   softened: matching content, different pinned commits.

The first pass also cited paths that do not exist and called a 2-second poll "SSE", which is why
every path named here was checked on disk first.

Two additions this repo can act on alone: one typed `getJson` helper for the browser API readers,
and keeping raw model output when normalisation rejects it (`packages/history`). One practice worth
stealing, with its reasons: AnalyzicAI logs the raw request, raw response and input images per
call, _before_ parsing, so a failed parse still leaves the text — this repo's record is stronger in
shape (`AnalysisRecord` keeps the verbatim prompt pair and image bytes) but stores only
post-normalisation output.

`task-plans/done/analysis/2026-12-18-1413-analyzic-ai-code-share.md` stays where it is: it is the
record of a pass, not a live document, and this artifact supersedes it on the four points above.
Its entry in `task-plans/todo/scratch.md` was corrected so the wrong parts are not acted on later.

### Notes

- `plans.mjs check` passes on this file. The `doing/` artifact
  `2026-12-07-1012-deploy-online-bring-your-own-local-ai.md` is unchanged — only phase 6's reading
  list is affected, and it already says to read the upload hook when phase 6 starts.
- `task-plans/todo/scratch.md`: the cross-repo entry was rewritten rather than appended to, because
  its claims about "three hand-edited copies of `standards.yml`" and the skills being proof that
  publishing beats copying both need the softer wording from §7.
- Not investigated, deliberately: whether `apps/analyzicai` could be forked as `apps/site`. Phase 1
  of the landing-page artifact decides that on its own terms, and §8 already records the two things
  not to copy.
- No `@web3web4/*` package is published from this machine, and `@web3web4/eslint-config` does not
  appear in the org repo at all, so "publish the preset" is a real gap rather than a failed lookup.
