# Backlog

Next work, ordered by value for the actual goal: a blind person walking around
with this. Each item says _why_ and _where to start_, so you can pick one up
cold. `Dn` refers to `../../docs/DESIGN-DECISIONS.md`; `R#`/`B#`/`M#`/`S#` to
`../../docs/REQUIREMENTS.md`.

Live docs describe what the system **is**. Everything still to do is here; small
one-file changes and uncommitted ideas are in [scratch.md](./scratch.md).

This file does not index artifacts. Every item in the priority lists below is a
backlog line until someone picks it up, and picking one up opens a file in
`doing/`. `node .agents/skills/task-plans/scripts/plans.mjs` lists what is open
in `todo/` and `doing/`.

What a finished item became is its own file under `../done/`, with its Outcome
and its measurements inside. The items below that came out of a closed artifact
name it.

## P0 — use it outside, with a blind user

Everything the code can prove about itself is proven (`pnpm test`, plus the
end-to-end matrix in `docs/VERIFICATION.md`, including a live internal-webcam
run). What is still unverified is the only thing that matters: whether the
narration is useful to the person it is for. An Arabic-speaking user now hears
every sentence with its short vowels
(`../done/fixes/2026-12-07-1429-arabic-speech-correctness.md`); whether that
voice is actually intelligible to an Arabic speaker is a walk question.

1. Walk around with `pnpm start` (or the web HUD on a phone tethered to the
   laptop) for 20 minutes, with speech on, and take notes.
2. Tune from the notes, not from taste: cadence (`--interval`), the 2.5 s speech
   gap, and the `guide` / `find` / `hazard` prompt wording in
   `packages/core/src/vision/prompts.ts` are the three dials that decide whether
   the output is help or noise.
3. Ask specifically whether the clock-position language in `find` is actionable,
   and whether `hazard` interrupting mid-sentence is right or alarming (D10).

## P1 — make it usable while walking

- **Say the ring's name, and what its start button starts.** Three wordings a person reads in
  the same glance as a button. The app says **start the camera, or pause it** for `J` `N`
  (`describeCommand()` in `packages/remote/src/profiles.ts`) where `docs/RING-MAP.md` and the
  README say **start the app, or pause it**, and the first names the analysis loop rather than
  the camera, which is wrong for a replayed folder. The status chip reads **Ring R1-KEYS**
  (`ringLabel()` in `apps/web/src/components/status.ts` upper-cases the map id), which names a
  map where a wearer wants the ring's name. And `R1_KEYS.summary` says _the ten buttons with
  the stick switched off (M+D)_, which is a description where an instruction belongs — the
  ring's mode belongs on that line, beside the map that only works in it.
- **Make the web pages work for the eyes they are for.** The rail is hidden below 560 px, so
  a phone shows a name and a dot and no way to move between pages, and font sizes are written
  per element with a floor of 9 px. Group the eight pages around what a person is doing, give
  a phone a way to navigate, then rebuild the visual layer on tokens. Planned in
  [`features/2026-12-17-2220-web-ui-structure-and-visuals.md`](./features/2026-12-17-2220-web-ui-structure-and-visuals.md);
  its structure phase gates the translation page listed under P2.
- **Ask a question at runtime.** `ask` mode + `--question` covers "start with a
  question"; the web HUD covers the same with one-shot modes, but the _CLI_ still
  needs a way to type a new question without restarting. `installKeyboard()`
  already has raw-mode key handling and `engine.setQuestion()` exists — it needs
  a line-read loop.
- **Voice activation** (wake word) via the Web Speech API in `apps/web` (it is
  browser-native, so it is free there and costs a native module in the CLI). The
  page records on a button — `listen-or-send` on the ring, the mic control on
  **/talk** — so a wake word is the first thing in the product that listens
  without being asked.
- **Check that a held ring press is reachable.** A held `L` `V` is the only button that
  interrupts speech, and a hold is timed between the ring's own two letters — so it works
  only if that second letter waits for the finger. `r1-keys` is `status: 'confirmed'` for
  its **codes**; this timing was never measured on the device. One run settles it
  (`docs/RING-MAP.md` → "How long a press may take"): hold a button for a second with
  `--remote-log all --plain` and read the stamps of the two letters. If they land in the
  same millisecond, `longPressMs` in `DEFAULT_TUNING` comes down and the map stops
  promising a held press at 600 ms.
- **Say why a ring press never arrives.** `profileWarnings()`
  (`packages/remote/src/profiles.ts`) already refuses to bind quietly a held
  press, `quit`, the mic, or a media/volume code on a surface that cannot see
  them. Two gaps from `../done/analysis/2026-12-10-1313-s22-is-a-consumer-remote.md`
  are left. (1) The wizard on **/ring** keeps repeating "Press the button you
  want to name" when nothing can arrive, because a ring whose buttons are media
  controls sends no key to a page at all; `reask()` in
  `apps/web/src/components/remote-learn.ts` never explains the silence, though
  the reason is written in `docs/archive/RING-S22.md`. (2) `isMediaCode()` in
  `packages/remote/src/codes.ts` treats `VolumeUp`/`VolumeDown`/`Mute` as media,
  but a volume key reaches no browser at all — so a saved volume binding still
  passes in a page that will never see it. A code needs three states, not two:
  arrives, arrives only as a media-session action, never arrives.
- **Hear the answer to a spoken question in the terminal.** The web half is
  shipped: `O` `G` is one composite `listen-or-send`, `listen`/`send` are
  `RemoteCommand`s, and the terminal refuses them (`mic: false` in
  `packages/cli/src/remote.ts`). What is missing is a recorder the CLI can use,
  which means a second implementation of one contract outside the browser (D14).
  Decide per surface, and keep refusing the command where it cannot be carried
  out, the way `speechPause` is refused today.
- **Change the camera from a button.** The ring has no button for the camera or the
  model, and both are chosen on **/setup** — a person wearing the ring cannot switch
  from the laptop's camera to the phone's without a keyboard. A `camera-next` command
  would follow the same rules as any other: the host that can list and open devices
  carries it, the one that cannot refuses it with a reason. The web session owns the
  source, so start at `apps/web/src/server/` and `listVideoDevices()`.
- **Wayfinding language.** Every `find` prompt already asks for a clock position
  and a distance, and a walking user is told _"two steps left, doorway ahead"_
  better than _"4 o'clock, near"_. This is a wording change in `MODES.find` in
  `packages/core/src/vision/prompts.ts`, then a comparison against `guide` — and
  part of the P0 walk test, because whether steps-and-turns beats clock positions
  is the user's answer, not ours.
- **Hazard confidence tiering.** Today the hazard model's word is final
  (`priority: high`, interrupt). Consider two tiers — "stop" (path blocked) vs
  "watch" (something near the feet) — with different cues. In the browser the
  cheap low-tier cue is an `AudioContext` beep; in the CLI `'\x07'` is free.
- **Hear it on headphones in the browser.** `SpeechSynthesis` has no
  output-device selection; if the phone/laptop routes narration to the wrong
  device, that is a real accessibility blocker. Investigate `setSinkId` on an
  `<audio>`-routed speech alternative.

## P2 — platform completion

- **A page for two people who share no language.** The conversation is built and tested; its
  only surface is **/talk**, which is a control panel for the person setting the machine up,
  not something to hold out across a table. A phone-first page — one press-to-talk target,
  the two sentences large, and printed text read through the `read` path — is planned in
  [`features/2026-12-17-2220-phone-translation-surface.md`](./features/2026-12-17-2220-phone-translation-surface.md).
  It needs no new endpoint and no core change, and the whole thing is verifiable at
  `127.0.0.1`, which is a secure context. On a phone it needs the HTTPS step in the deploy
  artifact above, for the same reason the camera frames do: `getUserMedia` does not exist over
  plain `http://<lan-ip>`.
- **Run `pnpm run doctor` on a real Windows and Linux box.** Capture formats and
  TTS tables are written per-OS but only macOS is executed (M5/M6). Expect to
  tune `platformCaptureFormat()` dshow naming and PowerShell SAPI quoting. The
  web Environment panel makes this a 30-second check on each OS.
- **Phone as a second pair of eyes.** A phone browser reaches the engine through
  the PWA route already planned in
  [`../doing/analysis/2026-12-07-1012-deploy-online-bring-your-own-local-ai.md`](../doing/analysis/2026-12-07-1012-deploy-online-bring-your-own-local-ai.md)
  — HTTPS, a per-machine token, and `getUserMedia` frames into a host
  `FrameSource`. That artifact owns the sequencing; the desktop-only `127.0.0.1`
  binding (D25) is lifted there, not here.
- **iOS/Android `FrameSource`** (ARCHITECTURE §7): React Native + `VisionCamera`
  is the shortest path — implement `latest()` from frame events and do the
  platform resize _inside_ the source. This is the step _after_ the PWA above:
  the page proves the contract before a native shell is built for it.
- **Mobile speech**: `expo-speech` implementing `SpeechEngine`.
- **On-device inference**: replace `OllamaVision` with an llama.cpp/MNN binding
  while keeping `describe()`'s deadline + reserve semantics (D3/D4 apply on
  device too).

## P3 — engineering hygiene

- **E2E for the manual sections.** `docs/VERIFICATION.md` §5 (webcam), §8 (real
  speakers) and §10f (real browser) are still hand-run. A Playwright + `--demo`
  CI job would close §10f — `ci.yml` runs one `quality` job over a matrix of
  six scripts and has no browser job; §5 can't be automated on shared hardware,
  and §9's folder replay is the closest automatable stand-in.
- **Re-measure `qwen3-vl:4b-instruct` before moving the default.** From
  `../done/analysis/2026-12-09-1526-arabic-vlm-choice.md`: of the four models
  measured, `4b-instruct` is the only one with no Arabic answer defect, and it
  is the better one at staying quiet on a blank wall. It costs 1.4 GB and 108 ms
  of warm p50 over the shipped `2b-instruct` (162 ms), and both are
  non-reasoning models, so this is a quality question, not a latency one. The
  measurement behind it was 1 run per cell — a hint, not a verdict. Look at the
  blank-wall fixture with a human eye first, then
  `MODEL=qwen3-vl:4b-instruct node tools/prompt-lab/run.mjs silence-4b 3`
  against the 2b run. If it holds, the default is a constant in
  `packages/core/src/vision/ollama.ts`, and `docs/VERIFICATION.md` §12 plus the
  language matrix in `docs/SPEECH-LANGUAGES.md` §7 move with it.
- **Name the stages of a spoken turn.** A turn runs five things in order — hear, decide the
  language, clean for speech, answer and check, add Arabic vowel marks — and only two have a
  model a person can choose. The language question borrows the answer model, the checks are
  fixed constants, and each stage's time budget is written where it is used, so nobody can add
  them up against the turn's ceiling. A table of named stages, each defaulting to the model it
  uses today, is planned in
  [`features/2026-12-17-2220-translation-pipeline-stages.md`](./features/2026-12-17-2220-translation-pipeline-stages.md).
  Do the real-microphone turn from P0 before starting it: retuning a pipeline nobody has heard
  work is the wrong order.
- **Point the domains at something.** The repo homepage is already
  `https://PrivaticEye.com`, and `PRIVATICAI.COM` is listed as a redirect to it
  (`docs/BRANDING.md` → Domains). Neither name resolves to anything we control:
  both still answer from the registrar's parking page and neither has a
  certificate. The static site that would answer them is planned in
  [`features/2026-12-17-2220-landing-page-site.md`](./features/2026-12-17-2220-landing-page-site.md)
  as `apps/site`; the rest is DNS plus a deploy target, which is Phase 1 or later of
  the deploy artifact above.
