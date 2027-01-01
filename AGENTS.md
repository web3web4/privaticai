# PrivaticEye — Context for AI Agents

## Project Overview

**PrivaticEye** is a working POC that uses capable language, speech and vision
models suited to responsive use on a consumer laptop or desktop. It turns what
they see or hear into one short sentence at a time.
It does three jobs: assistive vision for a blind or low-vision person, a spoken
conversation between two people who share no language, and one room captioned
into several languages at once. All three come from the engine below:

```text
camera ──► JPEG frames ──► local vision LLM (Ollama) ──► one short sentence ──► speech
                                   │
                     terminal HUD ◄┴► web HUD (Next.js + SSE)
                                     │
microphone ──► local speech model ──► the same sentence, other language ──► speech
 (browser)                                       (web only)
```

- **`packages/core`** (`@web3web4/privatic-core`) — the engine: frame sources, Ollama vision, the engine loop, the conversation, the continuous session, OS speech. **Exactly 1 runtime dependency: `sharp`.**
- **`packages/cli`** (`privaticai`) — terminal host. Its `bin` entry `privatic` → `dist/main.js`.
- **`packages/history`** (`@web3web4/privatic-history`) — the record, in one local SQLite file through `node:sqlite`. Recording is opt-in. **Zero runtime dependencies.**
- **`packages/settings`** (`@web3web4/privatic-settings`) — the setup, in `~/.privatic/settings.db`, shared by both hosts. **Zero runtime dependencies.**
- **`packages/remote`** (`@web3web4/privatic-remote`) — what a press on the worn ring meant, the same in both hosts ([map](docs/RING-MAP.md)). **Zero runtime dependencies**, and no `node:*` or DOM.
- **`apps/web`** (`@web3web4/privatic-web`) — Next.js host: one engine per process, SSE, one page per question.
- **`apps/site`** — the public landing page. It imports no workspace package.
- **`apps/setup-agent`** — local setup agent: a customer's need, a consultant's approval, fixed install steps. See its `README.md`.

The implementation is a **library**; the CLI, the web app and the setup agent are consumers of it. TypeScript, Node >= 20.9, no framework in core. Hosts import core through the published subpaths only: `@web3web4/privatic-core`, `@web3web4/privatic-core/modes`, `@web3web4/privatic-core/types`. Core must never import a host.

The shipped path is **local-first**: no cloud API, account, telemetry or hosted
deployment is required. `OLLAMA_URL` can name a remote endpoint, which receives
the data sent to its models. Conference audio can be saved when enabled.
Podcast editing is outside the product scope (Requirements §4 Non-goals).
One contract — `FrameSource` (`packages/core/src/types.ts`) — makes the camera swappable: `webcam` (built-in / USB capture device), `file` (folder replay), `demo` (synthetic frames, no permissions). No network cameras or camera credentials.

Speech is a **host** concern: the engine never speaks. The CLI calls core's `Speech` class, and the web app uses the browser's `speechSynthesis`.

## Project Status

The POC is complete and runs end to end on macOS arm64. Windows and Linux work by construction (per-OS capture + per-OS TTS tables) but have never been run on real hardware. Mobile is a porting exercise, not a rewrite: implement `FrameSource` + a speech adapter (`docs/REFERENCE.md` section 6; the web app is the worked example).

## Project Type

`Development — TypeScript`

## Read before you work on

Read a file only when your task matches its line.

- Code in `packages/` or `apps/web` → `agents-instructions/code-rules-reference.md`
- Code in `apps/setup-agent` → `apps/setup-agent/README.md` and `docs/REQUIREMENTS.md` section 6
- Stack choices, a new dependency, architecture → `agents-instructions/architecture-reference.md`
- Running the pipeline, the web host, the prompt lab → `agents-instructions/dev-commands-reference.md`
- A run that hangs, camera, speech, build or test failures → `agents-instructions/gotchas-reference.md`
- Data flow, module map, porting → `docs/ARCHITECTURE.md`
- Why a design is as it is → `docs/DESIGN-DECISIONS.md` (only the `D` section you need)
- Requirements and acceptance criteria → `docs/REQUIREMENTS.md`
- What was tested, and the verified versions → `docs/VERIFICATION.md`
- Flags, web environment variables, troubleshooting → `docs/REFERENCE.md`, `.env.example`
- Speech voices and languages → `docs/SPEECH-LANGUAGES.md`
- Ring buttons → `docs/RING-MAP.md`
- Brand and public wording → `docs/BRANDING.md`
- Ring S22 and naming research (frozen) → `docs/archive/`

## Development Rules

- **Code quality**: Strict TypeScript everywhere — `tsconfig.base.json` sets `strict` and `noUncheckedIndexedAccess`. No `any` and no other type escape hatch: unknown data is narrowed, not asserted.
- **Validation**: boundary input is validated with Zod before domain logic sees it — every web request body and env setting (`apps/web/src/server/http.ts`, `server/settings.ts`) and every CLI env value (`packages/cli/src/config.ts`). CLI argv parsing stays hand-rolled and strict so bad flags exit 2 with the generated help. Do not add a validation library to core.
- **Shared types**: A type that crosses the core ↔ host boundary is declared once in `packages/core/src/types.ts` and exported through the `/types` subpath. Never redeclare it in a host.
- **Docs stay in step**: `helpText()` in `packages/cli/src/config.ts` is generated from the `FLAGS` table and is the single source of truth for CLI flags/env/defaults — update the table in the same change as the flag. Web env vars are documented in `apps/web/src/server/settings.ts` and `docs/REFERENCE.md` section 1; keep both in step.
- **Failure handling**: Anything that can fail reports it explicitly — an exit code, a warning line, an `error` event. Nothing fails silently and nothing leaves partial output behind. A call that crosses a network (Ollama) is safe to retry.
- **Interface quality**: Every surface a person touches — the spoken sentence, the terminal HUD, the web pages, an API response — gives clear feedback for success, loading and failure. The web pages stay usable on a phone.
- **Code organization**: Domain logic lives in the library packages, apart from framework, transport and I/O; the hosts consume it. No path or value hardcoded that belongs in configuration.
- **Testing**: Vitest per package, one `test/` folder beside each `src/`. Pure logic and complex mappings have dedicated tests. A test that cannot run in the current environment is skipped explicitly, never quietly passed. Investigate production code first before assuming a failing test is wrong.
- **Comment hygiene**: No comments unless the WHY is non-obvious. No "removed X" markers, no "used by Y" hints, no restating what the code does.
- **Live docs describe the current state**: `docs/`, `README.md`, `AGENTS.md`, `agents-instructions/` and source comments say what the system is and does now. No history ("used to", "no longer", before and after, test-count growth) and no pending work (TODO, "not yet", "when X lands"). Both belong in `task-plans/`. Keep the reason behind a decision; drop the story of how it was reached. Write for someone new to the codebase. `docs/archive/` is a frozen record and keeps its wording.
- **No volatile numbers in docs**: Live docs quote the command, not its result. Never state a test count, a per-package breakdown, a task count, or a lint issue count. Write `pnpm test` green, not a number. Measured figures belong in the `task-plans/` artifact or the dated `docs/VERIFICATION.md` pass that measured them.
- **Documentation location**:
  - Architecture, requirements and verification docs → `docs/`
  - Static agent guidance, read on demand → `agents-instructions/`
  - Plans, notes and progress logs → `task-plans/` (not gitignored)
  - Create a Markdown file anywhere else only when the task requires it.
- **No backward compatibility**: the POC has no external consumers. Never add shims, compat layers, aliasing or transitional adapters — implement the cleanest design.
- **Specs vs. code**: `docs/REQUIREMENTS.md` is the requirements source of truth. If code deviates from it but the code is better, propose updating the document — don't "fix" working code.

### Non-negotiables

1. **Nothing the model "thinks" may ever be spoken.** Read the D3 and D4 sections of `docs/DESIGN-DECISIONS.md` (not the whole file) before touching `packages/core/src/vision/ollama.ts`, `packages/core/src/vision/prompts.ts` or `packages/core/src/conversation/translate.ts`. Chain of thought reaching speech is an accessibility failure, not a cosmetic one. The same rule covers the other direction: an answer that was not actually produced — refused, wrong script, too long to be a translation — is never spoken as if it were.
2. **Keep the core runtime dependency count at 1** (`sharp`), and the `packages/history` and `packages/settings` counts at **0** — both files are written through `node:sqlite`, never an npm SQLite driver. Those numbers are what make the mobile port a port instead of a rewrite (D14, D32, D36). Do not add a dependency to a host without saying so. The counts bind the library packages, not a future hosted web service built on the engine — such a service can use the org stack (Supabase, Next.js, Vercel) while the local path stays offline-capable.
3. **Core owns no process concerns.** No `process.exit`, no signal handlers, no stdout writing, no `console.log` in `packages/core/src` (only `logger.ts`'s default sink). Hosts install their own shutdown: the CLI in `main.ts`, the web app via `apps/web/src/instrumentation.ts` → `server/shutdown.ts`.
4. **Shut down everything you start.** After any run, check
   `ps -eo pid,etime,command | grep -E "dist/main|next-server|speech-server|ffmpeg|/usr/bin/say" | grep -v grep`
   and clean up your own PIDs. A leftover `ffmpeg` holds the FaceTime camera and makes the next run hang silently; a leftover `/usr/bin/say` keeps talking out loud. **Never `killall say` / `killall espeak-ng` / `pkill`** — that silences other apps, including VoiceOver. Kill by PID and let `packages/core/src/audio/speech.ts` own its children.

## AI Agent Workflow (The "task-plans" system)

Plans, task breakdowns, investigation notes, and progress logs are not chat output. They are Markdown artifacts under `task-plans/[status]/[category]/`. The statuses are `todo`/`doing`/`review`/`done`. This project's categories are `features`, `fixes`, and `analysis`.

- **The skill owns the process — read it before you act on it**: Before planning a non-trivial task, creating, moving, or completing an artifact, or resuming earlier work, read [`task-plans`](.agents/skills/task-plans/SKILL.md) in full. Its Procedure 0 decides whether the task needs an artifact. Do not work from memory and do not skim: if you have not opened the file this session, you do not know the rules. It is installed by `npx skills` and shared across repos — never edit it in place; project-specific rules belong in this file.
- **The board is state, not a source of work**: The `task-plans` script lists the cards in every column. Use it to check whether a task is already open, never to pick work on your own. Take a card only when the user names it, tells you to take the next task, or tells you to work or review the board on your own. If the task continues earlier work and no artifact was attached, named, or already identified in this conversation, show the user the `doing` list and ask which one — do not guess, and do not create a duplicate.
- **Park stray findings in `notes.md`**: Notice a bug, idea, reusable pattern, or architectural insight while doing unrelated work? Append one line to `task-plans/todo/notes.md` with `node .agents/skills/task-plans/scripts/plans.mjs notes add "<text>"` and continue the current task. Do not investigate it, and do not open an artifact for it; a note becomes a card only when the user decides (`plans.mjs notes promote N <category>`). The `## Ordered next work` block at the top of that file is the ordered list, each item tagged `[critical]`, `[high]`, `[medium]` or `[low]`.
- **Hand over for review, don't close**: When an artifact's plan, validation and `Outcome` are complete, move it to `review/` with `plans.mjs move CARD review --by "<name>"` and report it as ready. Only acceptance moves it to `done/` (Procedure 5), and the author never accepts their own card. Do not wait for a commit; Git approval is a separate rule.

## Reasoning & Pushback

- **Serve the intent, not the wording**: Before you act, work out what the user wants to achieve and which problem they want solved. Act on that understanding, not only on the literal words. If the literal request would not solve the problem, or you see a better way to solve it, say so before you act and recommend the alternative. Never replace the request with your own solution without saying so; the user decides. If you cannot tell what the user wants to achieve, ask.
- **Fact-based, not agreeable**: If a request relies on a flawed assumption or conflicts with project conventions/architecture, challenge it directly. Do not execute a bad plan just to be helpful.
- **Critical plan evaluation**: Plans, architecture docs, and prior agent artifacts are inputs, not gospel. Verify claims against actual code and data before executing. When you spot gaps, conflicts, or suboptimal choices — flag them before executing and propose an alternative. Do not over-flag cosmetic or subjective concerns — focus on issues that would cause bugs, data inconsistencies, or architectural drift.
- **No silent omissions**: If an edge case, requirement, or code block is being skipped, explicitly state what was omitted and why.

## Writing Style

Applies to everything you write — chat replies, docs, code comments, commit messages, and `task-plans/` artifacts.

- **Plain English**: Write for non-native readers. One idea per sentence. Prefer the common word (`use` not `utilize`, `about` not `regarding`, `start` not `commence`). No idioms or metaphors. Keep technical and domain terms exact — never simplify `idempotent`, `nonce` or `RSC` into an approximation.
- **Direct sentences**: Subject → verb → object, active voice. Avoid passive constructions and long clauses stacked before the subject.
- **No abbreviations**: Write the full words: `Priority 1`, not `P1`; `Requirement 3`, not `R3`; `for example`, not `e.g.`. A reader with no earlier context must understand every word without a legend. The exceptions are a term better known by its short form (`API`, `URL`, `PR`) and a name that code or a tool defines.
- **Zero filler**: Skip formalities like pleasantries and apologies. Focus on actionable steps and code.
- **Minimum context for agents**: An agent pays for every line it reads, every time it reads it: this file, a skill, a prompt, a plan, an instruction file. Write only what changes what the agent does. Say each thing once, in the one place that needs it, and link to it from anywhere else. Keep a reason only when it changes how the agent applies the rule.
- **Copyable text as code blocks**: When asked to provide a piece of text for direct use (a template, message, example, form field value, very concise prompt, etc.) rather than to answer a question, wrap it in a fenced Markdown code block.
- **Durable output lives in a file**: A plan, review, audit, analysis, comparison, root-cause finding, or anything else meant to persist goes into a file: the artifact it assesses, or a new one under `task-plans/[status]/analysis/`. Check each reply before you send it: a heading, a table, a list of findings, or more than about 10 lines belongs in a file. Reply with the link, at most five lines of summary, and any question you need answered. No finding may exist only in the conversation.

## Commands

Quality gates. Run all of these from the repo root before completing any task, and fix every failure.

```sh
pnpm typecheck          # tsc --noEmit (strict + noUncheckedIndexedAccess) + next
pnpm build              # core/cli/history/settings/remote -> dist/, next build
pnpm test               # vitest across the packages and apps
pnpm lint               # eslint (flat config); pnpm lint:fix to auto-fix
pnpm format             # prettier --write; pnpm format:check to verify
pnpm lint:md            # markdownlint-cli2 over all Markdown
actionlint              # GitHub Actions workflow validation
pnpm run once -- --demo --plain --mute   # end-to-end smoke: one frame -> one sentence, exit 0
node .agents/skills/task-plans/scripts/plans.mjs check   # task-plans artifacts follow the template; no path names an artifact's old folder
```

The board is not a gate and an agent never runs it: `pnpm board` serves the same folders as a local web page for a person.

A command that fails is reported with its exact output — not deleted from the docs, and not worked around by editing unrelated code.

> **`actionlint`** is not a project dependency, matching CI: the `Standards` workflow fetches it from the upstream versioned release. Locally: `brew install actionlint` or `go install github.com/rhysd/actionlint/cmd/actionlint@latest`, then run it bare from the repo root so it discovers `.github/workflows/` itself.

Environment loading follows the org `dotenv-cli` standard: the host scripts load a single root `.env.local` (shell env wins; missing file is fine). Root `.env.example` documents every variable.

Environment self-check (ffmpeg + Ollama + vision model + devices + TTS):

```sh
pnpm check         # or: node packages/cli/dist/main.js --doctor
```

> **Automation context:** CI runs the quality matrix (`build`, `typecheck`, `lint`, `format:check`, `lint:md`, `test`) and the shared standards check on every push to `main` and every pull request. `site.yml` publishes `apps/site` on its own, so the landing page cannot redden the engine's CI.

Scoped work: `pnpm --filter privaticai test`, `pnpm --filter @web3web4/privatic-core typecheck`, `pnpm --filter @web3web4/privatic-web build`, `pnpm --filter @web3web4/privatic-setup-agent eval` (the setup agent's local-model test, needs Ollama).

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

## Gotchas That Cost Hours

The rest are in [`agents-instructions/gotchas-reference.md`](agents-instructions/gotchas-reference.md).

- `next start` serves `.next`, and the server binds `packages/core/dist` at startup. After editing `apps/web/src` **or** `packages/core`, run `pnpm build` and restart the web host, or you are testing the old bundle. A stale server looks like a feature that does nothing: compare `stat -f %Sm apps/web/.next/BUILD_ID` with the `next-server` start time.
- `pnpm start` at the repo root starts the **CLI**, not the web app — it takes the camera and the terminal. The web host is `pnpm --filter @web3web4/privatic-web build && pnpm --filter @web3web4/privatic-web start`; `pnpm web` is its dev server.
