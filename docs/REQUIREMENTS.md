# Requirements — PrivaticEye

Three requirement sets live here. **R1–R9** are the original POC requirements and
still govern engine behaviour, except where **X1** supersedes them. **M1–M7** were
added by the re-architecture that turned the implementation into a library and
added a web application. Standing instructions (S-block) apply to all of them.

Original date: 2026-11-23. Monorepo requirements added: 2026-11-24.
Camera-scope change (X1): 2026-11-26. Web feature-parity change (X3): 2026-12-07.

---

## 1. Original POC requirements (still in force)

> Build a proof of concept that lets a blind person point a camera at something
> and hear a short spoken description of it. Run the vision model locally. It
> must eventually run on any platform, so architecture matters more than
> features right now.

### R1 — Local-first vision

- Local-**first**, not local-only: the default path works offline once its
  dependencies and models are installed, with no cloud API, account or
  telemetry. A configured remote model endpoint receives the data sent to it.
- Ollama over plain HTTP at `http://127.0.0.1:11434` (overridable).
- A speech model Ollama cannot run is run by the app itself, in a process it
  starts and stops (`tools/speech-server/`, D54). It is optional.
- Default model `qwen3-vl:2b-instruct`: non-thinking (latency floor stays low),
  image-capable, ~1.9 GB.
- "No cloud" constrains the _product behaviour_, not the engineering stack. The
  org tooling standards therefore apply in full (see `DESIGN-DECISIONS.md` D29);
  only the org's cloud _services_ (Supabase, Vercel) stay out, because a
  service they would provide doesn't exist here.

### R2 — One short sentence at a time

- One analysis → at most one utterance. Never a paragraph, never a list.
- `numPredict: 64` caps the answer; mode prompt + `--question` control content.
- Silence is allowed and must be _visible_ (see R7).

### R3 — Latency budget

- Per-frame deadline (`--llm-timeout`, default 45 s). A late answer is dropped,
  never spoken late.
- Steady-state target < 5 s warm on Apple silicon; measured times are in README
  §5 and `VERIFICATION.md` §12.
- `--interval` throttles analysis; the newest frame always wins over a queued one.

### R4 — Platform-agnostic core

- One `FrameSource` contract, implemented per platform: `webcam`
  (avfoundation / dshow / v4l2), `file`, `demo`. Network-camera implementations
  were removed — see X1.
- One speech contract per OS: `say`, SAPI via PowerShell, `espeak-ng`, speaky.
- Adding a platform = implementing an interface, not editing the pipeline.

### R5 — Interrupt on danger

- `priority: 'high'` kills the current utterance mid-sentence.
- `--hazard-every N` runs a hazard check every Nth analysis regardless of mode.
- `hazard` mode answers `clear` when there is nothing dangerous — and says nothing.

### R6 — Assist modes

`guide` · `read` · `find` · `person` · `social` · `hazard` · `ask`, each a data
row (key, label, prompt, voice rate, priority), switchable live by keyboard.

### R7 — The user must be able to tell "checked and clear" from "broken"

- Every analysis produces an event: a caption, or `silent` with a reason
  (`no-result` / `empty`).
- The HUD shows dim `nothing to report` / `empty response` lines and running stats.

### R8 — Self-check

`--doctor` verifies ffmpeg, capture format for the OS, devices, Ollama
reachability, that the configured model accepts images, and TTS availability —
each row with an actionable fix line.

### R9 — Credential safety (superseded by X1)

**Superseded 2026-11-26.** This requirement existed to protect a network camera's
password. No source takes credentials any more, so there is nothing to embed,
scrub or mask. What survives of it: `redactUrl()` is still the only way a URL or
ffmpeg input may reach a log (D11), and the rule behind it — a child process's
command line is world-readable, so never put a secret in one — is still true for
any future source. The original bullets:

- Environment-supplied camera credentials are embedded at request time only:
  never in the config object, `argv`, a log line, or a file.
- Flag-supplied credentials go through a masked-argv scrubber because a child
  process's command line is world-readable.
- `redactUrl()` is the only way a URL may reach a log.

### X1 — Only cameras the app can directly access (2026-11-26)

> Let the solution be just for the camera(s) that the app can easily and directly
> access, whatever it is.

- Frame sources are `webcam`, `file`, `demo`. No RTSP, no HTTP snapshot polling,
  no `--username`/`--password`, no URL auto-detection in `--device`.
- `WebcamSource` covers every camera the OS exposes (built-in, USB, UVC) on all
  three desktop platforms; `file` and `demo` need no camera at all.
- The extension point for "a camera that is not on this machine" is a
  `FrameSource` subclass over the exported `FfmpegStreamSource` — not a first-class
  flag in a PoC that could never reach such a device.
- Supersedes the camera half of R4 and all of R9. Reasoning and consequences:
  `DESIGN-DECISIONS.md` D28.

### X2 — What was processed must be inspectable (2026-12-07)

> Let the UI show the last picture processed, and a list of earlier processed
> pictures (image + input at that time + the output text), so the early output
> can be checked and understood in order to enhance the system. Save the data in
> a local SQLite file.

- One row per analysis: the picture, the **verbatim** input that produced the
  sentence (`system` + `prompt`, not a template id), the output text, the
  outcome, the model, the language and the latency.
- The UI shows the last processed picture and lets you browse the earlier ones.
- The store is a local SQLite file. Nothing leaves the machine, and the engine
  does not know whether a record is being kept.
- Recording is **opt-in** and capped, because the rows are camera images of a
  person's home. Reasoning and consequences: `DESIGN-DECISIONS.md` D32.

### X3 — The web host must try everything the system can do (2026-12-07)

> The demo website needs to be able to switch to real camera pictures. Also any
> functionality in the system should be available to try in the website. Create
> subfolders and subpages as needed; keep things simple yet effective.

- The web app can move from synthetic frames to the real camera **while it
  runs**, and back. A camera that will not open — offline, no ffmpeg, denied by
  the OS — is a visible warning plus demo frames, never a dead page.
- Every capability the CLI exposes is reachable from the browser: source and
  device, interval, model, Ollama URL, hazard cadence, de-dup, recording, the
  stored record, plus the modes, the language, one-shot describe, one question,
  run/pause and the health check.
- Nothing here needs a restart and nothing needs a second code path: the same
  `Engine`, the same `FrameSource` implementations, the same record file. The
  browser never receives camera bytes; the server opens the camera exactly as
  the CLI does.
- Reasoning and consequences: `DESIGN-DECISIONS.md` D34.

### X4 — Two people, two languages, one device (2026-12-11)

> The ask, paraphrased: two people who do not share a language stand in front of
> one PrivaticEye. One speaks; the other hears and sees the same sentence in
> their own language. A page must hold the whole conversation.

- Speech goes in and the **same sentence** comes out in the other language — not
  a summary, not an answer. Both directions work, and the pair is two settings,
  never a fixed pair.
- The path stays on the machine: a local speech-to-text model hears the
  microphone, a local text model writes the sentence, and both calls go to the
  Ollama endpoint the setup already names. No cloud API, no account, no
  telemetry, and nothing new to install.
- It is **not** an assist mode. A conversation has no frame, no timer and no
  repeat to mute, so it is a module beside the engine with its own settings keys
  and its own event (`packages/core/src/conversation/`). Reasoning: D42.
- A page holds the whole conversation newest-first, and **Live** holds the last
  exchange, because a person who pressed a button needs to know it worked.
- A turn is one exchange at a time, spoken in each line's own language. Nothing
  the model "thinks" may be spoken or shown: the text path uses the same strip
  floor as a vision answer (D3/D4), and an answer that fails the check is shown
  with the reason instead of being read aloud.
- A recording is not kept. The record stores both sentences of an exchange, in
  text, in the same opt-in file as the analysed frames — and a broken
  conversation never breaks an analysis.
- Reasoning and consequences: `DESIGN-DECISIONS.md` D42–D46.

### X5 — One room, several languages, no pairing (2026-12-22)

> The ask, paraphrased: a conference session should run the whole time. One
> person speaks in one language; everyone in the room reads the same talk in
> their own language, on their own phone, with nothing to install and nothing to
> pair. Some of them want it read aloud. And a speaker in a dialect — Egyptian
> Arabic, for example — should be able to have it come out as the standard
> variety.

- The room is read **continuously**: no button per sentence. The browser records
  the room once and ships the audio; the server cuts it into utterances on
  silence and answers each one. Reasoning: D48.
- Every listener chooses their own language on their own device. One page shows
  the room, the channels, and the follow and speak switches, and a listener who
  joins mid-room can scroll back through what was already said.
- **Follow and speak belong to the browser**, not to the server: one shared row
  would let one listener change what every listener hears. The captions, the
  room's variety and the channels are the server's.
- Captions are required, speech is optional, and both are per listener. A caption
  is read in its own variety's language, and a caption that was not really
  produced is never read out.
- The input is the room: the browser's microphone, which is also how the audio of
  an online meeting is captured when the machine routes it. No network camera, no
  credentials, nothing new to install.
- A dialect is a **variety**, not a language: it is declared in one table with the
  standard form it maps to, and turning it is a stated rewrite with its own
  checks — not a translation, so the language table is untouched. The rewrite,
  check and any language finishing step run once per segment. A rewrite that
  fails is shown as `source-only` with its named rule, never as the standard form.
  Reasoning: D49.
- A session is a module beside the engine with its own settings keys and its own
  events, not an assist mode (D47), and one session per process: the room belongs
  to the place, not to the tab.
- The audio and text of a session can be kept in a folder, to check the captions
  and to compare models on them. Off unless someone switches it on, and the page
  says while it is on (D52).
- Reasoning and consequences: `DESIGN-DECISIONS.md` D47–D52.

### Acceptance criteria (original)

| #   | Check                                                                                                           | Status                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| A1  | `pnpm demo` narrates synthetic frames with no camera and no permissions                                         | ✅                                                                               |
| A2  | `pnpm run once -- --plain --mute` prints one sentence and exits 0                                               | ✅                                                                               |
| A3  | `pnpm check` reports the whole environment in one screen                                                        | ✅                                                                               |
| A4  | Live webcam run produces spoken sentences and quits cleanly, leaving no orphaned `ffmpeg`                       | ✅                                                                               |
| A5  | Modes switch live; hazard interrupts                                                                            | ✅ (interrupt ladder unit-tested)                                                |
| A6  | Nothing the model "thinks" can be spoken                                                                        | ✅ (D3/D4, `ollama.test.ts`)                                                     |
| A7  | Repeated identical frames produce one sentence, not a loop                                                      | ✅                                                                               |
| A8  | Bad flags exit 2 with generated help; runtime failure exits 1                                                   | ✅                                                                               |
| A9  | With recording on, the last picture and the earlier ones are viewable with the exact input and output           | ✅ (`--record` + `--history-list`; newest rows on `/`, the browser on `/record`) |
| A10 | Recording off leaves the app unchanged: no file, no rows, a clear message instead of an empty list              | ✅ (both hosts)                                                                  |
| A11 | The web app switches to the real camera while running, and a camera that will not open still demos              | ✅ (D34, `VERIFICATION.md`)                                                      |
| A12 | Every CLI capability is reachable from the browser; only the record file's path and cap stay startup-only       | ✅ (the pages in `REFERENCE.md`, `VERIFICATION.md`)                              |
| A13 | One person speaks and the **same sentence** arrives in the other language, in both directions                   | ✅ (D42–D46, `conversation/*.test.ts`, `VERIFICATION.md`)                        |
| A14 | The whole conversation is on one page newest-first and the last exchange is on Live                             | ✅ (`/talk`, `state.lastTurn`, `VERIFICATION.md`)                                |
| A15 | Nothing of a turn leaves the machine: the browser records, a local model hears, a local model answers           | ✅ (`getUserMedia`, `POST /v1/audio/transcriptions`, no new dependency)          |
| A16 | An answer that was not really produced — nothing heard, wrong script, not a translation — is never read aloud   | ✅ (`speak: false` + the reason, `translate.test.ts`)                            |
| A17 | One recording of the room yields one caption per utterance, with no button per sentence                         | ✅ (D47/D48, `segment.test.ts`, `session.test.ts`)                               |
| A18 | Each listener follows their own channel and decides on their own whether it is read aloud                       | ✅ (D50, `/conference`, `conference-settings.test.ts`)                           |
| A19 | A declared dialect runs one standard-form stage per segment; a refusal is never passed off as the standard form | ✅ (D49, `variety.test.ts`, `session.test.ts`)                                   |
| A20 | A silence is explained: a dropped chunk, an over-budget stage and a refused rewrite each name their reason      | ✅ (`sessionGap`, `sessionSegment`, `session-routes.test.ts`)                    |

---

## 2. Re-architecture requirements (this round)

> Re-architect the project so the implementation is of a library and add a web
> application that uses it. Keep things simple but very well organized and
> structured for expandability. And always perform double checks and testing.
> Use pnpm and turbo repo for the repo. Use next.js for the front end. The
> project is still a PoC and does not need to have yet any user authentication.
> Take your time and plan then implement, review, test then review again. Do not
> perform any Git operations.

### M1 — The implementation is a library

- `@web3web4/privatic-core` holds the entire engine and is consumable by any Node host.
- No terminal, HTTP, keyboard or `process.exit` knowledge inside core.
- Host seams are injected, not assumed: logger level + sink
  (`setLogLevel`/`setLogSink`), `FrameSink` for frame archival, event
  subscription for output, `EngineOptions` as plain data.
- The published surface is explicit: an `exports` map with `.`, `/modes`,
  `/types`, `/package.json`; `sideEffects: false`; **1 runtime dependency**
  (`sharp`).

### M2 — Two hosts consume it, neither privileged

- `packages/cli` reproduces the original tool's behaviour (help text byte-stable
  apart from the npm→pnpm wording the new toolchain requires).
- `apps/web` is a first-class second host: same engine, different I/O.
- Hosts never import each other; both go through the published subpaths.

### M3 — Web application on Next.js

- App Router, no auth (PoC), no client-side secrets, no external services.
- One engine per server process shared by every tab — the camera and the local
  model are single-tenant.
- Server pushes state over SSE (`/api/events`) with a heartbeat; commands come
  back as small JSON `POST`s (`/api/command`); the latest frame is an in-memory
  WebP served at `/api/frame.jpg`.
- Speech in the browser via `speechSynthesis` — the server's `/usr/bin/say`
  would talk at whoever sits at the machine, and a tab is what the user has open.
- Configured by `PRIVATIC_*` environment variables: a `next start` process has
  no flag parser. X3 moved everything except the record file's path and cap onto
  the page can change, so the environment now sets the starting point, not the limits.

### M4 — pnpm + Turborepo

- `pnpm-workspace.yaml` (`packages/*`, `apps/*`), `packageManager` pinned so
  `corepack enable` reproduces the toolchain, `pnpm-lock.yaml` committed.
- `turbo.json` task graph: `build` (`dependsOn ^build`, cached outputs `dist/**`
  and `.next/**` minus `.next/cache/**`), `typecheck`/`test` (`^build`), `dev`
  (persistent, uncached).
- Root scripts are user-facing aliases (`demo`, `start`, `once`, `check`,
  `devices`, `web`) over `pnpm --filter`; `build`/`dev`/`typecheck`/`test`/`clean`
  run through turbo.

### M5 — Simple, organised, expandable

- Small files with one job each; contracts in one place (`types.ts`,
  `shared/protocol.ts`); composition roots obvious (`main.ts`,
  `server/session.ts`).
- New host = implement `FrameSource` + a speech adapter + a render loop; nothing
  in core changes. The web app is the proof of that claim.
- New assist mode = **2 edits** in core (the `AssistMode` union + one `MODES`
  row), 0 in either host: CLI help, key bindings, tab-cycle and the web mode picker
  are all derived from `MODES`/`MODE_ORDER` (D15/D16).

### M6 — No user authentication

Deliberately absent. The web server binds to `127.0.0.1` (see the `dev`/`start`
scripts in `apps/web/package.json`), so the missing auth is not an exposure. Any
deployment beyond localhost must add auth first — recorded as a non-goal rather
than an oversight in `DESIGN-DECISIONS.md` D21.

### M7 — Plan → implement → review → test → review again, and no Git operations

- Every claim in these docs is backed by a command that was actually run
  (`VERIFICATION.md`).
- Review passes were performed after the tests went green; they found and fixed
  real defects (`VERIFICATION.md` lists the eleven, including four pre-existing
  core defects fixed under D27).
- **No Git-mutating command was run** — no add, commit, branch, checkout, stash,
  reset or push. Read-only inspection (`git show`, `git log`, `git status`,
  `git diff`) was used to prove moved files were byte-identical to the original
  implementation.

### Acceptance criteria (re-architecture)

Figures below are what the gates reported when the round was accepted, not the
current totals.

| #   | Check                                                               | Status at acceptance                                                  |
| --- | ------------------------------------------------------------------- | --------------------------------------------------------------------- |
| B1  | `pnpm install && pnpm build` green                                  | ✅ turbo 5/5 tasks                                                    |
| B2  | `pnpm typecheck` green in all packages including tests              | ✅ 8/8 tasks                                                          |
| B3  | `pnpm test` green                                                   | ✅ 669 tests (core 310 · cli 88 · history 22 · settings 14 · web 235) |
| B4  | Core has exactly 1 runtime dependency and an explicit `exports` map | ✅                                                                    |
| B5  | CLI behaviour unchanged (help text, exit codes, flag aliases)       | ✅ 84 CLI tests                                                       |
| B6  | Web app runs the real engine and streams captions to a browser      | ✅ curl + Playwright                                                  |
| B7  | Web app releases the camera on `SIGTERM`/`Ctrl-C`                   | ✅ `instrumentation.ts` + SIGTERM test                                |
| B8  | No stray `ffmpeg` / `say` / `next-server` after runs                | ✅ process check empty                                                |
| B9  | No auth code, no third-party requests from the web app              | ✅                                                                    |
| B10 | Repository untouched by Git operations                              | ✅                                                                    |

---

## 3. Standing instructions (S-block)

These were repeated by the user across turns and outrank convenience.

- **S1 — Double-check and test.** Never report something as working without
  having run it. Prefer the smallest command that actually exercises the change,
  then re-check with the real thing (a browser, a live webcam frame).
- **S2 — Shut down everything you start.** After any run:
  `ps -eo pid,etime,command | grep -E "dist/main|next-server|speech-server|ffmpeg|/usr/bin/say" | grep -v grep`
  must be empty. Kill by PID; **never** `killall`/`pkill` by name — it silences
  VoiceOver and other apps, which the user complained about specifically.
- **S3 — Nothing the model "thinks" may ever be spoken.** Chain-of-thought must
  be stripped at the client, and the fallback must be silence, not a leak.
- **S4 — Keep the dependency count honest.** Core stays at 1 runtime dependency;
  it is the reason a mobile port is a port.
- **S5 — No Git operations.** Not commits of the work, not branch changes, not
  cleanup. If a step seems to need one, stop and ask.
- **S6 — Don't stop until finished.** Finish the whole deliverable — code,
  tests, both review passes, documentation — rather than only the interesting part.

---

## 4. Non-goals (explicit)

- User authentication, accounts, multi-tenancy, session persistence across
  restarts (PoC; see D21).
- HTTPS / public deployment of the web app. localhost only.
- Cloud database, ORM, queue, or any stateful **service**. The engine itself is
  in-memory; the only stored state is the opt-in local SQLite analysis record
  (X2 / D32), which is a file in the user's home directory, not a server.
- A hosted, multi-tenant service or provider-specific cloud inference integration.
  The configurable Ollama endpoint can be remote and receives the data sent to
  its models.
- Audio post-production, meeting minutes, podcast editing, voice cloning or a
  text-to-speech service for other apps. Conference audio and caption files can
  be saved explicitly for evaluation.
- Publishing `@web3web4/privatic-core` to a registry — the `exports` map is correct for
  it, but no publish pipeline exists.
- Mobile builds. The interfaces and the web host prove the port is possible; the
  Swift/Kotlin work is out of scope.
- Accessibility certification of the web HUD. It uses real buttons, keyboard
  shortcuts, `aria-live` captions and honours `prefers-reduced-motion`, but it
  has had no screen-reader pass and no automated audit.
- Replacing `ffmpeg` or Ollama with alternatives.

## 5. Known gaps carried forward

- No camera but this Mac's built-in one has ever been tested. The previous
  "network camera unverified" gap was resolved by deleting the code (X1/D28):
  what is left is either tested against hardware or needs no hardware.
- Four suspected latent core bugs found during review are now fixed, each with a
  regression test (D27). That entry records what they were and the one place where
  the fix deliberately deviates from the original behaviour.

---

## 6. PrivaticAI setup agent

A separate macOS application under `apps/setup-agent`. It sets up PrivaticEye on
the customer's computer, for live captions or for assistive vision. It does not
change the terminal or web hosts.

- **Local only.** The server listens on `127.0.0.1`, and its API accepts only
  requests addressed to `127.0.0.1` or `localhost`. The model server address is
  fixed to this computer.
- **Reading the need.** A local model reads the customer's own words. Code keeps
  a value only when its quote comes from the message and is about that fact. A
  later message fills missing facts and never replaces one. Code asks for every
  missing fact with buttons, which also work with no model. The customer sees
  what was understood, can change each fact, and confirms it.
- **Deciding.** Captions and vision each have their own model and steps, and a
  step of the other one is refused. Any other need, an unclear need, unclear data
  rules, another operating system or a full disk go to a consultant.
- **Captions.** They work in English, German, Turkish and Arabic. The customer
  and the consultant are told so. The consultant is also told that each room
  needs its own computer and that phones of the audience cannot open the
  captions.
- **Computer.** The customer keeps this computer or buys a new or a used one.
  The agent offers a MacBook Pro with a Max chip, a Mac Studio with an Ultra
  chip, or a PC with an RTX 4090 or 3090 Ti. For a purchase a fixed rule
  recommends the MacBook Pro for captions or for one person, and the Mac Studio
  for more people who use vision. The consultant can change it.
- **Prices.** The agent reads no market site and sends nothing to one. It builds
  the search link for the market the customer chose. The consultant enters the
  prices found there. Code shows their median with the market and date, and
  compares it with a budget where the currency rate is fixed.
- **No invented facts.** Hardware classes, markets and sizes come from
  `apps/setup-agent/src/data/catalog.json`. A missing price or fee reads "to be
  confirmed by the consultant". Speed is measured. A computer with less memory than the
  size of the model gets a warning for the consultant.
- **Two approvals.** A consultant, who holds `SETUP_CONSULTANT_CODE`, approves or
  rejects the proposal. The customer approves each step and sees its command,
  download size and source first. A changed answer ends the approval. There are
  no user accounts.
- **Safe steps.** The commands are fixed in code. The steps install Ollama and
  the model of the need, and build PrivaticEye from this repository with a
  launcher. An
  installed component is skipped. Nothing is removed, replaced or reconfigured.
  A running step shows its progress. A failed step says why and can run again.
- **Record.** The execution log holds events, results and times, and no customer
  message or answer. The state file holds the customer's words, and only the
  account that runs the agent can read it.

### Acceptance criteria

| #   | Check                                                                       |
| --- | --------------------------------------------------------------------------- |
| P1  | No step runs without a consultant approval that is still in force.          |
| P2  | An unsupported or unclear request reaches the consultant.                   |
| P3  | An installed Ollama, model or launcher is skipped and never changed.        |
| P4  | For vision, the synthetic check returns a sentence and the speed is shown.  |
| P5  | The customer's words are not in the execution log.                          |
| P6  | Every price shown comes from the consultant, with its market and date.      |
| P7  | The captions check shows a heard sentence, its caption and the word errors. |

`pnpm --filter @web3web4/privatic-setup-agent test` checks the code.
`pnpm --filter @web3web4/privatic-setup-agent eval` scores the local model.
