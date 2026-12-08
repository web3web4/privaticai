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
effect; and browsers refuse to speak before a user gesture, so the server default
(D22) is applied as a _preference_, not as an autoplay. The hazard interrupt of
D10 has no browser equivalent — a warning waits for the current utterance to
finish.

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
and Prettier live at the root as the shared config — the org does not publish an
ESLint preset to import — plus markdownlint and a `ci.yml` quality
matrix (build · typecheck · lint · format:check · lint:md · test). Zod validates env
input in both hosts and the web `command` body. The web HUD's 500-line
hand-written stylesheet became Tailwind v4 utilities over a `@theme` token set.
Zod and Tailwind went to the **hosts** only — core keeps exactly one runtime
dependency (S4).

**What stays out, and why.** Supabase and Vercel are not rejected: they are the
org's account, database and deployment layers, and the product has no account,
no cloud database and no deployment — the requirements forbid a network
dependency in the shipped path. The analysis record (D32) is a local file, not a
service: `node:sqlite` in-process, nothing to deploy and nothing to log into. Playwright (e2e) needs a deployed target, so it has nothing to
drive; the current surface is covered by vitest plus manual curl checks. Husky
pre-commit hooks are optional in the org standard, and CI enforces the same
gates, so they are skipped to avoid a per-clone install step. The optional
`local-llm` standard (agents delegate bulk development sub-tasks to the
company's local LLM) applies to this repo's development work; adopting it takes
a per-machine endpoint and key, plus the skill in the `skills:` input of the
skills-drift workflow. Prettier formats
this repo's Markdown (the org's "no Prettier for docs" note is scoped to the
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

`/settings` is a separate route so the HUD stays a HUD. One variable still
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
follows: 3.1–4.3 s to load `qwen3-vl:4b-instruct` against 1.2–3.4 s once it is
resident. A 3 s ceiling therefore aborted the first Arabic sentence of a session
and any sentence after an idle gap — the caption was spoken with no marks and
nothing said so, which is what "the UI does not show the tashkeel" looked like
from the outside. `TASHKEEL_TIMEOUT_MS` is 8 s, and the wait is affordable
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
property of the voweller, and `--tashkeel-model` / `PRIVATIC_TASHKEEL_MODEL`
with a larger model is the only lever; the pipeline's job is to ask about every
unfinished word and to never lose what it is given.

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

**Clearing is two buttons.** `--settings-clear` / **Reset stored settings**
forgets the setup; `--history-clear` / **Erase record** erases the record. They
share a directory and nothing else, and one must never imply the other.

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
installed the package gets a Settings page that says so with the install command,
a `--doctor` line, and the old behaviour. The engine is therefore stored in the
settings file like any other choice, and the two engines are the only values —
never `'off'`, because `PRIVATIC_TASHKEEL` already owns switching, and a setting
that can be switched two ways is a setting that is switched wrong.

`vowelLocally()` returns the caption's own words with the model's marks, so
Ichkil's spacing, punctuation, and its own spelling normalisation (it writes
`كُرْسِيٌّ` with a doubled yeh rather than the tatweel-free `كُرْسِيٌّ`) cannot
leak into what the voice reads. ONNX Runtime keeps worker threads, so `stop()`
releases the session; a leftover session holds the process open after quit.
