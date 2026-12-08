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
- `docs/VERIFICATION.md.bak` is an untracked leftover of the spoken-language
  pass. It is a stale copy of a live doc; delete it when someone is next in
  `docs/` with the file staged, so the stray file does not get committed.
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
- `StatsDto.runtime` is declared required in
  `apps/web/src/shared/protocol.ts` but `WebSession.stats()` never returns it,
  and nothing in `apps/web` reads it. This is the camera-switch feature
  (`task-plans/doing/features/2026-12-07-1706-web-camera-switch-feature-parity.md`,
  plan not yet started) landing its type before its implementation. Until the
  field is produced or made optional, `pnpm typecheck` and `pnpm build` both
  fail on `@web3web4/privatic-web` — at `session.ts` (`stats()`) and at
  `test/labels.test.ts` (the `StatsDto` literal in the test helper). Nothing
  else in the repo is affected: `pnpm test`, `pnpm lint`, `pnpm lint:md` and
  the whole CLI stay green, which is why the breakage is easy to miss.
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
