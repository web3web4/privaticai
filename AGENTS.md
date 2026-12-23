# PrivaticEye — Context for AI Agents

## Project Overview

**PrivaticEye** is a working POC of assistive vision for a blind person:

```text
camera ──► JPEG frames ──► local vision LLM (Ollama) ──► one short sentence ──► speech
                                   │
                     terminal HUD ◄┴► web HUD (Next.js + SSE)
                                     │
microphone ──► local speech model ──► the same sentence, other language ──► speech
 (browser)                                       (web only)
```

- **`packages/core`** (`@web3web4/privatic-core`) — the engine: `FrameSource` implementations, `OllamaVision`, prompt table, dedup, `Engine` loop, `Conversation` (one said sentence → the same sentence in the other language), `ContinuousSession` (a room cut into segments → one caption per language), `OllamaTranscriber`, `checkEnvironment()`, `listVideoDevices()`, OS speech engines. **Exactly 1 runtime dependency: `sharp`.**
- **`packages/cli`** (`privaticai`) — terminal host: flag parser, ANSI HUD, keyboard, TTS. Its `bin` entry `privatic` → `dist/main.js`.
- **`packages/history`** (`@web3web4/privatic-history`) — the record: every processed frame with the exact input and the output text, every turn of a spoken conversation, and every caption of a continuous session, in one local SQLite file through `node:sqlite`. **Zero runtime dependencies.** Recording is opt-in and both hosts write the same store.
- **`packages/remote`** (`@web3web4/privatic-remote`) — the ring remote: which press of a worn Bluetooth keyboard was meant (a burst, a direction, a held press, the two letters one button sends), what it asks for, and whether this surface can do it. Both hosts import it, so a ring behaves the same in the terminal and the page. **Zero runtime dependencies**, and no `node:*` or DOM: importable from a browser client component. A ring is chosen per browser on the web **/ring** page; the terminal takes `--remote`. The shipped keyboard map is [docs/RING-MAP.md](docs/RING-MAP.md).
- **`packages/settings`** (`@web3web4/privatic-settings`) — the setup: every setting the web page can change, in `~/.privatic/settings.db`, one row per key, also through `node:sqlite`. **Zero runtime dependencies.** Both hosts read it, so the setup is the same in the terminal and the browser.
- **`apps/web`** (`@web3web4/privatic-web`) — Next.js 16 App Router host: `WebSession` (one engine per process, one `Conversation` beside it), SSE, an app shell (nav rail + always-on status line) around one page per question — `/` Live, `/modes`, `/talk`, `/translate`, `/conference`, `/ring`, `/voice`, `/record`, `/setup`, `/diagnostics` — where each page owns the settings for what it shows, `speechSynthesis`. The status line shows each setting's live value and links to the page that owns it, so a setting is reachable from anywhere without a second control. `/talk` and `/translate` are the same conversation in two shapes: the desk page and the phone page, whose screen is split so the far speaker leads and whose sentence can be typed. `/talk`, `/translate` and `/conference` are the pages with a microphone control, and only the tab that holds one sends audio; the ring's microphone button works from any page. `/conference/<channel>` is the one page outside the shell: one language full screen, so a second browser on a second screen shows a different language of the same room, and it takes no microphone because `/conference` holds it.

The implementation is a **library**; the two hosts are consumers of it. TypeScript, Node >= 20.9, no framework in core. Hosts import core through the published subpaths only: `@web3web4/privatic-core`, `@web3web4/privatic-core/modes`, `@web3web4/privatic-core/types`. Core must never import a host.

Everything is **local-first**: no cloud API, no account, no telemetry. Local-first, not local-only — the org cloud stack (Supabase, Vercel) stays out of the shipped path because the requirement is on-device operation; a hosted web service built on the engine is a different surface and may use it. The reasons are recorded in `agents-instructions/architecture-reference.md`. One contract — `FrameSource` (`packages/core/src/types.ts`) — makes the camera swappable, and every shipped source is something the machine can reach directly: `webcam` (built-in / USB capture device), `file` (folder replay), `demo` (synthetic frames, zero permissions needed). No network cameras, no credentials.

Speech is a **host** concern: the CLI uses `/usr/bin/say` & friends, the web app uses the browser's `speechSynthesis`. Core never speaks.

## Project Status

The POC is complete and runs end to end on macOS arm64 (see "Verified Environment" at the bottom). Typecheck, build, lint, format and the test suite are green. Windows and Linux work by construction (per-OS capture + per-OS TTS tables) but have never been run on real hardware. Mobile is a porting exercise, not a rewrite: implement `FrameSource` + a speech adapter (`README.md` section 6 maps it out; the web app is the worked example). Ordered next work, small independent ideas and findings all live in `task-plans/todo/notes.md`; the ordered block at its top tags each item `[critical]`, `[high]`, `[medium]` or `[low]`.

## Project Type

`Development — TypeScript`

## Architecture & Stack

See [`agents-instructions/architecture-reference.md`](agents-instructions/architecture-reference.md) for tech stack, engineering patterns, and architectural decisions. Only read that file when the task involves stack choices, new dependencies, or architecture.

The long-form versions are `docs/ARCHITECTURE.md` (data flow, module map, portability contracts, what a port implements) and `docs/DESIGN-DECISIONS.md` (ADR-style D1–D46, including the traps).

## Development Rules

- **Code quality**: Strict TypeScript everywhere — `tsconfig.base.json` sets `strict` and `noUncheckedIndexedAccess`. No `any` and no other type escape hatch: unknown data is narrowed, not asserted. No new runtime dependency in `packages/core` (see Non-negotiables).
- **Validation**: boundary input is validated with Zod before domain logic sees it — every web request body and env setting (`apps/web/src/server/http.ts`, `server/settings.ts`) and every CLI env value (`packages/cli/src/config.ts`). CLI argv parsing stays hand-rolled and strict so bad flags exit 2 with the generated help; the `FLAGS` table still drives `helpText()`. Do not add a validation library to core.
- **Shared types**: A type that crosses the core ↔ host boundary is declared once in `packages/core/src/types.ts` and exported through the `/types` subpath. Never redeclare it in a host.
- **Modes**: `MODES` in `packages/core/src/vision/prompts.ts` is typed `Record<AssistMode, ModeSpec>`. `MODE_ORDER`, `MODE_BY_KEY`, CLI help, keyboard bindings, the tab cycle and the web mode picker are all derived from it. Never add an `if (mode === …)` branch in a host. The picker shows the modes where the ring's buttons are (`apps/web/src/components/ring-layout.ts`); that file fixes only the position of a control, never which mode is which — the pair a cell names comes from the map in force, and a mode no button carries is listed apart.
- **One-shot vs sticky mode**: `engine.describeNow(modeOverride)` does **not** change the standing mode and must not emit a `mode` event; only `setMode()` does. `apps/web/test/session.test.ts` locks this.
- **The conversation**: a spoken exchange is `packages/core/src/conversation/`, **not** an `AssistMode` (D42) — do not add it to `MODES`, the prompt table, the tab cycle or the mode picker. A turn is answered over the `turn` SSE event, never in the `POST /api/talk` response (`apps/web/test/talk-routes.test.ts` locks this), and `turns` rows are written only by `packages/history`. The microphone is recorded in the browser with `getUserMedia`, never `SpeechRecognition` (D46). The ring's one microphone button is the composite `listen-or-send`, gated by `RemoteCapabilities.mic`; whether a recording is open is per-tab and lives in `RemoteAppState.recording`.
- **The continuous session**: a room captioned into several languages at once is `ContinuousSession` in `packages/core/src/conversation/`, **not** an `AssistMode` (D47) — not in `MODES`, the prompt table, the tab cycle, the mode picker or the ring. Segments are processed one at a time in the order they were said, a bounded backlog drops whole segments and announces the gap, and a running session must never make a Talk press come back `busy`. A room's variety is **declared**, never detected (D49), and a rewrite the model refused is shown as the room's own words with its reason and is never spoken. What a browser follows and whether it speaks is browser `localStorage`, never the settings file (D50). Captions are written only by `packages/history`, answered only over the `session*` SSE events.
- **The setup**: precedence is **flag > stored > environment**, in both hosts (`docs/DESIGN-DECISIONS.md` D36). `.env.local` is the first-run default; once the page has stored a value it wins, and `PRIVATIC_SETTINGS=0` is the only way back to the environment. A flag the user typed must never be undone by a stored row — a flag that writes a field only through `apply` needs `marks` in the `FLAGS` table. Never store the Bearer token or the record path, and keep `--settings-clear` (the setup) separate from `--history-clear` (the record).
- **The record**: core only _emits_ — the `analysis` event carries the `AnalysisRecord` (declared in `packages/core/src/types.ts`, `text: null` until the call resolves) and `packages/history` is the only writer of the SQLite file. A host that records must `flush()` the forwarder before reading `count()`, and must swallow every record failure as one warning line: a broken record never stops an analysis. See D32.
- **UI state**: read live values from `stats`, not `settings`. `state.settings.*` is configuration captured at startup; `stats.*` is pushed with every event. A value the user can change at runtime must come from `stats`, otherwise the UI shows the startup value forever — e.g. a status chip stuck on "starting…". In the web host those values are the `stats.runtime` block (`RuntimeDto` in `apps/web/src/shared/protocol.ts`), which is what the status line, the pages and the record panel read.
- **Docs stay in step**: `helpText()` in `packages/cli/src/config.ts` is generated from the `FLAGS` table and is the single source of truth for CLI flags/env/defaults — update the table in the same change as the flag. Web env vars are documented in `apps/web/src/server/settings.ts` and README section 1; keep both in step.
- **Failure handling**: Anything that can fail reports it explicitly — an exit code, a warning line, an `error` event. Nothing fails silently and nothing leaves partial output behind. A call that crosses a network (Ollama) is safe to retry.
- **Interface quality**: Every surface a person touches — the spoken sentence, the terminal HUD, the web pages, an API response — gives clear feedback for success, loading and failure. The web pages stay usable on a phone.
- **Code organization**: Domain logic lives in the library packages, apart from framework, transport and I/O; the hosts consume it. No path or value hardcoded that belongs in configuration.
- **Testing**: Vitest per package, one `test/` folder beside each `src/`. Pure logic and complex mappings have dedicated tests. A test that cannot run in the current environment is skipped explicitly, never quietly passed. Investigate production code first before assuming a failing test is wrong.
- **Comment hygiene**: No comments unless the WHY is non-obvious. No "removed X" markers, no "used by Y" hints, no restating what the code does.
- **No legacy context in docs or code**: Live documentation (`docs/`, `README.md`, `AGENTS.md`, `agents-instructions/`) and source comments describe only the current state — what the system is and does now. No deltas, no "used to", no "previously / no longer", no before-and-after baselines, no test-count growth, no "the bug found in the pass that…". Keep the _reasoning_ behind a decision; drop the _story_ of how it got there. History and historical hints belong exclusively to `task-plans/` artifacts. Write for someone brand new to the codebase. The one exception is `docs/archive/`, whose purpose is to hold a frozen record; it keeps its wording.
- **No volatile numbers in docs**: Live docs quote the command, not its result. Never state a test count, a per-package breakdown, a task count, or a lint issue count — anything a single new test invalidates, and nothing checks the docs against the code. Write `pnpm test` green, not a number. Measured figures belong in the `task-plans/` artifact or the dated `docs/VERIFICATION.md` pass that measured them.
- **Documentation location**:
  - Persistent architecture/requirements/verification docs → `docs/`
  - Static agent guidance → `agents-instructions/`
  - Ephemeral agent planning/logs → `task-plans/` (not gitignored)
  - All other `.md` files should only be created inside `task-plans/` or `docs/` unless the task explicitly requires otherwise.
    Documentation reflects the current state. The one exception is `docs/archive/`, whose purpose is to hold a frozen record; it keeps its wording.

- **No work items in live docs**: `docs/`, `README.md`, `AGENTS.md` and `agents-instructions/` describe what the system **is**. Pending states, TODOs, "not yet done", "applicable-later" and "when X lands, do Y" belong only under `task-plans/` — small and ordered items in `todo/notes.md`, tracked work in its own artifact.
- **`task-plans/todo/notes.md` is the project's note file**; its `## Ordered next work` block is the ordered list (one bullet each, tagged `[critical]`, `[high]`, `[medium]` or `[low]` — the tags `plans.mjs notes promote` reads as the card's priority) and the rest holds the small independent items that will never need an artifact. It indexes no artifacts, and no file does: an agent lists the board with `node .agents/skills/task-plans/scripts/plans.mjs`, a person looks at the same folders on the board (`pnpm board`).
- **No backward compatibility**: the POC has no external consumers. Never add shims, compat layers, aliasing or transitional adapters — implement the cleanest design.
- **Specs vs. code**: `docs/REQUIREMENTS.md` is the requirements source of truth. If code deviates from it but the code is better, propose updating the document — don't "fix" working code.

### Non-negotiables

1. **Nothing the model "thinks" may ever be spoken.** Read `docs/DESIGN-DECISIONS.md` D3/D4 before touching `packages/core/src/vision/ollama.ts`, `packages/core/src/vision/prompts.ts` or `packages/core/src/conversation/translate.ts`. Chain of thought reaching speech is an accessibility failure, not a cosmetic one. The same rule covers the other direction: an answer that was not actually produced — refused, wrong script, too long to be a translation — is never spoken as if it were.
2. **Keep the core runtime dependency count at 1** (`sharp`), and the `packages/history` and `packages/settings` counts at **0** — both files are written through `node:sqlite`, never an npm SQLite driver. Those numbers are what make the mobile port a port instead of a rewrite (D14, D32, D36). Do not add a dependency to a host without saying so. The counts bind the library packages, not a future hosted web service built on the engine — such a service can use the org stack (Supabase, Next.js, Vercel) while the local path stays offline-capable.
3. **Core owns no process concerns.** No `process.exit`, no signal handlers, no stdout writing, no `console.log` in `packages/core/src` (only `logger.ts`'s default sink). Hosts install their own shutdown: the CLI in `main.ts`, the web app via `apps/web/src/instrumentation.ts` → `server/shutdown.ts`.
4. **Shut down everything you start.** After any run, check
   `ps -eo pid,etime,command | grep -E "dist/main|next-server|ffmpeg|/usr/bin/say" | grep -v grep`
   and clean up your own PIDs. A leftover `ffmpeg` holds the FaceTime camera and makes the next run hang silently; a leftover `/usr/bin/say` keeps talking out loud. **Never `killall say` / `killall espeak-ng` / `pkill`** — that silences other apps, including VoiceOver. Kill by PID and let `packages/core/src/audio/speech.ts` own its children.

## AI Agent Workflow (The "task-plans" system)

Plans, task breakdowns, investigation notes, and progress logs are not chat output. They are Markdown artifacts under `task-plans/[status]/[category]/`. The statuses are `todo`/`doing`/`review`/`done`. This project's categories are `features`, `fixes`, and `analysis`.

- **The skill owns the process — read it before you act on it**: Before planning a non-trivial task, creating, moving, or completing an artifact, or resuming earlier work, read [`task-plans`](.agents/skills/task-plans/SKILL.md) in full. Its Procedure 0 decides whether the task needs an artifact. Do not work from memory and do not skim: if you have not opened the file this session, you do not know the rules. It is installed by `npx skills` and shared across repos — never edit it in place; project-specific rules belong in this file.
- **The deliverable is the artifact, not the chat reply**: When the user asks for a plan, review, audit, or analysis, the deliverable is the artifact file. Reply with a link to it and a short summary.
- **The board is state, not a source of work**: The `task-plans` script lists the cards in every column. Use it to check whether a task is already open, never to pick work on your own. Take a card only when the user names it, tells you to take the next task, or tells you to work or review the board on your own. If the task continues earlier work and no artifact was attached, named, or already identified in this conversation, show the user the `doing` list and ask which one — do not guess, and do not create a duplicate.
- **Park stray findings in `notes.md`**: Notice a bug, idea, reusable pattern, or architectural insight while doing unrelated work? Append one line to `task-plans/todo/notes.md` with `node .agents/skills/task-plans/scripts/plans.mjs notes add "<text>"` and continue the current task. Do not investigate it, and do not open an artifact for it; a note becomes a card only when the user decides (`plans.mjs notes promote N <category>`).
- **Hand over for review, don't close**: When an artifact's plan, validation and `Outcome` are complete, move it to `review/` with `plans.mjs move CARD review --by "<name>"` and report it as ready. Only acceptance moves it to `done/` (Procedure 5), and the author never accepts their own card. Do not wait for a commit; Git approval is a separate rule.

## Reasoning & Pushback

- **Serve the intent, not the wording**: Before you act, work out what the user wants to achieve and which problem they want solved. Act on that understanding, not only on the literal words. If the literal request would not solve the problem, or you see a better way to solve it, say so before you act and recommend the alternative. Never replace the request with your own solution without saying so; the user decides. If you cannot tell what the user wants to achieve, ask.
- **Fact-based, not agreeable**: If a request relies on a flawed assumption or conflicts with project conventions/architecture, challenge it directly. Do not execute a bad plan just to be helpful.
- **Critical plan evaluation**: Plans, architecture docs, and prior agent artifacts are inputs, not gospel. Verify claims against actual code and data before executing. When you spot gaps, conflicts, or suboptimal choices — flag them before executing and propose an alternative. Do not over-flag cosmetic or subjective concerns — focus on issues that would cause bugs, data inconsistencies, or architectural drift.
- **No silent omissions**: If an edge case, requirement, or code block is being skipped, explicitly state what was omitted and why.
- **Verify, don't assume**: after every change run `pnpm typecheck` plus at least one `--demo --once --plain --mute`. A command that fails is reported with its exact output — not deleted from the docs, and not worked around by editing unrelated code.

## Writing Style

Applies to everything you write — chat replies, docs, code comments, commit messages, and `task-plans/` artifacts.

- **Plain English**: Write for non-native readers. One idea per sentence. Prefer the common word (`use` not `utilize`, `about` not `regarding`, `start` not `commence`). No idioms or metaphors. Keep technical and domain terms exact — never simplify `idempotent`, `nonce` or `RSC` into an approximation.
- **Direct sentences**: Subject → verb → object, active voice. Avoid passive constructions and long clauses stacked before the subject.
- **No abbreviations**: Write the full words: `Priority 1`, not `P1`; `Requirement 3`, not `R3`; `for example`, not `e.g.`. A reader with no earlier context must understand every word without a legend. The exceptions are a term better known by its short form (`API`, `URL`, `PR`) and a name that code or a tool defines.
- **Zero filler**: Skip formalities like pleasantries and apologies. Focus on actionable steps and code.
- **Minimum context for agents**: An agent pays for every line it reads, every time it reads it: this file, a skill, a prompt, a plan, an instruction file. Write only what changes what the agent does. Say each thing once, in the one place that needs it, and link to it from anywhere else. Keep a reason only when it changes how the agent applies the rule.
- **Copyable text as code blocks**: When asked to provide a piece of text for direct use (a template, message, example, form field value, very concise prompt, etc.) rather than to answer a question, wrap it in a fenced Markdown code block.
- **Files over chat for durable output**: Anything meant to persist — docs, specs, plans, code, analysis — lives in a file you link to, never pasted whole into a reply. Before you send a reply, look at what you drafted: a Markdown heading, a table, a list of findings, or more than about 10 lines means write it to a file instead. Reply with the link, at most five lines of summary, and any question you need answered. Short answers, status lines, confirmations, and clarifying questions stay in chat. This does not override "Copyable text as code blocks" above, which covers short text the user will paste elsewhere.
- **Analysis is a deliverable**: A review, audit, verdict, critique, comparison, gap analysis, root-cause finding, or post-implementation summary is durable output. Write it into the artifact it assesses, or a new one under `task-plans/[status]/analysis/`, then summarise it in chat. A question asked in chat still gets a written answer when the answer is long-form. No finding may exist only in the conversation.

## Dev Scripts

The repo has no `scripts/` directory; the fast loops below are the daily drivers. `tools/prompt-lab/` measures prompt changes on saved frames (needs `pnpm build`, a running web host for the frames, and Ollama):

```sh
node tools/prompt-lab/capture.mjs && node tools/prompt-lab/mkframes.mjs   # frames into tools/prompt-lab/data/ (git-ignored)
node tools/prompt-lab/run.mjs <label> 2                                   # language x mode x frame, writes data/result-<label>.json
node tools/prompt-lab/fails.mjs <label> <lang>                            # wrong or flagged answers for one language
```

Fast self-test of the whole pipeline without a camera or speakers — needs `pnpm build` first:

```sh
node packages/cli/dist/main.js --demo --once --plain --mute     # exit 0 = a sentence was produced
node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute
```

Live run against the real camera that will not make noise:

```sh
node packages/cli/dist/main.js --source webcam --duration 20 --plain --mute
```

Web host, self-contained (no camera needed):

```sh
pnpm --filter @web3web4/privatic-web build && pnpm --filter @web3web4/privatic-web start
curl -s localhost:3000/api/state | head -c 400
curl -sN --max-time 6 localhost:3000/api/events | head
curl -s 'localhost:3000/api/health?refresh=1'
curl -s localhost:3000/api/sources | head -c 400   # camera/model picker data
curl -s 'localhost:3000/api/history?limit=3'       # the record (needs recording on)
```

Flags after a pnpm script need `run` and a separator:

```sh
pnpm run start -- --mode person --interval 3
pnpm run once  -- --plain --mute
```

Keyboard during a live CLI run: `g` guide, `r` read, `f` find, `p` person, `s` social, `h` hazard, `a` ask, `tab` next mode, `space` describe now, `m` mute, `q` quit. `ask` answers the `--question` you started with. CLI exit codes: `0` ok, `1` runtime failure (no frames / no output), `2` bad flags.

## Commands

Quality gates. Run all of these from the repo root before completing any task, and fix every failure.

```sh
pnpm typecheck          # tsc --noEmit (strict + noUncheckedIndexedAccess) + next
pnpm build              # core/cli/history/settings/remote -> dist/, next build
pnpm test               # vitest across the packages
pnpm lint               # eslint (flat config); pnpm lint:fix to auto-fix
pnpm format             # prettier --write; pnpm format:check to verify
pnpm lint:md            # markdownlint-cli2 over all Markdown
actionlint              # GitHub Actions workflow validation
pnpm run once -- --demo --plain --mute   # end-to-end smoke: one frame -> one sentence, exit 0
node .agents/skills/task-plans/scripts/plans.mjs check   # task-plans artifacts follow the template; no path names an artifact's old folder
```

The board is not a gate and an agent never runs it: `pnpm board` serves the same folders as a local web page for a person.

> **`actionlint`** is not a project dependency, matching CI: the `Standards` workflow fetches it from the upstream versioned release. Locally: `brew install actionlint` or `go install github.com/rhysd/actionlint/cmd/actionlint@latest`, then run it bare from the repo root so it discovers `.github/workflows/` itself.

Environment loading follows the org `dotenv-cli` standard: the host scripts load a single root `.env.local` (shell env wins; missing file is fine). Root `.env.example` documents every variable.

Environment self-check (ffmpeg + Ollama + vision model + devices + TTS):

```sh
pnpm check         # or: node packages/cli/dist/main.js --doctor
```

> **Automation context:** CI runs the quality matrix (`build`, `typecheck`, `lint`, `format:check`, `lint:md`, `test`) in `.github/workflows/ci.yml`, and `.github/workflows/standards.yml` runs the vendored-skills drift check, the AGENTS.md structure check, markdownlint, `actionlint` and the task-plans `check` — on every push to `main` and every pull request. `.github/workflows/site.yml` publishes `apps/site` to GitHub Pages and runs `node tools/site-check.mjs`; it is separate on purpose, so the landing page cannot redden the engine's CI.

Scoped work: `pnpm --filter privaticai test`, `pnpm --filter @web3web4/privatic-core typecheck`, `pnpm --filter @web3web4/privatic-web build`.

## Local LLM

For bulk or mechanical sub-tasks during development, use the local-llm-delegation skill. Usage:
node .agents/skills/local-llm-delegation/scripts/ask.mjs --help
Output is an unverified draft. Not allowed to go to the local LLM: camera frames and saved frames, audio and its transcription, and anything read from the record or the setup database — they hold the user's surroundings, their voice and their paths.

This is an agent-time tool only. It has nothing to do with the shipped product: the engine talks to Ollama on the user's own machine (R1 in `docs/REQUIREMENTS.md`) and never to this endpoint.

## Git

- **Git management**: The user manages Git. Do not stage, unstage, commit, amend, stash, push, or switch branches unless the user asks for that specific operation. But read-only commands (`git status`, `git diff`, `git log`, `git show`) are always fine.
- **Staged files**: When the user has staged files, keep your later edits to them unstaged. This lets the user review your edits as a diff against the staged changes.
- **Diff review**: Read committed changes with `git diff main...HEAD`, staged changes with `git diff --cached`, and unstaged changes with `git diff`. Then run `git status --short` and read any untracked files. Append `-- . ':!pnpm-lock.yaml'` to skip the lockfile.
- **Branch**: `type/issue-number-description` — e.g. `feat/42-webcam-source`, `fix/87-speech-ducking`
- **Commit and PR title**: `type(scope): description` — e.g. `chore(agents): reorganize instruction files`
- **Types**: `feat`, `fix`, `chore`, `refactor`, `test`, `docs`

When the user asks for **New PR Creation Data**, give each field below under a bold label, each in its own Markdown code block, paste-ready for the GitHub form. Keep every field very concise.

- issue title
- issue description
- branch name
- commit message
- PR title
- PR description

## Verified Environment

The machine and tool versions the POC is known to run on. Nothing here is a
historical record: it is the current supported configuration.

|                 |                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| Verified        | 2026-12-12                                                                                                 |
| OS / arch       | macOS (darwin) arm64, MacBook Pro M4 Pro                                                                   |
| Node            | v22.22.0 (`engines` allow >= 20.9)                                                                         |
| pnpm / turbo    | 10.32.1 (`packageManager`) / turbo 2.11.13                                                                 |
| Next.js / React | 16.4.6 / 19.3.1                                                                                            |
| Ollama          | 0.40.21 at `http://127.0.0.1:11434`                                                                        |
| Default model   | `qwen3-vl:2b-instruct` (non-thinking, ~1.9 GB)                                                             |
| ffmpeg          | 9.0.2 at `/opt/homebrew/bin/ffmpeg` — **not on PATH**; auto-found via Homebrew paths, or set `FFMPEG_PATH` |
| Tests           | vitest suite per package, vitest 4.1.12                                                                    |

## Gotchas That Cost Hours

These are the repo-wide workflow traps. The operational ones — a run that hangs
silently, a camera that stays busy, a host contract that bites — are in
[`agents-instructions/gotchas-reference.md`](agents-instructions/gotchas-reference.md).

- `apps/web/src` uses **extensionless** relative imports (`'./session'`). Turbopack does not map `.js` → `.ts` in the server/instrumentation graph, so a `./session.js` specifier fails to resolve at build time. Vitest tests under `apps/web/test` _do_ use `.js` specifiers — that asymmetry is intentional.
- `next start` serves `.next`, and the server binds `packages/core/dist` at startup. After editing `apps/web/src` **or** `packages/core`, run `pnpm build` and restart the web host, or you are testing the old bundle. A stale server looks like a feature that does nothing: compare `stat -f %Sm apps/web/.next/BUILD_ID` with the `next-server` start time.
- `tsc` does not delete the output of a deleted input. After removing a source file, `pnpm clean` and rebuild, and grep the build output — stale `dist/` files once kept a removed feature greppable in the shipped build.
- Every page is a server `page.tsx` that renders a client board under `components/boards/`, and the board wraps its content in `<AppShell>` — the shell is a component, not a Root Layout page, because a client page cannot receive `children` from a layout. A new route that forgets the shell silently loses the rail and the status line; `apps/web/test/shell.test.ts` checks every board renders it.
- A background health check fires when the first tab subscribes, so "last event" assertions in web tests need a `settle()` tick first (`apps/web/test/session.test.ts`).
- `apps/web/src/instrumentation.ts` must load `./server/shutdown` with a dynamic `await import()` inside `register()`. A static import is compiled for the Edge runtime too, which drags the Node-only engine into that graph: the terminal fills with Edge-runtime warnings and the dev server loops on Turbopack `restart` updates, so the page reloads several times a second. Check with `grep -c 'Compiled in' apps/web/.next/dev/logs/next-development.log` over 15 idle seconds — it must not grow.
- `pnpm start` at the repo root starts the **CLI**, not the web app — it takes the camera and the terminal. The web host is `pnpm --filter @web3web4/privatic-web build && pnpm --filter @web3web4/privatic-web start`; `pnpm web` is its dev server.
- pnpm injects a literal `--` into `pnpm run <script> -- --flag`; `loadConfig` filters it. `pnpm exec privatic` does not work (the bin is not linked at the root), and neither does `pnpm --filter privaticai exec privatic` — use the root scripts or `node packages/cli/dist/main.js`.

## Documentation Map

| File                                                   | Answers                                                                                                                                  |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [README.md](./README.md)                               | What a user sees: install, flags, web env vars, examples, troubleshooting                                                                |
| [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md)         | What was asked for, acceptance criteria, standing instructions                                                                           |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)         | How it is built: data flow, packages, contracts, port to mobile                                                                          |
| [docs/DESIGN-DECISIONS.md](./docs/DESIGN-DECISIONS.md) | Why it is built this way (ADR-style, includes the traps)                                                                                 |
| [docs/VERIFICATION.md](./docs/VERIFICATION.md)         | What was tested, with real observed output, and how to re-run it                                                                         |
| [docs/BRANDING.md](./docs/BRANDING.md)                 | Brand system in use: AI ⇄ Eye rule, owned domains, slogans, voice rules                                                                  |
| [docs/SPEECH-LANGUAGES.md](./docs/SPEECH-LANGUAGES.md) | Install a voice per OS/browser, which languages each model answers in, how a voice is picked                                             |
| [docs/RING-MAP.md](./docs/RING-MAP.md)                 | The worn ring: which button does what (ten pairs, short and held), what no button can do, why one press is two letters, how to change it |
| [docs/archive/RING-S22.md](./docs/archive/RING-S22.md) | Archived ring research: the device that pairs as **S22**, read off its own descriptor, and why no button of it is a key                  |
| [docs/archive/NAMING.md](./docs/archive/NAMING.md)     | Archived naming research: how the current names were chosen                                                                              |
| [agents-instructions/](./agents-instructions/)         | Static agent guidance: tech stack, engineering patterns, architectural decisions, operational gotchas                                    |
| [.env.example](./.env.example)                         | Environment variables for the CLI and web host                                                                                           |
| [task-plans/](./task-plans/)                           | Task-plan artifacts (`todo/` -> `doing/` -> `review/` -> `done/`) and `todo/notes.md`                                                    |

Documentation current as of 2026-12-12 (typecheck, build, lint, format, markdownlint and the test suite green).
