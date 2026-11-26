# AGENTS.md — read this first

Entry point for AI agents (and new humans) picking up this project. It tells you
what the project is, the exact commands, the machine it was built on, the rules
that keep it working, and where the deep docs live.

## What this is (30 seconds)

**PrivaticEye** is a working POC of assistive vision for a blind person:

```
camera ──► JPEG frames ──► local vision LLM (Ollama) ──► one short sentence ──► speech
                                   │
                     terminal HUD ◄┴► web HUD (Next.js + SSE)
```

* **pnpm + Turborepo monorepo.** The implementation is a **library**; the two
  hosts are consumers of it. TypeScript, Node >= 20, no framework in core.
* Everything is **local**: no cloud API, no account, no telemetry.
* One contract — `FrameSource` (`packages/core/src/types.ts`) — makes the camera
  swappable, and every shipped source is something the machine can reach
  directly: `webcam` (built-in / USB capture device), `file` (folder replay),
  `demo` (synthetic frames, zero permissions needed). No network cameras, no
  credentials.
* Speech is a **host** concern: the CLI uses `/usr/bin/say` & friends, the web
  app uses the browser's `speechSynthesis`. Core never speaks.
* It runs on this Mac today. Windows/Linux work by construction (per-OS capture
  + per-OS TTS tables). Mobile is a porting exercise, not a rewrite: implement
  `FrameSource` + a speech adapter (`README.md` section 6 maps it out; the web
  app is the worked example).

## The three packages

| Path | Name | Role |
|---|---|---|
| `packages/core` | `@web3web4/privatic-core` | engine: `FrameSource` implementations, `OllamaVision`, prompt table, dedup, `Engine` loop, `checkEnvironment()`, `listVideoDevices()`, OS speech engines. **Exactly 1 runtime dependency: `sharp`.** |
| `packages/cli` | `privaticai` | terminal host: flag parser, ANSI HUD, keyboard, TTS. Its `bin` entry `privatic` → `dist/main.js`. |
| `apps/web` | `@web3web4/privatic-web` | Next.js 16 App Router host: `WebSession` (one engine per process), SSE, React HUD, `speechSynthesis`. |

Hosts import core through the published subpaths only: `@web3web4/privatic-core`,
`@web3web4/privatic-core/modes`, `@web3web4/privatic-core/types`. Core must never import a host.

## Commands that matter

```bash
corepack enable             # gets pnpm 10 from "packageManager"
pnpm install                # once
pnpm build                  # core -> dist/, cli -> dist/, next build
pnpm doctor                 # ffmpeg + Ollama + vision model + devices + TTS   <- start here
pnpm devices                # list capture devices and exit
pnpm demo                   # synthetic frames: no camera, no permissions
pnpm start                  # live webcam (device 0), spoken narration
pnpm once                   # one frame -> one sentence -> exit
pnpm typecheck              # tsc --noEmit (strict + noUncheckedIndexedAccess) + next
pnpm test                   # vitest across the three packages (292 tests)
pnpm web                    # next dev for the web app
pnpm clean                  # rm -rf dist/.next/.turbo (keeps node_modules)
```

Flags after a pnpm script need `run` and a separator:

```bash
pnpm run start -- --mode person --interval 3
pnpm run once  -- --plain --mute
```

Fast self-test of the pipeline without a camera or speakers (used constantly):

```bash
node packages/cli/dist/main.js --demo --once --plain --mute    # exit 0 = a sentence was produced
node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute
```

Live run that will not make noise:

```bash
node packages/cli/dist/main.js --source webcam --duration 20 --plain --mute
```

Web, self-contained (no camera needed):

```bash
pnpm --filter @web3web4/privatic-web build && pnpm --filter @web3web4/privatic-web start
curl -s localhost:3000/api/state | head -c 400
curl -sN --max-time 6 localhost:3000/api/events | head
curl -s 'localhost:3000/api/health?refresh=1'
```

Keyboard during a live CLI run: `g` guide, `r` read, `f` find, `p` person, `s`
social, `h` hazard, `a` ask, `tab` next mode, `space` describe now, `m` mute,
`q` quit. `ask` answers the `--question` you started with.

Exit codes: `0` ok, `1` runtime failure (no frames / no output), `2` bad flags.

## Environment this was verified on

| | |
|---|---|
| Date | 2026-11-24 |
| OS / arch | macOS (darwin) arm64, MacBook Pro M4 Pro |
| Node | v22.22.0 (`engines` allow >= 20.9) |
| pnpm / turbo | 10.32.1 (`packageManager`) / turbo 2.11.13 |
| Next.js / React | 16.4.6 / 19.3.1 (no `next lint` in 16) |
| Ollama | 0.33.3 at `http://127.0.0.1:11434` |
| Default model | `qwen3-vl:2b-instruct` (non-thinking, ~1.9 GB) |
| ffmpeg | 9.0.2 at `/opt/homebrew/bin/ffmpeg` — **not on PATH**; auto-found via Homebrew paths, or set `FFMPEG_PATH` |
| Tests | 292 (core 136 · cli 38 · web 118), vitest 4.1.12 |

## Rules for agents working here

1. **Verify, don't assume.** After every change run `pnpm typecheck` plus at
   least one `--demo --once --plain --mute`. `docs/VERIFICATION.md` has the full
   matrix to re-run. Typecheck matters even when tests pass: vitest does not
   typecheck JSX, so a component edit can be green in vitest and broken.
2. **Shut down everything you start.** After any run, check:
   `ps -eo pid,etime,command | grep -E "dist/main|next-server|ffmpeg|/usr/bin/say" | grep -v grep`
   A leftover `ffmpeg` holds the FaceTime camera and makes the next run hang
   silently; a leftover `/usr/bin/say` keeps talking out loud. The user has
   complained about this specifically. Kill by PID, never by name.
3. **Never `killall say` / `killall espeak-ng`.** That silences other apps,
   including VoiceOver. Kill by PID and let `packages/core/src/audio/speech.ts`
   own its children.
4. **Nothing the model "thinks" may ever be spoken.** Read
   `docs/DESIGN-DECISIONS.md` D3/D4 before touching
   `packages/core/src/vision/ollama.ts` or `packages/core/src/vision/prompts.ts`.
5. Keep the core runtime dependency count at **1** (`sharp`) — portability to
   mobile is the reason. Do not add a dependency to a host without saying so.
6. `helpText()` in `packages/cli/src/config.ts` is generated from the `FLAGS`
   table and is the single source of truth for CLI flags/env/defaults; update
   the table in the same change as the flag. Web env vars are documented in
   `apps/web/src/server/settings.ts` and README section 1 — keep both in step.
7. Adding an assist mode means exactly **two** edits (see `docs/HANDOVER.md`
   gotchas and `docs/DESIGN-DECISIONS.md` D15/D16): the `AssistMode` union in
   `packages/core/src/types.ts` and one `MODES` entry in
   `packages/core/src/vision/prompts.ts`. `MODES` is typed
   `Record<AssistMode, ModeSpec>`, so a missing entry is a compile error, and
   `MODE_ORDER` / `MODE_BY_KEY` / CLI help + keys + tab-cycle / the web mode bar
   are all derived from it. Never add an `if (mode === …)` branch in a host.
8. **Core owns no process concerns.** No `process.exit`, no signal handlers, no
   stdout writing, no `console.log` in `packages/core/src` (only
   `logger.ts`'s default sink). Hosts install their own shutdown: the CLI in
   `main.ts`, the web app via `apps/web/src/instrumentation.ts` →
   `server/shutdown.ts`.
9. **One-shot vs sticky mode.** `engine.describeNow(modeOverride)` does **not**
   change the standing mode and must not emit a `mode` event; only `setMode()`
   does. `apps/web/test/session.test.ts` locks this.
10. **UI reads live values from `stats`, not `settings`.** `state.settings.*` is
    configuration captured at startup; `stats.*` is pushed with every event. A
    value the user can change at runtime must come from `stats` (this caused a
    HUD tagline stuck on "starting…").
11. **No Git operations** unless the user explicitly asks. This repo *is* a Git
    repository (the earlier docs' "not a git repository" line was stale); read
    only (`git show`, `git log`, `git status`) is fine.

## Gotchas that cost hours

* `apps/web/src` uses **extensionless** relative imports (`'./session'`).
  Turbopack does not map `.js` → `.ts` in the server/instrumentation graph, so a
  `./session.js` specifier fails to resolve at build time. Vitest tests under
  `apps/web/test` *do* use `.js` specifiers — that asymmetry is intentional.
* `next start` serves `.next`. After editing `apps/web/src`, rebuild and
  restart, or you are testing the old bundle.
* `tsc` does not delete the output of a deleted input. After removing a source
  file, `pnpm clean` and rebuild, and grep the build output — stale `dist/`
  files once kept a removed feature greppable in the shipped build.
* The Environment panel is inside a `<details>` element, so it is invisible to
  DOM/accessibility searches until "Details" is expanded.
* A background health check fires when the first tab subscribes, so "last event"
  assertions in web tests need a `settle()` tick first (`apps/web/test/session.test.ts`).
* Turbopack prints Edge-runtime warnings about `process.arch` / `process.exit`
  from the instrumentation graph. They are warnings; the build exits 0.
* pnpm injects a literal `--` into `pnpm run <script> -- --flag`; `loadConfig`
  filters it. `pnpm exec privatic` does not work (the bin is not linked at the
  root) — use the root scripts or `node packages/cli/dist/main.js`.

## Documentation map

| File | Answers |
|---|---|
| [README.md](./README.md) | What a user sees: install, flags, web env vars, examples, troubleshooting |
| [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md) | What was asked for, acceptance criteria, standing instructions |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | How it is built: data flow, packages, contracts, port to mobile |
| [docs/DESIGN-DECISIONS.md](./docs/DESIGN-DECISIONS.md) | Why it is built this way (ADR-style, includes the traps) |
| [docs/VERIFICATION.md](./docs/VERIFICATION.md) | What was tested, with real observed output, and how to re-run it |
| [docs/BACKLOG.md](./docs/BACKLOG.md) | Suggested next work, ordered |
| [docs/HANDOVER.md](./docs/HANDOVER.md) | Current state, open questions, gotchas that cost hours |
| [docs/NAMING.md](./docs/NAMING.md) | Launch naming: rationale, availability evidence, brand vocabulary |
| [task-plans/](./task-plans/) | Task-plan artifacts (`todo/` -> `done/`), `todo/backlog.md`, `todo/scratch.md` |

Documentation current as of 2026-11-26 (typecheck 4/4, build 3/3, 292 tests green).
