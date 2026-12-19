---
created: 2026-12-19 13:51
created_by: 'Claude Sonnet 5.5'
summary: 'One repo, a shared library, or stay apart: the call for PrivaticEye and AnalyzicAI'
issue:
pr:
---

## Context

Decide how PrivaticEye (`web3web4/privaticai`) and AnalyzicAI (`web3web4/analyzicai`, local folder `AnalyzicAI.ai`) relate in code: **A** one repo, **B** a published shared library, or **C** stay apart with a named list of exceptions. The question said to ignore the earlier analysis, so this assessment starts from the code of both repos as they are today. Every claim below was read or measured in this pass. Not run: AnalyzicAI lint and tests (only `pnpm -r typecheck`, which is green).

## Plan

- [x] Measure both repos: packages, size, dependencies, module system, tests.
- [x] Compare module by module: what could be shared, and what stops it.
- [x] Check the org standards for an existing sharing mechanism.
- [x] Make the call. Name the exceptions and the triggers that would change it.

## Rationale

### The call: C, stay apart

Do not merge the repos (A) and do not publish a shared library (B). Three narrow exceptions are listed at the end. The two projects share **conventions and brand**, not **code**. The little code that looks alike is small, and it differs in a way that matters.

### What each repo is

|                  | PrivaticEye                                                                        | AnalyzicAI                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Job              | A camera frame to one spoken sentence, on the user's machine                       | A multi-provider consensus analysis of a design or a contract, as a hosted service                                |
| Inference        | Local Ollama `/api/generate`, plain-text answer                                    | OpenAI, Gemini, Anthropic REST, JSON validated with Zod                                                           |
| Runtime          | Node CLI plus a Next.js host on `127.0.0.1`, `node:sqlite`, ffmpeg, OS speech      | Next.js on Vercel, Supabase (auth, rows), user BYOK keys                                                          |
| Packages         | `core` (1 dep: `sharp`), `history`, `settings`, `remote` (0 deps each), `cli`, web | `ai-core` (0 deps), `shared-platform`, `ai-ui-library`, three apps                                                |
| Package form     | Compiled `dist/`, `NodeNext` ESM, runs under plain Node                            | `private`, `exports` point at `.ts` source, `moduleResolution: bundler`, `noEmit`; only a Next bundler loads them |
| TS lines (rough) | about 12k in packages, about 11.5k in the web app                                  | about 10.4k in packages, about 11k in apps                                                                        |
| Test files       | 51 (Vitest)                                                                        | 2 (Jest, only in `apps/uxicai`; the `ai-core` one needs live provider keys)                                       |
| Accounts         | None by design (D25); no Supabase, no Vercel                                       | Central to the product                                                                                            |

AnalyzicAI is the broader product (three apps, auth, tiers, admin, waitlist). It is **not** the more mature codebase in engineering terms: see the module table. The premise holds for product breadth, not for uniform quality.

### Module by module

"Overlap" means the same job done in both repos today.

| Module                                                                                                    | Overlap with the other repo                                                                                                                                                                                                                                                                                                                                       | Verdict                                                    |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| AnalyzicAI `ai-core` providers, orchestrator, prompts                                                     | A vision call with base64 images and a token count looks alike. The protocols differ (OpenAI, Gemini, Anthropic REST versus Ollama `/api/generate` with `think` control, D3/D4/D5). The contract differs more: a JSON schema versus one sentence whose chain of thought must never be spoken (Non-negotiable 1). The prompts are domain text with no counterpart. | Keep apart                                                 |
| AnalyzicAI `ai-core` JSON extraction and truncated-JSON repair (`base-provider.ts`)                       | PrivaticEye never parses JSON from a model. It repairs mixed-script text, which is a different problem.                                                                                                                                                                                                                                                           | No overlap                                                 |
| AnalyzicAI `shared-platform` auth, rate limit, API keys, `supabase/`, `api-handlers/`, `pages/`           | PrivaticEye has no accounts. There is nothing to share today.                                                                                                                                                                                                                                                                                                     | No overlap (trigger below)                                 |
| AnalyzicAI `shared-platform/utils/errors.ts` (`AppError`: user message split from internal message)       | PrivaticEye `server/http.ts` and `core/errors.ts` do the same job with the **opposite policy**: the HUD shows the real message on purpose, on a loopback host. One shared helper would force one disclosure policy on two threat models.                                                                                                                          | Keep apart                                                 |
| AnalyzicAI `shared-platform/utils/logger.ts` and PrivaticEye `core/logger.ts`                             | Same idea. PrivaticEye's has a pluggable sink, namespaces and secret redaction (`addLogSecret`). AnalyzicAI's is a `console` wrapper, and `ai-core`, `shared-platform`, `uxicai` and `solidicai` still call `console.*` directly (25, 44, 34 and 14 call sites).                                                                                                  | Hand port into AnalyzicAI, not a package (exception 2)     |
| PrivaticEye `core/errors.ts` (`explainError`) and `core/llm/endpoint.ts` (`authHeaders`, redaction)       | AnalyzicAI provider calls have no timeout or retry (no `AbortSignal`, `timeout` or `retry` in `providers/`, `base-provider.ts`, `orchestrator.ts`) and throw `API error: <status> - <raw body>`. That sits badly with its Non-negotiable 3 (no secret in a log line).                                                                                             | Hand port into AnalyzicAI, not a package (exceptions 2, 3) |
| UI: `StatusBanner`, `Modal`, `LoadingState`, `EmptyState`, `StatusBadge` versus `ui.tsx` (`Note`, `Pill`) | Each is about 15 to 130 lines. AnalyzicAI's carry a `variant: 'uxic' \| 'solidic'` theme and the glass/purple brand tokens. PrivaticEye is a separate accessibility design: 18 to 20 px root, blue accent, high contrast, `--breakpoint-hud`. Sharing needs a theme layer that serves neither well.                                                               | Keep apart                                                 |
| Image handling                                                                                            | AnalyzicAI rasterises SVG in the browser with Canvas. PrivaticEye resizes JPEG on the server with `sharp`.                                                                                                                                                                                                                                                        | No overlap                                                 |
| `history`, `settings`, `remote`, `cli`, camera sources, speech, conversation                              | Nothing comparable in AnalyzicAI. Its history and settings live in Supabase rows.                                                                                                                                                                                                                                                                                 | No overlap                                                 |
| Tooling: tsconfig, ESLint, Prettier, test runner, task-plans, AGENTS.md                                   | Real duplication, but it is configuration and process, not product code. Skills and standards already come from `web3web4/.github` through `npx skills`, with a drift check in both `standards.yml` files.                                                                                                                                                        | Already shared by the org channel (exception 1)            |

The code that could move into a shared package is three small units, about 270 lines in total (`logger.ts`, `explainError`, the `endpoint.ts` helpers). All sit on the PrivaticEye side, and all are one-way ports.

### Why not A: one repo

- **The non-negotiables conflict.** PrivaticEye fixes `core` at 1 runtime dependency and `history` and `settings` at 0, keeps Supabase and Vercel off the shipped path, and bans process concerns in `core`. AnalyzicAI's `shared-platform` carries Supabase peers and Next imports. One workspace invites an import across that line, and the rule then needs a lint guard to hold.
- **The two toolchains do not fit one config.** `tsconfig` is `bundler` + `noEmit` + `ES2017` against `NodeNext` + emitted `dist` + `ES2022`. Prettier uses double quotes against single quotes at width 100. Tests run on Jest against Vitest. Next is pinned differently (`catalog: ^16.2.6` against exact `16.4.6`). One base would reformat or re-test one project for no product gain. As a measure of the type gap: the three AnalyzicAI packages report 21 errors under `noUncheckedIndexedAccess`, which PrivaticEye enables (5 in `ai-core`, 7 in `shared-platform`, 9 in `ai-ui-library`).
- **AnalyzicAI is in motion.** A namespace rename is in `doing`. Three planned extractions (shared analyze-auth boundary, shared retry schema, pipeline persistence) are open, and one waits on the Step 2 (rethink) design. Step 2 is in the schema and is never executed. PrivaticEye would sit on a moving base.
- **Different brand, audience and review life.** The AI ⇄ Eye rule keeps the brands apart on purpose. One history and one issue stream for two products would mix them.
- **No gain to offset the cost.** The module table shows no shared product code to deduplicate.

### Why not B: a published shared library

- **There is almost nothing to put in it** (about 270 lines, one direction). A package needs a name, a registry, versions, a release step and a changelog. That costs more than the duplication it removes.
- **Neither project can consume a published package as it is built.** AnalyzicAI's packages are `private`, source-exported and bundler-only. PrivaticEye's are compiled Node ESM. A shared package must pick one form, and the other repo adapts.
- **Both AGENTS.md files say no backward compatibility.** A published package has external consumers by definition, and that forces compatibility work back in.
- **The org has no registry package today.** The `@web3web4/eslint-config` preset that `eslint.config.mjs` names as planned is not published. Product code should not be the first.

### Exceptions to C

1. **Tooling presets and process: use the org channel, not product code.** Skills, AGENTS.md templates and the drift check already come from `web3web4/.github`. A shared ESLint, Prettier and tsconfig preset belongs there too, as the planned org-level `@web3web4/eslint-config`. It is configuration only, and no reason to join the repos. Open point seen in passing: `standards.yml` differs between the two repos, and `local-llm-delegation` is vendored only in AnalyzicAI. Settle both in `web3web4/.github`.
2. **One-time hand port from PrivaticEye to AnalyzicAI: the secret-redacting logger and `explainError`.** AnalyzicAI breaks its own Non-negotiable 3 today (raw provider bodies, direct `console.*`). Copy the pattern and let the two diverge. Do not link the repos for it. This is an AnalyzicAI task, not work in this repo.
3. **Per-call timeout and bounded retry in AnalyzicAI providers, modelled on `OllamaVision`.** PrivaticEye's client has a per-call deadline and a retry that only gets the time left. AnalyzicAI's providers have neither. Same one-way port, same reason.

### What would change the call

- **Accounts reach PrivaticEye.** The deploy-online artifact lists an opt-in account layer, "AnalyzicAI-style", as a later option (its option C). Then `shared-platform` auth, tiers, rate limit and the Supabase client become real overlap. Check first whether the central SSO task (`central-auth-domain-sso`) turns it into a service both call, which needs no shared code. Only if code must be shared: B for the auth module alone, after AnalyzicAI's packages build outside Next.
- **AnalyzicAI adds a local or Ollama provider** and stops using `OPENAI_BASE_URL` as a stand-in. Then `OllamaVision` and the `ai-core` providers meet. Reassess B for the Ollama client only. It must still meet D3/D4/D5.
- **A third product** needs the same extracted code. Two consumers do not justify a package. Three might.

---

## Outcome

Recommendation: **C, stay apart.** The projects share conventions, process and brand through `web3web4/.github`, not product code. Three exceptions are named above. None needs the repos joined or a package published. Nothing in either repo was changed: the AnalyzicAI side was only read, plus one `tsc --noEmit --noUncheckedIndexedAccess` measurement that left the working tree clean.

### Notes

- Line counts and `console.*` counts come from one pass on 2026-12-19. They are measurements for this artifact, not figures for live docs.
- The module verdicts rest on reading the code, not on running AnalyzicAI's tests or lint.
- Exceptions 2 and 3 are work for an AnalyzicAI task. This artifact does not open one.
