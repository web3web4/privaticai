# HANDOVER

State of the project after the refactor pass (2026-11-23), which followed the
development session and the final review, plus the things that cost hours to
discover and are easy to break again.

## Current state: working, verified, documented

* The POC runs end-to-end on this Mac: capture (live webcam + 4 other sources) →
  local Ollama vision → dedup/gating → spoken narration + HUD.
* `npm run typecheck` and `npm run build` are clean; the full matrix in
  `docs/VERIFICATION.md` passed on the same day, including the live webcam.
* No process, listener, or scratch file was left behind by development or
  testing. The machine is as it was found, plus this project directory.
* The project **is** a git repository (branch `master`, no remote, `dist/`
  tracked from before). A `.gitignore` now covers `node_modules/`, `dist/`,
  `*.log` and `.DS_Store` going forward; untracking `dist/` is a git operation
  and was deliberately not performed.

## Refactor pass (2026-11-23): what changed and why

Goal: remove duplication and dead code ahead of turning the POC into a real app,
without changing the CLI surface, the exit codes, or the single runtime
dependency. Behaviour-preserving except where noted below.

New modules (each is now the *only* place its subject is written):

| Module | Extracted from | Why |
|---|---|---|
| `src/terminal.ts` | escapes inlined in banner/doctor/logger/HUD | one capability check, `NO_COLOR`-correct (D17) |
| `src/events.ts` | four copies of the `waitForFirstFrame()` polling loop | `waitFor()` with the same per-source poll rates |
| `src/pipeline/dedup.ts` | `engine.ts` `isDuplicate()` + helpers | D6 rules readable/testable without the engine |
| `src/sources/credentials.ts` | URL-credential handling in `index.ts` / `snapshotSource.ts` | the two mechanics ffmpeg and `fetch` require are opposite (D18) |
| `src/ui/keyboard.ts` | `index.ts` `setupKeys()` | all key bindings in one pure function |

Also: `config.ts` became a declarative `FLAGS` table that **generates**
`helpText()` (byte-identical output to the old hand-written string);
`ModeSpec` gained `key`/`hint` and `MODE_ORDER`/`MODE_BY_KEY` are derived (D15);
`WebcamSource` overrides a new `videoFilter()` hook instead of mutating the
array returned by `super.buildArgs()`; `saveFrame()` is async and off the
analysis path; `FfmpegStreamSource.start()` can no longer hang forever on a
silent-but-alive ffmpeg; `stop()` clears the child handle.

Deleted as dead (grep-confirmed zero references): `homedir()`,
`Hud.transcriptLines`, `HudStatus.note`/`.voices`, `hud.warn()`,
`JpegStreamParser.framesSeen`, `cfg.demo`, `emitAsync()`, `stripAnsi()` (nothing
needed stripping once `paint()` returns plain text when colour is off), the
`RESET` export (now module-private), and `Speech.setVoice()`/`voice`/`voices`
(the voice is fixed at construction; only `detectSpeechEngine().voices` is read,
by `--doctor`).

**Two intentional behaviour deltas** (the only diffs against the captured
baselines):

1. Colour is suppressed when stdout is not a TTY or `NO_COLOR` is set — the
   banner and doctor previously printed raw escapes into pipes.
2. `--source snapshot --device http://user:pass@host/x.jpg` now works. It had
   never worked: `fetch()` refuses URLs with userinfo, so the old code produced
   no frame and exit 1. Fixed by `extractCredentials()` (D18).

Everything else — `--help` byte-for-byte, all exit codes, all CLI error
messages, the generated ffmpeg argv for every fps mode, every keyboard binding —
was verified identical.

## Audit pass (2026-11-24): line-by-line review of every file

Read every source file, `package.json` and `tsconfig.json` end to end against the
docs. Three fixes:

* **`package.json` declares `"bin": { "blind-cam": "dist/index.js" }` but
  `src/index.ts` had no shebang**, so the installed command could not exec.
  `src/index.ts` now starts with `#!/usr/bin/env node` and is `chmod +x`. Note
  that `tsc` copies a shebang into the output but does **not** set the executable
  bit, so `dist/index.js` is `chmod +x`'d too (it is tracked in git). If a build
  step is ever added, keep the exec bit in it.
* `docs/ARCHITECTURE.md` and D17 both claimed `colorsEnabled()` honours
  `FORCE_COLOR`. It does not — the implementation is TTY + `NO_COLOR` only, so
  the docs now say that. (Adding `FORCE_COLOR` support was not requested.)
* `terminal.ts`'s `RESET` was exported but unused; it is module-private now.

The remaining findings were *deliberate* and are left alone, recorded here so the
next reader does not "fix" them: `stats.analyses` counts *attempted* analyses
(which is what `hazardCheckEvery`'s modulo divides — D13), `describeNow()` passes
`force: true` to skip the cooldown on purpose, `SnapshotSource.tick()` re-arms
its timer after the awaits and self-cancels via `stopped`, `config.ts`'s `take()`
returns the current value for a valueless string flag, and an unknown `---x`
prints with three dashes.

Read in order: `AGENTS.md` → `docs/REQUIREMENTS.md` → `docs/VERIFICATION.md`.
Decisions live in `docs/DESIGN-DECISIONS.md`; next work in `docs/BACKLOG.md`.

## Open questions for the user

1. **The camera.** Is it powered on and on the same Wi-Fi as this Mac? Its LAN
   access must be enabled in the phone app (BACKLOG P0). Everything camera-side
   is otherwise ready.
2. **Narration style.** Fast terse (`qwen3-vl:2b-instruct`, default) or slower
   richer reasoning model? Only the user can weigh this for real-world use.
3. **Constant narration vs ask-on-demand** for walking (BACKLOG P1). The
   current design narrates continuously with de-dup; a blind user may prefer
   push-to-talk.
4. **VoiceOver interaction.** The app speaks over the system TTS. If the user
   runs VoiceOver full-time, output should probably route through
   `AVSpeechUtterance`/`NSSpeechSynthesizer` with ducking instead of `/usr/bin/say`
   processes. Not yet investigated.

## Gotchas that cost hours (do not re-learn them)

* **`num_predict` counts thinking tokens**, and `thinking_budget` is advisory,
  not enforced (ollama 0.33.3). Never shrink the output budget for a model that
  may think without also reserving headroom (D3/D4).
* **`/api/generate` puts reasoning in `thinking`, answers in `response`.** That
  separation is what makes "never speak chain-of-thought" structural, not
  heuristic. `/api/chat` does not give it to you.
* **This MacBook's FaceTime camera accepts only `-framerate 30`,
  `-pixel_format uyvy422`, input `0:none`.** Any other flag → silent hang. That
  is why `probeCaptureModes()` deliberately fails ffmpeg to read its "Supported
  modes:" table (D9).
* **A leftover ffmpeg process holds the camera** and the next run hangs with no
  error. Check `ps` after every run (rule 2 in `AGENTS.md`). This, and leftover
  `/usr/bin/say` processes talking aloud, was an explicit user complaint (S4).
* **Never `killall say`.** It silences VoiceOver and every other app (D10).
* **undici hides the real network error in `.cause`** — use `explainError()`
  from `src/errors.ts` when surfacing any fetch failure (D12).
* **ffmpeg prints its full input URL on stderr** — camera passwords leak through
  it. Redact per-chunk, not per-log-line, because chunk boundaries split URLs
  (D11).
* **ffmpeg 9 prints `-version` on stdout** (older builds: stderr). Read both.
* **`--plain` must not change the log level**; `LOG_LEVEL=debug` through a pipe
  was silently broken by exactly that (D12).
* **The speech throttle must be checked before recording the sentence as
  "seen"**, otherwise a throttled sentence is swallowed forever (D8).
* **`gemma3:1b` is text-only** — it 400s on images; that 400 is the detection
  mechanism for "model cannot see", don't paper over it.
* **Cross-process Ollama timings lie** (model reload ~4 s per process). Only
  same-process timings are meaningful.
* **Scratch-tool quirks on this machine:** no `timeout` binary on macOS;
  `npx tsx -e` runs as CJS (use a `.mts` file for ESM scratch); Homebrew ffmpeg
  has no `drawtext` filter.
* **Unknown flags must exit 2** — every README example was checked against
  `config.ts` by set difference; the `FLAGS` table is now the only list, so a
  flag that is not in it neither parses nor appears in `--help`.
* **argv numbers are range-checked, env numbers are not** (deliberate). A bad
  `--interval` is a typo and exits 2 with the allowed range; a bad
  `VLM_THINKING_RESERVE` falls back to the default so a broken shell profile
  never stops the app. An option flag never swallows the next flag as its value
  (`--question --demo` exits 2). Don't "unify" the two parsing paths.
* **`--source file` with no `--device` is a bad-flag error (exit 2)**:
  `--source file needs a folder of images: --device ./photos`. It used to fall
  back to a non-existent `demo/frames` path, which made a missing flag look
  like a missing demo asset (exit 1). Don't reintroduce that fallback.

* **`ask` reads `cfg.question` once per analysis.** It is not interactive; a new
  question means restarting with a different `--question`. `resolvePrompt` in `prompts.ts` is the only place that knows about it. Without
  `--question`, `ask` deliberately degrades to a general description rather than
  erroring - don't "fix" that into a hard error, `--once --mode ask` is used that
  way in the docs.
* **Adding a mode touches two places** (D15): the `AssistMode` union in
  `types.ts` and one `MODES` entry in `prompts.ts` (which carries `key` and
  `hint`). Help text, the `--mode` choices, the banner hint and the tab cycle are
  derived, so the silent-failure mode of the old four-place rule is gone.
* **`fetch()` refuses a URL that contains userinfo.** `http://user:pass@host`
  throws `Request cannot be constructed from a URL that includes credentials`
  before any request is sent, which looks like "the camera gave no frame".
  ffmpeg is the opposite — it only accepts credentials inside the rtsp URL.
  That asymmetry is why `sources/credentials.ts` exports two functions (D18).
* **The generated ffmpeg argv is a behavioural surface.** `WebcamSource` must
  not mutate the array from `super.buildArgs()` or locate `-vf` by `indexOf()`;
  override `videoFilter()`. To check it, instantiate `WebcamSource` from `dist/`
  and print `buildArgs().join(' ')` for the no-mode / fast-mode / slow-mode
  cases — the strings should be byte-identical across a refactor.
* **Probing CLI flags carelessly starts the app** and can grab the FaceTime
  camera. Use the throwaway pattern `--demo --once --plain --mute` (or a small
  script that spawns `dist/index.js` with a full flag set per case) instead of
  bare `--some-flag`.
* **A keyboard test needs a real pty**: `pty.fork()` + `os.execvp('node', …)`,
  write the key bytes, strip `ESC[…` sequences before asserting. Without a TTY
  `setRawMode()` is unavailable and `installKeyboard()` no-ops by design.
  Drain the pty with `select` in a loop *between* key writes — if you block on a
  single `os.read` until EOF you consume all the writes as one late burst, the
  app has already exited, and the test falsely reports "keys do nothing". Don't
  pass `--plain` either: it turns the HUD status line off, and the status line is
  what the assertion greps.

## Known rough edges left in place (deliberately out of scope)

* `SnapshotSource` MJPEG handling and `FfmpegStreamSource` share no reconnect
  back-off (RTSP reconnects; MJPEG does not).
* `DemoSource` re-renders a 640×480 raster and PNG-encodes it on the main thread
  every tick. Fine at one frame per 4 s; would need a worker if the demo became a
  test harness that renders fast.
* `detectSpeechEngine()` runs blocking `spawnSync` probes (5–6 s timeouts) inside
  the `Speech` constructor, so a hung TTS daemon would delay startup. It is
  cached per process and `--mute` skips it.
* `Frame.jpeg` can contain PNG (the demo source). The field name lies; renaming
  it touches every source for no behavioural gain.
* No automated test runner yet — see `BACKLOG.md` P0. `Deduper`, `terminal.ts`,
  `credentials.ts` and `config.ts` are now pure enough to unit-test with
  `node:test` and zero new dependencies.

## What "done" looked like

`--doctor` green; all seven modes correct (including correct *silences*); live
webcam narration in real time; hazard interruption working; no chain-of-thought,
no "None", no duplicates, no late speech; every failure self-explains; nothing
left running after testing. In one sentence: **the user can plug in the V720,
run `npm start`, and describe the room out loud — and everything except the
camera itself has been proven.**
