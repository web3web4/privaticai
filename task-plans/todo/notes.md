# Notes

Small things noticed while working in the repo; each is independent and can be
picked up separately. Append one with `plans.mjs notes add "<text>"`, and turn one
into a card only when the user decides, with `plans.mjs notes promote N <category>`.

The first block is the ordered next work: one bullet each, highest value for the
actual goal first — a blind person walking around with this. Each says _why_ and
_where to start_, so you can pick one up cold, and `[critical]`, `[high]`, `[medium]`
or `[low]` is its priority; `notes promote` reads that tag. On the board, the same tags
let a person filter this block. Picking an item up opens an artifact with `plans.mjs new`.
`Dn` refers to `../../docs/DESIGN-DECISIONS.md`; `R#`/`B#`/`M#`/`S#` to
`../../docs/REQUIREMENTS.md`. A finished item is its own file under `../done/`, with
its Outcome and its measurements inside.

## Ordered next work

- **`[medium]` Run `pnpm run doctor` on a real Windows and Linux box.** Capture formats and TTS
  tables are written per-OS but only macOS is executed (M5/M6). Expect to tune
  `platformCaptureFormat()` dshow naming and PowerShell SAPI quoting. The web Environment
  panel makes this a 30-second check on each OS.
- **`[medium]` iOS/Android `FrameSource`** (ARCHITECTURE §7): React Native + `VisionCamera` is
  the shortest path — implement `latest()` from frame events and do the platform resize
  _inside_ the source. This is the step _after_ the PWA above: the page proves the contract
  before a native shell is built for it.
- **`[medium]` Mobile speech**: `expo-speech` implementing `SpeechEngine`.
- **`[medium]` On-device inference**: replace `OllamaVision` with an llama.cpp/MNN binding while
  keeping `describe()`'s deadline + reserve semantics (D3/D4 apply on device too).
- **`[low]` E2E for the manual sections.** `docs/VERIFICATION.md` §5 (webcam), §8 (real
  speakers) and §10f (real browser) are still hand-run. A Playwright + `--demo` CI job would
  close §10f — `ci.yml` runs one `quality` job over a matrix of six scripts and has no browser
  job; §5 can't be automated on shared hardware, and §9's folder replay is the closest
  automatable stand-in.
- **`[low]` Re-measure `qwen3-vl:4b-instruct` before moving the default.** From
  `../done/analysis/2026-12-09-1526-arabic-vlm-choice.md`: of the four models measured,
  `4b-instruct` is the only one with no Arabic answer defect, and it is the better one at
  staying quiet on a blank wall. It costs 1.4 GB and 108 ms of warm p50 over the shipped
  `2b-instruct` (162 ms), and both are non-reasoning models, so this is a quality question, not
  a latency one. The measurement behind it was 1 run per cell — a hint, not a verdict. Look at
  the blank-wall fixture with a human eye first, then
  `MODEL=qwen3-vl:4b-instruct node tools/prompt-lab/run.mjs silence-4b 3` against the 2b run.
  If it holds, the default is a constant in `packages/core/src/vision/ollama.ts`, and
  `docs/VERIFICATION.md` §12 plus the language matrix in `docs/SPEECH-LANGUAGES.md` §7 move
  with it.

- The availability evidence in `docs/archive/NAMING.md` is always a snapshot.
  It was re-run 2026-12-06, and `PrivaticAI.com` / `PrivaticEye.com` were
  ordered the same day; ownership itself is recorded in `docs/BRANDING.md` →
  Domains. Re-run the appendix before acting on any other name, and record new
  results there rather than in the live brand doc.
- `--min-speech-gap <ms>` flag stays out. `minSpeechGapMs` (2500) is config/env only and
  `docs/DESIGN-DECISIONS.md` D8 records the absence as deliberate — an adaptive gap belongs in code,
  not in a flag. So the two repeat guards are not symmetric: a terminal run whose `.env.local` is
  unset has the repeat guard but no gap guard, while the web `/voice` page can turn the gap on. A CLI
  run that wants both sets `PRIVATIC_MIN_SPEECH_GAP_MS`.
- `--save-frames` is unbounded if left running: every analysed frame is written
  to `--save-frames <dir>` and nothing trims the directory. A cap (keep the
  newest N, or a size budget) is a small change in `directoryFrameSink`.
- Audio ducking: pause music while the app speaks. Nothing in
  `packages/core/src/audio/speech.ts` touches other apps' audio today; the
  per-OS mechanism would sit beside the `SpeechEngine` spawn table (macOS
  `osascript`, Linux `playerctl`, Windows PowerShell).
- Multi-frame questions ("what changed since I entered the room?") — keep the
  previous frame + description and prompt with both. `OllamaVision` currently
  sends exactly one `images` element.
- Scene memory: summarise the last N descriptions into a room model. Nothing in
  core keeps a history of descriptions; `Deduper` only retains what it needs to
  decide repetition.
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
- Smoke-tested 2026-12-08: the CLI flag parser is stricter than it looks.
  `--history` (a near-miss for `--history-db`) and `--bogus-flag` behave
  identically — `Unknown option "--x"` on stderr, exit 2, full help on stdout.
  Testing this through a pipe is a trap: `node main.js --x | head -1` reports
  `head`'s exit status, so a correct exit 2 reads as 0. Check the status
  without a pipe before believing a CLI exit code.
- `apps/web/.next/dev/logs/next-development.log` is not rotated and reached
  1.3 GB in one dev session. It is inside the gitignored `.next/`, so it only
  costs disk, but a dev loop turns it into a large file quickly. Check the size
  when a dev session feels slow.

- Prompt lab measured 2 runs per case on 4 frames. `hazard` still speaks "the door is open" in en/de/tr on the person frames; the prompt cannot tell an open door in view from a hazard in the path.

- Stored-settings pass 2026-12-08: `TASHKEEL_TIMEOUT_MS` is 8 000 ms, which is a
  comfortable budget for the 4b voweller and probably too short for a 7–8B one.
  `command-r7b-arabic` and `aya-expanse:8b` are now selectable from both hosts and
  are listed as Arabic-capable, but neither has been compared against
  `qwen3-vl:4b-instruct` on real captions: nobody has measured their mark density,
  their latency, or whether they change words while vowelling. Measure before
  recommending either as a default, and raise the timeout in the same change if a
  cold large voweller needs it.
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
- 2026-12-09: the reserved picture box in `apps/web/src/components/frame-view.tsx`
  learns the frame's ratio from the first decoded image, so changing the capture
  ratio at runtime costs one shift (measured 0.0131 once, webcam 16:9 ↔ demo 4:3).
  `Frame` in `packages/core/src/types.ts` carries no width or height, so a
  zero-shift version means putting the dimensions on the frame event and through
  `FrameJpeg` into `apps/web/src/shared/protocol.ts`. Only worth it if a user
  switches source often.
- 2026-12-09: the page's own language never changes, and that part is correct. `layout.tsx` renders
  `<html lang="en">` and the page has no localization — the nav rail, the headings, the buttons and
  the status line are English whatever `/voice` stores. What does change is whose language the model
  answers in, so a record row shows text in `HistoryEntryDto.language` inside an English page. The
  sentence carries the tag, not the document: `rowTextTag()` in `apps/web/src/components/labels.ts`
  puts `lang`/`dir` on each row's sentence from the language the build offers.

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

- **Patent decision pending — hard date 2027-06-06.** No filing is made. The last safe
  day for a German utility model on anything that was public 2026-12-07 to 2026-12-10
  (e.g. the D35 vowelling gate) is 2027-06-06. The unpushed script-repair ladder (B) stays
  filable only while the repository is private. Full state, options and a dated log:
  `task-plans/done/analysis/2026-12-10-2312-patentability-of-staged-changes.md`
  ("Resume here"); filing drafts in the local, untracked `epo-filing/`.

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

- **A `next build` while `next dev` runs rewrites the generated types, and it is not a restart
  cause.** `next dev` writes `apps/web/.next/dev/types/{routes,root-params,cache-life}.d.ts` and
  `validator.ts`, and `next build` writes the same names under `apps/web/.next/types`; each command
  also rewrites `apps/web/next-env.d.ts` to import from the directory of whichever ran last. Both
  are gitignored, so a build no longer dirties the tree. Do not read that rewriting as the bundler
  restarting: `next dev` watches source and config, not its own generated types.

## 2026-12-18 — local voice libs worth a look before building another one

- **Check the existing local voice libs before extending core's own speech.** Both speech
  halves are hand-rolled today: `SpeechEngine` in `packages/core/src/audio/speech.ts`
  (the machine's `say` / espeak-ng / PowerShell SAPI) and `OllamaTranscriber` in
  `packages/core/src/llm/transcribe.ts` (one `POST /v1/audio/transcriptions`).
  **Hex** (<https://github.com/anomalyco/hex>, MIT, Rust, macOS/Windows/Linux, local-first)
  is the closest overlap: it ships its own on-device speech models, a CLI
  (`hex transcribe file.m4a`) and a local API with a TypeScript client. The client
  needs the Hex desktop app or its `hex-service --embedded` binary as an external
  process, and `@kitlangton/hex` says plainly that no bundled native helper is
  published yet — so it is something a host could drive, not a core dependency.
- **Same category, different shape**, all Apache-2.0 and all in-process rather than a
  second app: `sherpa-onnx-node` (streaming ASR, TTS, speaker diarisation and speech
  enhancement in one Node binding, updated as often as weekly), `kokoro-js` (a TTS
  model that runs in the browser, which is what `apps/web` uses `speechSynthesis`
  for today), `vosk` (offline ASR, last published 2022 — read it as frozen), and
  `@huggingface/transformers` (whisper-class ASR in Node and in the browser through
  onnxruntime-web).
- **What each would actually replace, and what stops it.** ASR: a local engine would
  drop the Ollama audio hop on the `/talk` path, but `packages/core/src/audio/pcm.ts`
  already produces exactly the 16 kHz mono WAV these engines want. TTS: the gain is a
  better or more uniform voice, not a missing capability, and `docs/SPEECH-LANGUAGES.md`
  is the guide a person installs a voice from — replacing the OS voices with a model
  replaces that guide too. The blocker is the dependency rule (D14): `packages/core`
  ships with one runtime dependency (`sharp`) and a native binding breaks that, and it
  also breaks a browser page and the mobile port. So the decision is _which host_ owns
  the engine and how it is injected into `SpeechEngine`, and that is artifact-sized, not
  scratch. Nothing is broken today; this is the survey, not the task.

- **Nothing guards the shell against a runtime answer in its element list.** The rail rule is
  in `nav.ts` and D40, and `shell.test.ts` locks the rail's rows, but a new shell control that
  reads `stats.runtime` during render re-creates the same whole-page redraw — silently, because
  `next start` logs no hydration message at all. Fix: one browser-free check that compares what
  the server sends with what a closed feature changes, over all eight routes and both
  `PRIVATIC_TALK` states: the hrefs, the `<h1>` and the row count of the served HTML must be
  what the DOM shows after the first snapshot, with only attributes allowed to differ.

- **A web 500 may carry an upstream message to the browser.** `apps/web/src/server/http.ts`
  answers a thrown handler with the error message on purpose: the HUD shows whatever comes
  back, and on a local, single-user host the person who reads it owns the Ollama endpoint it
  names. The message only becomes a leak on a hosted surface with more than one user, so the
  split between a user message and an internal one belongs to the deploy analysis, not to
  the local host.

- **Cross-repo sharing belongs in `web3web4/.github`, not between the two apps.** Auditing
  `AnalyzicAI.ai` against this repo (the analyses `2026-12-18-1413-analyzic-ai-code-share` and
  `2026-12-19-1324-analyzic-code-share-recheck`) found no code worth importing either way, and
  standards that have diverged: the org's `@web3web4/eslint-config` is still unpublished, so each
  repo wrote its own rules, and AnalyzicAI has no markdownlint at all. Both repos already call the
  org's reusable workflows, so the `standards.yml` gap is inputs and one extra local job, not three
  copies of a file; the test-runner difference is a deviation AnalyzicAI documents in its own
  `AGENTS.md`. The vendored skills match in content but pin different upstream commits, so the
  remaining org work is the stack-neutral list only — publishing the ESLint preset, and one shared
  skills pin. The org's `preferred-stack.md` names Supabase and Vercel, so nothing wider is
  available to a local-first product. Anything here is the org repo owner's call, not work this
  repo can do alone.

- **Three browser API readers repeat the same fetch-and-explain dance.**
  `apps/web/src/components/history-api.ts` and `sources-api.ts` each write: `fetch` with
  `accept: application/json`, catch into "Could not reach the server.", `res.json().catch(() =>
null)`, pass the server's `error` through or fall back to "Could not read X (HTTP n).", then
  check one shape field. One typed `getJson<T>(url, fallback, isT)` helper beside them removes the
  three copies of the prose and leaves each shape check where it is. No shared transport beyond
  that — the CLI has no fetch to share.

- **The live record still holds rows the old double-write made.** `apps/web/src/server/session.ts`
  now attaches the writer once, and a row-per-analysis test locks it, but the rows already in
  `~/.privatic/history.db` from before that fix stay in the file, and the page lists them like any
  other entry. Nothing trims them: the retention limit counts rows, so it does not notice a pair.
  A one-off dedupe (keep the lowest `id` per `captured_at`) is a manual step on one file, not a
  feature — a host that deletes recorded sentences on its own is worse than a few extra rows.
- On macOS, a case-only artifact rename (the lowercase-slug rule in task-plans) is invisible to git status and to a local plans.mjs check; verify with 'git --work-tree=/tmp/fresh checkout-index -a -f' then check there, and fix with 'git mv -f' through a temp name.
- Phone layout stops at the 320px WCAG reflow floor on purpose: below it /diagnostics and /record scroll sideways because the Re-check and Older buttons (86px, 82px) and the health grid's 5.5rem+6rem label columns are already near the 44px touch minimum. Only worth revisiting with a real small-phone pass.
- In globals.css, section and .app-body report min-width: auto, so a min-width: 0 on a column has to be set on each container that can hold an unbreakable run - the fix in @utility stack does not reach a plain section.
- [high] Publishing the landing page needs a person in two places this machine cannot reach: GitHub Pages must be enabled with the Source set to GitHub Actions and the custom domain set in Settings -> Pages (the deploy action has no cname input), and the registrar must point privaticeye.com at Pages and redirect privaticai.com to it. Until then site.yml has nowhere to deploy.
- [low] `Conversation.run()` sets `turn.speaker` to `input.speaker?.trim() || LANGUAGE_LABELS[heard]` and the web server never passes a speaker, so the field only repeats the heard language. `speakerLabel(heard, myLanguage)` in `apps/web/src/components/labels.ts` answers who spoke. The field is also a NOT NULL `turns.speaker` column in `packages/history`, so dropping it costs a record schema change on every existing `history.db` — not worth doing alone; drop it with the next schema change.
- [low] At 200% text zoom the app shell's nav rail overflows horizontally on every page. Fix it once in `apps/web/src/components/app-shell.tsx`, not per board — the rail is the shell's.
- [low] The talkLanguageModel setting (a separate model that names the spoken language) was built through the whole setup chain — store key, environment variable, command, Talk page input, model-count cap — without a measurement showing the answer model names a language badly. Its default keeps behaviour, so it costs nothing at run time, but it is a knob nobody has asked for. Remove it, and the MAX_TURN_MODELS cap with it, if the walk test and the next prompt-lab run show no need.
- [low] Nothing checks the language of a transcript, so a bare source channel can show a language the room did not speak (observed: `gemma4:e4b` transcribing English speech into Arabic).
- captions.seq restarts per ContinuousSession, so it is not unique in the record; id is the only global order
- [medium] The Record page shows no stored captions although /conference and ARCHITECTURE say the transcript is readable there; /api/captions has no reader in the app
- [medium] gemma4:e4b sometimes echoes its own transcription instructions into the caption text; the output guard does not catch that shape
- isFaithful() in tashkeelGuards.ts rejects every vowelled answer that contains a bracket, even one the caption already had, so such captions are never vowelled; reject only brackets the engine added.
- [low] `/models` groups the app-run speech models under "Run by Ollama" for the moment before the model facts from `/api/sources` arrive (`model-section.tsx` groups on `row.local`, undefined until then); a snapshot taken mid-load mis-groups them. Cosmetic, self-heals on load.
- Upstream facts in done cards go stale: the 2026-12-08 tashkeel card records CATT as uninstallable on macOS arm64, but abjadai/catt release v2 ships CPU ONNX graphs and only requirements.txt pins onnxruntime-gpu. Re-verify a third-party blocker against upstream before repeating it.
- Conference repeat-on-quiet root cause: the web tab re-hears its own speechSynthesis output through the same laptop's mic (getUserMedia echoCancellation is tuned for a handset, not laptop speakers); a session-side repeat guard in ContinuousSession reusing Deduper is the only layer that also covers a second device replaying the caption
- [medium] tools/conference-eval/run.mjs sends every --speech model to Ollama, so a model this app runs itself (cohere-transcribe-2.0) fails with Ollama 404 in the report; the harness needs the same speech engine the pages use
- apps/web/src/server/health.ts:67: a broken speech venv fails the whole health check as "Health check crashed: ..." instead of giving a speech-specific reason, because installedSpeechModels() throws inside getHealth's try.
- huggingface_hub 1.33.0 collapses every broken speech model cache into LocalEntryNotFoundError, a FileNotFoundError. server.py therefore cannot tell a corrupt or unreadable cache from a model that was never downloaded, and still tells the user to run pnpm speech:setup.
- tools/speech-server/server.py has no test and CI cannot run it: every CI job is ubuntu-latest while mlx-audio needs Apple silicon. A regression in the start-up contract between server.py and apps/web/src/server/speech-engine.ts goes unnoticed.
- [medium] The conference number warning compares digit strings, so it misses spoken number words and can warn on correct translations that spell numbers; normalize numeric values per source and target language, or drop the warning.
- The "kept" caption count on `/conference` lags until the next segment: `refreshStored()` runs on the `segment` event, which is sent before the translated captions are written. Start at `session.on('segment')` in `apps/web/src/server/session.ts`.
- [medium] mlx_audio 0.6.13 Whisper AlignAtt (generate_streaming) emits no partial text: should_emit() compares the most attended frame of the padded 30 s window against accumulated chunk frames, so the two sides are on different scales (measured distances -478 to -3). Any streaming Whisper work needs that fixed upstream first.
- [low] A language added mid-session shows empty cells on older rows, which the page describes as still working
- Vowel marks before translation are unmeasured: add .ref.txt files to kept Egyptian audio, then run tools/conference-eval/run.mjs with and without --no-tashkeel and compare scores.
- `--once` in the CLI never loads the local Arabic voweller, because the engine warms it only in start(); the one caption always takes the text-model fallback
- [low] tools/model-bench/run.mjs exits 0 when every model fails; a caller must read the result file to know.
- [low] tools/model-bench/run.mjs vision counts a failed picture as an answer, so its median can include error times
- AGENTS.md (Local LLM) does not forbid sending the setup agent's state.json, which holds the customer's words
- apps/setup-agent: no code reads agentInstalls in src/data/catalog.json
- Requirements X5 asks for captions on listeners' phones, but the web scripts bind 127.0.0.1
