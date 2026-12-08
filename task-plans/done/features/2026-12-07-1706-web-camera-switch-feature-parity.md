---
created: 2026-12-07 17:06
created_by: Copilot (Claude)
edits:
  - date: 2026-12-07 21:23
    author: Copilot (Claude)
---

## Context

The web HUD is a demo of the engine, not a way to use it. It always shows synthetic
`--demo` frames: the source is fixed by `PRIVATIC_SOURCE` before the server starts, and
the only live controls are mode, language, question, run and mute. Everything else the
CLI can do — pick the real camera, choose the camera index, change the analysis
interval, choose the model, point at another Ollama, tune the hazard pass, clear the
record — has no place on the site.

Two asks follow from that: the page must be able to switch from demo frames to real
camera pictures while running, and every capability of the system should be tryable in
the browser.

## Plan

- [x] **Wire contract** (`apps/web/src/shared/protocol.ts`)
  - [x] `ClientCommand` gains `source` (kind + optional device), `interval`, `model`,
        `ollama` (URL), `hazardEvery`, `dedup`, `record` (on/off), `clearRecord`.
  - [x] `StatsDto` gains a `live` block: the values that are now runtime state
        (source kind/id, device, interval, model, ollama URL, hazard cadence, dedup,
        recording) plus a per-option message (`cameraError`, `recordError`, `ollamaError`).
  - [x] `DevicesDto` for the camera list.
- [x] **HTTP layer** (`apps/web/src/server/http.ts`)
  - [x] Zod schema + actionable error string + `validateCommand` case + `applyCommand`
        case per new command.
  - [x] `GET /api/devices` → `{ devices, error? }`; degrades to a message when ffmpeg or
        the camera is unavailable.
  - [x] `GET /api/record` → the record summary the CLI prints, for the Record page.
- [x] **Session** (`apps/web/src/server/session.ts`)
  - [x] Live config fields beside the frozen `settings` snapshot; `settings` keeps
        meaning "how the server started".
  - [x] Extract engine event wiring into one private helper so a rebuild cannot
        duplicate listeners.
  - [x] `setSource(kind, device)`: stop old engine → stop old source (frees the camera)
        → build the new one → re-attach → wait for the first frame. On failure, fall
        back to the demo source and push a `warn` log, so the page never goes dark.
  - [x] Carry the analysis counters and the running flag across a rebuild.
  - [x] `setIntervalSec`, `setModel`/`setOllamaUrl`, `setHazardEvery`, `setDedup`,
        `setRecording`, `clearRecord`.
- [x] **Core** (`packages/core/src/pipeline/engine.ts`)
  - [x] `Engine.setAnalyzeIntervalSec()` so an interval change is a re-arm, not a
        rebuild.
- [x] **UI**
  - [x] Shared nav; pages stay three: `/` (HUD), `/camera` (source + device picker),
        `/record` (the record: list, detail, path, summary, clear).
  - [x] Controls on the HUD for interval, model, hazard cadence, dedup.
  - [x] Fix the two places that read `state.settings.*` for a now-live value
        (tagline model, `StatsStrip` interval) — they must read live values.
  - [x] Reword the stale health note that says the camera is a startup-only choice.
- [x] **Boundary validation** — every new command body validated with Zod; no casts.
- [x] **Type safety** — no `any`, no `as`.
- [x] **Failure handling** — a bad camera/path/URL returns an actionable message and
      keeps the previous configuration running; a failed switch never leaves the
      session engine-less.
- [x] **Interface quality** — each control disables while its request is in flight and
      shows the server's message on failure.
- [x] **Code organization** — domain logic stays in core; the web host owns process
      and transport only.
- [x] **Comment hygiene** — only non-obvious WHY.
- [x] **Testing** — session (switch keeps running, demo failover, counters carried,
      interval re-arm, record clear) and HTTP (validation of every new command);
      the `http.test.ts` session mock gains the new methods.
- [x] **Docs in the same change** — README web section, `docs/ARCHITECTURE.md`,
      `docs/DESIGN-DECISIONS.md` (D33), `docs/VERIFICATION.md`, `AGENTS.md`.
- [x] **Gates** — typecheck, build, full test run, lint, format, markdownlint,
      `pnpm run once -- --demo --plain --mute`, plus a browser check on a spare port.

## Rationale

**The camera is captured on the server, not in the browser.** `getUserMedia` needs a
secure context, so on `http://<lan-ip>:3000` — the normal way to open this page from a
phone — the browser refuses the camera, and `next start` has no TLS flags. Server-side
capture through the same `ffmpeg` path the CLI uses needs no permission prompt, no
certificate, and matches the project rule that every shipped source is something the
machine can reach directly.

**A source or model change rebuilds the engine; an interval change does not.**
`Engine`'s `source`, `vision` and `opts` are `private readonly`, so swapping them means
a new `Engine`. `analyzeIntervalSec` is only read in `start()`, so a new setter re-arms
the timer without losing counters, mode, language or the record.

**A failed switch falls back to the demo source.** The page's job is to show something;
a camera that is busy, missing, or blocked by TCC should cost the user a warning line,
not the whole HUD. The error is also returned to the caller so the control can show it.

**The record stays one file.** The site writes through the existing forwarder and the
same `~/.privatic/history.db` the CLI uses; only the `PRIVATIC_RECORD` gate moves from
"startup only" to "runtime".

Assumptions (the user was unavailable to answer the scope questions): "real camera
pictures" means the server's camera; a failed camera switch degrades to the demo
source; three pages with a nav is the right layout; browser camera upload is out of
scope.

---

## Outcome

The web host is now a place to use the system, not only to watch a demo. The page
started on `PRIVATIC_SOURCE` and five live controls; it now runs the whole capability
list of the CLI from the browser, and the camera is one of the things it can change
while running.

- **Server-side camera switch.** `setSource()` opens the new source first and waits for
  one real frame before stopping the old one, so a busy or missing camera cannot leave
  the page dark. `GET /api/sources` returns the cameras `ffmpeg` can see and the models
  Ollama has, each with an error string alongside the list rather than instead of it.
  A bad `avfoundation` index keeps the current source running; a missing `file` folder
  answers `500` with a readable message and the run stays on demo.
- **Eight new runtime commands** — `source`, `interval`, `model`, `ollama`, `hazard`,
  `dedup`, `record`, `clearRecord` — all Zod-validated (`400` + an actionable string),
  all reachable from `/settings`. `engine.setAnalyzeIntervalSec()` re-arms the timer
  instead of rebuilding, so an interval change keeps counters, mode and record.
- **Three pages and a nav**: `/` (HUD), `/settings`, `/history`. Live values travel on
  `stats.runtime` (`RuntimeDto`), so the tagline and the stats strip show the current
  model and interval, not the startup ones. `settings` keeps meaning "how the server
  started".
- **Three production bugs found by driving the real pages in a browser**, none of them
  visible from unit tests alone:
  1. `openRecord()` memoised the "recording is off" `null`, so turning recording on
     mid-run never opened the file.
  2. `updateVision()` did not clear the `visionBroken` park. A model that cannot see
     images parks the engine, and switching to a capable model left the run silent
     forever — frames were still pulled, so it only looked alive. `Engine` now has a
     private `resetVisionFailures()` called from `updateVision()`.
  3. Every non-spoken record row showed `01:00:00`. `spoken_at` is `0` for
     `deduped`/`no-result`/`empty`/`error` rows, and the label rendered the epoch in the
     local zone. Fixed at the label layer: `entryTime()` = `spokenAt || capturedAt`,
     `spokenTime()` prints "Not spoken". Display rules now live in
     `apps/web/src/components/labels.ts`, which keeps them testable without a DOM.
- **Stale "set the env var and restart" wording removed.** The HUD record panel and the
  `404` body of `GET /api/history` both told the user to restart with
  `PRIVATIC_RECORD=1`; they now point at Settings, since recording is a live switch.
- **Docs moved in the same change**: README web section (new "The pages" subsection),
  `docs/ARCHITECTURE.md` (module map, endpoints, 14-variant `ClientCommand`,
  `stats.runtime` rule, §5 live-config paragraph), `.env.example`, D34 plus an extension
  of D32 in `docs/DESIGN-DECISIONS.md`, requirement X3 and acceptance rows A11/A12 in
  `docs/REQUIREMENTS.md`, a new deltas section in `docs/VERIFICATION.md`, `AGENTS.md`,
  `agents-instructions/architecture-reference.md`.
- **Gates**: format:check clean, markdownlint 31 files / 0 issues, eslint clean,
  typecheck 6/6, build 4/4, **533 tests** (core 248 · cli 65 · history 22 · web 198),
  `pnpm run once -- --demo --plain --mute` exit 0. Live: camera switch driven through
  the Settings UI produced real captions from the FaceTime camera, the park→switch→
  recover cycle was reproduced over curl, and all three pages rendered with 0 console
  errors.

### Notes

- **The plan named endpoints that the implementation renamed.** The camera/model list is
  `GET /api/sources` (not `/api/devices` + `/api/record`), the record summary rides on
  the existing `/api/history`, and `StatsDto`'s live block is `runtime` (not `live`).
  Per-option error strings collapsed into `devicesError`/`modelsError` because only the
  two lists can fail independently. The settings page is `/settings`, not `/camera`,
  since it holds every live setting rather than only the source.
- **Only two variables stay startup-only**: `PRIVATIC_HISTORY_DB` and
  `PRIVATIC_HISTORY_LIMIT`. Everything else, including `PRIVATIC_SOURCE`, can be changed
  live; the environment sets the starting point.
- **`clearRecord` deliberately clears the rows, not the file**, and is disabled on the
  page while recording is off, since there is nothing to clear.
- **A per-option `warn` log line** accompanies a failed switch; the page shows the
  server's message in the control that failed and disables it while the request is in
  flight.
- **The model list cannot tell a vision model from a text-only one** — `gemma3:1b` is
  listed next to `qwen3-vl:2b-instruct` and only reveals itself by parking the engine.
  `/api/show`'s projector field is the signal; parked in `task-plans/todo/scratch.md`.
- No line was added to `task-plans/todo/backlog.md`: that file indexes artifacts sitting
  in `todo/`, and this one moved straight to `doing/`.

## Follow-ups

- Mark a model as vision-capable (or not) in the Settings list using `/api/show`.
- `getUserMedia` upload stays out of scope: on `http://<lan-ip>:3000` the browser
  refuses the camera, so it would need TLS before it is even possible.
