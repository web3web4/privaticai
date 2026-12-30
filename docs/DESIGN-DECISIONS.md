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
a mobile port later. A source must therefore be reachable by the machine itself,
with no credentials and no network (D28).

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
  `recent` within `--dedup-window` (default 20 s). The key is built from Unicode
  letters and digits and drops combining marks, so a sentence in any shipped
  language has a key and a re-voweled repeat of a sentence is still the same
  key. An utterance with no letters and no digits at all has no key: repeating
  it is not a repeat, and only the speech gap applies to it;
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
flag.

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
`MODE_BY_KEY` and cycles with `MODE_ORDER`, and `apps/web` renders its mode picker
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
deadline rules apply. Costs: `--question` is fixed at launch (a blind person cannot
type a new question at runtime), and a question the frame cannot answer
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

**Consequences.** Colour is suppressed when stdout is not a TTY or `NO_COLOR` is
set, so redirected output stays readable. The cost of the table is that a flag's
help is a data literal rather than a line of prose you can edit freely; that is the
point — one table shared by the parser and the help text cannot drift, while two
lists maintained separately always do.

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

Everything a host controls is _injected_: `Logger` via
`setLogSink()`, frame archiving via `FrameSink`, the vision client via
`Engine`'s constructor, the environment report via `checkEnvironment()`'s return
value. Turborepo wires the task graph (`build` depends on `^build`, so
`@web3web4/privatic-core` is compiled before either host); `workspace:*` keeps the hosts
pointing at the local core.

**Consequences.** The library is importable from a REPL, an app server or a test
without a terminal attached, which is why `packages/core/test` holds 293 of the
repo's 669 tests — nearly all behaviour is testable without a TTY or a camera.
Costs: three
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
CLI's `doctor.ts` renders that report. The web app caches it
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

**Consequences.** One camera, one model loop, N viewers, and a production server
that does not restart on edit — so a launching `ffmpeg` cannot be abandoned
mid-startup and leave the camera locked. The `globalThis` property (rather than a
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
effect — the same mismatch, from a nav row that a runtime answer removed, is what
D40 keeps out of the shell; and browsers refuse to speak before a user gesture, so the server default
(D22) is applied as a _preference_, not as an autoplay. The hazard interrupt of
D10 works in the browser too: `speak()` calls
`speechSynthesis.cancel()` for a `high` priority sentence, so a warning cuts off
the current utterance.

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
away from the machine, and no multi-camera setup. What was gained: less source
code, no credential handling to get wrong (D18), nothing on the LAN listening
or dialing out, and every source in the repo is now one that was actually run
against real hardware.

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
and Prettier live at the root as the shared config — the org does not publish an
ESLint preset to import — plus markdownlint and a `ci.yml` quality
matrix (build · typecheck · lint · format:check · lint:md · test). Zod validates env
input in both hosts and the web `command` body. The web HUD's hand-written
stylesheet became Tailwind v4 utilities over a `@theme` token set.
Zod and Tailwind went to the **hosts** only — core keeps exactly one runtime
dependency (S4).

**What stays out, and why.** Supabase and Vercel are not rejected: they are the
org's account, database and deployment layers, and the product has no account,
no cloud database and no deployment — the requirements forbid a network
dependency in the shipped path. The rule binds that path, not the org stack
itself: a hosted web service built on this engine may use Supabase, Next.js and
Vercel, while the local path stays offline-capable and the library dependency
counts (S4) stay untouched. The analysis record (D32) is a local file, not a
service: `node:sqlite` in-process, nothing to deploy and nothing to log into. Playwright (e2e) needs a deployed target, so it has nothing to
drive; the current surface is covered by vitest plus manual curl checks. Husky
pre-commit hooks are optional in the org standard, and CI enforces the same
gates, so they are skipped to avoid a per-clone install step. The optional
`local-llm` standard (agents delegate bulk development sub-tasks to the
company's local LLM) applies to this repo's development work; adopting it takes
a per-machine endpoint and key in `~/.config/web3web4/local-llm.env`, which
lives outside the repo. Prettier formats this repo's Markdown (the org's "no Prettier for docs" note is scoped to the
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

---

## D30. The generated ffmpeg argv is a behavioural surface

**Context.** `WebcamSource` and `FileSource` build their command line in
`buildArgs()`, and subclasses adjust it. The first attempt at a fast-mode filter
chain mutated the parent's array and located `-vf` with `indexOf()` — a change that
no test could see, because no test asserted the command line, and that silently
produced a different pixel path on the camera.

**Decision.** Treat the argv `buildArgs()` returns as part of the contract.
Customise the filter chain by overriding `videoFilter()`, never by editing the
parent's result or searching for a flag position. After any refactor that touches
capture, print `buildArgs().join(' ')` for the no-filter, fast-mode and slow-mode
cases and compare byte-for-byte with the previous build.

**Consequences.** The flag order is load-bearing: D9's accepted combination is
position-sensitive, so a reorder can hang the camera rather than fail. The same
build is read twice across ffmpeg majors — ffmpeg 9 prints the output of `-version`
on **stdout** while older builds use stderr, so a version probe must read both
streams.

---

## D31. CLI flags are strict; environment values are forgiving

**Context.** Both hosts read the same settings from two places, and a bad value
arrives differently from each. A mistyped `--interval` is a typo in front of the
person typing it. A bad `PRIVATIC_THINKING_RESERVE` usually comes from a shell
profile, a `.env.local` left over from another project, or a platform default that
was valid on someone else's machine — and the app is an accessibility tool that has
to start.

**Decision.** Validate the two paths differently, on purpose. Numeric flags are
range-checked at parse time and a value outside the range exits 2 with the range in
the message, next to the generated help (D17). Environment values are parsed
leniently and fall back to the documented default when they do not parse, so a
broken profile never prevents startup; `--doctor` and the web Environment panel show
the value actually in use. Boundary input crossing into the domain is still validated
with Zod in both hosts (D29) — this asymmetry is about parse-time strictness, not
about skipping validation.

**Consequences.** The same wrong number produces two different outcomes depending on
where it came from, which looks like an inconsistency until you read this entry. Do
not "unify" the two paths. A missing required companion flag is a usage error, not a
runtime one: `--source file` without `--device` exits 2 with
`--source file needs a folder of images: --device ./photos`, because the older
fallback to a non-existent `demo/frames` path made a missing flag look like a missing
asset and cost an exit-1 debugging session.

## D32. The analysis record is a local SQLite file, opt-in, and capped

**Context.** Improving the descriptions means seeing what the model was actually
shown and what it was actually told. Neither host keeps that: the frame is
dropped after analysis, and the prompt is rebuilt from the `MODES` table plus the
live language, so a prompt edited later silently changes what an old sentence
appears to mean. Debugging meant re-running a scene and hoping.

**Decision.** `packages/history` keeps one row per analysis in a SQLite file at
`~/.privatic/history.db`: the output text, the outcome, the exact input in effect
at that moment (`system` and `prompt` **verbatim**, not a template id), the model,
the language, the latency, and the picture. Recording is **opt-in** in both hosts
(`--record` / `PRIVATIC_RECORD=1`) because the rows contain camera images of a
person's home, and the file lives in the home directory rather than the repo so
it is never committed by accident. The table rotates to the newest N rows
(default 2000, `--history-limit` / `PRIVATIC_HISTORY_LIMIT`), so an all-day run
cannot fill the disk. The engine's only involvement is one extra `analysis`
event carrying the record; core does not know whether anyone keeps it.

Alternatives rejected: `better-sqlite3` (a second native dependency, and
`node:sqlite` ships with the Node the repo already requires), JSONL (no random
access for the detail view, no rotation, unbounded growth), and pushing rows to
the browser as an SSE event (the panel is collapsed most of the time; `stats.stored`
already rides every event, and the list is fetched when it moves).

**Consequences.** The store is opened lazily on first use and the `node:sqlite`
import is inside a `try`, so an older Node reports
`history needs Node 22.5 or newer` and the assistive loop runs unrecorded — a
missing record must never stop a sentence. `record()` queues writes and
`close()` drains them, so the loop never waits on the disk; a host must
`flush()` before reading the count. The store opening is memoised per process:
a failing path logs once instead of once per frame. Two copies of the picture are
kept — the original JPEG bytes and a small WebP for display — because scaling on
every page view is slower than the disk space, and the original stays untouched
for anyone who wants to re-run a different model over it. The web endpoints are
`404` with an explanation while recording is off, never a silent empty list.
`spoken_at` is `0` for a row that was never spoken — every `deduped`,
`no-result`, `empty` and `error` row — so it is not a timestamp for most of the
file. The API answers both raw columns and the browser decides what a human
sees: `components/labels.ts` holds `entryTime()`, `fullTime()` and `spokenTime()`,
which fall back to the capture time and print `Not spoken`. Rendering
`spoken_at` directly shows the epoch.

---

## D33. The Arabic answer keeps its vowel marks; only the matchers fold

**Context.** A speech engine pronounces Arabic from the letters it is given, and
the letters alone are ambiguous: without the short vowels the same word can be
read several ways, so `باب مفتوح علي يسارك` comes out wrong even though the
sentence is correct. `normalize()` used to fold Arabic output — strip every
vowel mark and replace `أ إ آ ة ى` with their bare forms — because the whole
text pipeline had been built on the folded form. That made the least speakable
spelling the only one the user could hear, and the record stored the same
damaged text.

**Decision.** The answer is written, not folded. `LANG_RULES.ar` asks the model
for full tashkeel, the shadda on every doubled letter, the seated hamza, rounded
`ة` and `ى`; `normalize()` keeps
what comes back, and `writeArabic()` deletes only what stands for no sound:
tatweel, and a vowel mark with no letter in front of it. Framing prefixes and
non-answers are still recognised, so the patterns that used to rely on the
folded output now match through the marks: `arFoldedWord()` builds a pattern per
letter (`ه` also accepts `ة`, `ي` also accepts `ى`) and allows a run of marks
after each one, because `\b` is defined on ASCII word characters and never
matches at the end of an Arabic word. The internal checkers — `stripFrame`,
`isRefusal`, `isBareNone` — still fold first, so their tables stay folded and
unchanged, and the de-dup key strips the marks in `matchForm()` alone.

**Consequences.** The voice and the record see the text the model wrote. A wrong
or missing short vowel is still possible, because the vision model only voweles
part of a sentence; the second pass in D35 adds the rest and is checked word by
word, so it cannot invent one. Anything that reads Arabic output must not assume
folded text — compare with `fold()` or `matchForm()` first.

**Held on 2026-12-07 with the macOS voice `Majed`:** the same sentence read
unvoweled, fully voweled, and as the model wrote it. The voweled readings were
clearly better, so the rule stays. `docs/SPEECH-LANGUAGES.md` section 8 has the
two-line version of that comparison.

---

## D34. The web host changes its own settings while it runs

**Context.** The web app was a fixed demo: the source, model, interval, hazard
cadence, de-dup and record were all read from the environment at startup, so the
only way to try the real camera was to edit `.env.local` and restart. That made
the site useless for evaluation — the thing it exists to show — and it hid the
rest of the system: a visitor could not tell that the same engine can watch a
folder of photos, answer one question once, or skip repeated sentences. Moving
the camera to the browser with `getUserMedia` would put the picture in a second
place the engine cannot read from, would need its own permission prompt per
origin, and would leave the record without the bytes it stores.

**Decision.** The camera is opened on the server, through the same
`WebcamSource` and `ffmpeg` the CLI uses. `WebSession` holds one `LiveConfig` —
source, device, interval, model, Ollama URL, hazard cadence, de-dup, recording —
and every value the CLI offers only as a startup flag is also a
`ClientCommand`: `source`, `interval`, `model`, `ollama`, `hazard`, `dedup`,
`record`, `clearRecord`. `GET /api/sources` answers the current values plus the
things a picker needs: `listVideoDevices()` and `listModels()`, each with its own
error field, and the record path. `Engine.setSource()` swaps the `FrameSource` on
a running engine; `Engine.updateVision()` replaces the model or URL without
rebuilding the loop.

A new source is **started and proven before the old one is stopped**: the fresh
`ffmpeg` must deliver a first frame inside `FIRST_FRAME_TIMEOUT_MS`, and only
then does the session stop the previous source and hand the new one to the
engine. If it fails, the run keeps the source it had and shows the reason. At
startup the same helper falls back to synthetic frames with a warning line
instead of failing the session — a visitor whose camera is busy or unauthorised
still gets a working demo.

**Consequences.** `stats.runtime` (a `RuntimeDto`) rides every event, because a
value the user can change at runtime must be read from `stats`, not from
`state.settings`. The engine therefore owns the timer arming (`armTimer()`) and
exposes setters instead of being rebuilt; nothing in a host branches on a mode or
a source name to work around that. One rule fell out of driving the pages in a
real browser:

A model that refuses images parks the engine (`visionBroken`) so a broken model
cannot spam the log, and every later tick returns early. Switching to a working
model has to clear the park, so `updateVision()` calls `resetVisionFailures()`.
Live testing proved the cost of not doing it: the run looked alive — frames were
pulled and `descriptions` climbed — while nothing was ever analysed again.

Nothing that can change while the server runs waits for a restart, and none of
it waits for a page of its own either: each setting sits on the page that shows
its effect (D40), so `/setup` owns the source, device and address, `/models`
the models, the vowelling and the voices (D53), `/modes` the interval, the hazard
check and the repeat rule, `/voice` the language and how fast it is spoken,
`/record` the record. One variable still
needs a restart: `PRIVATIC_HISTORY_DB`, the location of the record file. It is a
machine fact rather than a preference, so it is never stored — see D36.

---

## D35. A second text model adds the Arabic short vowels, word by word

**Context.** D33 stopped the pipeline from destroying the marks, but the vision
model does not supply them. Measured on a still scene with the Arabic rule in
place, `qwen3-vl:2b-instruct` returns 0–2% marks per letter in every mode, and
nothing on the prompt side moves it: Arabic versus English wording, temperature,
and voweled few-shot examples inside the vision prompt all stay in that range
(`qwen3-vl:4b-instruct` scores the same 0–2% as a vision model). A text-only
request is a different job, though: the same `qwen3-vl:4b-instruct` voweles a
sentence at 74% marks.

**Decision.** `packages/core/src/vision/tashkeel.ts` runs that second request
after the caption exists. `OllamaVision.textPass()` is `generate()` without the
image: `temperature 0`, `think: false`, its own timeout, no retry loop. The
answer is **not** trusted. `vowelWords()` splits the caption and the answer on
whitespace, rejects the answer outright when the word counts differ, and then
walks the two lists in step: a position keeps the voweled word only when its
canonical form — marks removed, interchangeable spellings unified, both digit
systems normalised — equals the canonical caption word **and** it carries more
marks than the caption's word. Everything else keeps the caption's word, with
the caption's own punctuation. Canonical form is where the second rule comes
from: it strips marks, so on its own it cannot tell a voweled word from a
stripped one, and an earlier version happily traded `المَقْدِمَة` for `المقدمة`.
`isFaithful()` is the outer gate: at least half the words must line up, at least
half must carry marks, the answer must carry strictly more marks than the
caption, and it must contain no brackets. A rejected answer means the caption is
returned unchanged.

Which sentences are worth asking about is a word-level question, because a
caption arrives in every degree of completeness. `wordNeedsTashkeel()` calls a
word unfinished when any letter inside it carries no mark, with five exceptions
where a bare letter is correct: the word's last letter (pause form), the alef
and the hamza carriers, a letter followed by an alef — the alef is its long
vowel, as in `بَابٌ` — a `و` or `ي` carrying a long sound in the last two
positions, and the `ل` of `ال-` when the next letter is doubled, since the lam
merges into that shadda (`الشَّخْصُ`). `needsTashkeel()` is any-word-unfinished,
and it replaces the earlier all-or-nothing test: a caption that already carries
marks in some words is exactly the case that used to be skipped and returned
untouched. Over-triggering costs one model call the fidelity gate still
catches; under-triggering silently loses marks. `Engine.markArabic()` calls the
pass only for Arabic and never for a `priority: 'high'` hazard check.
`--no-tashkeel` / `PRIVATIC_TASHKEEL=off` turns the pass off; the model is
`--tashkeel-model` / `PRIVATIC_TASHKEEL_MODEL`.

**Consequences.** Asked about seven captions, the pass improves all seven, from
0% marks to 75% on average, in about 0.8 s — on top of the vision call, so it
costs an alertness aid nothing the user cannot hear as a slower sentence. A
caption that arrives half voweled is completed rather than skipped: 50% to 67%
marks in 1.7 s. The pass can only make a word more speakable, never a
different word: the guard exists because unchecked `qwen3-vl:4b-instruct` output
rewrote `3` as `٣٠` and `1.5` as `١٠٥`, changed letters inside a word
(`المنتصف` → `الْمَنْتَعْفِ`), replaced `مكتب` with a non-word, and sometimes
answered nothing at all. In a navigation path that is a safety failure, not a
cosmetic one. A missing vowelling model is a 404 from Ollama, which is caught,
logged at debug, and skipped: the record of a sentence is the sentence a voice
spoke, so `analysis.text` is written after this pass and holds the voweled form.
Core keeps one runtime dependency; the pass adds a request, not a package. A
caption whose every word is already marked still costs nothing — the word test
returns false and no request is made — so a vision model that learns to vowel
its own output becomes free without any change here.

**The ceiling has to cover a cold model.** Ollama unloads a model after its
keep-alive, and the request that reloads it is slower than the request that
follows: about 3 s to load `gemma4:e4b`, before it starts on the sentence. A
ceiling shorter than that aborts the first Arabic sentence of a session and any
sentence after an idle gap — the caption is spoken with no marks and nothing
says so, which looks from the outside like a pass that does not exist.
`TASHKEEL_TIMEOUT_MS` is 8 s, and the wait is affordable
because the pass never sits in front of a hazard warning. Two ways of shortening
that first wait were measured and rejected: a `keep_alive` request with no
prompt returns in 6 ms without loading anything, and a token-bearing warm-up
either failed to help the sentence after it or ran past its own ceiling. A
retry when a pass comes back unmarked bought about two marks, which is not worth
a second request.

**The remaining ceiling is the model, and it shows up on the shadda.** Asked for
a second opinion on its own answer, `qwen3-vl:4b-instruct` repeats itself: at
`temperature 0` a proofread round is byte-identical, so a repeat round buys
nothing. Sampling the same request at `temperature 0.7` five times produced
different sentences each time and never the missing doubling mark, and each
variant changed letters (`أحْرَمْ` for `أَحْمَر`), so a vote over samples cannot
be gated. Every alternative installed locally — `gpt-oss:20b`, `deepseek-r1:8b`,
`qwen3-vl:4b` base — answered a bare vowelling request with nothing. A stricter
"mark every letter" prompt scored lower, not higher. So completeness is a
property of the voweller, and the pipeline's job is to ask about every
unfinished word and to never lose what it is given. The default is the model that
was measured best, `gemma4:e4b`: 4.9% of the marks wrong against 19.3% for
`qwen3-vl:4b-instruct` ([VERIFICATION](VERIFICATION.md), section 14).
`--tashkeel-model` / `PRIVATIC_TASHKEEL_MODEL` names another.

A voweller built for the job rather than a larger general model is the other
lever, and it is what the local engine in D37 is.

---

## D36. The setup you chose is the next setup: one settings file, both hosts

**Context.** The web host can change everything while it runs (D34), but the
change lasted only as long as the process. Closing the tab and starting again put
the machine back to whatever `.env.local` said, so every session began by
re-choosing the camera, the model, the language and the record. The CLI had the
opposite problem: it could only be told at all by flags and variables, so the
setup a person tuned in the browser was invisible to the terminal. Storing the
setup in `.env.local` was the obvious idea and the wrong one — a program editing
a file a person maintains by hand loses their comments and ordering, and the
values are not the same shape in both hosts.

**Decision.** `packages/settings` keeps one row per setting in
`~/.privatic/settings.db`, written through `node:sqlite` like the record, again
with **zero** runtime dependencies. `SETTINGS_KEYS` in `store.ts` is the whole
vocabulary: source kind, device, model, vowelling model, vowelling on or off,
Ollama URL, interval, hazard cadence, de-dup, language, mode, question, speech,
recording, record capacity. Each key carries its own parser and bounds, and
`load()` re-parses every row, so a value the file should not contain is reported
as invalid rather than passed on. The store never throws — an unopenable file is
a `failure` value the host turns into one note, exactly like the record.

Both hosts read it, and the rule is one line: **flag > stored > environment >
built-in default**. The environment is the first-run default; after that the
page is the chooser. The CLI applies the stored rows over the parsed flags before
any branch — so `--doctor` checks the stored model and `--language list` lists
options for the stored model — and prints one note per row it applies. A row the
CLI cannot honour is left alone and named: a stored `mode` means nothing to a
`--once` run, and a stored `device` for a folder that no longer exists must not
start a session. A flag the user typed always wins, including a flag whose effect
is written through another field (`--demo` sets `source`, `--quiet` sets `speak`
and the interval), which is what the `marks` field in the `FLAGS` table records.

Two things are deliberately not stored. The `Authorization` token is a secret and
never touches disk. `PRIVATIC_HISTORY_DB` is the location of the record: a path is
a fact about the machine, and a stored one would let yesterday's setup erase or
hide today's file on a different machine.

**Clearing is two buttons.** `--settings-clear` / **Reset to server defaults**
forgets the setup; `--history-clear` / **Delete the record** erases the record.
They share a directory and nothing else, and one must never imply the other.

**Consequences.** `PRIVATIC_SETTINGS=0` (or `PRIVATIC_SETTINGS_DB=off`) skips the
file entirely — no read, no write — which is the escape hatch for a scripted run,
a CI job, or a first look at the demo. Both tests and CI pass it. A second,
parallel path exists for the bounds a browser needs: `@web3web4/privatic-settings/limits`
is the one module in the package that does not import `node:sqlite`, so
`HISTORY_LIMIT_MAX` has one owner and the client form can bundle it. `settings.ts`
in the CLI is a thin overlay, not a second config system: it never validates a
flag, and `finishConfig()` still owns every rule.

---

## D37. Arabic vowelling defaults to a local character model, with the text model as fallback

**Context.** D35 raised completeness by asking a text model, and the guard made
its answer safe, but the ceiling stayed the model's: 50–70% of the letters, 1–2 s
per sentence, and a shadda it would not supply even when asked twice. The
reported failure was not a missing mark though, it was a wrong one — `كَرْسِيّ`
for `كُرْسِيّ`, a vowel on the wrong letter of a common word. A generative model
guesses a word's vowels from its spelling; the wrong guess is fluent-looking and
the guard cannot see it, because the letters are identical. Two dedicated tools
were examined and rejected: CATT pins a GPU-only ONNX runtime and its install
cannot be resolved on this machine, and Sadeed is a 1.5 B Transformers model that
would put Python, Torch and a heavier dependency in a pipeline whose core ships
one package. Ichkil is 5.6 M character-level parameters, ~22 MB of ONNX, and it
labels characters rather than words — which removes the rewording risk instead of
filtering it.

**Decision.** `packages/core/src/vision/ichkilTashkeel.ts` owns the local engine;
`tashkeel.ts` chooses between it and the text model through
`TashkeelEngine = 'ichkil' | 'llm'` (`--tashkeel-engine` /
`PRIVATIC_TASHKEEL_ENGINE` / the settings page), and `ichkil` becomes an **opt-in
peer dependency** of core: `peerDependencies` + `peerDependenciesMeta.optional`,
plus a `devDependency` so the tests and this machine can use it. Core's runtime
dependency count stays at 1.

Three properties make it safe to make the local model the default. It is **never
loaded unasked**: `warmTashkeelEngine()` is the only path to a session, so a
caption cannot trigger the 22 MB model download, and `localTashkeelStatus()`
answers for the doctor and the UI with `import.meta.resolve('ichkil')` — a
filesystem lookup — because importing the package pulls in ONNX Runtime and could
start that download. It **never blocks a caption**: a caption that arrives before
the session exists takes the text model, and every call races a 1.5 s ceiling
against an inference that measures 1–4 ms. And it **cannot rewrite**: the marks
still go through `vowelWords()`, and the model truncates past its 1024-character
window instead of failing, so a length guard is mandatory — a truncated answer
would silently drop the end of a sentence. Chosen engine first, the other engine
second, the unmarked caption last.

**Consequences.** The same caption the user reported comes back with the correct
`كُرْسِيّ` in 3–5 ms, against 8.9 s for the text model on the same machine. Asked
to vowel 62 words, Ichkil changed the letters of none, where unchecked text-model
output had already corrupted four of eight in D35's measurement — that is what
`isFaithful()` exists to catch, and here it has nothing to catch. The failure
mode moved from "slow and sometimes wrong" to "absent": a machine that has not
installed the package gets a Models page that says so with the install command,
a `--doctor` line, and the old behaviour. The engine is therefore stored in the
settings file like any other choice, and the two engines are the only values —
never `'off'`, because `PRIVATIC_TASHKEEL` already owns switching, and a setting
that can be switched two ways is a setting that is switched wrong.

`vowelLocally()` returns the caption's own words with the model's marks, so
Ichkil's spacing, punctuation, and its own spelling normalisation (it writes
`كُرْسِيٌّ` with a doubled yeh rather than the tatweel-free `كُرْسِيٌّ`) cannot
leak into what the voice reads. ONNX Runtime keeps worker threads, so `stop()`
releases the session; a leftover session holds the process open after quit.

---

## D38. A mixed-script answer is repaired, and the refused text is shown and never spoken

**Context.** A small vision model sometimes writes one word of an Arabic sentence
in another script: `الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ، وَالْ沙发上 يَمِينُهُ`.
No Arabic voice reads those letters, so the sentence cannot be spoken as written.
Rejecting the whole answer was already in the tree. It is safe, and it is not a
fix: in the example it discards the one thing the user asked for, what stands to
their right. The leak does not reproduce on demand, so a fix that depends on the
cause is unavailable — the vowelling pass is excluded by its own guards (it
returns a word unchanged or not at all, so it cannot insert one), and the only
true prevention, a decoder constrained to one script, is not exposed on
`/api/generate`, where a grammar strict enough to force Arabic letters also
rejects digits and every brand name.

**Decision.** Repair in a ladder, in `Engine.analyze()`, so the scheduled loop,
`describeNow()` and the hazard check all pass through it, and stop at the first
step that leaves a true sentence:

1. ask about the same frame once more with the same prompts, and take the second
   answer when it comes back clean — a fresh answer can keep the whole sentence;
2. otherwise delete every clause that still holds a foreign letter — this costs
   the facts those clauses carried and nothing else;
3. otherwise report `empty`, the same silence as a non-answer.

`hazard` takes none of them: the high-priority channel never waits for a second
call, and half a hazard warning is worse than the next check, which asks about a
newer frame. Which modes may lose a clause is a column of `MODES` (`prunable`),
not an `if` — `ask` and `find` keep only the retry, because their answer is one
statement that answers a question and deleting part of it can leave a sentence
that answers nothing. `read` never reaches the ladder: it is exempt from the
detector, because its content is the text on the sign in whatever script the sign
uses. A retry is skipped when the first answer already took over 8 s, so a slow
model is not made slower, and the detector runs again on whatever the ladder
returns, so the reject floor never has to trust the repair.

**Consequences.** A contaminated answer usually becomes a shorter true sentence
instead of nothing, and the leak is still worth reporting, so the engine emits
`discarded` with `DiscardedInfo` — the text as written, the outcome, and what was
spoken instead. Core only emits: each host picks its surface, and no host learns
the rule from another host.

Every surface that shows the refused text can also read it aloud, which is the
trap. The terminal transcript is what a screen reader reads back, so the HUD
prints one summary line (`mixed-script answer (guide) — the mixed clause was
dropped`) and sends both sentences to `log.debug`, a developer surface that is off
until `LOG_LEVEL=debug`. The page prints the answer in a **Not spoken** card, and
because a screen reader reads the DOM too, that card is `aria-hidden="true"`: the
letters reach the eye and no ear. Deleting a clause whole follows the same rule
as the ladder — `وَالْ يَمِينُهُ`, "and on its right" with the object gone, tells
a listener to reach for something that was never named, so a clause is never cut
short.

A repaired answer records the text that was spoken. A rejected one records
`empty` holding the text as written, which is the only place it survives when
recording is on. None of this prevents the leak: `tools/prompt-lab/run.mjs`
measures the shipped detector and the shipped repair, so the Arabic prompt rule is
judged on a leak rate per model rather than on one remembered example, and a
model with a lower rate is a measured choice, not a guess.

## D39. A ring is read as keys, and the same rules decide in both hosts

**Context.** A Bluetooth ring remote is a HID keyboard. It sends the same key
events a keyboard does, so the operating system delivers it to whichever window
has focus, and nothing in either host has to know a ring exists. Two things make
it harder than a keyboard, though. A ring is worn on a finger, so it is brushed
constantly and the same code arrives again a few milliseconds later; and a
terminal is not a browser — `stdin` gives bytes with no key release and no repeat
flag, while the DOM gives `keyup` and `event.repeat`, and a browser tab can also
be handed the system media button. A ring whose behaviour differs between the
terminal and the page is an accessibility failure: the same press must do the
same thing.

**Decision.** Put the press rules in `packages/remote` (0 dependencies, no
`node:*`, no DOM, no core types) and let each host own only the translation from
its own events to `RemoteInput` and back to actions. Three parts of that split
matter:

- **The surface declares what it can do.** `RemoteCapabilities` says whether
  release is visible, whether media keys can arrive, whether a microphone can be
  opened, and whether a command can end the app. A terminal answers
  `release: false, quit: true, mic: false`; a page answers `release: true,
quit: false`, and `mic` only while its conversation is switched on.
  `profileWarnings()` reads the same object, so a mapping that cannot work on
  this surface is named at startup instead of surprising the wearer later.
- **- **A binding names one action; the state picks which.** `stop-or-describe`,
  `stop-or-repeat`, `pause-or-resume`, `start-or-pause` and `listen-or-send` are the
  commands whose meaning depends on the moment, and they are resolved in one place, at
  the moment the command is handed to the host. So a person can point a button at
  `pause-or-resume` and hear it described as one thing, and a surface that cannot hold
  speech can refuse it by name (`speechPause`) instead of accepting a `pause` that
  would only stop. App state is three axes — `speech` (`idle` / `speaking` / `paused`),
  `running` and `recording` — because the three speech phases, whether the app is
  running and whether a sentence is being held in the microphone answer different
  questions; one flat enum would need a state per combination for what is really three
  facts.

A command the surface cannot carry out is refused, not accepted.** The
controller returns `ignore(code, …, 'command-unavailable')`, so the cue plays,
the key log prints `Q ignored: this app cannot do that action here`, and the
Ring page lists that button. Accepting it and dropping it silently would
leave a dead button that reports success.

- **The host owns every timer.** `feed()` returns `retryInMs` and the host calls
  `tick(at)`; the package never schedules anything and never reads a clock on its
  own. That keeps the package free of process concerns, keeps every timing test a
  plain function call, and leaves a future port free to drive the rules by hand.
- **A button is named by pressing it.** The setup on the Ring page writes the same
  map text the box under **Advanced** shows — `writeRemoteMapLine()` in the package,
  `workingMap()` on the page — so there is no second copy of a mapping: a binding
  cannot quietly drop the buttons beside it, and the two ways of writing a map
  cannot disagree about a press. What a button is bound to is an **action** in words
  (`mute`, `mode-next`, `describe`), never a keystroke to imitate, so an action the
  surface cannot carry is still refused by the same rule as above. The setup's own
  answers (**name another**, **finished**, **short**, **held**) carry an `@` in the
  state machine: `stop` and `finish` are action words a person may legitimately
  point a button at, and one code must not mean both.

A press is a **burst**: a code must stay quiet for `settleMs` before it counts as
one. One rule covers finger chatter, joystick chatter and OS auto-repeat, and its
cost is one short delay, paid only where release is invisible. A held press is
offered only where release is real, because anything that must wait for a release
makes every ordinary press wait too — a ring that sends a second letter per press is
the one case where a hold is measured without a release, below.

A device that answers a press with **two codes** turns one button into two keys. The
Magicsee R1 in keyboard mode does exactly that: a letter on the way down and its
partner on the way up, close enough together that every consumer of key events sees two
keys and no release. It is a HID keyboard to the operating system, so no driver and no
installed app changes what arrives: whatever reads keys sees two keys, and nothing sees the
press behind them. Left alone, one button looks like two, and the letter nobody aimed at
lands on a shortcut of the host — five of the seven mode keys and the terminal's `q` are
ring letters.

A pairing is therefore modelled, and it is **not** a binding. `pair KeyW KeyE` is a
fact about what one button does to the keyboard; `KeyE mode find` is what a person
wants from it. Keeping them apart is what lets the shipped map keep both halves of a
pair while binding only one of them — bind both and the app gets two answers per
press, bind the first half only and the second half escapes into the host's own
shortcut for that letter. Three rules follow from the split:

- **One control, either order.** Whichever half arrives first opens the button and
  the other runs it, because the person aims a press at a button, not at a letter,
  and `E`-then-`W` is the same press missed by a few milliseconds.
- **The half-to-half gap is the hold.** A held press is decided where the terminal
  cannot see a release at all, because the press's own two letters carry its own
  duration. The same map's single-key buttons still follow the rule above: no hold is
  offered for them where release is invisible.
- **Both halves belong to the ring** even when neither is bound, and a lone code that
  waits `pairMs` for its partner is refused as `pair-incomplete`. `claimedCodes()` is
  what a host consults, so the letters a press is spelled with can never start a page
  shortcut or a terminal one. A host that passed the unbound half through would switch
  to `ask` halfway through a press for `person`, and a worn ring would do that by
  accident all day.

On a release-capable surface a release is **information about a press still being
measured**, nothing more. A direction is confirmed by motion, never by coming up,
and a plain press with nothing to hold is decided as it is pressed. Those releases
return `{ type: 'none' }`: the key stays away from the host's own shortcuts, and
the logger prints nothing. Reporting them as a dropped press would put a line like
"ignored: nothing waiting for this release" under every button a person presses.

Naming a button means hearing a press that neither the page nor the ring may act on.
The page listens on `window` in the **capture** phase and stops the event there, so
the page's own shortcuts and the ring's listener never learn a question is being
asked — no flag threaded through either of them. Media buttons are the exception:
they are not key events, and a page only receives them while it holds
`navigator.mediaSession`, which one owner claims at a time. So the page keeps the one
claim it already holds for the ring and routes the press — to the question when one
waits, to the ring otherwise. Handing the claim back while the setup runs would leave
that press unobserved. A media button is then named by the canonical code its map
line is written against (`MediaPlayPause`, not `MediaPlay`), because the press that
named a button has to be the press that answers to it afterwards.

Claiming the media session is what a page can do; whether the button arrives is what
the browser decides. Media buttons are routed to the one **active** media session,
normally a tab that is playing media, so a page that only plays short cues is usually
not the tab that receives them. And a Consumer-control button has no door at all: a
remote whose buttons are volume up, volume down or mute is answered by the operating
system itself — the volume changes and the press ends there — in a browser and in a
terminal alike. Neither host can read a press the system keeps, and no permission or
listener changes that. The honest statement of the rule is therefore per code, not per
host: a key the system passes on is nameable everywhere, a media-session code is
nameable only where the browser routes that button, and a volume code is nameable
nowhere.

**Consequences.** Both hosts print the same words for the same command —
`describeCommand()` lives in the package, so a new command is one table entry,
not two. The web choice is kept in that browser's `localStorage`, not in
`packages/settings`: keys arrive at the focused window, so a phone wearing the ring
and a laptop that is not can share one server with a different map each. Writing
that choice tells the tab that wrote it as well as the others — a `storage` event
never reaches the writer, and the Ring page is exactly the tab doing the writing, so
following the event alone would leave a page driving with the ring it just replaced. A
ring whose buttons are media keys can only reach the page through
`navigator.mediaSession`, at whichever tab the browser treats as the media target; the
page's own key log is what tells a person whether this tab is the one receiving — and a
ring sold as a media-key remote is a worse remote than the same device in keyboard mode,
because its volume keys are the operating system's and its remaining codes can be taken
by another app, so no profile is shipped for it. The device behind that rule paired as
**S22**: every button it has is a Consumer-page control and it has no key for any host to
read, which is why the wizard can wait forever for a press that will never arrive
(`docs/archive/RING-S22.md`). `r1-keys` is `status: 'confirmed'`: its
twenty codes were read off the device and are the map in `docs/RING-MAP.md`.
`r1-stick` is `status: 'assumed'`, so the key logger — every received code, newest first
— remains the way to turn an assumption into a fact, and a map that is part wrong keeps
the buttons that do parse on **/ring** while the terminal refuses the whole file
(`docs/RING-MAP.md` → **Change the map**).

## D40. The web host is an app of pages, each owning its own settings

**Context.** The web host grew as one HUD page plus a `/settings` page that held
everything changeable, with the record on a third route. A person who wanted to
change one thing had to know which of three pages hid it, and the settings page
answered a different question than the one on screen: the picture was on `/`, the
repeat rule that silenced it was elsewhere. Showing the product to anyone else
made the same problem visible — the run state (running, muted, recording) was
readable only inside the caption area, and the configuration sat behind a
collapse.

**Decision.** Split the host by question, not by storage. One route per
question, in rail order — `/` Live, then `/modes`, `/talk`, `/translate`,
`/conference`, `/ring`, then `/models`, `/voice`, `/record`, `/setup`,
`/diagnostics` —
each carrying the settings for what it shows. A setting appears in exactly one
place: `settings-cards.tsx` holds one card per setting, and the board that owns
the feature imports it. `/settings` and `/history` are gone rather than aliased,
because the POC has no external consumers and a redirect would keep the old
question alive. No configuration is behind a collapse: every card is rendered
open, and the only folding left is the record's per-row prompt, which is detail
about one stored row rather than a control.

- **The shell is a component, not a Root Layout page.** `app-shell.tsx` draws the
  brand, the always-on status bar, the nav rail, the page's `<h1>` and subtitle,
  and the notice list. Every board renders its content inside it. A client
  component cannot receive `children` from a server layout, so a layout-based
  shell would force the status bar and the rail to be server components with no
  live values. `shell.test.ts` checks every board renders the shell and that the
  notice list appears exactly once per page.
- **Two pages, one conversation.** `/talk` and `/translate` are the same
  conversation in two shapes: the desk page and the page a person holds at arm's
  length. They share the server's one `Conversation`, the pair, and the exchange
  card, and neither duplicates a setting the other owns — the pair and the switch
  stay on `/talk`, the phone page links there instead. `/translate` may change
  what a shared component does (the card can lead with the far speaker) but not
  what any of it means.
- **One table names the sections.** `nav.ts` holds the entries with their
  rail label and their subtitle; the rail, each `<h1>` and each page's `metadata`
  come from it, the same way `MODES` feeds the mode picker (`packages/core`). A
  section can be tied to a feature the server closes (`needs: 'talk'`), and the
  rail lists it either way: the row keeps its place, is muted, and carries the
  reason in its `title`. Pages are prerendered when the host is built, so an
  element that appears or disappears with a runtime answer makes the browser's
  first render disagree with the document it was handed, and React answers that
  by throwing the document away and drawing the page again — on every load, in
  dev and in a production build alike (only dev says so in the console). Inside
  the shell a runtime answer may therefore change attributes only:
  never the element list, never the words. The route stays mounted either way, so
  a bookmark explains itself instead of failing to load.
- **The status bar is derived, not written per page.** `status.ts statusItems()`
  turns the SSE state into the pills in a fixed order, each with the tone it
  carries. It reads `stats.runtime`, never `settings` — see D36 — so it shows the
  running value rather than the startup value.
- **A chip that reports a setting links to the page that owns it.** "One setting,
  one place" and "I cannot find the control" are both true at once: the value is
  on the bar, the control is on `/setup` or `/models`, and nothing joined them.
  Each setting chip (`source`, `model`, `language`, `mode`, `pace`, `record`,
  `ring`) therefore carries its owner's route in `StatusItem.href`, and the bar
  renders it as a link — marked `aria-disabled` on the page that owns it, where
  it is still the truth about the value but no way to travel. Chips that report a
  fact rather than a setting (the engine, the answer time, the counters, this
  tab's mute switch, the link) carry no address. The bar is the one element on
  screen everywhere, so this is what keeps every setting one tap from anywhere
  without duplicating a control onto `/`.
- **Each rail group answers one question.** `now` is what is on the screen,
  `doing` is an activity you take through, `this machine` is how this box and
  this browser are set. The question, not the label, decides a page: `/voice`
  reads like an activity but changes this browser's language and how it speaks,
  so it sits with the other per-machine settings. The groups are
  a place to find a page and nothing else — no route, no setting and no test
  depends on which group a page is in.
- **One live region per page.** The notice list belongs to the shell, so a failure
  announced on `/setup` is announced the same way on every page and a board cannot
  accidentally add a second `aria-live` region.

**Consequences.** Adding a setting is one card plus one line in the board that
owns it, and the route table is the checklist for where it belongs. The cost is
that a board must remember the shell — forgetting it silently loses the rail and
the status line, which is why the test asserts it per board rather than once.
Nothing in the browser is a detail panel any more, so legibility has to be
measured rather than assumed: type size, target height and contrast are read out
of the rendered DOM (VERIFICATION, web app shell pass).

The terminal keeps one screen: a banner with the brand line, the keyboard legend
and the remote it attached, printed once at start, and a status line with the
facts that move while it runs — `rec <n>` or `rec off` for the record. The
remote is a startup fact there and a running one in the browser, where each tab
picks its own map on `/ring`. A screen reader reads the transcript, so its
wording stays plain: one sentence per line, no counters.

---

## D41. The mode picker is drawn as the ring

**Context.** The app's seven modes are a list, and `MODE_ORDER` is the order the
`mode-next` control walks. The worn ring does not have its mode buttons in that
order: it has a gear with four directions, a two-by-two top surface, and two
buttons on the front, and a wearer tells them apart by touch. A row of seven
labels means counting around the ring to find which button `social` is, and the
same count has to be right a second later with a finger on the ring and the
screen in the other hand. A person being shown the product sees the same row and
learns nothing about the device they are being shown.

**Decision.** The web host draws the picker where the ring's buttons are.
`apps/web/src/components/ring-layout.ts` holds the three groups and the position
of each cell; `ring-pad.tsx` draws them on `/` and on `/modes`, and is the only
mode picker in the app.

- A cell shows the mode's label. The ring's two letters and the keyboard key go in
  the tooltip and the accessible name (`Find door, ring W then E, key f`), because
  the letters are what a person reads against the button and a cell 140 px wide
  cannot carry all three lines.
- `MODE_ORDER` still names the modes and the cycle. The layout fixes where a
  control appears and never which mode a button is: which pair selects which mode
  is the map's business (`packages/remote`, D39), not the layout's.
- The letters shown come from the map this browser resolved, through
  `remoteControls()`. A ring is chosen per browser, because keys go to the focused
  window, so the server cannot know which map drives a page and a `ModeDto` field
  would state the wrong pair for the second tab. A cell whose pair the map in force
  does not bind shows no letters; `ModeDto.keyHint` stays the keyboard key.
- The ring's three buttons that are not modes are drawn where they sit: `J` `N`
  starts or pauses the loop, `L` `V` is this tab's voice, and `O` `G` is the
  microphone — its label is `Speak` or `Send`, because what the press means
  depends on whether a recording is open (D44). It is disabled with the reason
  when this page cannot record. A button that does nothing would be a wrong claim
  about the page, and a button that is missing would be a wrong claim about the
  ring.
- A mode core knows that no cell carries is drawn apart, under a heading that says
  so, so the picker cannot silently drop a mode added to `MODES`.
- The grid's columns are bounded (`minmax()`), not bare `1fr`: `1fr` is
  `minmax(auto, 1fr)`, so one long label widens a column and the gear's four cells
  stop forming a diamond.

**Consequences.** Holding the ring and reading the page are the same gesture, and
the pages say what each button is for in the words the ring's own buttons carry.
The cost is that the arrangement is a fact about one device living in a host that
must work with no ring at all: with no ring chosen it falls back to the shipped
map's letters, and a map that binds nothing leaves the pad showing labels only.
`/` keeps the pad compact and `/modes` roomy, so the roomy one carries the group
notes, the hint under each label and the badge for the mode in force.

---

## D42. A spoken conversation is a module beside the engine, not another mode

**Context.** The app answers questions about what it can see. A person talking is
not a scene: a stranger asking for the nearest pharmacy is the single most common
thing a blind user reports needing, and no mode of `MODES` can serve it. The
obvious place for "say this in the other language" is a seventh assist mode,
because that is where every other capability lives.

**Decision.** A conversation is a second capability next to the engine:
`packages/core/src/conversation/` holds `Conversation`, which takes one thing
someone said and emits both halves of the exchange. It is not an `AssistMode`.

- Every mode is a frame in, one sentence out, on a timer, with a dedup window
  that silences repeats. A turn has no frame, no timer, and nothing to dedup — a
  reply is never a loop. Forcing it into the engine would mean a frame source
  that produces nothing and an `if (mode === …)` branch in both hosts, which
  AGENTS.md forbids.
- `Conversation` emits only: `turn`, `silent`, `error`, `status`. It opens no
  microphone, speaks no word, writes no file. `busy` refuses a second press while
  one turn is being answered, and `lastTurn` serves a tab that opens
  mid-conversation.
- The pair of languages is two settings, both defaulting to the language this
  machine speaks. A pair of one language is refused before any model call, because
  a turn that cannot be an exchange should not cost two seconds of compute to find
  that out; the page names the two selects rather than showing a button that only
  gets refused.
- Which language a turn was in is decided per turn, not per setting. Script
  settles a pair written differently for free — Arabic letters mean Arabic — and
  one model call that answers in one word settles the rest. An answer in a
  language outside the pair in force is not accepted.

**Consequences.** One process now holds two paths: a camera loop that speaks one
sentence per frame, and a press that answers a person. They share the model
clients, the vowelling pass and the record, and nothing else, which is what lets
`/talk` fail without touching an analysis. The engine is unchanged, so every
existing test still describes the same engine. The cost is a second settings
group, a second event, and a second host-side recorder; a terminal that wants the
same feature needs a microphone, which it does not have yet. A phone browser opens
a microphone only over a secure origin, and the host deliberately binds loopback
with no origin of its own (D25), so `/translate` is the page a phone can use today;
the microphone on that page needs the HTTPS the deploy plan Phase 4 delivers.

---

## D43. A turn is answered over the event stream, and an exchange is text

**Context.** `POST /api/talk` could answer with the two sentences, which is the
shape a normal HTTP client expects. But the same conversation is open in more
than one place: the person who pressed, the other person's tab, and Live in a
third window. And a record has to be written whether or not the tab that asked is
still there.

**Decision.** The POST waits for the turn and answers with its **state** —
`turn`, `silent`, `busy`, `refused`, `failed` — and never with the sentences. Both
sentences arrive as one `turn` `ServerEvent`, like every other outcome, and the
server writes the row.

- No tab reads an exchange twice. A page that pressed does not render a response
  and then the same event.
- A second tab, and Live, see the exchange without asking for it. `/api/turns`
  exists for a tab that opens afterwards.
- The state line is what a person who pressed needs, and it is small: "nothing was
  heard", "a sentence is already being answered", "this server has no ffmpeg",
  "the model failed" each have their own status, so a failure is announced without
  waiting on a second request.
- The cost is that a page cannot render an answer from the request it made. It has
  to be subscribed to `/api/events` before it presses — every page is — and a tab
  whose stream dropped gets the state line and no exchange, which is why `/talk`
  also pulls a page of stored turns.
- An exchange is stored as **text**, in the `turns` table of the same opt-in
  SQLite file as the analysed frames (`user_version = 2`). No audio is kept: a
  recording is a person's voice, and the sentences are what anyone would want to
  re-read. `clear()` erases the frames, `clearTurns()` erases the exchanges, and
  each page owns the button for its own table, so `/talk` cannot empty the camera
  record by accident.

Alternatives rejected: the answer in the POST body (a second tab never sees it, a
closed tab loses the row, and every failure becomes a 60-second wait); a separate
database file for turns (two files to find, two caps to rotate, and a record that
is really one thing); a recording per exchange (the requirement is the sentence,
not the tape).

---

## D44. One ring button holds the microphone, and a surface says whether it can

**Context.** The worn ring has ten buttons and all of them are used. A microphone
needs two gestures — one press to open it, one press to send what was said — and
a button that means one thing on one page and another thing somewhere else is a
button a wearer cannot learn by touch.

**Decision.** It is one button whose meaning is a fact about the moment.
`packages/remote` adds the composite `listen-or-send`, which resolves to the
leaves `listen` and `send` against `RemoteAppState.recording`, so both hosts and
the pad read the same rule.

- `RemoteCapabilities.mic` says whether this surface can try to record: true on
  the web, false in the terminal. A press where the answer is false is refused
  with a reason instead of doing nothing, which is the difference between a ring
  that is silent and a ring that explains itself.
- `mic: true` means "this page can try to record", not "permission granted". A
  browser only asks for a microphone on a user gesture, so for a person using a
  keyboard with no gesture of their own, the first press is the one that opens
  the prompt.
- The recorder lives in `useHud()`, not in the `/talk` board, so a press starts a
  turn from any page — a person wearing a ring is not looking for the right route
  first. Whether a microphone is open is per tab and never server state.
- The front button's line sits on `KeyG`, the half the shipped map writes every
  control against. A paired control is written against one code and closed by its
  partner, and either half may arrive first, so `KeyO` alone is only the half that
  opens the press — which is what `pair-incomplete` reports when its partner never
  comes.
- `/talk` keeps its own switch (`talkEnabled`, off until someone turns it on),
  separate from `PRIVATIC_TALK=0`, which keeps the feature out of the process
  entirely. A server-wide kill switch and a page's own choice are two different
  controls, and neither can turn the other back on.

**Consequences.** The pad can show the button with its real label — `Speak`, then
`Send` — because the page knows whether a recording is open. The cost is a
third axis in `resolveCommand()`, and the rule that a capability means "can try"
rather than "is allowed", which is easy to over-read when a permission prompt
appears on the first press.

---

## D45. A speech model hears, a text model writes, and the vision model does neither

**Context.** Measured on this machine before any code was written. Ollama answers
a transcription on `POST /v1/audio/transcriptions` and returns `404 page not
found` for `POST /api/transcribe`. `GET /api/tags` reports an `audio` capability
per model, and a model without it answers `400 … does not support audio input`.
The shipped vision model (`qwen3-vl:2b-instruct`) mangles translation badly —
`Eczane nerede?` came back as `أينarmacy؟`, and an Arabic sentence came back as a
wrong Turkish one — while `gemma4:e4b` answered five of five correctly in both
directions, warm at about 0.15 s per call.

**Decision.** Two models, two settings, and neither of them the vision model:
`talkSpeechModel` hears the microphone, `talkTextModel` writes the sentence in the
other language, both defaulting to `PREFERRED_SPEECH_MODEL`.

- The transcription client speaks multipart to the OpenAI-compatible route,
  because that is the route that exists. Nothing in the repo did multipart before,
  so the shared rules an Ollama request needs — auth, redaction, error mapping,
  the "no token to a public host" rule — moved to `llm/endpoint.ts` so three
  clients cannot drift apart.
- `/diagnostics` checks the speech model by name: not pulled, can take audio, or
  cannot take audio with the list of models on that server that can. A model that
  cannot take audio is discovered at press time too, as `audio-unsupported`, and
  named — never retried against another model silently.
- Vowelling is asked for only when the answer is Arabic, through the same
  `tashkeelModel` and engine the camera path uses (D35, D37).
- An answer is checked before it is shown or spoken: unchanged input, an apology,
  the wrong script, a sentence too long to be a translation. A refusal is printed
  with its reason and `speak` is false, so a failure never becomes a confident
  wrong sentence in someone else's language (D3, D38).

**Consequences.** Setup has one more model to pull, and the page says which. The
pair defaults to a model that is already good at both jobs, so the common case
needs no choice. Because a model that cannot take audio is only discovered at a
press, the page does not promise a refusal any earlier than the server can give
one: the check that catches it early is `/diagnostics`.

---

## D46. The browser records with `getUserMedia`, never with the Web Speech API

**Context.** The shortest path from a browser to a transcription is
`SpeechRecognition`: a dozen lines, no server, no permission prompt beyond the
microphone. It is also an implementation that streams the audio to Google. For an
app whose first requirement is that nothing leaves the machine, that is not a
short path, it is a different product.

**Decision.** `getUserMedia` in the page, the bytes to this machine's server, a
local model for the hearing.

- The page records and shows a live level meter, because a person who cannot see
  the screen needs to know the microphone is open and picking them up. Silence
  ends a sentence and a twelve-second cap ends anything longer than one.
- The server decodes whatever the browser produced into a 16 kHz mono WAV with one
  `ffmpeg` call (`decodeToWav16kMono()`), and hands over the input untouched when
  the browser already complied. `ffmpeg` is already required to open a camera, so
  this adds no dependency; a port whose recorder already produces that shape skips
  the decode and hands the bytes to `Conversation.submit({ audio })`.
- The body is capped at 2 MB and the route is same-origin-only: a microphone turns
  an unauthenticated page from "someone can watch" into "someone can make this
  machine listen".
- The browser still **speaks** with `speechSynthesis`, which is local on every
  current OS. The asymmetry is deliberate: hearing with a browser API sends bytes
  somewhere, speaking with one does not.
- Each line of an exchange is read in its own language, with the voice chosen for
  that language on `/models`. The mute switch still applies to both lines.
- A typed sentence is accepted on the same route, for a browser with no
  microphone, a denied permission, or a person who would rather type.

**Consequences.** A microphone is a per-origin, per-browser permission, so the
first press asks for it, and a browser that cannot record is a state the page has
to say out loud rather than a button that does nothing. The cost is that the
feature is the web host's: the terminal has the same core module and no recorder,
so a ring press there explains that it needs a browser.

---

## D47. A continuous session is a module beside the engine, not another mode

**Context.** A conference talk looks like an assist mode from a distance: it runs
on its own, without a press per sentence. It is not one. A mode answers one
question about one picture and replaces the previous answer; a session has no
picture, no question, and no "latest" — it has an ordered list per language that
several people are reading at once. `Conversation` looked like the other candidate:
it already hears audio and answers in another language. But a conference has no
"other person", no press, and no single exchange to show, and `ConversationTurn`
carries one source and one answer, where a segment has one source and N answers.

**Decision.** `ContinuousSession` in `packages/core/src/conversation/session.ts`,
beside `Conversation`, sharing its modules and none of its class. It is not added
to `MODES`, the prompt table, the tab cycle, the mode picker or the ring.

- Segments are processed one at a time, in the order the room said them, and the
  channels of one segment are answered in parallel. Two transcriptions against one
  local model do not finish sooner; they finish later and out of order. Parallel
  channels keep the wait at the slowest channel rather than the sum of them.
- The backlog is bounded. When the models fall behind the room, whole segments are
  refused, and a refusal is announced as a gap on every channel, with the segment
  range it covers — a hole the reader can see beats a silent hole.
- A running session does not make a press of Talk come back `busy`. The two share
  the models and the Ollama connection, not a lifecycle; `packages/core/test/session.test.ts`
  locks that.
- It reuses the stage _names_ of the turn path (D37) but runs a short fixed order
  under its own budget, because a session has a backlog rather than one press's
  deadline. That is a deviation from the stage table, and it is written here rather
  than hidden behind a copied table.
- Core still never speaks. The session emits captions; a host decides whether a
  browser reads one.

**Consequences.** Two modules can produce sentences in another language, so the
accessibility rules that keep an unverified answer out of speech have to be applied
by both, and are: the session calls the same `checkRewrite()` and the same script
checks as a turn. The cost is a second lifecycle in core and a third event family
over SSE; the gain is that the twelve readers of `ConversationTurn` and the tested
turn path did not change at all.

---

## D48. The room is cut into bounded batches, not streamed

**Context.** Real-time captions suggest a streaming recogniser. This stack has one
speech call per whole recording (D45), and a caption is a whole sentence either
way: a streaming engine would be a new dependency, a new failure mode and a new
set of partial results to render, and it would not change what a listener reads.

**Decision.** `SpeechSegmenter` in `packages/core/src/audio/segment.ts` bounds a
raw 16 kHz mono PCM stream into utterance-sized pieces, and the session runs the
existing pipeline once per piece.

- It starts a segment when the level rises above a floor, keeps a short lead-in so
  the first syllable survives, and ends it after a silence gap. After ten seconds a
  short pause is enough. At the ceiling it cuts at the quietest recent moment
  rather than inside a word, and what follows the cut starts the next segment.
- The ceiling is under the 30 s clip Ollama splits longer audio into for Gemma 4,
  so the server never cuts a segment at a place this code did not choose.
- The floor follows the room. A fixed floor reads steady noise as endless speech
  and a quiet, distant speaker as silence.
- It is pure: it takes samples and a clock, returns whole segments, and holds no
  timer, no I/O and no model. `flush()` ends the last segment when a session stops.
- A segment that carried no real speech is discarded by the length of the speech
  inside it, not by the length of the buffer — a buffer always carries its
  lead-in, and a knock would otherwise become a "sentence". The end of a cut
  sentence is kept however short it is.
- Silence is normal at a conference. A quiet segment is reported as `nothing said`,
  not as a failure; only a timeout or a model error is a fault.

**Consequences.** Latency is at most about twenty seconds of room plus one pipeline
pass, and the page says so by showing the last part of the room and how long it
took. A person who speaks without pausing is cut at the ceiling, and the caption
says it was cut by the time limit rather than pretending the sentence ended there.

---

## D49. A dialect is a declared rewrite, never a detected language

**Context.** "Turn Egyptian Arabic into Standard Arabic" looks like a translation
pair and is not: the two are the same script and mostly the same vocabulary to a
small model, which answers with the source text, an apology, or an Arabic-flavoured
sentence of its own invention. No model call tells Egyptian from Standard Arabic
reliably, and the script check that protects every other answer settles this case
wrong without noticing.

**Decision.** A **variety** (`packages/core/src/conversation/variety.ts`) names a
language the model writes and speaks in, plus the standard variety it rewrites
into. The room's variety is declared by the person presenting, exactly as they
declare the languages of a conversation. The declaration does two things, and only
two: it is the `language` the transcription is asked for, and it selects the
rewrite rule. Nothing else is inferred, and nothing is detected.

- The transcription is asked for the room's variety by its own language code
  (`arz` for Egyptian). Without that hint the recogniser answers a dialect in the
  standard form it was trained to prefer, and the dialect is gone before any rule
  could see it — so the column that holds the words as heard is only a dialect
  column because the speech model was told to expect one.
- The **source** channel keeps those words exactly as heard and makes no model
  call; a dialect therefore stays visible in its own column. The standardised
  sentence is a **channel of its own** (`ar!`), not a replacement of the room's
  words. For a dialect of the same language that channel costs nothing: the rewrite
  that a translation would have needed has already run for it.
- The standard-form stage runs once per segment, not once per channel: the
  rewrite, its check, then the finishing step of the standard language
  (`FINISHING_STEP`; for Arabic, the vowel marks unless they are switched off).
  Every translation, and the context sentences of the next segment, read that
  finished form. The stage is skipped while only the room's own column is open.
- The answer is validated before it is shown or spoken (`checkRewrite()`): an
  unchanged answer is accepted and marked unchanged, a refusal is refused, an
  answer in the wrong script is refused, an answer far longer than the source is
  refused. A rewrite that is refused or fails leaves the words as heard. The
  standard-form column shows them as `source-only`, so they are never read aloud
  as the standard form (D3, D38), and every translation made from them carries
  the rule in `standardRule`, which the page prints.
- The rule is text the presenter can edit on `/conference`, in the same card shape
  as the translation rules on `/setup`, and empty text hands it back to the one
  this build ships with. Dialect rewriting is a wording problem, so the wording is
  where the tuning happens; a refused answer still prints the rule that refused it.
- The list is data, not branches: `en`, `de`, `tr`, `ar` (Modern Standard Arabic)
  and `ar-eg` (Egyptian Arabic, standard `ar`). A new pair is a table entry.

**Consequences.** One more control on the page, in exchange for a caption that is
never produced from a silent guess. The gate is a design, not a measured accuracy
figure: scoring the rewrite needs a corpus and a fluent reader, which is follow-on
work named in the card that built this. Because the heard words survive in their own
column, a bad rule is visible and fixable on the page instead of being the only
record of what was said.

---

## D50. What a listener follows, and whether it speaks, belongs to the browser

**Context.** One session is read by several people at once — a row of phones in one
room, each wanting a different language, most of them wanting silence. The settings
database is one shared file, and a row in it would let one listener change what
every other listener reads and hears. The ring made the same argument for its own
choice (D39).

**Decision.** The followed channel and the speak switch live in this browser's
`localStorage` (`components/conference-settings.ts`), not in the stored settings.
The server keeps what is genuinely shared: whether the feature is open, the room's
variety, and which channels exist.

- The server's speech default reaches a browser that has never chosen, once. From
  the moment the person there touches the switch, the local choice wins — over the
  server, and after a reconnect. Hence `hasStoredConference()`.
- A channel id that this session does not offer is kept, not repaired. A phone that
  followed a language yesterday must not be switched to a language nobody chose for
  it today; the picker shows the stored id as one that matches nothing.
- A caption is spoken only when it belongs to the channel this browser follows, on
  a browser that asked for speech, and only when it is the channel's own answer.
  The words-as-heard fallback of a refused translation stay on the screen, where
  their reason is printed.
- The voice is the one chosen for the language of the caption's own variety, never
  for the language of the page — one session shows several languages at once, as a
  turn does (D46).

**Consequences.** Follow and speech are per tab and per device, which is the
product's intent, and they do not follow a person to another browser. The change
must be noticed inside the tab that wrote it, so the module tells its own readers
as well as listening for `storage`.

## D51. The room is sent from a background tab, and a stall is reported rather than survived

**Context.** The capture hook used to release the microphone the moment its tab was
hidden, because a browser throttles a background tab and audio that arrives in
bursts reads as a translator that has stopped listening. That guard cancelled the
feature: the only way to put one language on a second screen is a link that opens a
tab, which hides the tab holding the microphone. The press that asks for a caption
on a second display stopped the captions on every display, in every language,
because one microphone feeds them all.

**Decision.** Visibility is not a reason to stop sending the room. What is a reason
is audio that has actually stopped, so the hook watches for that instead.

- A capture that has handed over no samples for three seconds is _stalled_. The
  microphone stays open, `context.resume()` is asked for the clock back on a
  cooldown while it stays quiet, and the page says so. A stall is not a stopped
  capture and is never shown as one.
- The warning is raised once per stall and cleared by returning audio, so a browser
  that throttled briefly and recovered leaves nothing behind on the page. The rule
  is `components/room-audio-stall.ts`, pure and apart from the DOM for that reason.
- The one thing that still ends a capture quietly is the server refusing the audio:
  a session that stopped has nowhere to put the samples (the existing rule).
- `use-talk.ts` keeps releasing its microphone on page hide. A conversation is one
  recording that waits for an answer; a half-sent recording is worse than none, and
  no second screen is involved.

**Consequences.** A presenter who opens a full-screen language and leaves the
presenter tab in the background may see the stall note if their browser suspends
the audio clock — and the note tells them to bring the tab forward, which always
works. The alternative, stopping the room, could not be acted on at all: it looked
like a working page that had simply run out of things to say.

---

## D52. A caption is translated sentence by sentence, with the talk behind it

**Context.** A segment of a talk holds several sentences. Translated in one call,
one refused word — a name left in Latin letters in an Arabic answer — removed the
whole segment, and an answer longer than the output cap came back as its first half
and passed the checks. Translated alone, a sentence has no idea who "she" is or
how this room spells its speakers.

**Decision.**

- Each sentence is translated and checked on its own, and short ones travel with a
  neighbour. A refused sentence leaves "…" in a `partial` caption, and the room's
  words for it are shown beside it, never inside it and never spoken.
- A text pass that reaches its output cap is a failure, not an answer.
- The translator is given the two sentences before and the presenter's list of
  names and terms. A model made only for translation translates those notes too, so
  an answer that carries them, or is far longer than its sentence, is asked for
  again without them.
- A number of the source that is not in the translation is a warning under the
  caption, not a refusal: a model may rightly write a number as a word.
- With **Keep the audio of this room** on, the host writes each segment and its
  captions to a folder, readable by its owner only. Core writes nothing; it emits
  the audio. It is off by default, because it holds people's voices.
  `tools/conference-eval/` scores models against a folder a person has corrected.

**Consequences.** One call per sentence and channel instead of one per segment and
channel. Whether a model is better is answered by a report on the room's own audio,
not by an impression.

## D53. Every model is chosen on one page, and downloaded only when asked

**Context.** A turn, a room and the camera use models for seeing, hearing,
translating and vowelling. Their controls sat on several pages, the conference
models only had environment variables, and a missing model meant leaving the app
for a terminal.

**Decision.**

- `/models` holds every model choice, one section per job, and the voice per
  language. The pages that use a model name it and link there.
- A choice is a select that switches at once. It offers the downloaded models that
  the server says can take the job, and the section says why the others cannot.
- A download is an Ollama `/api/pull` that the web host runs and reports over the
  `stats` events. It starts only on a press. It belongs to the server process, so
  closing the page does not stop it.
- Each model that was run for a job carries its speed and quality on the page
  (`apps/web/src/server/model-catalog.ts`). `tools/model-bench/` measures them,
  and a maker's published figure is shown apart, with its source. Only a model
  that does the job well enough is offered for download. Any other name can be
  typed.
- The local voweller is offered in the same select as the Ollama models that add
  vowel marks.
- A conference model left empty follows the conversation's model. A change reaches
  a running room from its next segment, without a restart of the session.
- The page shows what Ollama holds in memory, and warns when a model is loaded
  with a long context. The app does not set the context per request: the
  transcription route has no field for it, and one model asked for two contexts
  is reloaded between them.

**Consequences.** A download is the one action that reaches the internet. Nothing
needs it: the shipped path still works offline with the models already on the
machine. A voice cannot be downloaded by a page, so the page says where the
operating system adds one. The figures are from one machine, so the page says
which, and a new model has none until someone measures it.

## D54. The app runs the speech models Ollama cannot

**Context.** Cohere Transcribe 2.0 reads Arabic, English and German better than
the audio models Ollama runs, Sirocco reads more Arabic dialects, and neither
reads Turkish. Ollama cannot run any of them. They need MLX or PyTorch, which
Node cannot load. The app already runs one model of its own, the local voweller.

**Decision.**

- The web host runs them as it runs the voweller: nothing to start and no address
  to set. `apps/web/src/server/speech-engine.ts` starts
  `tools/speech-server/server.py` when one of its models is chosen, and stops it
  when none is, so their memory is held only while they are wanted.
- The process answers the OpenAI-compatible route core already calls, on a free
  port of `127.0.0.1` that it tells its parent, with the model hub switched off.
  Core keeps one runtime dependency; Python is needed only for someone who wants
  these models. It exits when its parent's pipe closes, so a killed web server
  leaves nothing behind.
- `/models` groups every job's models by what runs them, this app or Ollama,
  because that decides how a model gets onto the machine: an install command, or
  a download from the page.
- The model a request names is the preferred one, and the language decides what
  reads it: Turkish goes to Whisper, and Sirocco reads only Arabic. Cohere given
  Turkish writes Japanese letters, so the routing is not optional.
- Without a language, Whisper detects it. Talk sends the two languages of the
  pair instead of a hint, because these models obey a hint: told the wrong
  language, they write words nobody said.
- Cohere decides whether anyone spoke, whichever model reads. Whisper answers
  silence with a sentence and scores it as certain speech.
- Sirocco is CC BY-NC 4.0. It is downloaded only with
  `pnpm speech:setup --non-commercial`, and must not be in a commercial or paid
  build. Its repository carries the code that runs it, so its revision is pinned.

**Consequences.** A speech model of this kind holds its memory next to Ollama's.
It runs on Apple silicon only; another platform needs its own script that answers
the same names on the same route. Sirocco loads on its first Arabic sentence,
which therefore takes some seconds longer. `gemma4:e4b` stays the default,
because it needs nothing but Ollama.

---

## D55. Every output carries the time of the steps behind it

**Decision.** A turn, a caption, a description and an analysis record carry
`steps`: one entry per step that asked a model or an engine, or that a person
waited for. Core measures its own steps. A host adds the waits core cannot see:
the silence that ended a recording, the upload, the audio conversion and the
start of the voice.

**Why.** One total cannot say whether a slow answer was a cold model, the
translation or the vowel marks.

- The total of an exchange starts when the speaker stopped, because that is the
  delay a listener feels. A turn and a caption also carry the length of their
  audio and the moment they were ready.
- A step that did not run has no entry. The meter wraps the text client, so a
  stage that found nothing to do lists nothing.
- A caption separates shared and own work. `sharedSteps` lists what was done once
  for the segment and this caption waited for: the pause, the queue, the
  transcription, and the standard form of a dialect. `steps` lists the work of
  its channel alone: the translation, its vowel marks and the voice start.
- The conference table shows each time once, under the stage that spent it: the
  pause beside the time of the sentence, the queue and the transcription under
  the room's words, the rewrite and its vowel marks under the standard form, and
  each translation's own steps under it. A dialect room has a standard-form
  column while any translation is on show, whether or not that channel is. A
  stage with no column is shown in the next one, so no time is lost.
- Each listed step is measured from the end of the step before it, and a total is
  the sum of the steps it lists, so a detail never repeats a running total and a
  total never counts a step the reader cannot see.
- An opened detail leads with that sum where there is more than one figure to
  add, and ends with the end-to-end time the record kept, which is the delay the
  listener felt. The two differ whenever an output shares work with its row, and
  neither is a correction of the other, so both are named.
- A cell of the conference table shows the sum once, as its label. Opened, it
  lists the steps and says when the caption reached the screen, counted from the
  end of the speech without the voice that starts afterwards.
- Model load time is listed apart, from Ollama's `load_duration`. The
  transcription route reports none, so a cold speech model is inside `hear`.
- The channels of a room run side by side, so the steps of two columns are never
  added together.
- The vision total starts when the frame is picked up.
- The words of a turn are sent to the page before the answer is asked for
  (`heard`). Nothing speaks them.

**Consequences.** The record keeps each list of steps as a JSON column, so models
can be compared over many runs, with the end-to-end total beside them. The voice
start is known only to the tab that speaks, and it is not recorded.
