---
created: 2026-12-07 23:18
created_by: '[AI: Copilot SDK]'
issue:
pr:
edits:
  - date: 2026-12-07 23:57
    author: '[AI: Copilot SDK]'
---

## Context

`pnpm web` shows two things at once: the terminal prints a wall of Edge-Runtime
warnings, and the page reloads itself several times a second. This artifact is
the investigation and the fix. It records the root cause of each symptom, the
evidence, the fixes in the order they were tried, and the exact numbers that
prove a fix worked.

The two symptoms have two causes. The warnings come from our code. The flicker
comes from the Next 16.4.6 dev server, and the warnings are what keep it spinning.

## Plan

Each fix is a separate step so its effect can be measured on its own. Fix A was
expected to stop the flicker too, so it was checked before Fix C.

- [x] **Fix A — keep the engine out of the Edge instrumentation graph.**
      `apps/web/src/instrumentation.ts` already returns early for non-Node
      runtimes, but the `import { installShutdown } from './server/shutdown'` at
      the module top is static, so the Edge compile still contains
      `server/shutdown.ts` → `server/session.ts` → `server/health.ts` →
      `packages/core`. Make `register()` `async` and load the shutdown module
      with `await import('./server/shutdown')` after the guard, so no Edge graph
      reaches the engine. Signal handling stays in the web host (Non-negotiable 3).
- [x] **Fix B — add `@web3web4/privatic-history` to `serverExternalPackages`** in
      `apps/web/next.config.ts`. `packages/history` loads `node:sqlite` at
      runtime, so bundling it is wrong.
- [x] **Fix C (not needed) — only if the flicker survives A and B: deal with the dev-server
      restart loop.** Reproduce it outside our app first (the same command on the
      stock `create-next-app` scaffold). If the scaffold loops too, the defect is
      upstream: upgrade Next 16.4.6 → 16.5.1 in an isolated branch, and file the
      reproduction with Next. Do not change app code to work around a
      dev-server bug.
- [x] **Compare with webpack dev (skipped)** (`next dev --webpack`) to confirm the loop is
      Turbopack-specific. Diagnostic only; do not switch the project.
- [x] **Check the production path** — `pnpm --filter @web3web4/privatic-web build`
      then `start` — and put the result in `docs/VERIFICATION.md`: warnings and
      flicker are dev-only, so the shipped app must be shown to be clean.
- [x] **Housekeeping** — stop Next writing `apps/web/AGENTS.md`
      (`agentRules: false`, or gitignore the generated file), and delete the
      1.3 GB `apps/web/.next/dev/logs/next-development.log`.
- [x] **Measure after each step** with the two counters in the Rationale
      ("How to measure"). Target: 0 compiles while idle, 0 Edge warnings.

## Rationale

_If needed — for reviewers_

### Symptom 1 — the terminal warnings

Next 16 compiles `src/instrumentation.ts` twice, once for Node and once for
Edge. The Edge copy drags the whole engine in through a static import chain, and
every `node:*` import and every `process.*` use inside it is then reported as
unsupported:

```text
Edge Instrumentation: ./packages/core/dist/tools/health.js
  → ./apps/web/src/server/health.ts
  → ./apps/web/src/server/session.ts
  → ./apps/web/src/server/shutdown.ts
  → ./apps/web/src/instrumentation.ts
```

21 files are flagged: `server/shutdown.ts` (`process.on` line 26, `process.exit`
lines 29 and 35), and from core `audio/speech.js`, `tools/health.js`,
`sources/ffmpeg.js`, `sources/ffmpegStreamSource.js`, `sources/fileSource.js`,
`sources/demoSource.js`, `events.js`, plus `packages/history/dist/recorder.js`.

Two things to know before reading it as a crash:

- The line `Ecmascript file had an error` is the trailing text of every warning
  block. It is not a build failure — every page serves 200 and the HUD works.
- `@web3web4/privatic-history` is missing from `serverExternalPackages`, which
  is why its `node:sqlite` import is bundled and flagged at all.

A guarded lazy `import()` in `register()` is already the Next-documented shape
for instrumentation, and it is the reason Fix A is first: the Edge compile is the
only thing in this repo that recompiles when nothing has changed.

### Symptom 2 — the flicker

The dev server re-compiles and announces a new build about 8 times a second even
with no file changes. Every connected browser tab does a full document reload
for each one. That is the flicker.

The message each tab receives (sniffed on the real dev socket
`/_next/hmr?id=…`, 50 s capture, 509 updates):

```json
{
  "type": "turbopack-message",
  "data": {
    "error": null,
    "tasks": 0,
    "files": 0,
    "resource": { "path": "static/chunks/apps_web_1anvha4rlo79g._.js" },
    "type": "restart",
    "issues": [],
    "diagnostics": [],
    "hmrVersion": 13536
  }
}
```

`type: "restart"` for the app's own entry chunk means "throw the page away".
On the server, `next/dist/server/dev/hot-reloader-turbopack.js` handles it with
`needsReEvaluation = true; await recover();`, which re-evaluates the module graph
and produces the next update — a self-sustaining loop. On the client,
`extractModulesFromTurbopackMessage` in
`next/dist/client/dev/hot-reloader/turbopack-hot-reloader-common.js` only
recognises `type: "partial"` chunk updates, so a `restart` update can never be
applied in place.

The loop is server-side, not browser-side: it kept running at the same rate with
my probe tab closed and with no file writes at all. The app cannot cause it
either — `apps/web/src/components/use-hud.ts` holds the only `EventSource`
(`/api/events`, line 108), and there is no `location.reload`, `location.href` or
`history.go` anywhere in `apps/web/src`.

### Hypotheses ruled out

Each was tested and rejected:

- **File churn / a second writer.** A `find -newermt '-7 seconds'` watch over 21 s
  across `apps/web/src`, `packages/core/src` and `packages/history/src` found no
  writes while the loop ran at full speed. `packages/cli/src/config.ts` and
  `packages/core/test/health.test.ts` were both stable by mtime and md5.
- **The `AGENTS.md` generator.** `✓ Generated AGENTS.md` appears exactly once in
  the dev log, at startup.
- **History DB writes.** `~/.privatic/history.db` is not touched by the loop.
- **Missing middleware.** There is no middleware file in the app.
- **Page requests.** Three plain `curl /` calls produced no new compiles.
- **Browser code.** See above — the loop survives with no tab of ours attached.

### How to measure

Both numbers come from the dev log and count exactly what the user sees:

```sh
L=apps/web/.next/dev/logs/next-development.log
before=$(grep -c 'Compiled in' "$L"); sleep 15; after=$(grep -c 'Compiled in' "$L")
echo $((after - before))   # idle compiles per 15 s
```

`grep -c 'Download the React DevTools' "$L"` counts full document loads — one
line per reload.

Current state on this machine, measured 2026-12-07 23:05–23:20:

| Metric                                         | Value                                                          |
| ---------------------------------------------- | -------------------------------------------------------------- |
| Idle compiles per 15 s                         | 127                                                            |
| HMR messages in 50 s                           | 1019 `isrManifest`, 510 `built`, 509 `building`, 509 `restart` |
| `[Fast Refresh] rebuilding` in one tab in 78 s | 425                                                            |
| `[HMR] connected` (document loads) in the same | 1422                                                           |
| Dev log size                                   | 1.3 GB                                                         |
| Edge warnings per compile cycle                | 21                                                             |

Pass criterion for the fixes: 0 idle compiles per 15 s and 0 Edge warnings.

### Why the warnings and the flicker are one story

Each cycle prints the 21 warnings again, which is how the log reached 1.3 GB —
the log is a symptom, not a cause. The Edge instrumentation compile is the only
dynamic entry in the graph that changes on its own, so removing it is the first
thing to try against the loop as well. The link between the Edge graph and
`type: "restart"` is inferred, not proven: if the loop continues after Fixes A
and B, treat it as an upstream Turbopack defect and go to Fix C.

### Assumptions to verify

- Whether the loop reproduces on a clean checkout. Everything measured here was
  on a working tree with uncommitted changes and an editor attached.
- Whether `next dev --webpack` is clean. That single comparison separates "our
  config" from "Turbopack's bug".
- Next 16.5.1 exists upstream (the dev server reports
  `"staleness":"stale-minor","expected":"16.5.1","installed":"16.4.6"`). An
  upgrade may or may not fix the loop — it is a test, not an assertion.

---

## Outcome

Both symptoms are gone. After a clean `.next`, `pnpm web` prints no warnings,
compiles 0 times in 15 idle seconds, and three open tabs produced 5 document
loads in 30 s (the pages themselves, no reload loop). Before: 21 warnings per
cycle, 127 compiles per 15 s, 1.3 GB dev log.

What changed:

- `apps/web/src/instrumentation.ts` — `register()` is `async` and loads
  `./server/shutdown` with `await import()` after the runtime guard (Fix A).
- `apps/web/next.config.ts` — `@web3web4/privatic-history` added to
  `serverExternalPackages` (Fix B); `agentRules: false` stops Next writing
  `apps/web/AGENTS.md`. The generated file was deleted.
- Live docs: `AGENTS.md` (the "expected warnings" trap became the dynamic-import
  rule), `agents-instructions/gotchas-reference.md`, `docs/REQUIREMENTS.md`
  (known-gap bullet removed), `docs/VERIFICATION.md` (section 1 states the clean
  build and the dev measurement recipe).

Checks: `pnpm typecheck` 6/6, `pnpm lint`, web tests 219 passed, production
`build` prints no warnings, `start` serves `/` 200 and `/api/state`, and
`SIGTERM` to `next-server` prints `[web] SIGTERM received, releasing the camera…`
with no `next-server` / `ffmpeg` left (the hook still installs from the dynamic
import).

### Notes

- **Fix A alone is enough.** With Fix B temporarily reverted the result was the
  same: 0 idle compiles, 0 warnings. So the Edge instrumentation graph was the
  trigger for the Turbopack `restart` loop, which confirms the inference in the
  Rationale. Fix B is kept as correct configuration (`packages/history` loads
  `node:sqlite` at runtime), but no measured effect depends on it.
- **Fix C and the webpack comparison were skipped**: the loop is gone, so there
  is no upstream defect left to reproduce in our app. The underlying Next
  behaviour (a `restart` update the client cannot apply, re-triggered by the
  server) is still an upstream weakness; a minimal reproduction could be filed
  with Next if anyone wants to, but nothing here depends on it.
- `pnpm format:check` fails on the user's uncommitted
  `apps/web/src/components/settings-form.tsx`; that is unrelated to this work and
  was left alone.
