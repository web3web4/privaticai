# HANDOVER — state of the project

Dated 2026-11-26, immediately after the library/web monorepo split. For the rules
see `AGENTS.md`; for the layout `ARCHITECTURE.md`; for the why
`DESIGN-DECISIONS.md`; for proof `VERIFICATION.md`. The brand system in use is
`BRANDING.md`; the naming history is archived in `archive/NAMING.md`.

## What state this is in

The monorepo split is **complete and green**: `pnpm typecheck` 4/4,
`pnpm build` 3/3, `pnpm test` 294/294, and the CLI and web app both verified by
hand against a real camera and a real browser (all of it recorded in
`VERIFICATION.md`).

The **org engineering standards are adopted in full** (D29, 2026-11-27):
`dotenv-cli` loading of a single root `.env.local`, a root ESLint flat config
and Prettier (the whole repo is Prettier-formatted), markdownlint plus CI
quality gates (`ci.yml` runs build/typecheck/lint/format/markdownlint/tests;
`standards.yml` checks the repo's own standards files), Zod validation in both
hosts, and Tailwind v4 in the web app. The org _cloud_ stack (Supabase, Vercel)
stays out on purpose — the project is local-first, not local-only. Core is
untouched at exactly one runtime dependency (`sharp`). One caveat learned the
hard way: use `pnpm run doctor`; bare `pnpm doctor` is pnpm's own built-in
command.

The **network-camera code is gone** (D28). Frame sources are `webcam`, `file` and
`demo` — the cameras this machine can reach directly, plus two that need no
camera at all. `rtspSource.ts`, `snapshotSource.ts` and `credentials.ts` were
deleted along with `--username`/`--password` and the URL auto-detection in
`--device`. Nothing in `packages/` or `apps/` mentions RTSP, snapshots, camera
credentials or a network device any more.

The **original CLI behaviour is intact**, which was the hard requirement: the
seven modes, the HUD, the keyboard, spoken output, exit codes, backoff, redaction,
the "never speak chain-of-thought" rule, and the self-explaining failures all
still work. `--help` was diffed against the pre-split output, the
JPEG-parser/dedup/prompts files were byte-diffed against the original
implementation, and behaviour probes were re-run (dedup across restart, backoff,
hazard cooldown, model-name drift, missing-frames error).

The **web app is real, not a mock-up**: it streams the same engine over SSE, can
drive it with commands, renders the actual compressed frame, and speaks through
the browser's own TTS. It defaults to the synthetic scene, so opening it is safe
— no camera is touched, nothing is spoken.

Two things are still not proven, and neither is a code problem: **Windows/Linux
capture + TTS** (tables written per OS, only macOS ever executed), and whether the
narration is useful to a blind person walking around with it (`BACKLOG.md` P0).
The old third item — "the V720 camera was never reachable" — was closed by
removing the code that needed it.

## What changed in the split (so you can review, not rediscover)

- `src/**` → `packages/core/src/**` (library) and `packages/cli/src/**` (terminal
  host). The engine no longer reads `process.argv`, the OS TTS, or `process.stdout`.
- `tools/doctor.ts` became `checkEnvironment()` returning a `HealthReport`;
  `checkAll()` is now that function with a printer bolted on.
- `checkEnvironment` gained a `devices` option (the web panel passes `false` —
  enumerating capture devices from a browser-served process is slow and pointless).
- The vision client's URL/name/width and `maxTokens`/`timeoutMs`/`reserve` moved
  from `Config` into `OllamaVision`'s constructor options (D19).
- New in core: `EngineOptions`, `FrameSink`, `engine.setQuestion()`,
  `engine.sourceKind`, `engine.stats`, `engine.lastFrameAt`,
  `encodeWebp()` (sharp stays inside core so the dependency count stays 1).
- New packages: `@web3web4/privatic-web` (Next.js App Router + API routes + SSE) and the
  workspace plumbing (`pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`).
- User-facing strings say `pnpm …` now (`pnpm start`, `pnpm start -- --help`).

## Bugs found and fixed along the way

Eleven in total: six from this refactoring round, four pre-existing core defects
fixed later under D27, and four UX/config defects. The four core ones are listed
last because they changed narration behaviour and were deliberately left alone
until there was a decision to make.

1. `normalize()` stripped quotes **before** trimming, so `""` became a literal
   `''` and an empty caption could never dedup or compare equal to empty.
2. `nearKey()` dropped 1–2 character number words, so "two" and "six" were never
   fuzzy-matched and `find` narration re-spoke the same clock position.
3. `loadSpeechSettings()` accepted a JSON **array** from `localStorage`, so
   `settings.rate` became `undefined` and speech broke silently. Now guarded with
   `Array.isArray`.
4. A web `describe` command with an unknown `mode` was **silently dropped**; it
   now returns `{"error":"Unknown mode."}` like every other bad command.
5. `pnpm run <script> -- --flags` forwards a literal `--`, which made
   `pnpm run once -- --plain --mute` exit 2 with `Unknown option "--"` — the bug
   hit the documented web-launch command too. Filtered in the arg parser and
   covered by tests.
6. The web one-shot `describe` command **changed the standing mode**, contradicting
   core's `describeNow(modeOverride?)` contract. Fixed by review pass #1.

Plus four UX/config defects: the header tagline showed `demo (starting…)` forever
instead of the live source; the Environment panel never checked anything;
`PRIVATIC_SPEAK` was parsed but never honoured; and the page logged React
hydration warning #418.

### Four pre-existing core defects — now fixed (D27)

These were in code moved verbatim, so they pre-date the split. Each one changed
what the user hears, which is why the first review pass left them alone; they were
fixed once each had a regression test that failed without it.

1. **The engine could park itself permanently.** A model that rejects images set
   `visionBroken` and nothing ever cleared it — not even a successful manual
   describe — so one bad model answer muted the app until restart. `tick()` now
   skips scheduled work while parked but still honours a forced describe, and the
   success path resets the failure counter, the cooldown **and** the park.
2. **A key press could be silently ignored.** The post-hazard cooldown guard in
   `tick()` ran even when `force` was set. It is now `if (!force && …)`, a
   deliberate deviation from the original behaviour: the CLI's "respond now"
   contract beats the back-off schedule.
3. **`--llm-timeout` was not respected.** The per-request deadline clamp had a 1 s
   floor (`Math.max(1_000, timeLeft)`), so a sub-second budget slept an extra
   second and overran the caller's deadline; an abort also surfaced as a generic
   fetch error instead of a timeout. The clamp is now `Math.max(0, timeLeft)` with
   an immediate abort, and an abort becomes a `VisionTimeoutError` whose message
   `describe()` reports honestly.
4. **`ping()` accepted any HTTP response**, so a listening-but-broken Ollama (404, 500) passed `pnpm run doctor`. It now requires a 2xx status.

The lesson from fixing them: the first version of fix 1 cleared the park only in
the failure-recovery path, so the engine stayed parked until it failed _again_.
The regression test has to push a frame with a **new** `seq` — a same-`seq` tick
returns early on the "nothing new" guard, and that guard is exactly what hid the
defect from the first test. See `engine.test.ts` and `ollama.test.ts`, and
`VERIFICATION.md` §1 for the test names.

## Gotchas that cost hours (do not re-learn them)

### Model + speech

- **`num_predict` counts thinking tokens**, and `thinking_budget` is advisory, not
  enforced (Ollama 0.33.3). Never shrink the output budget for a model that may
  think without also reserving headroom (D3/D4).
- **`/api/generate` puts reasoning in `thinking` and answers in `response`.** That
  field separation is what makes "never speak chain-of-thought" structural.
  `/api/chat` does not give it to you.
- **The speech throttle must be checked _before_ recording a sentence as seen**, or
  a throttled sentence is swallowed forever (D8).
- **`gemma3:1b` is text-only** and 400s on images; that 400 _is_ the detection
  mechanism for "this model cannot see". Don't paper over it (and see open
  suspicion 1).
- **Cross-process Ollama timings lie** (model reload ~4 s per process). Compare
  timings only within one process.
- **Never `killall say` / `killall espeak-ng`.** It silences VoiceOver and every
  other app (D10). Kill by PID; `src/audio/speech.ts` owns its children.

### Camera + processes

- **This MacBook's FaceTime camera accepts only `-framerate 30`,
  `-pixel_format uyvy422`, input `0:none`.** Any other flag → silent hang. That is
  why `probeCaptureModes()` deliberately _fails_ ffmpeg to read its
  "Supported modes:" table (D9).
- **A leftover `ffmpeg` holds the camera** and the next run hangs with no error; a
  leftover `/usr/bin/say` keeps talking aloud. Both were explicit user complaints.
  The check is in `AGENTS.md` rule 2. The web host's SIGINT/SIGTERM handler exists
  because of this.
- **A leftover `next-server` is the same bug one level up** — the web app holds the
  camera too. `pnpm web` binds `127.0.0.1:3000`; a stale server makes the _next_
  `pnpm web` fail to bind while looking like a Next.js bug.
- **ffmpeg echoes its full input on stderr**, so anything secret in the command
  line leaks into the HUD and any copied error text. `redactUrl()` runs per chunk,
  not per line, because chunk boundaries split strings mid-URL (D11). No source
  carries a credential today (D28) — keep the redaction anyway, and never put a
  secret in a `buildArgs()` result.
- **ffmpeg 9 prints `-version` on stdout** (older builds: stderr). Read both.
- **If you ever add an HTTP source with credentials, read D18 first.** `fetch()`
  refuses a URL containing userinfo (`http://user:pass@host` throws before any
  request) while ffmpeg only accepts credentials _inside_ the URL. That asymmetry
  caused a bug that shipped in the POC; the code that handled it was deleted with
  the network sources, and the reasoning was kept on purpose.
- **The generated ffmpeg argv is a behavioural surface.** Don't mutate
  `super.buildArgs()` or locate `-vf` with `indexOf()` — override `videoFilter()`.
  Print `buildArgs().join(' ')` for the no-mode/fast-mode/slow-mode cases and
  compare byte-for-byte after any refactor.

### CLI

- **`--plain` must not change the log level**; `LOG_LEVEL=debug` through a pipe was
  silently broken by exactly that (D12).
- **Unknown flags must exit 2**, and an option flag must never swallow the next
  flag as its value (`--question --demo` exits 2). `FLAGS` in
  `packages/cli/src/config.ts` is the only flag list: a flag not in it neither
  parses nor appears in `--help`.
- **argv numbers are range-checked; env numbers are not** (deliberate). A bad
  `--interval` is a typo and exits 2 with the range; a bad `PRIVATIC_THINKING_RESERVE`
  falls back to the default so a broken shell profile never stops the app. Don't
  "unify" the two paths.
- **`--source file` with no `--device` is exit 2**, not exit 1: `--source file
needs a folder of images: --device ./photos`. It used to fall back to a
  non-existent `demo/frames` path, which made a missing flag look like a missing
  asset.
- **`ask` reads the question once per analysis** and is not interactive. Without a
  question it deliberately degrades to a general description rather than erroring —
  `pnpm once -- --mode ask` is used that way in the docs. Don't turn that into a
  hard error.
- **A keyboard test needs a real pty**: `pty.fork()` + `os.execvp`, write the key
  bytes, strip `ESC[…` before asserting, and drain with `select` _between_ writes.
  Without a TTY `installKeyboard()` no-ops by design. Don't pass `--plain` — it
  turns off the status line the assertion greps.
- **Probing flags carelessly starts the app** and can grab the FaceTime camera. Use
  `--demo --once --plain --mute` as the throwaway probe.

### Monorepo / web (new in this pass)

- **`pnpm run <script> -- --flags` injects a literal `--`.** That is bug 5 above.
  The parser filters bare `--`, so `pnpm start`, `pnpm run start --`, and
  `node packages/cli/dist/main.js` all work. Don't "fix" it by telling users to
  use a different invocation.
- **Turbopack does not map `.js` specifiers to `.ts` files** in the
  instrumentation/server graph. `apps/web/src/**` uses **extensionless** relative
  imports; `apps/web/test/**` uses `.js` specifiers because vitest and `vi.mock`
  need them. Both are correct; do not "unify" them.
- **The session is a `globalThis` singleton stored on
  `globalThis.__privaticSession`** (D21) _because_ Next dev compiles each route
  into its own module instance — a module-level `let` gives you two engines and a
  fight over the camera. If you see "the camera is busy" with one browser tab,
  suspect this.
- **The same `globalThis` trick makes tests leak state between files** — that is
  why the web tests mock `getSession()` instead of importing the real one, and why
  `resetHealthCache()` / `resetShutdown()` exist.
- **`ensureHealth()` fires from `subscribe()`**, so a `health` event lands on a
  _later_ microtask than the `state` event. Any assertion about "the last event"
  must settle microtasks first (`await settle()` in `test/session.test.ts`), or it
  flakes in exactly one file out of four.
- **`settings.source` is the configured kind; `stats.source` is `kind:detail`.**
  Rendering the former is why the tagline used to say `demo (starting…)` forever.
  Rule: the tagline may use `stats` first, `settings` only as a pre-first-tick
  fallback; never render `settings.source` where `stats.source` is available.
- **`POST /api/command` returns `{ok:true}` and nothing else.** The browser learns
  the new state from the SSE stream, not the POST body. Route responses are
  `{ok:true}` / `{error}` / `{error, level}` — not the full state.
- **`/api/frame.jpg` returns `204 No Content` until the first frame exists.** That
  is not an error and the client treats it as "no frame yet".
- **`next start` serves `.next`**, so rebuild and restart before verifying a browser
  change, or you will chase a fix that was already in the source.
- **`tsc` never deletes the output of a deleted input.** After the camera-scope
  removal, `packages/core/dist/` still held `rtspSource.js`, `snapshotSource.js`
  and `credentials.js` — a repo-wide grep for the removed feature hit nothing in
  `src/` and everything in `dist/`. After deleting any source file: `pnpm clean`
  (or `pnpm --filter @web3web4/privatic-core clean`) and rebuild, then grep the build
  output too, not just the tree.
- **~18 Turbopack warnings about `process.arch` / `process.exit` are expected** (see
  `VERIFICATION.md` §1). The build exits 0. Don't "fix" them by dynamic-importing
  core from a client component.
- **The Environment panel lives inside a `<details>` disclosure**, so an automated
  DOM text search cannot see it until the panel is expanded.

### Tooling quirks on this machine

- No `timeout` binary on macOS — use `curl --max-time N`.
- `grep -c "npm "` counts `pnpm` followed by a space; use `\bnpm \b`.
- `npx tsx -e` runs as CJS — use a `.mts` file for ESM scratch.
- Homebrew ffmpeg has no `drawtext` filter.
- vitest does **not** typecheck JSX the way `tsc` does; a missing import can pass
  vitest and fail `pnpm typecheck`. Always run both.
- The SSE endpoint is single-channel: grep the payload for `"type":"…"`, never for
  `^event:`.

## Known rough edges left in place (deliberately)

- `DemoSource` re-renders a 640×480 raster and PNG-encodes it on the main thread
  every tick. Fine at one frame per few seconds; would need a worker if the demo
  became a fast test harness.
- `detectSpeechEngine()` runs blocking `spawnSync` probes inside the `Speech`
  constructor, so a hung TTS daemon delays CLI startup. Cached per process;
  `--mute` skips it.
- `Frame.jpeg` can contain PNG (the demo source). The field name lies; renaming it
  touches every source for no behavioural gain.
- The web session is a singleton: one browser tab can drive it, two tabs share it,
  and there is no per-user state. Fine with no auth (D25); the first thing to
  revisit if sessions ever multiply.
- The web HUD has no keyboard shortcuts — the CLI's single-key UX is deliberately
  not replicated with `preventDefault` on a page that has buttons and inputs.

## What "done" looked like

`pnpm run doctor` green; all seven modes correct including correct _silences_; live
webcam narration in real time from both hosts; graceful shutdown with nothing left
running; no chain-of-thought, no "None", no duplicates, no late speech; every
failure self-explains; 294 tests green; several review passes with every finding
fixed. In one sentence: **the engine is now a library with two equal hosts, the
user can `pnpm web` and describe the room out loud from a browser, and everything
that ships has been executed — the sources left in the repo are the three that
have actually run on real input.**
