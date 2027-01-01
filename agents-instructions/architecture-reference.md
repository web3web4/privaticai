# Architecture & Stack Reference

> Only read this file when the task involves tech stack choices, new dependencies, or architectural decisions. Do NOT parse this every session.
>
> This file is the **constraint summary**. The reasoning and the measurements live in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) and [`docs/DESIGN-DECISIONS.md`](../docs/DESIGN-DECISIONS.md) — read those before contradicting anything here.

## Tech Stack

- **Monorepo**: pnpm workspaces + Turborepo. Five packages and three apps: `packages/core` (library), `packages/history` (the SQLite analysis record), `packages/settings` (the SQLite setup), `packages/remote` (what a worn ring meant), `packages/cli` (terminal host), `apps/web` (Next.js service host), `apps/setup-agent` (Next.js setup host — it sets the service up on a customer's Mac and imports only `packages/core`), `apps/site` (public landing page, static export, imports no workspace package).
- **Language**: TypeScript everywhere, `strict` + `noUncheckedIndexedAccess`. `apps/web` adds `jsx: react-jsx`.
- **Backend / runtime**: Node >= 20.9. `packages/core` is a plain library — no framework, no server of its own.
- **Frontend**: Next.js 16 App Router + React 19, **Tailwind CSS v4** (PostCSS plugin `@tailwindcss/postcss`; design tokens in `@theme` inside `apps/web/src/app/globals.css`, component styling as utility classes; `color-scheme: dark`). `apps/setup-agent` uses plain CSS. Element-level accessibility rules (focus rings, 44px controls, `kbd`, reduced motion) stay in `@layer base`. Server-side modules use **extensionless** relative imports; the Vitest suite under `apps/web/test` uses `.js` specifiers. That asymmetry is required by Turbopack.
- **Inference**: local Ollama **`/api/generate`** (`stream: false`, base64 JPEG in `images`, `think: false`, `keep_alive` `'3m'` by default / `'5m'` from both hosts, `num_predict` plus a thinking reserve). Plain-text answer, JSON only at the API boundary. No cloud API. Deliberately _not_ `/api/chat` — see D3/D4/D5 and the comment at `packages/core/src/vision/ollama.ts:186`. The one exception is outside core: `apps/setup-agent/src/lib/model.ts` uses `/api/chat` with a JSON `format` schema, because it asks for one labelled object rather than a caption.
- **Frame capture**: `ffmpeg` as a spawned child process writing JPEG to stdout; discovered from `FFMPEG_PATH`, then the well-known Homebrew/system paths, then `PATH` (`packages/core/src/sources/ffmpeg.ts`).
- **Testing**: Vitest in every workspace member except `apps/site`, always in the `node` environment. `packages/core` sets `isolate: true` because vision stubs bind ephemeral ports. `apps/web` has **no jsdom on purpose** — the React side is tested through the pure logic behind it: `labels.ts` for the words, `nav.ts` and `status.ts` for the shell (`test/shell.test.ts`), and `speech.ts` only touches `window.speechSynthesis`, which its test stubs. `apps/setup-agent` tests its rules, session, hardware reading, install steps and request guards; the test that checks the local model's answers only runs with `SETUP_EVAL=1` (`pnpm --filter @web3web4/privatic-setup-agent eval`).
- **Record storage**: `packages/history` writes the analysis record with `node:sqlite` (`DatabaseSync`), so the package keeps **zero** runtime dependencies. `node:sqlite` is loaded by dynamic `import()` inside a `try`, and every failure comes back as a value the host turns into one warning line — the engine never sees it. The store lives in the host process: the CLI opens it in `packages/cli/src/history.ts`, the web server in `WebSession` (`apps/web/src/server/session.ts`).
- **Settings storage**: `packages/settings` keeps one row per setting in `~/.privatic/settings.db`, through `node:sqlite`, again with **zero** runtime dependencies. The store never throws: an unopenable file comes back as a `failure` the host turns into one note, and every row is re-parsed against the key's own bounds, so a value the file should not hold never reaches a host. Both hosts share it. Precedence is **flag > stored > env** — the environment is the first-run default, and `PRIVATIC_SETTINGS=0` (or `PRIVATIC_SETTINGS_DB=off`) skips the file completely. The Bearer token is never stored. Bounds a browser needs live in `@web3web4/privatic-settings/limits`, the one module with no `node:sqlite` import.
- **Speech**: OS engines in core (`say` / PowerShell / `espeak-ng` / `speech-dispatcher`), `speechSynthesis` in the browser.
- **Deployment**: none. Local-first by requirement R1: no account, no telemetry, no external API. The web server binds `127.0.0.1`. The setup agent binds `127.0.0.1:3100`, and its API routes accept only a loopback `Host` with the same origin (`apps/setup-agent/src/lib/http.ts`).
- **Linting**: ESLint 9 flat config (`eslint.config.mjs`) + Prettier at the root — `pnpm lint` / `pnpm lint:fix` / `pnpm format` / `pnpm format:check`. Markdown is linted by markdownlint-cli2 (`pnpm lint:md`), workflows by `actionlint`. CI runs all of them.
- **Validation**: Zod in every host that takes input — the web server validates every request body and every env setting (`apps/web/src/server/http.ts`, `settings.ts`), the setup agent validates both request bodies and its own env settings (`apps/setup-agent/src/lib/session.ts`, `server.ts`, `catalog.ts`), the CLI validates every env value through a schema (`packages/cli/src/config.ts`). CLI argv parsing stays hand-rolled and strict so bad flags exit 2 with the generated help text; the `FLAGS` table still drives `helpText()` (the "Docs stay in step" rule in [`AGENTS.md`](../AGENTS.md)). Core itself stays validation-free.

## Divergences from the org preferred stack

In place: `dotenv-cli` env loading, ESLint + Prettier, Zod boundary validation,
Tailwind CSS, markdownlint, and a full CI quality matrix.

Cite a file in the org repo with a full `https://github.com/web3web4/.github/blob/main/<path>` URL, never a bare repo-relative path. Upstream reorganises its tree, and a bare path names neither the repo nor a target that a check could flag as moved.

Where the org stack does not apply, and why:

- **No Supabase / no cloud DB / no auth.** Local-first operation is a requirement (`docs/REQUIREMENTS.md` R1) and the product has no accounts. The project is local-first, not local-only: the rule binds the shipped path, which must work with no network. It is not a verdict against the org stack — a hosted web service built on this engine may use Supabase.
- **No Vercel deployment.** The shipped product has no deployment target (R1: runs on the user's own machine, binds `127.0.0.1`); the org deploy pattern needs a hosted surface. For a hosted web service on this engine, Vercel is that layer.
- **No Playwright e2e.** Playwright drives a deployed target; there is none. The HUD is verified locally with a built server plus DOM checks, camera-dependent flows cannot run headless in CI without a synthetic source, and `--demo` covers the pipeline.
- **Root ESLint config, not an org preset.** The org does not publish `@web3web4/eslint-config` to npm, so `eslint.config.mjs` in this repo _is_ the shared config.
- **No Husky pre-commit hooks.** The org template lists Husky as an optional example; CI enforces every gate, and this repo's gates run in well under a minute there.
- **`local-llm` standard: skill installed, endpoint is per machine.** The [local-LLM standard](https://github.com/web3web4/.github/blob/main/docs/local-llm-delegation/README.md) lets coding agents send bulk or mechanical sub-tasks to the company's local LLM. The `local-llm-delegation` skill is installed and locked, and `AGENTS.md` carries the `## Local LLM` block; the endpoint and key live outside the repo in `~/.config/web3web4/local-llm.env`, so a machine without that file simply cannot reach the model. The shared standards workflow checks every skill in `skills-lock.json` against upstream, so an installed skill must stay unedited (D29 in [`docs/DESIGN-DECISIONS.md`](../docs/DESIGN-DECISIONS.md)).

## Standard Engineering Patterns

- **Env Variables**: org standard `dotenv-cli`. A single root `.env.local` (ignored, documented by root `.env.example`) is loaded by the host wrapper scripts via `dotenv -e ../../.env.local`; shell environment wins over the file, missing file is tolerated. The root `demo`/`start`/`once` scripts stay unwrapped because `pnpm run <script> -- --flag` injects a literal `--` that `loadConfig` filters. Env _values_ are schema-validated (Zod) in each host before use.
- **Dependencies**: `packages/core` has exactly **one** runtime dependency, `sharp`. That number is what makes the mobile port a port instead of a rewrite (D14). Never raise it without saying so in the PR. Hosts may take dependencies; say so. The count is a rule for the library and the port, not a ceiling for a hosted web service built on the engine — such a service may use the org stack (Supabase, Next.js, Vercel) while the local path stays offline-capable. An optional `peerDependencies` entry is the way to support a package a machine may not have — that is how the local Arabic voweller is wired (D37): the code must treat its absence as normal, and the count stays at one.
- **Process ownership**: `packages/core` owns no process concerns — no `process.exit`, no signal handlers, no stdout writing, no `console.log` (only `logger.ts`'s default sink). Each host installs its own shutdown.
- **Logging**: use `createLogger()` in `packages/core/src/logger.ts`; `redactUrl()` in `packages/core/src/sources/ffmpeg.ts` strips URL credentials. `--plain` never changes the log level (D12).

## Key Architectural Decisions

Full list in [`docs/DESIGN-DECISIONS.md`](../docs/DESIGN-DECISIONS.md). The ones an agent is most likely to trip over are below. The rules for modes, the conversation, the continuous session, the setup, the record and the web host are in [`code-rules-reference.md`](code-rules-reference.md).

- **D1** — analyse the newest frame, never queue frames. Stale narration is worse than no narration.
- **D2** — one `FrameSource` contract; every shipped source is something the machine reaches directly (`webcam`, `file`, `demo`). No network cameras (D28).
- **D3/D4** — chain-of-thought must never reach the speaker; `thinking_budget` is advisory, so a second guard is required wherever model text is emitted.
- **D6/D13** — high-priority hazards bypass fuzzy de-duplication, but exact-key suppression and the minimum speech gap still apply when de-duplication is enabled; the background hazard pass is silent on "nothing".
- **D10** — interrupting speech kills only our own child process. Never `killall` a speech engine: it silences other apps, including VoiceOver.
- **D19/D20** — the engine is a library and hosts are interchangeable; `checkEnvironment()` returns a report and hosts decide how to render it.
- **D21** — one engine per process, cached on `globalThis`; the whole server process owns the camera.
- **D23/D24** — server→browser is SSE, browser→server is POST; speech stays in the browser.

## Pre-commit & CI

- **CI**: [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs the quality matrix (`build`, `typecheck`, `lint`, `format:check`, `lint:md`, `test`) in parallel on push and PR. [`.github/workflows/standards.yml`](../.github/workflows/standards.yml) calls the shared web3web4 standards workflow, which checks the installed skills, the `AGENTS.md` structure and its `## Commands` scripts, the task-plans artifacts and `actionlint`. The same commands are local gates and are listed under `## Commands` in [`AGENTS.md`](../AGENTS.md).
- **The landing page deploys on its own**: [`.github/workflows/site.yml`](../.github/workflows/site.yml) builds `apps/site`, runs `node tools/site-check.mjs`, and publishes `apps/site/out` to GitHub Pages. It is deliberately not part of the quality matrix: the site imports no workspace package, and a broken marketing page must never redden the engine's CI. The custom domain is set in the repository's Pages settings, not in the workflow.
- **Markdown**: `pnpm lint:md` (markdownlint-cli2, config `.markdownlint-cli2.jsonc`, honours `.gitignore`) gates all Markdown in CI.
