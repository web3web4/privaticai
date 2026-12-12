# Architecture & Stack Reference

> Only read this file when the task involves tech stack choices, new dependencies, or architectural decisions. Do NOT parse this every session.
>
> This file is the **constraint summary**. The reasoning and the measurements live in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) and [`docs/DESIGN-DECISIONS.md`](../docs/DESIGN-DECISIONS.md) — read those before contradicting anything here.

## Tech Stack

- **Monorepo**: pnpm workspaces + Turborepo. Six packages: `packages/core` (library), `packages/history` (the SQLite analysis record), `packages/settings` (the SQLite setup), `packages/remote` (what a worn ring meant), `packages/cli` (terminal host), `apps/web` (Next.js host).
- **Language**: TypeScript everywhere, `strict` + `noUncheckedIndexedAccess`. `apps/web` adds `jsx: react-jsx`.
- **Backend / runtime**: Node >= 20.9. `packages/core` is a plain library — no framework, no server of its own.
- **Frontend**: Next.js 16 App Router + React 19, **Tailwind CSS v4** (PostCSS plugin `@tailwindcss/postcss`; design tokens in `@theme` inside `apps/web/src/app/globals.css`, component styling as utility classes; `color-scheme: dark`). Element-level accessibility rules (focus rings, 44px controls, `kbd`, reduced motion) stay in `@layer base`. Server-side modules use **extensionless** relative imports; the Vitest suite under `apps/web/test` uses `.js` specifiers. That asymmetry is required by Turbopack.
- **Inference**: local Ollama **`/api/generate`** (`stream: false`, base64 JPEG in `images`, `think: false`, `keep_alive` `'3m'` by default / `'5m'` from both hosts, `num_predict` plus a thinking reserve). Plain-text answer, JSON only at the API boundary. No cloud API. Deliberately _not_ `/api/chat` — see D3/D4/D5 and the comment at `packages/core/src/vision/ollama.ts:186`.
- **Frame capture**: `ffmpeg` as a spawned child process writing JPEG to stdout; discovered from `FFMPEG_PATH`, then the well-known Homebrew/system paths, then `PATH` (`packages/core/src/sources/ffmpeg.ts`).
- **Testing**: Vitest, one config per package, all six `environment: 'node'` (334 core + 166 cli + 291 web + 53 remote + 22 history + 14 settings). `packages/core` sets `isolate: true` because vision stubs bind ephemeral ports. `apps/web` has **no jsdom on purpose** — the React side is tested through the pure logic behind it: `labels.ts` for the words, `nav.ts` and `status.ts` for the shell (`test/shell.test.ts`), and `speech.ts` only touches `window.speechSynthesis`, which its test stubs.
- **Record storage**: `packages/history` writes the analysis record with `node:sqlite` (`DatabaseSync`), so the package keeps **zero** runtime dependencies. `node:sqlite` is loaded by dynamic `import()` inside a `try`, and every failure comes back as a value the host turns into one warning line — the engine never sees it. The store lives in the host process: the CLI opens it in `packages/cli/src/history.ts`, the web server in `WebSession` (`apps/web/src/server/session.ts`).
- **Settings storage**: `packages/settings` keeps one row per setting in `~/.privatic/settings.db`, through `node:sqlite`, again with **zero** runtime dependencies. The store never throws: an unopenable file comes back as a `failure` the host turns into one note, and every row is re-parsed against the key's own bounds, so a value the file should not hold never reaches a host. Both hosts share it. Precedence is **flag > stored > env** — the environment is the first-run default, and `PRIVATIC_SETTINGS=0` (or `PRIVATIC_SETTINGS_DB=off`) skips the file completely. The Bearer token is never stored. Bounds a browser needs live in `@web3web4/privatic-settings/limits`, the one module with no `node:sqlite` import.
- **Speech**: OS engines in core (`say` / PowerShell / `espeak-ng` / `speech-dispatcher`), `speechSynthesis` in the browser.
- **Deployment**: none. Local-first by requirement R1: no account, no telemetry, no external API. The web server binds `127.0.0.1`.
- **Linting**: ESLint 9 flat config (`eslint.config.mjs`) + Prettier at the root — `pnpm lint` / `pnpm lint:fix` / `pnpm format` / `pnpm format:check`. Markdown is linted by markdownlint-cli2 (`pnpm lint:md`), workflows by `actionlint`. CI runs all of them.
- **Validation**: Zod in both hosts — the web server validates every request body and every env setting (`apps/web/src/server/http.ts`, `settings.ts`), the CLI validates every env value through a schema (`packages/cli/src/config.ts`). CLI argv parsing stays hand-rolled and strict so bad flags exit 2 with the generated help text; the `FLAGS` table still drives `helpText()` (rule 6 in [`AGENTS.md`](../AGENTS.md)). Core itself stays validation-free.

## Divergences from the org preferred stack

In place: `dotenv-cli` env loading, ESLint + Prettier, Zod boundary validation,
Tailwind CSS, markdownlint, and a full CI quality matrix.

Cite a file in the org repo with a full `https://github.com/web3web4/.github/blob/main/<path>` URL, never a bare repo-relative path. Upstream reorganises its `engineering-standards/` tree, and a bare path names neither the repo nor a target that a check could flag as moved.

Where the org stack does not apply, and why:

- **No Supabase / no cloud DB / no auth.** Local-first operation is a requirement (`docs/REQUIREMENTS.md` R1) and the product has no accounts. The project is local-first, not local-only: the prohibition is on the shipped path needing the network, not on the org stack itself.
- **No Vercel deployment.** There is no deployment target (R1: runs on the user's own machine, binds `127.0.0.1`); the org deploy pattern needs a hosted surface.
- **No Playwright e2e.** Playwright drives a deployed target; there is none. The HUD is verified locally with a built server plus DOM checks, camera-dependent flows cannot run headless in CI without a synthetic source, and `--demo` covers the pipeline.
- **Root ESLint config, not an org preset.** The org does not publish `@web3web4/eslint-config` to npm, so `eslint.config.mjs` in this repo _is_ the shared config.
- **No Husky pre-commit hooks.** The org template lists Husky as an optional example; CI enforces every gate, and this repo's gates run in well under a minute there.
- **`local-llm` standard not installed.** The [local-LLM standard](https://github.com/web3web4/.github/blob/main/engineering-standards/local-llm/README.md) is an optional upstream standard that lets coding agents send bulk or mechanical sub-tasks to the company's local LLM. It applies to this repo's development work; installing it takes a per-machine endpoint and key, the `npx skills add web3web4/.github --skill local-llm-delegation` step from the standard, its `## Local LLM` block in `AGENTS.md`, and `local-llm-delegation` in the `skills:` input of `.github/workflows/standards.yml` — otherwise `skills-drift` fails (D29 in [`docs/DESIGN-DECISIONS.md`](../docs/DESIGN-DECISIONS.md)).

## Standard Engineering Patterns

- **Env Variables**: org standard `dotenv-cli`. A single root `.env.local` (ignored, documented by root `.env.example`) is loaded by the host wrapper scripts via `dotenv -e ../../.env.local`; shell environment wins over the file, missing file is tolerated. The root `demo`/`start`/`once` scripts stay unwrapped because `pnpm run <script> -- --flag` injects a literal `--` that `loadConfig` filters. Env _values_ are schema-validated (Zod) in each host before use.
- **Dependencies**: `packages/core` has exactly **one** runtime dependency, `sharp`. That number is what makes the mobile port a port instead of a rewrite (D14). Never raise it without saying so in the PR. Hosts may take dependencies; say so. An optional `peerDependencies` entry is the way to support a package a machine may not have — that is how the local Arabic voweller is wired (D37): the code must treat its absence as normal, and the count stays at one.
- **Process ownership**: `packages/core` owns no process concerns — no `process.exit`, no signal handlers, no stdout writing, no `console.log` (only `logger.ts`'s default sink). Each host installs its own shutdown.
- **Logging**: use `createLogger()` in `packages/core/src/logger.ts`; `redactUrl()` in `packages/core/src/sources/ffmpeg.ts` strips URL credentials. `--plain` never changes the log level (D12).
- **Adding an assist mode**: exactly two edits — the `AssistMode` union and one `MODES` entry. Everything else (key bindings, tab order, CLI help, CLI keys, web mode picker) is derived (D15/D16). Never add `if (mode === …)` in a host.
- **UI data flow**: `state.settings.*` is startup config; `stats.*` is pushed with every event. Anything the user can change at runtime must be read from `stats`. In the web host the live values are grouped in `stats.runtime` (`RuntimeDto`, `apps/web/src/shared/protocol.ts`) so the status line, the pages and the record panel all read one source (D34).
- **Live settings in the web host**: `WebSession` keeps the startup config in a mutable `LiveConfig` and rebuilds the engine from it. `GET /api/sources` returns what the pickers need (camera devices from `listVideoDevices()`, models from the Ollama tag list, each error string alongside its list so a failure is explainable); the runtime `ClientCommand` variants change source, model, vowelling, Ollama URL, interval, hazard cadence, dedup, speech, language, mode, question, record capacity and the record contents. A new source must produce one frame before the old one is stopped, and a failed switch leaves the running source in place (D34). Every change is written to the settings file, so the page is also the setup page; only `PRIVATIC_HISTORY_DB`, the location of the record, stays startup-only (D36).

## Key Architectural Decisions

Full list in [`docs/DESIGN-DECISIONS.md`](../docs/DESIGN-DECISIONS.md) (D1–D41). The ones an agent is most likely to trip over:

- **D1** — analyse the newest frame, never queue frames. Stale narration is worse than no narration.
- **D2** — one `FrameSource` contract; every shipped source is something the machine reaches directly (`webcam`, `file`, `demo`). No network cameras (D28).
- **D3/D4** — chain-of-thought must never reach the speaker; `thinking_budget` is advisory, so a second guard is required wherever model text is emitted.
- **D6/D13** — high-priority hazards bypass fuzzy de-duplication, but exact-key suppression and the minimum speech gap still apply when de-duplication is enabled; the background hazard pass is silent on "nothing".
- **D10** — interrupting speech kills only our own child process. Never `killall` a speech engine: it silences other apps, including VoiceOver.
- **D19/D20** — the engine is a library and hosts are interchangeable; `checkEnvironment()` returns a report and hosts decide how to render it.
- **D21** — one engine per process, cached on `globalThis`; the whole server process owns the camera.
- **D23/D24** — server→browser is SSE, browser→server is POST; speech stays in the browser.
- **D26** — `describeNow(mode?)` is one-shot and must not emit a `mode` event; only `setMode()` is sticky.
- **D36** — the setup lives in `~/.privatic/settings.db`, shared by both hosts, and the precedence is **flag > stored > env**. Never let a stored row undo a flag the user typed, and never store a secret or the record path.
- **D37** — Arabic vowelling has two engines, `ichkil` (local, the default) and `llm` (a text model in Ollama); the chosen one runs first, the other is the fallback, and the unmarked caption is the last resort. `tashkeel` (on/off) and `tashkeelEngine` are separate settings — never add `'off'` to the engine. Nothing may download or load the local model except `warmTashkeelEngine()`, and a status read must use `import.meta.resolve()`, not `import`.
- **D40** — the web host is eight pages that each own the settings for what they show, inside one `<AppShell>`. A control appears in exactly one place: `settings-cards.tsx` holds the card, the board that owns the feature renders it. `nav.ts` is to the rail, the `<h1>` and page `metadata` what `MODES` is to the mode picker — add a route there, never in a board. Every board must render `<AppShell>`; `apps/web/test/shell.test.ts` checks it, and a board that forgets it silently loses the rail, the status line and the only live region.
- **D42–D46** — a spoken two-language exchange is a module beside the engine (`packages/core/src/conversation/`), never an `AssistMode`: no frame, no timer, nothing to de-duplicate. The `POST /api/talk` response carries the turn's **state**, the two sentences arrive as a `turn` event, and both are stored as text in `turns` — no audio is kept. The browser records with `getUserMedia` and the machine's own models do the hearing (`SpeechRecognition` streams audio to Google); `RemoteCapabilities.mic` says whether a surface can try to record, and `RemoteAppState.recording` makes the ring's one microphone button mean `listen` or `send`. A speech model hears and a text model writes — the vision model does neither, and an answer that fails the check is shown with its reason instead of being spoken.
- **D41** — the web host draws its mode picker in the ring's own positions (`ring-layout.ts`), and that file fixes where a control appears, never which mode a button is: the pair a cell names comes from the map this browser resolved, so no DTO field carries it and `MODE_ORDER` still drives the cycle.

## Pre-commit & CI

- **CI**: [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs the quality matrix (`build`, `typecheck`, `lint`, `format:check`, `lint:md`, `test`) in parallel on push and PR. [`.github/workflows/standards.yml`](../.github/workflows/standards.yml) runs the shared web3web4 standards (`skills-drift`, `agents-md`), `markdownlint` and `actionlint`. The same commands are local gates and are listed under `## Commands` in [`AGENTS.md`](../AGENTS.md).
- **Markdown**: `pnpm lint:md` (markdownlint-cli2, config `.markdownlint-cli2.jsonc`, honours `.gitignore`) gates all Markdown in CI.
