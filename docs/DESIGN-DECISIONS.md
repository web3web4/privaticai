# DESIGN DECISIONS

ADR-style record of the choices made, **including the ones that were discovered
the hard way**. Each entry: context -> decision -> consequences. If you are about
to change behaviour described here, read the entry first; several of these look
like things that could be simplified and are not.

---

## D1. Analyse the newest frame; never queue frames

**Context.** A local VLM takes 0.3 s to 13 s per frame. A camera produces a frame
every 66 ms. A queue would build a backlog of stale frames, and narrating a 12
second-old scene to a blind person is worse than narrating nothing.

**Decision.** `FrameSource.latest()` returns only the newest frame. The engine
tracks `lastAnalyzedFrameSeq` and skips unchanged frames. There is no buffer. A
slow model therefore means fewer sentences, never older sentences.

**Consequences.** Latency to the _current_ reality stays bounded. The related
rule inside the speech layer: if two utterances are already queued, a new normal
one is **dropped** (`speech.ts say()`), because talking about the past competes
with what the user can hear and touch right now.

---

## D2. One `FrameSource` contract, three implementations

**Context.** The brief needs the internal webcam now, cross-platform capture, and
a mobile port later. It used to name a specific network camera too; that was
dropped (D28).

**Decision.** One small interface (`Frame`, `FrameSource`) and implementations
`webcam` / `file` / `demo`. `WebcamSource` extends the exported
`FfmpegStreamSource`, so a device that delivers a stream rather than a frame is a
subclass, not a change to the contract.

**Consequences.** `--device` is a device index or a folder — never a URL, and
`--device http://…` is handed to ffmpeg and fails loudly. The mobile port
implements one interface and reuses everything else.

**Consequences.** `demo` exists specifically so the whole pipeline (engine,
prompting, de-dup, speech, HUD, exit codes) is testable with **no camera and no
macOS camera permission** — that is what made the end-to-end testing in
`VERIFICATION.md` possible. The mobile port implements one interface and reuses
everything else.

---

## D3. Chain-of-thought must never reach the speaker

**Context.** The first live version spoke sentences like "Okay, so the user wants
me to describe this image...". Root cause was two-fold: the reasoning text comes
back on a different field, **and** Ollama's `num_predict` counts _thinking_
tokens, so a small output limit truncated the answer while the thinking text was
still streamed.

**Decision.**

- Use `/api/generate` (not `/api/chat`): the answer arrives in `response` and the
  reasoning in `thinking`, so they cannot be confused. Text-only models still
  answer 400 "...does not support images", which keeps unsupported-model
  detection working.
- Send `think: false` **and** `thinking_budget: 0`, plus a terse anti-thinking
  line in the system prompt.
- Size the output budget as `num_predict = answerTokens + reserve`, where
  `reserve` (`--thinking-reserve`) is headroom for models that think anyway.
- If the answer comes back empty and the `thinking` field overflowed the reserve,
  retry **once** with a doubled reserve; `ReasoningOverflowError` is thrown if it
  still fails. The retry is skipped when the remaining deadline is under 8 s.

**Consequences.** Reasoning text is structurally unable to be spoken. The cost is
one extra retry in rare cases. Verbose anti-thinking prose was measured to be
_worse_ than a single terse line, so the prompt stays terse (S2).

---

## D4. `thinking_budget` is advisory, not enforced

**Context.** With ollama 0.33.3, `thinking_budget: 0` does not reliably stop a
reasoning model from thinking; it only nudges it.

**Decision.** Do not depend on it. Depend on `num_predict` headroom plus the
`thinking`-field check described in D3, and tune `reserve` **automatically by
model name**: 512 for reasoning variants, 0 for `-instruct`/non-thinking models
(`REASONING_VARIANTS`, `isReasoningModel()`). `packages/cli/src/config.ts` records which flags the
user typed explicitly (`explicit` set) so this auto-tuning never overrides an
explicit `--thinking-reserve`.

**Consequences.** The default model needs no reserve at all and answers in a
third of a second; switching to a reasoning model still works without hand-tuning.

---

## D5. Default model is `qwen3-vl:2b-instruct` (measured, not guessed)

**Context.** Standing instruction S3: use the fastest vision model available
locally.

**Decision.** Benchmarked on this M4 Pro (warm model, best of 3, 768 px frame):

| Model                      | Warm latency      | Notes                                     |
| -------------------------- | ----------------- | ----------------------------------------- |
| **`qwen3-vl:2b-instruct`** | **0.27 - 0.34 s** | 1.9 GB, 0 thinking tokens -> default      |
| `qwen3-vl:4b-instruct`     | 0.34 s best       | better answers, but 15-20 s outliers seen |
| `moondream`                | 0.08 - 0.21 s     | fastest, but output often garbled         |
| `qwen3-vl:4b` (reasoning)  | 4-13 s            | frequent thinking-token overflow          |
| `gemma3:1b`                | -                 | **text-only**, rejects images             |

**Consequences.** Narration is fast enough to feel live. Open question surfaced
in `--doctor`: the reasoning variant gives richer descriptions at ~10x latency;
if the user prefers that, `--model qwen3-vl:4b` plus automatic reserve tuning
already handles it. Remember that per-process cold start reloads the model (~4 s);
do not read cross-process `--once` timings as warm latency.

---

## D6. Two-layer de-duplication, with hazards exempt

**Context.** A stationary camera produced the same sentence forever; the naive
fix (exact string match) failed as soon as the model reworded the same scene
("A door." then "A door, on the left, open."). The opposite failure - suppressing
a changed hazard - is dangerous.

**Decision.** `Deduper` in `pipeline/dedup.ts` (extracted from the engine so the
rules can be read, and tested, on their own):

- exact layer: `nearKey()`, a normalised bag-of-words key, matched against
  `recent` within `--dedup-window` (default 20 s);
- fuzzy layer: `contentWords()` sets compared with `sharesMostly()`, which counts
  a repeat when >= 75 % of the **smaller** set is shared (so a short repeat of a
  longer sentence is caught, and a genuinely new longer sentence is not);
- `priority === 'high'` (hazard) skips the fuzzy layer: **over-warning beats
  under-warning**;
- digits are kept at any length so clock positions survive - "at 2 o'clock" must
  not be treated as a repeat of "at 3 o'clock".

The engine owns the two `check(text, fuzzy)` calls and the `reset()` on mode
change; the dedup window and gap stay its policy.

**Consequences.** Long stationary scenes go quiet after one sentence while real
changes still pass. The 75 % threshold is a judgement call and lives in one
function; measured with `--demo --duration 12 --interval 1`, which cycles 5
scenes and should print 4 distinct descriptions (one scene legitimately repeats).

---

## D7. Silence must be visible and counted

**Context.** In `read` / `find` / `person` / `hazard` modes an empty scene
correctly produces nothing, which looked like a broken app. Then `--once` exited
1 on a correct "none" answer.

**Decision.** `prompts.ts` has `isBareNone()` (a bare "None"/"none"/"-") and
`isNone()`; modes carry `canBeSilent`. Engine emits a `silent` event with reason
`no-result` or `empty`; the HUD shows `· nothing to report (mode)`; stats count
`noResult` and `empty`; the `--once` exit code is
`descriptions > 0 || noResult > 0 ? 0 : 1`.

**Consequences.** "Silence because nothing to report" and "silence because
something broke" are distinguishable on screen and in exit codes. A bare `None`
is never spoken (that was the original complaint: the voice said "None").

---

## D8. Deadline per frame, and the throttle is checked before recording

**Context.** A model can stall. A sentence about a step that was there 20 s ago
is a hazard in itself. Separately, the min-speech-gap throttle initially recorded
a sentence as "already seen" _before_ deciding to throttle it, permanently
swallowing it.

**Decision.** `--llm-timeout` (default 45 000 ms) is a hard deadline for the whole
round-trip including the retry; a late answer is dropped, never spoken late. In
`Deduper.check()`, the `minSpeechGapMs` (2 500 ms) check runs **before**
`recentWords.push()` / `recent.set()` so a throttled sentence stays eligible for
the next cycle.

**Consequences.** Nothing is ever spoken about a scene that is no longer current.
`minSpeechGapMs` is config/env only - there is deliberately no `--min-speech-gap`
flag yet (backlog).

---

## D9. Probe the camera for the flags it accepts

**Context.** On this MacBook the avfoundation capture hung / failed with
`-video_size`; only `-framerate 30 -pixel_format uyvy422 -i 0:none` works. Hard
coding that would break other machines; omitting it breaks this one.

**Decision.** `probeCaptureModes()` deliberately runs ffmpeg with
`-video_size 2x2`, which fails _on purpose_ and prints a "Supported modes:" table;
`parseCaptureModes()` reads it, `pickCaptureMode()` chooses the smallest mode that
covers the requested width, and `-video_size` is only sent when the probe proves
support.

**Consequences.** Works with an unknown camera on a first try. Cost: one extra
ffmpeg invocation at start. A leftover ffmpeg holding the camera makes a new run
hang silently - hence the shutdown rule in `AGENTS.md`.

---

## D10. Interrupt speech by killing only our own child

**Context.** A hazard warning must cut through a sentence being spoken. The
obvious implementation (`killall say`, `killall espeak-ng`) silences every other
application on the machine - including the user's screen reader.

**Decision.** `Speech.interrupt()` sends `SIGTERM` to the `ChildProcess` it spawned,
then schedules an **unref'd** 150 ms timer that sends `SIGKILL` if
`exitCode === null && signalCode === null`. There is deliberately **no** engine-level
`stop()` that kills by process name. `stop()` on the wrapper clears the queue and
interrupts only our child.

**Consequences.** VoiceOver and other TTS users are safe. The SIGKILL escalation is
required because a TTS binary that ignores SIGTERM would keep talking through the
app's exit, which is exactly the "loud leftover service" the user reported (S4).
macOS has no `timeout` binary - do not add one to test scripts.

---

## D11. Redact credentials from ffmpeg stderr (kept, after D28 removed the sources)

**Status.** Reduced in scope by D28: no source takes credentials any more, so
`redactUrl()` has no credentials to hide today. The rule and the helper stay.

**Context.** ffmpeg echoes its full input on stderr, so a URL that carried
`user:pass@` would leak the camera password into the HUD, logs and any copied
error text.

**Decision.** `redactUrl()` (`//user:pass@` -> `//***@`) is applied **per stderr
chunk as it arrives** in `ffmpegStreamSource.ts`, not only when the tail is read,
because chunk boundaries can split a URL in two.

**Consequences.** `errTail` and `lastErrorMessage` are safe to show/print even
for a future source that does carry a secret in its command line. When adding any
new logging of ffmpeg output, redact at the same boundary — that is the actual
decision worth keeping. The password-injection half of the original entry is
gone.

---

## D12. `--plain` never changes the log level

**Context.** `--plain` is used by every piped example in the README, and an
earlier `cfg.plain ? 'info' : ...` silently disabled the documented
`LOG_LEVEL=debug` workflow through a pipe - a debugging session that produced no
debug output and no clue why.

**Decision.** Log level comes from `LOG_LEVEL` only (`packages/cli/src/config.ts`).
`--plain` and `--quiet` affect presentation and cadence, never verbosity.

**Consequences.** `LOG_LEVEL=debug pnpm run start -- --plain | tee run.log` behaves as
documented. Related: undici wraps connection errors as `fetch failed` and hides the
reason in `e.cause`; the error paths unwrap `.cause.message` / `.cause.code`, so a
dead Ollama reports `ECONNREFUSED` instead of "fetch failed".

---

## D13. Background hazard pass is silent on "nothing"

**Context.** `--hazard-every 2` runs a hazard check between scene descriptions in
guide mode. Announcing its "nothing in the way" answer put a HUD line on every
other cycle and buried the real output.

**Decision.** `analyze(frame, mode, announceSilent)`; the background pass passes
`false`, so silence is counted but not emitted. The hazard pass runs **before** the
main mode pass so an obstacle preempts the description, and `tick()` re-checks
`nextAttemptAt` after it to avoid double-counting a failure.

**Consequences.** Guide mode shows one line per cycle; a real obstacle still
interrupts speech at `high` priority.

---

## D14. `sharp` is the only runtime dependency

**Context.** The POC needs JPEG resize/re-encode, HTTP, and process control. Node
has the last two. Everything else (frameworks, TTS libraries, RTSP clients) adds
native or platform-specific risk to a project whose whole point is portability to
Windows/Linux/mobile.

**Decision.** Keep dependencies at `sharp`. ffmpeg is a _detected external
binary_, not a bundled one: `FFMPEG_PATH` -> Homebrew paths -> PATH
(`.exe` on Windows). Speech uses the OS binaries directly.

**Consequences.** `pnpm install` is small and predictable; the port surface is a
list of external programs rather than a dependency tree. Cost: the user must have
ffmpeg for live capture (checked by `--doctor`, and not needed at all for
`--demo` or `--source file`).

---

## D15. Modes are data, not code

**Context.** Several assist modes with different prompts, verbosity and urgency.

**Decision.** `MODES` table in `prompts.ts`: each entry carries `key` (its
keyboard shortcut), `hint` (one-line help), `prompt`, `system`, `canBeSilent` and
`priority`. Everything else is **derived**: `MODE_ORDER` is the declaration
order, `MODE_BY_KEY` maps shortcut -> mode, `packages/cli/src/config.ts` builds
the `--mode` choices and the help block from `MODE_ORDER`, `main.ts` builds the
banner hint from the keys, `cli/src/ui/keyboard.ts` resolves presses through
`MODE_BY_KEY` and cycles with `MODE_ORDER`, and `apps/web` renders its mode bar
from `session.modeList()` while `use-hud.ts` cycles with `MODE_ORDER` imported
from `@web3web4/privatic-core/modes`. No `if (mode === ...)` branches anywhere; `normalize()`
strips quotes/prefixes the models habitually add.

**Consequences.** Adding a mode is **two** edits: the `AssistMode` union in
`types.ts` and one `MODES` entry — the `Record<AssistMode, ModeSpec>` type makes a
missing entry a compile error, and every surface (help, banner, keys, tab cycle)
follows automatically. This replaced an earlier four-place rule where the key
map and the help text were hand-maintained in `index.ts` / `config.ts` and drifted.
The monorepo split proved the idea out: the web host added a whole second UI
without touching the table.
`SYSTEM` keeps the voice rules identical across modes (one short sentence,
clock-position directions, no hedging, never answer "None" in prose).

---

## D16. `social` and `ask`: cover daily life, not just navigation

**Context.** The brief says the app helps a blind person with _daily life and
social interaction_; navigation is a small part. The original modes (`guide`,
`find`, `hazard`) were mostly wayfinding. Probing the model on real frames
showed it is actually good at the social/daily-life questions: expression and
mood ("thoughtful", 1.9 s), small label text (already handled by `read`), and
short factual answers about colour/count/state (45-70 ms warm).

**Decision.** Add `social` (how many people, what the closest person is doing,
apparent expression/mood) and `ask` (answer the _user's_ question, supplied with
`--question` / `PRIVATIC_QUESTION`). `ask` is one new concept, not N new modes:
`resolvePrompt(mode, question)` in `prompts.ts` appends the question to a fixed
frame that says "answer only from what is visible, else say none".

**Consequences.** Any question - "is my coffee empty?", "what does the sign
say?", "who is waving?" - works without new code, and the same dedup / silence /
deadline rules apply. Costs: `--question` is fixed at launch (typing a question
at runtime is a P1 item, see BACKLOG), and a question the frame cannot answer
must be recognised as silence - `isNone()` therefore also treats short
"cannot see / can't tell" prose as "nothing to report".

---

## D17. Terminal capability and help text are derived, not hand-written

**Context.** The refactor pass found the same knowledge written out four times:
ANSI escapes were inlined in the banner, the doctor, the logger and the HUD (so
piping output to a file produced `ESC[2mESC[0m` noise and `NO_COLOR` was
ignored in two of the four places), `helpText()` was a hand-maintained string
that duplicated every default already in the config defaults, and the key->mode
map existed in both `main.ts` and `config.ts`.

**Decision.**

- `packages/cli/src/terminal.ts` owns "is colour available" (`isTTY` and not `NO_COLOR`) and
  every escape sequence. Writers call `paint()` or `createAnsi()`.
- `packages/cli/src/config.ts` holds a `FLAGS` table (name, arg, env, default, description,
  section). `helpText()` renders it; a flag that is not in the table does not
  exist and is not documented. Prose blocks are `HELP_SECTIONS`.
- Per-mode metadata is single-sourced as of D15.

**Consequences.** **Intentional behaviour change:** colour is now suppressed when
stdout is not a TTY or `NO_COLOR` is set, where the banner and doctor previously
emitted escapes unconditionally. Everything else about `--help` is byte-identical
to the hand-written version — `VERIFICATION.md` keeps a captured copy precisely so
that diff can be re-run. The cost of the table is that a flag's help is a data
literal rather than a line of prose you can edit freely; that is the point.

---

## D18. Two credential mechanics, because `fetch` and ffmpeg disagree

**Status: superseded by D28.** `rtspSource.ts`, `snapshotSource.ts` and
`credentials.ts` were deleted, so neither mechanic exists. Kept (and numbered)
because the _reason_ still costs time if someone reintroduces an HTTP client with
credentials: ffmpeg wants userinfo in the URL, `fetch()` refuses exactly that URL
and wants an `Authorization` header. Do not "unify" the two again without
re-reading this. The original entry follows verbatim.

**Context.** `--username/--password` and credentials embedded in the URL both
have to work for `rtsp://` and `http://` cameras. The first attempt unified them
by splicing `user:pass@` into whichever URL lacked it. That is correct for ffmpeg
and **silently broken** for `fetch()`: undici rejects such a request with
`Request cannot be constructed from a URL that includes credentials`, so
`--source snapshot --device http://user:pass@host/snap.jpg` produced no frame and
exit 1 — a bug that shipped in the POC and was invisible without an auth-required
HTTP server to point it at.

**Decision.** `packages/core/src/sources/credentials.ts` keeps one policy ("`--username` /
`--password` fill in a URL that carries none", "userinfo in the URL wins") with
two exported mechanics:

- `embedCredentials()` for rtsp — percent-encodes and inserts userinfo, because
  ffmpeg only reads credentials from the URL;
- `extractCredentials()` for snapshot — returns a **credential-free** URL plus
  the decoded username/password, which `snapshotSource.ts` turns into an
  `Authorization: Basic` header. Decoding/encoding matters: a password containing
  `@` or `:` would otherwise truncate the host.

**Consequences.** Both URL shapes work for both sources. **Intentional behaviour
change:** snapshot with URL-embedded credentials went from broken to working (a
bug fix, not a regression). `redactUrl()` is still applied to the _original_ URL
wherever it is logged, so masking never depends on which branch ran. Do not
"tidy" this into one function — if a future HTTP client accepts userinfo URLs,
delete `extractCredentials()` and say why here.

---

## D19. The engine is a library; hosts are interchangeable

**Context.** The POC grew one composition root (`index.ts`) that knew about argv,
the terminal, the keyboard, ffmpeg, speech and exit codes. Adding a web front end
to that shape means either importing the CLI from a Next.js route (dragging raw
mode terminals and `process.exit` into a server) or copy-pasting the engine loop.
The brief asked for a library and a web app, so the copy was never an option.

**Decision.** Three packages, arrows pointing one way:

- `packages/core` — `@web3web4/privatic-core`, the engine, sources, vision, prompts,
  dedup, speech, `checkEnvironment()`. Exactly one runtime dependency (`sharp`,
  D14). Never imports a host, never reads `process.argv`, never writes stdout,
  never calls `process.exit`.
- `packages/cli` — flags, ANSI, raw-mode keys, `--save-frames`, doctor rendering.
- `apps/web` — env settings, `WebSession`, HTTP/SSE routes, React HUD.

Everything a host used to _be_ is now something a host _injects_: `Logger` via
`setLogSink()`, frame archiving via `FrameSink`, the vision client via
`Engine`'s constructor, the environment report via `checkEnvironment()`'s return
value. Turborepo wires the task graph (`build` depends on `^build`, so
`@web3web4/privatic-core` is compiled before either host); `workspace:*` keeps the hosts
pointing at the local core.

**Consequences.** The library is importable from a REPL, an app server or a test
without a terminal attached, which is why core has 136 tests to the CLI's 38 —
nearly all behaviour is now testable without a TTY or a camera. Costs: three
manifests and three tsconfigs instead of one; the core `exports` map must be kept
honest (`.` , `./modes`, `./types`), and hosts import `@web3web4/privatic-core` rather
than a relative path, so `pnpm build` must run before `pnpm --filter … start`.
The rule that keeps this from rotting: **if a second host would need it, it
belongs in core.** Two host-visible behaviours that were moved out of core during
the split (printing the doctor, `--plain` log-level coupling) are the standing
evidence.

---

## D20. `checkEnvironment()` returns a report; hosts decide how to render it

**Context.** `tools/doctor.ts` printed its findings and called `process.exit()`.
The web app needs the same knowledge — ffmpeg missing, model not pulled, wrong
architecture binary — but must show it in a panel, not on stdout, and must not
kill the server process.

**Decision.** `packages/core/src/tools/health.ts` exports
`checkEnvironment(opts?): Promise<HealthReport>`: `{ ok, checkedAt, items[], notes[], problems }`,
where each item is `{ status: 'ok'|'warn'|'problem', group, text, hint? }`. The
CLI's `doctor.ts` is a ~55-line renderer over that report. The web app caches it
(`HEALTH_TTL_MS = 15_000`), flattens it to `HealthDto`, and adds one note of its
own about who is speaking.

**Consequences.** One implementation of "is this machine ready" for both hosts,
and it is assertable in tests (24 tests in `health.test.ts`) without capturing
stdout. `notes` are deliberately separate from `items` — "the browser is speaking"
is worth telling the user but must not flip `ok` to false.

---

## D21. One engine per process, cached on `globalThis`

**Context.** A camera can be held by one reader. Next.js dev mode re-executes
server modules on every edit and can hold several route modules at once; a naive
`new WebSession()` per route would start a second `ffmpeg`, and the second one
hangs waiting for a device macOS will not share. Twelve open tabs must also not
mean twelve model calls per frame.

**Decision.** `getSession()` in `apps/web/src/server/session.ts` caches the
session on `globalThis.__privaticSession`. `WebSession` owns the
engine, a rolling caption/frame/log history, and fan-out to N subscribers with
per-subscriber throttling. It starts lazily (`ensure()` on the first subscriber)
and `close()` releases the camera **without discarding history**, so a later
subscriber can `ensure()` again.

**Consequences.** One camera, one model loop, N viewers; hot reload no longer
leaks a `ffmpeg` that blocks the next run. The `globalThis` property (rather than a
module-level `let`) is what survives the dev-server module cache. Cost: state is
process-global, which is exactly why there is no auth and no multi-user support
yet (D25 / M6) — a real deployment needs a session _per user_, not per process.

---

## D22. The web app defaults to `demo` and to silence

**Context.** The web host runs unattended in a browser. If its defaults were the
CLI's (`webcam`, speaking), the first `pnpm run dev` would demand camera
permission, likely fail, and start talking at the user uninvited.

**Decision.** `apps/web/src/server/settings.ts` defaults `PRIVATIC_SOURCE=demo`,
`PRIVATIC_INTERVAL=5`, `PRIVATIC_HAZARD_EVERY=0` and speech **off**
(`PRIVATIC_SPEAK=0|false|no|off` to disable, on to enable by default). Every
value has a `PRIVATIC_*`/`OLLAMA_*` env name documented in the README table.
`PRIVATIC_MODE` is validated with `isAssistMode()` rather than cast.

**Consequences.** `pnpm run dev` works with no camera, no permission dialog and
no noise, and the demo scenes make dedup and latency visible on purpose (D2/D5).
`settings.speak` is only a _first-run default_: the browser's own toggle wins
once the user touches it, and that override is persisted client-side. The CLI
keeps its own interval default of 4 — the two hosts have different ergonomics and
that difference is documented rather than unified.

---

## D23. Server→browser is Server-Sent Events, browser→server is POST

**Context.** The HUD needs a stream of sentences, counters and log lines from a
long-running server loop. Alternatives: WebSocket (needs an upgrade handler, a
reconnect protocol, and a bidirectional channel nothing asked for), polling
(fine for `/api/state`, terrible for the "new frame" cadence), or Next.js RSC
streaming (server-rendered, so it cannot drive a live control surface).

**Decision.** `GET /api/events` returns an SSE stream of `ServerEvent` JSON
objects: an initial full `state`, then `mode | caption | silent | stats | frame |
log | health`, plus a 15 s heartbeat comment so proxies and Safari do not
idle-close it. Commands go the other way as `POST /api/command` with a
`ClientCommand`, validated by `validateCommand()` in `server/http.ts` — the only
place client input is judged. All routes declare `runtime = 'nodejs'`.

**Consequences.** `EventSource` reconnects by itself, the payload is plain JSON
in one channel (there are no SSE `event:` names to parse), and the command path
stays an ordinary request/response the browser can retry. The protocol is one
dependency-free file, `src/shared/protocol.ts`, imported by both halves with a
**type-only** import of core so the mode union never drags the Node engine into
the client bundle. Cost: no back-pressure and no per-event ids, so the client
dedupes by `seq` and the server throttles per subscriber instead.

---

## D24. Speech in the browser stays in the browser

**Context.** Core already owns a mature speech stack (queue, interruption,
per-OS engines, voice/rate). The tempting "reuse" is to run `/usr/bin/say` on the
server. That speaks out of the _server's_ speakers — silent for a remote tab, and
double-speaking when the tab is on the same Mac. It also collides with VoiceOver.

**Decision.** `apps/web/src/components/speech.ts` uses `SpeechSynthesis` and does
**not** implement core's `SpeechEngine`. Latest-caption-only queue (a backlog of
sentences about the past is worse than a skipped one), the on/off toggle persisted
in `localStorage`, and `speechSupported()` is evaluated **after mount**, never
during render.

**Consequences.** Audio follows the user, and browsers' own voices mean Windows
and ChromeOS users get good voices for free. Two traps are now locked by tests:
calling `speechSupported()` during render caused a React hydration mismatch
(error #418) because the server has no `speechSynthesis`, so it is set in a mount
effect; and browsers refuse to speak before a user gesture, so the server default
(D22) is applied as a _preference_, not as an autoplay. The hazard interrupt of
D10 has no browser equivalent — a warning waits for the current utterance to
finish; documented in BACKLOG.

---

## D25. No authentication, and the server binds to localhost

**Context.** The brief says the PoC needs no user authentication. But this server
holds a camera, spawns `ffmpeg`, and makes the machine talk — an open LAN port is
a privacy problem, not a missing feature.

**Decision.** No accounts, no sessions, no CSRF, no rate limiting. The
mitigation is structural: `dev`/`start` scripts are `next dev|start -H 127.0.0.1
-p 3000`, the server makes no outbound calls except the configured Ollama URL, and
`/api/frame.jpg` is `private, no-store`-adjacent rather than CDN-cacheable.

**Consequences.** Anyone or anything able to reach port 3000 on this machine can
drive the camera — acceptable while the process is started by hand for a demo,
unacceptable the moment it is exposed. Before that: authentication, a session per
user (which requires undoing D21's process-global engine), `Authorization` on
every route, and HTTPS. This is the one decision in this file that is a
_ticket_, not a design.

---

## D26. `describeNow(mode?)` is one-shot; only `setMode()` is sticky

**Context.** Core's `describeNow(override)` describes the next frame in another
mode and then returns to the standing mode — that is what the CLI's `space` and
`f`/`p`/`s`/`h` keys rely on. The first `WebSession.describeNow()` wrote the
override into the engine's current mode and broadcast a `mode` event, so clicking
"Describe now → person" in the browser silently _left_ the app in `person` mode.
Same button, different meaning in the two hosts.

**Decision.** Both hosts mirror core: `describeNow(modeOverride)` never writes
the standing mode and suppresses the background hazard pass for that tick;
`setMode()` is the only call that changes it and the only one that broadcasts
`mode`. `apps/web/test/session.test.ts` locks the non-sticky behaviour, and
`server/http.ts` rejects an unknown mode on a `describe` command instead of
silently dropping it.

**Consequences.** One-shot "peek at another mode" versus sticky "switch mode" is
now a single documented rule across CLI, web and core. The generalisation, which
is worth keeping: **the web host is a peer of the CLI, not a thin view** — when
they disagree about engine semantics, core is right and the host is wrong.

---

## D27. Four core engine defects fixed in place, with a regression test each

**Context.** After the monorepo split, the engine and the Ollama client were read
line by line rather than run. Four defects were found that no test at the time
would have caught, and one of the fixes was itself wrong the first time:

1. `engine.ts` parked itself permanently after a model that cannot take images
   (`visionBroken = true`) and **never un-parked** — not even after a successful
   manual describe, so one bad model answer muted the app until restart.
2. The post-hazard cooldown guard in `tick()` ran even when `force` was set, so a
   key press or `describeNow()` inside the cooldown window was silently ignored.
3. `ollama.ts` `ping()` treated _any_ HTTP response as "Ollama is up", including
   `500` and `404`, so `--doctor` reported a healthy server that could not serve.
4. The per-request deadline clamp was `Math.max(1_000, timeLeft)`: when less than
   a second remained it slept a second anyway and overran the caller's
   `timeoutMs`; an aborted request surfaced as a generic fetch error instead of a
   timeout.

**Decision.** Fix all four in core, each with a test written to fail without it
(`packages/core/test/engine.test.ts`, `ollama.test.ts`):

1. `tick()` returns early while parked **unless** forced, and the success path
   resets `consecutiveFailures`, `nextAttemptAt` **and** `visionBroken`.
2. The cooldown guard is `if (!force && Date.now() < this.nextAttemptAt) return`.
   A key press is never ignored — a deliberate deviation from the POC, which
   dropped it, and the one place where the CLI's "respond now" contract beats the
   back-off schedule.
3. `ping()` requires a 2xx status.
4. The clamp is `Math.max(0, timeLeft)` with an immediate abort at `timeLeft <=
0`, and an `AbortError` becomes a private `VisionTimeoutError` whose message
   `describe()` reports honestly instead of rethrowing the abort verbatim.

**Consequences.** The loop now recovers by itself: after a park, a forced
describe that succeeds re-arms the scheduled analysis. That last part is the
lesson — the first version of fix 1 cleared the park only in the catch-and-reset
path, so the engine stayed parked until a failure happened _again_. The
regression test pushes a frame with a **new** `seq` (a same-`seq` tick returns
early on the "nothing new" guard, which is what hid the defect from the first
test). Three of the four were invisible to unit tests that stub the happy path;
if you add a defect-class test anywhere, add it to the failure paths.

---

## D28. No network cameras: the app only uses cameras it can directly access

**Context.** The POC was built around a V720/"Naxclow" IP camera on the LAN. That
camera was never reachable during development, so `rtspSource.ts` and
`snapshotSource.ts` were only ever proven against hand-written stub servers — they
carried credentials, URL building, Basic-auth headers, HLS playlist parsing and
MJPEG multipart handling, none of which could be tested against the real device.
The brief now asks for the camera(s) the app can easily and directly access.

**Decision.** Delete `rtspSource.ts`, `snapshotSource.ts` and `credentials.ts`
plus their tests, and reduce the source list to `webcam | file | demo` in core,
the CLI flags, and the web settings. Removed with them: `--username`/`--password`,
the `--device`-looks-like-a-URL auto-detection, and `firstImage()`/`isPng()` in
`imageUtil.ts` (only the snapshot source used them). The web host's
`WEB_SOURCE_KINDS` and the CLI's `SOURCES` shrank to the same three names.

**Consequences.** `WebcamSource extends FfmpegStreamSource` and that base class
**stays**: it is the exported extension point for any future stream-shaped device,
and it is what keeps D11's redaction meaningful. Its `mjpeg` _output_ format and
the v4l2 `-input_format mjpeg` grab are unrelated to IP cameras and were kept.
Users who really want a network feed still have two honest routes: point ffmpeg
at it themselves and pipe, or implement a `FrameSource` subclass — that is exactly
what §7 of `ARCHITECTURE.md` is for. What was lost: no camera sits on a tripod
away from the machine, and no multi-camera setup. What was gained: ~110 fewer
lines of source code, no credential handling to get wrong (D18), nothing on the
LAN listening or dialing out, and every source in the repo is now one that was
actually run against real hardware.

## D29. Org engineering standards adopted in full; the org cloud stack stays out

**Context.** The repo diverged from `web3web4/.github` on several points at once
(no `dotenv-cli`, no ESLint/Prettier, hand-written CSS, hand-rolled env parsing,
no CI quality matrix). The `agents-instructions/` reference called these
"deliberate divergences", reading "local" as "local-only" and concluding the org
stack did not apply. The brief is now explicit: comply with the company
standards, and where a rule genuinely cannot apply, say why.

**Decision.** Adopt everything that is applicable. `dotenv-cli` loads one root
`.env.local` in the host wrapper scripts (`dotenv -e ../../.env.local`); a real
shell environment still wins, a missing file is tolerated. ESLint 9 flat config
and Prettier live at the root (the org preset is not published yet, so the root
config _is_ the shared config), plus markdownlint and a `ci.yml` quality matrix
(build · typecheck · lint · format:check · lint:md · test). Zod validates env
input in both hosts and the web `command` body. The web HUD's 500-line
hand-written stylesheet became Tailwind v4 utilities over a `@theme` token set.
Zod and Tailwind went to the **hosts** only — core keeps exactly one runtime
dependency (S4).

**What stays out, and why.** Supabase and Vercel are _applicable-later_, not
rejected: there is no account, database or deployment to attach them to while
the product is a local-first POC, and attaching them anyway would add a network
dependency the requirements forbid. Playwright (e2e) is applicable-later for the
same reason — it needs a deployed target; the existing vitest + manual
curl/Playwright-ad-hoc verification covers the current surface. Husky pre-commit
hooks are optional in the org standard and CI enforces the same gates, so they
were skipped to avoid a per-clone install step. The shared `@web3web4/eslint-config`
is pending publication; when it appears, `eslint.config.mjs` becomes
`import preset from '@web3web4/eslint-config'`. The opt-in `local-llm` standard
is not adopted: it governs how coding agents delegate reasoning to a local
endpoint on the developer's machine, which is a per-machine choice, and
privaticai's product already _is_ the local-LLM use-case. Prettier formats this
repo's Markdown (the org's "no Prettier for docs" note is scoped to the
standards repo itself); markdownlint gates structure, Prettier keeps wrapping
stable, and `format:check` covers both.

**Consequences.** R1 is restated as local-**first** (the shipped path is
offline) rather than local-only, because the standard it constrains is product
behaviour, not tooling. `tailwindcss` and `@tailwindcss/postcss` are dev-only
dependencies: the shipped CSS is compiled at build time, so a mobile or
embedded port drops the toolchain and keeps the stylesheet. The whole repo was
reformatted by Prettier in one pass, which makes that commit unreviewable by
design — review the functional diffs instead. Element-level control styling
(buttons, selects, inputs, focus ring, 44px targets) deliberately stays in
`@layer base` rather than being repeated as utilities, so a new control is
accessible by default.
