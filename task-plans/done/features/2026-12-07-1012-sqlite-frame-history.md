---
created: 2026-12-07 10:12
created_by: Copilot (Claude)
edits:
  - date: 2026-12-07 15:10
    author: Copilot (Claude)
---

## Context

To improve the narration, we need to see what the system actually saw and said earlier. Today the web HUD shows only the current frame (in memory), and `--save-frames` writes loose JPEGs with no text at all. Nothing records the prompt that was sent, so a bad answer cannot be traced back to its input.

This feature persists every analysed frame — image, the exact input in effect, and the output — in a local SQLite file, and lets both hosts browse it: the web HUD shows the last picture plus a collapsible recent list and a full `/history` page, the CLI prints each record and can list stored ones.

## Plan

- [x] **New workspace package `packages/history`** — `@web3web4/privatic-history`, zero runtime dependencies, `node:sqlite` `DatabaseSync`. `package.json`, `tsconfig.json`, `tsconfig.typecheck.json`, `vitest.config.ts` follow `packages/core`. `@web3web4/privatic-core` is a **dev**Dependency (types only), so nothing in `packages/history` imports an implementation from core.
- [x] **Core emits one `AnalysisRecord` per analysis** (`types.ts`, `pipeline/engine.ts`, `index.ts`) — `outcome` (`description` | `no-result` | `empty` | `deduped` | `error`), the verbatim `system` + `prompt` handed to `vision.describe()`, `mode`, `question`, `model`, `language`, `source` (`frame.source`, e.g. `demo/doorway`), `frameSeq`, `capturedAt`, `latencyMs`, `text` / `error`, `spokenAt` for the spoken case, and the frame bytes. New `analysis` event on `EngineEvents`, emitted on every `analyze()` exit path, including the `announceSilent = false` hazard pass and the vision-unsupported error. `description` / `silent` / `error` / `vision-unsupported` semantics, dedup and backoff stay exactly as they are, and `describeNow()` still emits no `mode` event.
- [x] **Recorder** (`packages/history/src/recorder.ts`) — `openHistory()` guards `node:sqlite` behind a dynamic import so a Node without it returns `null` with a reason instead of crashing; single `records` table with WAL; `record()` writes and trims to the newest `maxRows` in one transaction; the display WebP is produced by a host-injected `encodeDisplay` so the package stays image-library-free; `list()`, `get()`, `count()`, `clear()`, `close()`; every failure surfaces to the caller.
- [x] **CLI** (`config.ts`, `main.ts`, `ui/hud.ts`) — `--record`, `--history-db <path>`, `--history-limit <n>`, `--history-list [n]` (print and exit, following the `--language list` discovery pattern), `--history-clear`, plus `PRIVATIC_RECORD` / `PRIVATIC_HISTORY_DB` / `PRIVATIC_HISTORY_LIMIT` in `envSchema`; all flags added to `FLAGS` **and** `HELP_SECTIONS` so `helpText()` stays the source of truth. The banner prints the DB path and says plainly that camera images are being stored; `shutdown()` closes the handle. The HUD gains one line per record, which also covers the `deduped` and `error` cases the transcript skips today.
- [x] **Web API** (`shared/protocol.ts`, `server/settings.ts`, `server/session.ts`, new `app/api/history/route.ts` + `app/api/history/[id]/route.ts`, `server/shutdown.ts`) — three env keys validated by the existing Zod `envSchema`; `HistoryEntryDto` (metadata only) + a `history` server event; `StatsDto.stored`; routes reuse `json()` / `badRequest()` / `serverError()`, validate query input with Zod, return 404 for unknown ids and serve the stored image bytes; the store closes with the session.
- [x] **Web UI** (`components/hud.tsx`, new `components/history-panel.tsx`, `components/use-hud.ts`, new `app/history/`) — the last-picture panel stays and links to `/history`; a collapsible recent panel shows the latest records with thumbnail, time, mode, outcome and text; `/history` is the inspection list — image, output text and the full input (system prompt, user prompt, mode, question, model, source, language, timings) per row, filterable by mode and outcome, paged with `before`. Server HTML stays layout-only, data is fetched client-side.
- [x] **Privacy** — the file holds camera images at a path outside the repo; deleting it is the documented opt-out, recording is off unless explicitly enabled, and the size at 2000 rows is stated in the docs.

Quality bar for this task:

- [x] **Boundary validation** — CLI flag values and every web route's query/path input are validated (Zod in `settings.ts` and the new routes) before the store is touched; bad input yields an actionable message, never a stack trace.
- [x] **Type safety** — `AnalysisRecord` is declared once in `packages/core/src/types.ts` and exported through `/types`; no host redeclares it. `node:sqlite` rows are narrowed, not asserted.
- [x] **Failure handling** — an unavailable `node:sqlite`, an unwritable path, or a failed write reports the reason to the host and the run continues without recording; a failed write never leaves a half-written row.
- [x] **Interface quality** — recording says where it stores; the HUD degrades to an empty-state message when nothing is stored; `/history` shows loading, empty and error states; the CLI list command works with an absent DB.
- [x] **Code organization** — SQL lives only in `packages/history`; core stays free of process and storage concerns and keeps exactly 1 runtime dependency; hosts never hardcode the DB path (default + override).
- [x] **Comment hygiene** — only non-obvious WHY comments; no "used by" hints, no removed-feature markers.
- [x] **Testing** — core: one record per outcome, verbatim prompt equals `systemPrompt()` + `resolvePrompt()`, `describeNow` unaffected. history: round-trip, trim, query, clear, unavailable-backend path (explicitly skipped when `node:sqlite` is missing, never quietly passed). cli: flags, env, `helpText()`. web: settings defaults, route validation, image 200/404, `stored` in stats.

## Rationale

- **Why a new package.** The recorder is used by two hosts. Putting it in core would either add a second runtime dependency to core or push SQL behind a core subpath that core itself cannot use; duplicating it per host invites drift. `packages/history` is matched by the existing `pnpm-workspace.yaml` `packages/*` glob and by the root `clean` script, so no tooling change is needed. Both hosts gain a `workspace:*` dependency — stated explicitly, as `AGENTS.md` requires. Core's count stays at 1 and core never imports it.
- **Why `node:sqlite`.** `better-sqlite3` needs a native build in a host and drags a dependency into the tree; `node:sqlite`'s `DatabaseSync` is built in and typed by the installed `@types/node`. It is unflagged from Node 22.5, while `engines.node` stays `>=20.9.0` and CI pins Node 22 — so the import is guarded and recording degrades with a clear message rather than raising the floor.
- **Why the prompt text is stored verbatim.** The point of the feature is to explain a bad answer. Reconstructing the prompt from `mode` + `language` only works if the prompt table never changes, and improving the prompts is exactly what will change them. This forced the small core change: `analyze()` builds the prompt strings inline today and keeps nothing.
- **Why language is on the record.** `systemPrompt()` and `resolvePrompt()` are language-dependent as of the spoken-language feature, so a stored prompt is meaningless without the language it was rendered in.
- **Why one event instead of extending `description`.** Silence and errors are the interesting cases for inspection, and they emit `silent` / `error` / nothing at all today. One `analysis` event per `analyze()` exit gives the recorder a single complete seam and leaves the speech-facing events untouched, which keeps `apps/web/test/session.test.ts` (notably "`describeNow()` must not emit `mode`") valid.
- **Known consequence to document.** `tick()` can analyse one frame twice: the hazard pass runs with `announceSilent = false` and emits no `silent` event. It still produces a record, so with `--hazard-every` set rows arrive about twice as fast and two records share one `frameSeq`.
- **Assumptions to verify during implementation.** That one `analysis` event is enough for the web UI without a second store query per event; that reusing the thumbnail WebP from `makeThumbnailSink()` avoids a second `sharp` encode per frame.

---

## Outcome

Every analysed frame is now recorded, and both hosts can read the record back.

- **`packages/history`** (`@web3web4/privatic-history`, 465 lines, **0** runtime dependencies) owns the SQLite file: `openHistory()` loads `node:sqlite` through a guarded dynamic import and returns `{ failure: { reason } }` instead of throwing, `record()` queues writes and trims to the newest `maxRows`, `list()` / `get()` / `image()` / `count()` / `clear()` read it back, `close()` is synchronous and idempotent. Default path `~/.privatic/history.db`, default cap 2000 rows.
- **Core emits the truth**: one `analysis` event per `analyze()` exit path carries an `AnalysisRecord` — `outcome` (`description` | `no-result` | `empty` | `deduped` | `error`), the **verbatim** `systemPrompt` + `prompt` handed to `vision.describe()` (so a translated prompt is stored translated), `mode`, `question`, `model`, `language`, `source`, `frameSeq`, `capturedAt` / `spokenAt`, `latencyMs`, `text` / `error`, and the frame bytes. `text` starts `null` and is filled when the call resolves, which is what makes the `deduped` and `error` passes inspectable.
- **CLI**: `--record`, `--history-db`, `--history-limit`, `--history-list [n]`, `--history-clear` (+ the three `PRIVATIC_*` env names), the DB path in the banner, one HUD line for the `deduped` case the transcript used to skip, and `History: …` warning lines that always exit 0.
- **Web**: `PRIVATIC_RECORD` / `PRIVATIC_HISTORY_DB` / `PRIVATIC_HISTORY_LIMIT`, `GET /api/history` (filter + `before` paging), `GET /api/history/:id` (full input), `GET /api/history/:id/image` (`image/webp` display copy, `image/jpeg` original fallback, `private, max-age=31536000, immutable`), `stats.stored` on every event, the HUD **Recorded** panel whose newest row is the last picture processed, and `/history` for the full list.
- Recording is **opt-in in both hosts** and completely inert when off: the routes answer 404 with the sentence naming `PRIVATIC_RECORD=1` and the path, `stats.stored` is `null`, the image route answers 204, `/history` still renders.
- Docs updated: README (user section, both env tables, layout tree, import rules), `docs/ARCHITECTURE.md` (flow, module map, protocol), `docs/DESIGN-DECISIONS.md` **D32**, `docs/REQUIREMENTS.md` (X2, A9/A10), `docs/VERIFICATION.md` ("Analysis-record pass deltas"), `AGENTS.md` + `agents-instructions/architecture-reference.md`.
- 491 tests green (core 227 · cli 65 · history 22 · web 177); typecheck 6 tasks, build 4 tasks, lint, format and markdownlint clean; verified end to end over HTTP and in the browser with 0 console errors, plus the CLI record / list / clear / cap / broken-path paths.

### Notes

Deviations from the plan, all deliberate:

- **No `history` SSE event.** The plan listed one. It was dropped: `stats.stored` already rides every event, so the client refetches the list when that number moves. One fewer event to keep in sync, and the "record changed" signal is the row count the user is shown anyway.
- **No `DELETE /api/history` route and no clear button in the web UI.** Deletion is `rm` on the file (documented as the opt-out) or `privatic --history-clear`. A destructive endpoint reachable from the browser was not worth it for an inspection tool.
- **The web store opens lazily and memoised.** `WebSession` opens the file on the first record/read rather than at construction, because the engine does not auto-start; an idle tab must not create an empty DB. `refreshStored()` is awaitable so tests can settle deterministically.
- **`useHistoryBrowser` takes destructured filters** (`{ mode, outcome }`) rather than positional args. `parseId` accepts only `/^[1-9]\d*$/` and rejects `' 2 '`, so a malformed path segment answers 400 before the store is touched.
- **`HistoryPageDto.entries`** exists so `/history` and the panel share one fetch shape; `AnalysisRecord.language` is the plain `SpokenLanguage` union, not a new type.
- **ADR numbering**: the record is **D32**. `docs/DESIGN-DECISIONS.md` already ran to D31, so an earlier draft's "D29" references were wrong and were removed.
- **`source` is `frame.source`** (e.g. `demo/doorway`), not the configured source name, so a record says which scene it came from.
- **Known, documented behaviour**: with `--hazard-every` set, the hazard pass analyses one frame twice with `announceSilent = false`, so two records share a `frameSeq` and rows arrive about twice as fast.
- The display copy is encoded by the host (`encodeDisplay`), with `DISPLAY_WIDTH = 960` / `DISPLAY_QUALITY = 70` in the CLI and its own values in `session.ts`; the original JPEG bytes are always kept untouched.

## Review pass

Fresh-eyes audit of every file the record touches, read against the code rather than this artifact.

Fixed:

- **The record could re-open after shutdown.** `WebSession.close()` cleared the
  memoised open, and `getSession()` returns the same cached object, so a
  `/api/history*` request that arrives between `close()` and
  `process.exit(0)` in `server/shutdown.ts` called `openHistory()` again and
  left a second handle nobody closes. `close()` now sets a terminal
  `recordClosed` flag that makes `openRecord()` return `null` for good.
- **`close()` did not wait for a queued row count.** `refreshStored()` runs
  outside the write chain, so a count started just before the shutdown could
  execute after `store.close()`, which throws. `close()` now awaits the
  forwarder flush (or the pending `storeRefresh` when recording is on but no
  engine was ever built), then the count, then closes the file.
- **Both UI components ignored `hasImage`.** `HistoryEntryDto.hasImage` is
  documented as "true when an image can be fetched", yet `HistoryImage` in
  `history-panel.tsx` and `history-browser.tsx` rendered `<img>` for every row,
  so an imageless row fetched a `204` and showed a broken frame. Each now
  renders a `no picture` placeholder in the same box. `apps/web/src/shared/protocol.ts` needed
  no change — the field was right, the components were not.
- **`makeThumbnailSink`'s doc comment** had drifted onto the `DISPLAY_WIDTH`
  constants above it during an earlier edit.

Regression test: `keeps the file closed after close` in `apps/web/test/session.test.ts` records into a
temp DB, closes the session twice, and asserts all three reads return `null`,
`stats().stored` is `null`, and a row written afterwards by a second handle is
still invisible. It is `skipIf`-guarded like its neighbours, since `node:sqlite`
is optional. Web is now 177 tests, total 491.

Left alone on purpose:

- `engine.on('analysis')` calls `refreshStored()` even when recording is off.
  The callback returns early; the cost is one resolved promise per analysis.
- `GET /api/history/:id/image` answers `204` where the sibling routes answer
  `404`. An image tag cannot read a body, and `204` keeps the "nothing to show"
  case indistinguishable from a fetch failure only in the way a browser already
  treats it. Documented in README.
- A record whose `image` is `null` cannot happen through the engine — `analyze()`
  always passes `frame.jpeg` — so the `hasImage` fix hardens the UI against a
  display-encode failure or another writer, not against a normal path.

Both deferred items are parked in `task-plans/todo/scratch.md`.
