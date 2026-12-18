# Scratch

Small things noticed while working in the repo; each is independent and can be
picked up separately.

- The `pnpm doctor` name collision is documented in `README.md` and `AGENTS.md`,
  so two places have to keep saying "use `run`". Renaming the root script (e.g.
  `check`) would delete the caveat instead of repeating it. `pnpm run doctor`
  verified working 2026-11-27.
- The availability evidence in `docs/archive/NAMING.md` is always a snapshot.
  It was re-run 2026-12-06, and `PrivaticAI.com` / `PrivaticEye.com` were
  ordered the same day; ownership itself is recorded in `docs/BRANDING.md` →
  Domains. Re-run the appendix before acting on any other name, and record new
  results there rather than in the live brand doc.
- `--min-speech-gap <ms>` flag. `minSpeechGapMs` (2500) is config/env only; one
  row in the `FLAGS` table in `packages/cli/src/config.ts` brings the help text
  and validation for free. Keep D8 semantics — the throttle runs before
  recording.
- `--help` note for hazard dedup. Hazard sentences are suppressed only on exact
  repeats (D6), and the mode's help text does not say so. A user who never hears
  the same warning twice needs to know that is intended, not broken.
- `--save-frames` is unbounded if left running: every analysed frame is written
  to `--save-frames <dir>` and nothing trims the directory. A cap (keep the
  newest N, or a size budget) is a small change in `directoryFrameSink`.
- Audio ducking: pause music while the app speaks. Nothing in
  `packages/core/src/audio/speech.ts` touches other apps' audio today; the
  per-OS mechanism would sit beside the `SpeechEngine` spawn table (macOS
  `osascript`, Linux `playerctl`, Windows PowerShell).
- Web `--once` equivalent. The web host always runs a loop; a "single
  description then stop" affordance would make it usable as a kiosk button.
  `WebSession.setRunning(false)` after the first `description` event is most of
  it.
- Multi-frame questions ("what changed since I entered the room?") — keep the
  previous frame + description and prompt with both. `OllamaVision` currently
  sends exactly one `images` element.
- Scene memory: summarise the last N descriptions into a room model. Nothing in
  core keeps a history of descriptions; `Deduper` only retains what it needs to
  decide repetition.
- Haptics for hazards (phone vibration) — pairs with the two-tier cue idea in
  `task-plans/todo/backlog.md` (P1). `navigator.vibrate()` on Android Chrome; iOS needs the native
  port.
- Multiple cameras in one web session. The `WebSession` singleton would become a
  map keyed by source (D21); production needs a session per user, not per
  process (D25).
- `DemoSource` re-renders a 640×480 raster and PNG-encodes it on the main thread
  every tick. Fine at one frame per few seconds; it would need a worker before the
  demo could serve as a fast test harness.
- `detectSpeechEngine()` runs blocking `spawnSync` probes inside the `Speech`
  constructor, so a hung TTS daemon delays CLI startup. The result is cached per
  process and `--mute` skips it, which is why it has stayed invisible.
- `Frame.jpeg` can contain PNG bytes (`types.ts`; the demo source produces them).
  The field name is a promise no source keeps. Renaming it touches every source for
  no behavioural gain — `docs/VERIFICATION.md` explains the behaviour instead.
- Translate the on-screen UI strings. Spoken-language selection (`task-plans/done/features/2026-12-06-1751-spoken-language-selection.md`) translates the model prompt, the answer and the voice, but not the HUD: mode labels and hints (`MODES[*].label`/`hint` in `packages/core/src/vision/prompts.ts`), button names and status lines in `apps/web/src/components/`, and the CLI HUD and help stay English. `apps/web/test/labels.test.ts` locks the current strings. The `SpeechLanguage.rtl` flag already added there is what an RTL-capable HUD needs.

- `docs/SPEECH-LANGUAGES.md` restates things the code owns: the model-support table
  mirrors `MODEL_CAPABILITIES` in `packages/core/src/audio/languages.ts`, and its
  "what you see" blocks quote real CLI and web messages. A test that reads the doc
  and asserts every code and message still exists would catch the drift; nothing
  does today.
- Task-plan `Rationale` sections drift from the code the same way docs do. Two
  paragraphs in the spoken-language artifact named APIs that were never written
  (`StatsDto.modeName`, `speakModeName`, `languageSupport()`). Re-verify each claim
  against the source before ticking a plan box at completion, not just the code.
- `docs/VERIFICATION.md` is a dated record: add a new dated deltas section for a
  later pass instead of rewriting the older captures, and say plainly in the new
  section which checks were _not_ re-run.
- Markdown tables in this repo are prettier-owned. Hand-padded columns pass
  `markdownlint` but fail `pnpm format:check`; run `pnpm format` after editing a
  table row.
- Two browser rules are secure-context-only and they decide any non-localhost
  deployment: `getUserMedia` needs one, so `http://<lan-ip>:3000` loads on a phone
  but gives no camera; and Chrome's Local Network Access (Chrome 142, replacing
  the on-hold Private Network Access) prompts before a public page may reach a
  private address. `next start` has no TLS flags — `--experimental-https*` belong
  to `next dev` — so a trusted local CA or `tailscale serve` is the way to give a
  phone a certificate it accepts.
- Two stray files are **tracked in git** at the repo root: `docs/VERIFICATION.md.bak`,
  a stale copy of a live doc, and `tmp-block.ts`, which nothing imports. Both need
  `git rm`, not just a delete; check with `git ls-files | grep -E '\.bak$|^tmp-block\.ts$'`.
- `README.md` section 2 lists the packages in a table (core / cli / web) and
  mentions `packages/history` only in the layout tree and the import rules.
  A fourth table row would make the record easier to find from the top of the
  file. Nothing is wrong today, so this is a polish note, not a defect.
- Two deliberate inconsistencies in the record transport are worth revisiting
  only if a client is built on them: `GET /api/history/[id]/image` answers
  `204` for an unknown or imageless row while its sibling routes answer `404`
  with an explanatory body, and `engine.on('analysis')` calls `refreshStored()`
  even when recording is off (the callback returns early, but it still builds a
  promise chain per analysis).
- A `WebSession` must never re-open the record after `close()`. The session
  lives on `globalThis`, so any later `/api/history*` request would otherwise
  open a second handle that nobody closes — `shutdown.ts` exits after
  `FORCE_EXIT_MS`. A terminal `recordClosed` flag plus awaiting the queued
  count before `store.close()` is the pattern; copy it if another lazily-opened
  resource joins the session.
- A long-lived `next dev` server answers `GET /api/history` with
  `{"error":"session.historyList is not a function"}` while every other route
  works, even though `historyList()` exists in `apps/web/src/server/session.ts`
  and the route calls it. The same server also serves `/api/state` stats that
  lack the newest fields, so it is running an older `WebSession` than the
  source on disk. The likely mechanism is Next's dev module graph plus the
  `globalThis` session cache: a server booted before a method existed keeps
  the old object. Not proven — Next allows one `next dev` per directory, so a
  fresh boot could not be started beside the running one, and restarting
  someone else's server is not a smoke test. Rule out a stale dev server first
  whenever a method "is not a function" only over HTTP.
- `pnpm format:check` fails on `apps/web/src/server/http.ts` and
  `packages/core/src/pipeline/engine.ts`: multi-line ternaries that prettier
  wants re-wrapped. Cosmetic, one `pnpm format` away, but it is the gate that
  CI runs on every push.
- `next start` in `apps/web` fails with `Could not find a production build in
the '.next' directory` because `.next/BUILD_ID` is absent; Next 16 keeps the
  dev tree in `.next/dev` beside `.next/build`, and a dev server never writes
  `BUILD_ID`. Verified by starting it on a spare port. Any check that assumes
  `next start` works needs a green `pnpm --filter @web3web4/privatic-web build`
  first, which today the `StatsDto.runtime` type errors block.
- Smoke-tested 2026-12-08: the CLI flag parser is stricter than it looks.
  `--history` (a near-miss for `--history-db`) and `--bogus-flag` behave
  identically — `Unknown option "--x"` on stderr, exit 2, full help on stdout.
  Testing this through a pipe is a trap: `node main.js --x | head -1` reports
  `head`'s exit status, so a correct exit 2 reads as 0. Check the status
  without a pipe before believing a CLI exit code.
- Web live-settings pass 2026-12-07: the web Settings model list cannot tell a
  vision model from a text-only one. It lists whatever `ollama list` returns,
  and picking a text-only model looks like a dead run — the engine fails one
  analysis, parks, and stays silent on purpose. Ollama already answers the
  question: `POST /api/show` reports a projector (`mmproj`) for the multimodal
  models. Marking the list with that signal would stop the trap before it is
  stepped in. `gemma3:1b` is the trap on this machine.
- `next dev` writes `apps/web/AGENTS.md` into the source tree on every start
  (`next/dist/server/lib/generate-agent-files.js`). It is untracked and not
  gitignored, so it is permanent `git status` noise. `agentRules: false` in
  `next.config.ts` switches the generator off; the alternative is to commit the
  file. Decided alongside the fix in
  `analysis/2026-12-07-2318-web-dev-warnings-and-flicker.md`.
- `apps/web/.next/dev/logs/next-development.log` is not rotated and reached
  1.3 GB in one dev session. It is inside the gitignored `.next/`, so it only
  costs disk, but a dev loop turns it into a large file quickly. Check the size
  when a dev session feels slow.

- Arabic `guide` on a blank wall answers the bare "لا شيء" (also German "nichts"), so nothing is spoken. Arabic `guide` once looped on one phrase until the token limit; a repeat guard in `normalize()` may be worth it.
- Prompt lab measured 2 runs per case on 4 frames. `hazard` still speaks "the door is open" in en/de/tr on the person frames; the prompt cannot tell an open door in view from a hazard in the path.

- Stored-settings pass 2026-12-08: `TASHKEEL_TIMEOUT_MS` is 8 000 ms, which is a
  comfortable budget for the 4b voweller and probably too short for a 7–8B one.
  `command-r7b-arabic` and `aya-expanse:8b` are now selectable from both hosts and
  are listed as Arabic-capable, but neither has been compared against
  `qwen3-vl:4b-instruct` on real captions: nobody has measured their mark density,
  their latency, or whether they change words while vowelling. Measure before
  recommending either as a default, and raise the timeout in the same change if a
  cold large voweller needs it.
- Same pass: the web `model` command accepts any non-blank string, so a typo in the
  settings form is stored and then produces one parked analysis. `/api/sources`
  already reports the model list with a per-model `vision` flag (`ModelInfo`, from
  the `capabilities` array Ollama's `/api/tags` returns) — validating the chosen
  name against that list is the cheap fix. The two above: `gemma3:1b` and
  `aya-expanse:8b` are the text-only traps on this machine.
- Local voweller pass 2026-12-08: the `llm` engine is now the fallback, so the
  `TASHKEEL_TIMEOUT_MS` note above matters less, but it is still the budget for a
  user who picks `llm` on purpose with a 7–8B voweller. Measure it if that path
  ever gets a complaint.
- Same pass: nothing warms the voweller at start-up on purpose (a cold session is
  a 22 MB download). The first Arabic caption of a session is therefore
  unvoweled. If that ever reads as a bug, the fix is a `warmTashkeel()` call the
  host makes after the user has chosen Arabic — never on the caption path.
- Same pass: `import.meta.resolve()` is the cheap "is this package installed?"
  probe. It is relative to the importing module, so a throwaway probe script has
  to live inside the package that imports the target, not in `/tmp`.
- 2026-12-08: `curl localhost:11434/api/version` says 0.40.21 here, and the model
  library now carries `gemma4` and `minicpm-v4.5/4.6`, which the "Verified
  Environment" table in `AGENTS.md` (Ollama 0.33.3) does not reflect. Re-check the
  table on the next verified run rather than editing the number blind.
- Mixed-script repair pass 2026-12-09: `tools/prompt-lab/run.mjs` now prints a
  `mixed-script` rate and a repaired rate per language, measured with core's own
  `isScriptContaminated()` and `dropForeignClauses()`, and `fails.mjs` prints the
  sentence the repair would have kept. One run per cell is too small a sample to
  be a leak rate — take 2–3 runs before concluding a prompt or a model is clean.
- 2026-12-09: `String.split(pattern)` discards the separators unless the pattern
  captures them, so a clause tokeniser here needs a capture group — `CLAUSE_MARKS`
  is `/([،؛,;.!?。؟])/u`. Without the group the loop swallows the clause after each
  mark, and the symptom is a repair that appears not to run.
- 2026-12-09: `apps/web/test/session.test.ts` mocks `ensure()` and its fake engine
  has no `on()`, so no `engine.on(...)` handler in `apps/web/src/server/session.ts`
  has a test — the event → DTO → SSE mapping is untested by convention. Making it
  testable means a fake engine that extends `EventEmitter`; worth doing the next
  time a host-visible event is added, not as a standalone task.
- 2026-12-09: a shipped map marked `status: 'assumed'` was written without the device in
  hand. `r1-keys` has been read off the ring since, and `docs/RING-MAP.md` is that reading;
  `r1-stick` is the one that remains unmeasured. With that mode of the ring in hand, turn on
  `--remote-log press` (terminal) or the key log on **/ring**, press every button, and either
  correct the shipped map or write a `custom` one. An assumed map that is part wrong is a
  normal state: `parseRemoteMap()` keeps the lines that parse, and the warnings name the rest.
- 2026-12-09: a workspace package that a host imports but does not declare in its own
  `package.json` is invisible to every gate except the bundler. `apps/web` used
  `@web3web4/privatic-remote` while its manifest never listed it: typecheck, lint and 261 web
  tests were green and the browser build failed at runtime with `Module not found`, because
  pnpm's symlink farm resolves imports from the workspace root regardless. After adding a
  package and wiring it into a host, check `apps/<host>/package.json` and
  `packages/<host>/package.json` explicitly, and run the real `next build`.
- 2026-12-09: `ANSWER_SCRIPTS.ar` allows Latin, so a Latin leak in an Arabic answer is
  invisible to `isScriptContaminated` by design — `معدّل للياقة فوق<head>` and
  `والْوَبْ site يَمِينُهُ.` both pass the check while a Chinese leak in the same
  position fails it. A model that emits markup, or answers an Arabic sentence with
  English words, needs a prompt fix or a `read`-style contract, not the detector.
- 2026-12-09: one-off probe scripts against core must copy the call shape from
  `tools/prompt-lab/run.mjs` — `OllamaVision.describe({ system, prompt, jpeg })`
  returning `{ text, latencyMs }`. A `.mjs` probe is not typechecked, so an invented
  signature (`{ frame, mode, language }`) fails at runtime with a message that points
  at the wrong line.
- 2026-12-09: this machine's shared temp dir (`.../T/opencode`) is used by more than
  one agent session. A one-off script or log written under a generic name
  (`vlm-bench.mjs`, `bench.log`) can be replaced mid-task by another session and its
  numbers then have no provenance. Put a task tag in the file name.
- 2026-12-09: the web HUD page jumps twice inside the first 40 ms of every load,
  ~0.32–0.40 CLS, and that is now the whole of its layout-shift score. Measured
  with `layout-shift` + `buffered: true` on `/`, in dev and in a production
  build: `main.grid` moves about 210 px, and the stats `dl` and the record
  `details` are involved. It is unrelated to the frame picture — identical with
  and without the fix in `../done/fixes/2026-12-09-2056-hud-frame-flicker.md` —
  and the console has no hydration error or warning at any level. Start by
  diffing the server HTML against the first client render for `/`, and check
  whether the web fonts are what makes the header ~210 px taller after first
  layout.
- 2026-12-09: the reserved picture box in `apps/web/src/components/frame-view.tsx`
  learns the frame's ratio from the first decoded image, so changing the capture
  ratio at runtime costs one shift (measured 0.0131 once, webcam 16:9 ↔ demo 4:3).
  `Frame` in `packages/core/src/types.ts` carries no width or height, so a
  zero-shift version means putting the dimensions on the frame event and through
  `FrameJpeg` into `apps/web/src/shared/protocol.ts`. Only worth it if a user
  switches source often.
- 2026-12-09: the page's own language never changes. `/voice` writes the answer
  language and `CaptionCard` puts `lang` and `dir` on the live region, but
  `document.documentElement.lang` stays `en`, so a screen reader reads the nav
  rail, the rail labels and every other label in the wrong language. `layout.tsx`
  renders `<html lang="en">` and nothing updates it. A runtime switch needs the
  language in the SSE state and one effect in the shell.
- 2026-12-10: no Reconnect in the browser. `use-hud.ts` opens one
  `EventSource('/api/events')` and trusts the browser to retry, so after a long
  enough outage the stream sits `CLOSED` and the page keeps saying "retrying…"
  with no way out but a reload. Add `reconnect()` to the hook — `close()` plus a
  new `EventSource` — on the hud context, and a button on `/diagnostics` plus one
  in the status line when `!connected`. It must not let the server's speech
  defaults overwrite this tab's choices a second time; `serverVoiceApplied` is
  what stops that today. The back-end half is the next item.
- 2026-12-10: no Reconnect on the server. A page cannot ask the host to rebuild
  what it holds: `/api/events` has no way to drop a subscription and start clean,
  the Ollama probe only re-runs through `/api/health?refresh=1`, and a camera
  that fell back to demo retries only when `applySource` rebuilds the source. A
  `POST /api/reconnect` that re-probes the model, retries the stored source and
  re-broadcasts state is that half. Keeping the retry logic out of the page is
  worth a package, and a package shared by both hosts is backlog work, not
  scratch.
- 2026-12-10: a refusal only reaches a page that is already open. `discarded` is an event
  with no place in `StateDto`, so a tab that subscribes after the refusal sees a clean
  page, and the engine emits one per distinct raw answer per process — the same mixed
  answer never notifies twice. Put the last refusal next to `caption` in `session.ts`
  `state()` and in `apps/web/src/shared/protocol.ts`, and `use-hud.ts` will fill the card
  on subscribe instead of waiting for an event that already happened.
- 2026-12-10: no component tests in the web host. `apps/web/vitest.config.ts` includes
  `test/**/*.test.ts` in a `node` environment, so a `.tsx` file is never rendered by a test
  and every pure module is a deliberate extraction from a component. Adding jsdom plus
  React Testing Library is a dev dependency, so it is a decision rather than a setup: until
  it is taken, the browser pass in `docs/VERIFICATION.md` is what says a page renders the
  state it is in.

## 2026-12-10 — ring map pass (parked while the mapping was built)

- **The terminal's `keys` line still advertises the keys the ring took.** With
  `--remote r1-keys` the banner prints `keys g r f p s h a mode …` and, two lines
  below, `the ring takes Q, G, R, F, H, A — this terminal no longer answers them`.
  Both are true and the second one is the operative one, but the first line should be
  built from the shortcut set minus `claimedCodes(profile)` so a sighted helper is not
  told to press a dead key. One function in `packages/cli/src/hud.ts`, given the claim
  set `prepareRemote()` already computes.
- **A mode for downtime** — "what could I watch, read or listen to" is the one question
  `MODES` does not answer, and it is a table entry plus a prompt in
  `packages/core/src/vision/prompts.ts`, so the ring needs a free button before it is
  worth adding (every pair `docs/RING-MAP.md` has is spoken for except `O` `G`).
- **The ring's mouse mode is not a remote PrivaticEye can read.** Mode 3 of the R1 is a
  pointer, and the app consumes key events only. If a pointer ring ever matters, the
  answer is a `FrameSource`-shaped input adapter, not a `RemoteMap`: a pointer has no
  codes to bind.
- **The `--plain` clock is UTC.** `packages/core/src/logger.ts` and
  `packages/cli/src/logger.ts` stamp lines with `toISOString()`, while the HUD prints
  `toLocaleTimeString()` in the machine's zone. A run at 21:17 `+01:00` logs `20:17`, so
  comparing a log line with a wall clock or with a `script`-captured HUD line is off by
  the zone. A stamp that carries its own offset (or local time everywhere) settles it.

- **R1 pairs vs iCade: two pairs disagree — possible dead buttons.** The user reports the
  R1 keyboard mode is the ION iCade protocol (press letter / release letter). Eight of the
  ten pairs in `R1_KEYS` (`packages/remote/src/profiles.ts`) and `docs/RING-MAP.md` match
  iCade (W/E, A/Q, D/C, U/F, H/R, J/N, O/G, L/V). Two do not: the profile pairs **X/Y**
  (gear back, `guide`) and **Z/T** (top C, `ask`), where iCade pairs **X/Z** and **Y/T**
  (Linux `drivers/hid/hid-icade.c`). If the ring is true iCade, a press of either button
  opens one pair and closes with a half of the other, so both end as `pair-incomplete`
  and `guide`/`ask` never fire from the ring. One `--remote-log all` run pressing those two
  buttons settles it. Either way, name iCade in RING-MAP, the profile comment and D39:
  any iCade pad (iControlPad, 8BitDo/SteelSeries in iCade mode) can then reuse the map,
  and iCade letters depend on the host keyboard layout (DE vs US), a known iCade issue.

- **Patent decision pending — hard date 2027-06-06.** No filing is made. The last safe
  day for a German utility model on anything that was public 2026-12-07 to 2026-12-10
  (e.g. the D35 vowelling gate) is 2027-06-06. The unpushed script-repair ladder (B) stays
  filable only while the repository is private. Full state, options and a dated log:
  `task-plans/done/analysis/2026-12-10-2312-patentability-of-staged-changes.md`
  ("Resume here"); filing drafts in the local, untracked `epo-filing/`.

- **`POST /api/command` has no same-origin check.** `sameOrigin()` exists in
  `apps/web/src/server/http.ts` and only `/api/talk` calls it, because that route reads a
  multipart body itself and never goes through `readJson()`. `readJson()` parses whatever
  arrives and ignores `content-type`, so a page a blind user happens to have open can
  submit a plain HTML `<form enctype="text/plain">` at `http://localhost:3000/api/command`
  with `{"type":"record","on":true}` as its body: a safelisted content type means no
  preflight, and the route has no origin rule to fail. A foreign page cannot read the
  response (no CORS headers), so this is a write-only hole — it can start the camera,
  change the model, or clear the record. Fix: the same `sameOrigin(req)` guard at the top
  of the route, plus one test per mutating route; `apps/web/test/talk-routes.test.ts`
  already holds the shape for a 403.

- **The web host has no DOM test environment.** `apps/web/vitest.config.ts` runs
  `environment: 'node'` over `test/**/*.test.ts`, so nothing in `components/` that needs a DOM
  can be tested: today that is `use-talk.ts` (permission prompt, the level gate, the three
  ways a recording ends, the microphone always being released) and `speech.ts` (which voice
  reads which line). The server half of a spoken turn is covered; the half a blind person
  actually meets is not. Fix: add `jsdom` and `@testing-library/react` as **dev** dependencies
  of `apps/web` (a host, so the core dependency rules are untouched), give the config a
  `test.environmentMatch` so server tests stay in node and `test/dom/**` runs in jsdom, and
  drive the recorder against a fake `navigator.mediaDevices`, `MediaRecorder` and
  `AudioContext`. Say the two dev dependencies out loud when it is done.

- **`/api/talk` caps the recording after it has read all of it.** `MAX_AUDIO_BYTES` is checked
  on the parsed `audio` part in `apps/web/src/app/api/talk/route.ts`, so `req.formData()`
  buffers the whole body before the 413. The cap stops a stranger spending the models; it does
  not stop a stranger filling the memory. Fix: refuse on `content-length` before the body is
  read, and keep the parsed-size check for a request that does not send one.

- **A refused command answers `500`.** `applyCommand()` reports a refusal by throwing, so
  `PRIVATIC_TALK=0`, an equal language pair, and "recording is off, so there is nothing to
  erase" all arrive as `serverError()`. That is the host's existing pattern for every refused
  command (`session.ts` uses it for reset, talk and erase), and the message is honest, but a
  policy refusal with a server-error status makes any client that branches on the status
  branch wrongly. Fix: a `RefusedError` (or a `{ refused }` return) mapped to `400`/`409` in
  `POST /api/command`, applied to every command at once — one change, not one per refusal.

- **The status line reserves no height, so every page load jumps.** The served header
  contains two chips (`Engine`, `Link`); the hydrated one contains nine. The header grows from
  one row to four and `div.app-body` moves down 43 px: one shift at ~35 ms, 0.31–0.34 CLS on
  every page, 0.56 on `/diagnostics` (measured 2026-12-11 across all eight routes, both hosts,
  in `docs/VERIFICATION.md` → rail pass). Fix: give the chip row the height it will need before
  the first snapshot arrives, without rendering text the server does not have — text that
  differs from the client's is the hydration mismatch the rail just fell into. A CSS-only
  reservation (a min-height per breakpoint) is the safe shape; anything that renders the real
  values during the server pass needs the pages to stop being prerendered.

- **A closed feature may change attributes at runtime, not which elements exist.** Every web
  route is prerendered (`.next/prerender-manifest.json` lists all eight), so anything the
  server render and the first client render disagree about is a React hydration mismatch — a
  discarded document and a redrawn page, with a console error only in dev. The rail hit this
  and now keeps all eight rows (`railSections()`, D40). The same shape is still open in
  `status-line.tsx`: it reads `stats.runtime.talk.open` during render to pick a chip, while the
  header's _link list_ comes from the static `NAV`, so the links are always safe and only the
  chip's label is at risk. Fix: take a chip's existence from `NAV` and let the live value change
  only its text and class, or render the chip row after the first snapshot. A page that is ever
  made dynamic (`force-dynamic`) stops being exposed to this.

- **How to see a reload storm the page causes to itself** (reusable, verified 2026-12-11 chasing
  the dev reload loop). An in-page browser tab is inside the document being replaced, so the
  usual capture points miss the first millisecond. Inject an inline `<script>` in `<head>` — it
  is part of the served HTML, so it runs in the very first document — that wraps
  `window.WebSocket` and logs what the dev HMR socket pushes, writing to `sessionStorage`, which
  survives a same-tab reload but not a new tab, so closing tabs between measurements is what
  clears the state. The step that turned the diagnosis around: temporarily make
  `Location.prototype.reload` a no-op inside that probe, so the document lives long enough to
  read — the storm stopped instantly, which proved the reload came from the socket and not from
  the app. Node's global `WebSocket` cannot stand in for the browser here: the dev socket
  rejects the handshake without the page's `Origin`.

- **A `next build` while `next dev` runs makes generated types churn, and it is not a restart
  cause.** `next dev` writes `apps/web/.next/dev/types/{routes,root-params,cache-life}.d.ts` and
  `validator.ts`; `pnpm build` rewrites `apps/web/next-env.d.ts` from `./.next/types/routes.d.ts`
  to `./.next/dev/types/routes.d.ts` and back. Both files are tracked, so the tree looks dirty
  after any build. Do not read that churn as the bundler restarting: `next dev` watches source
  and config, not its own generated types.

- **Nothing guards the shell against a runtime answer in its element list.** The rail rule is
  in `nav.ts` and D40, and `shell.test.ts` locks the rail's rows, but a new shell control that
  reads `stats.runtime` during render re-creates the same whole-page redraw — silently, because
  `next start` logs no hydration message at all. Fix: one browser-free check that compares what
  the server sends with what a closed feature changes, over all eight routes and both
  `PRIVATIC_TALK` states: the hrefs, the `<h1>` and the row count of the served HTML must be
  what the DOM shows after the first snapshot, with only attributes allowed to differ.

- **Nothing tests what a cell of the ring picker does.** `ring-layout.test.ts` locks the groups,
  the positions and the letters, and `remote-controls.test.ts` locks the commands a control asks
  for, but the line between them is inside `ring-pad.tsx`: the code that turns a control into a
  command, a disabled state and a caption. `apps/web/test` runs `environment: 'node'`, so a control
  the pad forgets renders as an inert cell and every test stays green. Fix without a browser: make
  the pad a map over a function that returns `{ command, disabled, caption }` per cell from
  `(control, controls, capabilities, micPhase, running, recording)`, and test that function.

- **A web 500 may carry an upstream message to the browser.** `apps/web/src/server/http.ts`
  answers both a rejected parse and a thrown handler with `json({ error: message })`, one
  string for both. The 400 is a validation reason and is safe to speak; the 500 can come from
  anywhere below the route, and core messages name the endpoint. No test asserts what the body
  of a failed `POST /api/settings` holds. Fix: one assertion per route that a 500 body never
  contains the endpoint or a response body, and a `userMessage`/`internalMessage` split at the
  edge if it does.
- **The ring cue's meaning is written twice.** `packages/cli/src/cue.ts` and
  `apps/web/src/components/cue.ts` each decide what a press means — waiting, speaking,
  transcribing, sending, timed out — although `cueFor()` in `packages/remote/src/state.ts`
  is already the neutral decision both hosts import, and `remote-cue.test.ts` locks only the
  CLI's wording. A phrase table per host is correct (the terminal has seven slots, the page
  a status line); a second meaning table is not, and the two already disagree about what the
  phase after a finished call is called. Fix: move the _state names_ the cue is built from
  next to `cueFor()` and let each host only word them.
