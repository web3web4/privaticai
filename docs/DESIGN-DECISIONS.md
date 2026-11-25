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

**Consequences.** Latency to the *current* reality stays bounded. The related
rule inside the speech layer: if two utterances are already queued, a new normal
one is **dropped** (`speech.ts say()`), because talking about the past competes
with what the user can hear and touch right now.

---

## D2. One `FrameSource` contract, five implementations

**Context.** The brief needs internal webcam now, V720/RTSP later, cross-platform
capture, and a mobile port later.

**Decision.** One small interface (`Frame`, `FrameSource`) and implementations
`webcam` / `rtsp` / `snapshot` / `file` / `demo`. `--device` is auto-detected as a
URL when it looks like one, so `--device rtsp://...` works without `--source`.

**Consequences.** `demo` exists specifically so the whole pipeline (engine,
prompting, de-dup, speech, HUD, exit codes) is testable with **no camera and no
macOS camera permission** — that is what made the end-to-end testing in
`VERIFICATION.md` possible. The mobile port implements one interface and reuses
everything else.

---

## D3. Chain-of-thought must never reach the speaker

**Context.** The first live version spoke sentences like "Okay, so the user wants
me to describe this image...". Root cause was two-fold: the reasoning text comes
back on a different field, **and** Ollama's `num_predict` counts *thinking*
tokens, so a small output limit truncated the answer while the thinking text was
still streamed.

**Decision.**
* Use `/api/generate` (not `/api/chat`): the answer arrives in `response` and the
  reasoning in `thinking`, so they cannot be confused. Text-only models still
  answer 400 "...does not support images", which keeps unsupported-model
  detection working.
* Send `think: false` **and** `thinking_budget: 0`, plus a terse anti-thinking
  line in the system prompt.
* Size the output budget as `num_predict = answerTokens + reserve`, where
  `reserve` (`--thinking-reserve`) is headroom for models that think anyway.
* If the answer comes back empty and the `thinking` field overflowed the reserve,
  retry **once** with a doubled reserve; `ReasoningOverflowError` is thrown if it
  still fails. The retry is skipped when the remaining deadline is under 8 s.

**Consequences.** Reasoning text is structurally unable to be spoken. The cost is
one extra retry in rare cases. Verbose anti-thinking prose was measured to be
*worse* than a single terse line, so the prompt stays terse (S2).

---

## D4. `thinking_budget` is advisory, not enforced

**Context.** With ollama 0.33.3, `thinking_budget: 0` does not reliably stop a
reasoning model from thinking; it only nudges it.

**Decision.** Do not depend on it. Depend on `num_predict` headroom plus the
`thinking`-field check described in D3, and tune `reserve` **automatically by
model name**: 512 for reasoning variants, 0 for `-instruct`/non-thinking models
(`REASONING_VARIANTS`, `isReasoningModel()`). `config.ts` records which flags the
user typed explicitly (`explicit` set) so this auto-tuning never overrides an
explicit `--thinking-reserve`.

**Consequences.** The default model needs no reserve at all and answers in a
third of a second; switching to a reasoning model still works without hand-tuning.

---

## D5. Default model is `qwen3-vl:2b-instruct` (measured, not guessed)

**Context.** Standing instruction S3: use the fastest vision model available
locally.

**Decision.** Benchmarked on this M4 Pro (warm model, best of 3, 768 px frame):

| Model | Warm latency | Notes |
|---|---|---|
| **`qwen3-vl:2b-instruct`** | **0.27 - 0.34 s** | 1.9 GB, 0 thinking tokens -> default |
| `qwen3-vl:4b-instruct` | 0.34 s best | better answers, but 15-20 s outliers seen |
| `moondream` | 0.08 - 0.21 s | fastest, but output often garbled |
| `qwen3-vl:4b` (reasoning) | 4-13 s | frequent thinking-token overflow |
| `gemma3:1b` | - | **text-only**, rejects images |

**Consequences.** Narration is fast enough to feel live. Open question surfaced
in `--doctor`: the reasoning variant gives richer descriptions at ~10x latency;
if the user prefers that, `--model qwen3-vl:4b` plus automatic reserve tuning
already handles it. Remember that per-process cold start reloads the model (~4 s)
- do not read cross-process `--once` timings as warm latency.

---

## D6. Two-layer de-duplication, with hazards exempt

**Context.** A stationary camera produced the same sentence forever; the naive
fix (exact string match) failed as soon as the model reworded the same scene
("A door." then "A door, on the left, open."). The opposite failure - suppressing
a changed hazard - is dangerous.

**Decision.** `Deduper` in `pipeline/dedup.ts` (extracted from the engine so the
rules can be read, and tested, on their own):
* exact layer: `nearKey()`, a normalised bag-of-words key, matched against
  `recent` within `--dedup-window` (default 20 s);
* fuzzy layer: `contentWords()` sets compared with `sharesMostly()`, which counts
  a repeat when >= 75 % of the **smaller** set is shared (so a short repeat of a
  longer sentence is caught, and a genuinely new longer sentence is not);
* `priority === 'high'` (hazard) skips the fuzzy layer: **over-warning beats
  under-warning**;
* digits are kept at any length so clock positions survive - "at 2 o'clock" must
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
a sentence as "already seen" *before* deciding to throttle it, permanently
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
`-video_size 2x2`, which fails *on purpose* and prints a "Supported modes:" table;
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

## D11. Redact camera credentials from ffmpeg stderr

**Context.** ffmpeg echoes the full input URL on stderr, so
`rtsp://user:pass@host` would leak the camera password into the HUD, logs and any
copied error text.

**Decision.** `redactUrl()` (`//user:pass@` -> `//***@`) is applied **per stderr
chunk as it arrives** in `ffmpegStreamSource.ts`, not only when the tail is read,
because chunk boundaries can split a URL in two. Credentials supplied by
`--username/--password` are injected into the URL with `encodeURIComponent`.

**Consequences.** `errTail` and `lastErrorMessage` are safe to show/print. When
adding any new logging of ffmpeg or URL output, redact at the same boundary.

---

## D12. `--plain` never changes the log level

**Context.** `--plain` is used by every piped example in the README, and an
earlier `cfg.plain ? 'info' : ...` silently disabled the documented
`LOG_LEVEL=debug` workflow through a pipe - a debugging session that produced no
debug output and no clue why.

**Decision.** Log level comes from `LOG_LEVEL` only (`index.ts` ~L43). `--plain` and
`--quiet` affect presentation and cadence, never verbosity.

**Consequences.** `LOG_LEVEL=debug npm start -- --plain | tee run.log` behaves as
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

**Decision.** Keep dependencies at `sharp`. ffmpeg is a *detected external
binary*, not a bundled one: `FFMPEG_PATH` -> Homebrew paths -> PATH
(`.exe` on Windows). Speech uses the OS binaries directly.

**Consequences.** `npm install` is small and predictable; the port surface is a
list of external programs rather than a dependency tree. Cost: the user must have
ffmpeg for live capture (checked by `--doctor`, and not needed at all for
`--demo` / `--source snapshot` / `--source file`).

---

## D15. Modes are data, not code

**Context.** Several assist modes with different prompts, verbosity and urgency.

**Decision.** `MODES` table in `prompts.ts`: each entry carries `key` (its
keyboard shortcut), `hint` (one-line help), `prompt`, `system`, `canBeSilent` and
`priority`. Everything else is **derived**: `MODE_ORDER` is the declaration
order, `MODE_BY_KEY` maps shortcut -> mode, `config.ts` builds the `--mode`
choices and the help block from `MODE_ORDER`, `index.ts` builds the banner hint
from the keys, and `ui/keyboard.ts` resolves presses through `MODE_BY_KEY` and
cycles with `MODE_ORDER`. No `if (mode === ...)` branches anywhere; `normalize()`
strips quotes/prefixes the models habitually add.

**Consequences.** Adding a mode is **two** edits: the `AssistMode` union in
`types.ts` and one `MODES` entry — the `Record<AssistMode, ModeSpec>` type makes a
missing entry a compile error, and every surface (help, banner, keys, tab cycle)
follows automatically. This replaced an earlier four-place rule where the key
map and the help text were hand-maintained in `index.ts` / `config.ts` and drifted.
`SYSTEM` keeps the voice rules identical across modes (one short sentence,
clock-position directions, no hedging, never answer "None" in prose).

---

## D16. `social` and `ask`: cover daily life, not just navigation

**Context.** The brief says the app helps a blind person with *daily life and
social interaction*; navigation is a small part. The original modes (`guide`,
`find`, `hazard`) were mostly wayfinding. Probing the model on real frames
showed it is actually good at the social/daily-life questions: expression and
mood ("thoughtful", 1.9 s), small label text (already handled by `read`), and
short factual answers about colour/count/state (45-70 ms warm).

**Decision.** Add `social` (how many people, what the closest person is doing,
apparent expression/mood) and `ask` (answer the *user's* question, supplied with
`--question` / `BC_QUESTION`). `ask` is one new concept, not N new modes:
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
map existed in both `index.ts` and `config.ts`.

**Decision.**
* `src/terminal.ts` owns "is colour available" (`isTTY` and not `NO_COLOR`) and
  every escape sequence. Writers call `paint()` or `createAnsi()`.
* `src/config.ts` holds a `FLAGS` table (name, arg, env, default, description,
  section). `helpText()` renders it; a flag that is not in the table does not
  exist and is not documented. Prose blocks are `HELP_SECTIONS`.
* Per-mode metadata is single-sourced as of D15.

**Consequences.** **Intentional behaviour change:** colour is now suppressed when
stdout is not a TTY or `NO_COLOR` is set, where the banner and doctor previously
emitted escapes unconditionally. Everything else about `--help` is byte-identical
to the hand-written version — `VERIFICATION.md` keeps a captured copy precisely so
that diff can be re-run. The cost of the table is that a flag's help is a data
literal rather than a line of prose you can edit freely; that is the point.

---

## D18. Two credential mechanics, because `fetch` and ffmpeg disagree

**Context.** `--username/--password` and credentials embedded in the URL both
have to work for `rtsp://` and `http://` cameras. The first attempt unified them
by splicing `user:pass@` into whichever URL lacked it. That is correct for ffmpeg
and **silently broken** for `fetch()`: undici rejects such a request with
`Request cannot be constructed from a URL that includes credentials`, so
`--source snapshot --device http://user:pass@host/snap.jpg` produced no frame and
exit 1 — a bug that shipped in the POC and was invisible without an auth-required
HTTP server to point it at.

**Decision.** `src/sources/credentials.ts` keeps one policy ("`--username` /
`--password` fill in a URL that carries none", "userinfo in the URL wins") with
two exported mechanics:
* `embedCredentials()` for rtsp — percent-encodes and inserts userinfo, because
  ffmpeg only reads credentials from the URL;
* `extractCredentials()` for snapshot — returns a **credential-free** URL plus
  the decoded username/password, which `snapshotSource.ts` turns into an
  `Authorization: Basic` header. Decoding/encoding matters: a password containing
  `@` or `:` would otherwise truncate the host.

**Consequences.** Both URL shapes work for both sources. **Intentional behaviour
change:** snapshot with URL-embedded credentials went from broken to working (a
bug fix, not a regression). `redactUrl()` is still applied to the *original* URL
wherever it is logged, so masking never depends on which branch ran. Do not
"tidy" this into one function — if a future HTTP client accepts userinfo URLs,
delete `extractCredentials()` and say why here.
