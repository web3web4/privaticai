# Backlog

Next work, ordered by value for the actual goal: a blind person walking around
with this. Each item says _why_ and _where to start_, so you can pick one up
cold. `Dn` refers to `../../docs/DESIGN-DECISIONS.md`; `R#`/`B#`/`M#`/`S#` to
`../../docs/REQUIREMENTS.md`.

Live docs describe what the system **is**. Everything still to do is here; small
one-file changes and uncommitted ideas are in [scratch.md](./scratch.md).

This file also indexes the artifacts opened for tracked work. Index format:
`` `filename.md` [category] [priority] [status] — description ``

## Artifacts in `todo/`

`2026-12-11-1225-web-flicker-recurrence.md` [fixes] [P1] [done] — closed, two defects.
(1) The page reloaded itself about 22 times a second in dev: Next 16.4.x restores
`apps/web/.next/dev/cache` after a dev-server restart and answers a page session's first HMR
subscribe with `type: "restart"`, which the client implements as `window.location.reload()` —
open upstream as vercel/next.js#100251 / #100267 — their payload names the same
`1anvha4rlo79g` chunk-list id this project captured. Fix:
`experimental.turbopackFileSystemCacheForDev: false` in `apps/web/next.config.ts`. The
bisecting that failed to reproduce it, the probe that caught the message, and the two
ingredients the loop needs (client-side navigations before the restart, a route handler
compiled before the tab reconnects) are in the artifact. (2) The nav rail **removed** the
row of a feature the server had closed (`PRIVATIC_TALK=0`) while every route is
prerendered with all
eight rows in the HTML; React answers that disagreement by discarding the document and drawing
the page again, with error #418 in dev. `railSections()` now always lists all eight and marks
the closed one with `data-closed`, `aria-disabled` and its reason in `title`, muted to the
opacity a disabled control uses — a runtime answer may change a row's look, never which rows
exist. Both measured in dev and in a production build, all eight routes, both
`PRIVATIC_TALK` states; the pass is in `docs/VERIFICATION.md`. The ~0.35 CLS load jump from
the status line filling in is separate and now explained in [scratch.md](./scratch.md). Now in
`../done/fixes/`.

`2026-12-11-0047-two-language-conversation.md` [features] [P1] [done] — closed: press and
speak and the same sentence arrives in the other language about a second later. A local model
hears it (`POST /v1/audio/transcriptions`, because `gemma4:e4b` is the only installed model
that takes audio and the vision model answers `Eczane nerede?` as `أينarmacy؟`), a local
model answers it, and the pair is detected per turn — Arabic script at the keyboard, one
short text call for a microphone. Turns are a second SQLite table in `packages/history`,
because `records` is trimmed against one shared `maxRows` and would evict frame analyses. The
page holds the whole exchange and the response body carries only its **state**, so a tab can
never render a sentence the model did not really produce. **/talk** is the whole exchange,
**Live** carries the last one, and the ring's front button is one composite `listen-or-send`
gated by `RemoteCapabilities.mic`. It is not an `AssistMode`. Verified against the real
models: `docs/VERIFICATION.md` → "Two-language conversation pass deltas". Nobody has yet run
a turn with a real microphone and an installed voice. Now in `../done/features/`.

`2026-12-07-1012-deploy-online-bring-your-own-local-ai.md` [analysis] [P1] [todo]
— how to deploy online so a user enters their own local AI connection: public
front end + engine on the user's machine, bring-your-own connection profile, one
session per viewer (supersedes D21/D25), per-machine bearer token, browser-only
secret storage, phone camera via PWA `getUserMedia` into a host `FrameSource`,
LAN HTTPS before any tunnel, provider abstraction beyond Ollama. Phase 0 decided;
starts at Phase 1.

`2026-12-09-1526-arabic-vlm-choice.md` [analysis] [P2] [done] — closed: no model on this path improves Arabic output, so keep `qwen3-vl:2b-instruct`. Measured four candidates warm through core's own request path; `qwen3-vl:4b-instruct` is the only one with no Arabic answer defect (+1.4 GB, +108 ms) and is the one to re-measure at 3 runs/cell before `--model` or the language matrix in `docs/SPEECH-LANGUAGES.md` §7 moves. Now in `../done/analysis/`.

`2026-12-10-1430-ring-keyboard-mapping.md` [features] [P1] [done] — closed: the R1 in
M+D keyboard-stroke mode answers one press with **two** letters, so the shipped profile's
`Enter` and arrows could never arrive and the ring did nothing there. A pair is now one
control and unordered — its first letter opens it, its partner closes it, the gap between
them is the hold, which is what gives a long press in a terminal, where keyup does not
exist — both halves are claimed so no page or terminal shortcut survives under a ring
letter, and one map may bind either half. `r1-keys` carries the ten controls of
`docs/RING-MAP.md` beside `r1-stick`, `s22` is out of the product, the app state is two
axes that four composites resolve against, and the voice can be held where the engine
allows it. Verified in a real browser and a real terminal:
`docs/VERIFICATION.md` → "Two letters per press pass deltas". Now in `../done/features/`.

`2026-12-10-1313-s22-is-a-consumer-remote.md` [analysis] [P1] [done] — closed: the **S22** ring paired with this Mac is a Bluetooth LE **Consumer Control** device (usage page 12), read off its own report descriptor, so every button it has is a media or volume control and not one of them is a key. macOS answers those presses itself: volume up, volume down and mute reach no application at all, and play/pause, next, previous and stop reach a browser only as media-session actions, at the one tab the browser treats as the media target. That explains a press that fails in silence and makes the shipped `s22` map wrong — its letters, arrows and `Enter` can never fire. Ordered fixes at the end of the artifact: say the reason while the wizard waits, make a code that can never arrive warn instead of binding quietly, rewrite `s22`, then the two decisions that need the ring in hand (become the browser's media target, or convert the consumer usages to ordinary keys outside the browser). `s22` is out of the product; the findings are the frozen record `docs/archive/RING-S22.md`, which also reads the working **Magicsee R1** descriptor for the comparison, and the two silence fixes are ordered in the list above. Now in `../done/analysis/`.

`2026-12-09-1347-guided-ring-setup.md` [features] [P1] [done] — closed: a ring button is named by pressing it. **/ring** asks for one press, takes every key while it waits (capture phase, media buttons routed to the question), then binds it to an action in words, short or held — no code is read out of a log. `packages/remote` gained the writer beside the parser (`writeRemoteMapLine()`, `removeRemoteMapLine()`, `renderRemoteMap()`), so the map text stays the only representation of a mapping and the box under **Advanced** shows exactly what the wizard wrote. Found in a real browser and fixed: the stored ring was followed through the `storage` event only, which never reaches the tab that wrote it, so the page that chooses a ring kept using the one it loaded at mount. Now in `../done/features/`.

`2026-12-09-2210-web-app-shell-ui.md` [features] [P1] [done] — closed: the web host is seven pages (`/` Live, `/modes`, `/voice`, `/record`, `/ring`, `/setup`, `/diagnostics`) inside one `<AppShell>` — nav rail plus an always-on status line derived from `stats.runtime` — and every setting now sits on the page that shows its effect, nothing collapsed. `/settings` and `/history` are replaced, not aliased; the terminal banner and status line carry the same voice. Type size, target height and contrast were read out of the built page and recorded in `docs/VERIFICATION.md`. One check left before the demo: open it on a real phone. Now in `../done/features/`.

`2026-12-09-2056-hud-frame-flicker.md` [fixes] [P1] [done] — closed: the web HUD moved on every analysed frame because `FrameView` keyed the frame `<img>` by sequence and let the picture decide the box height (0.58 CLS per 30 s, caption bar 532 px). One `<img>` that only changes `src`, in a box that reserves its own `aspect-ratio`: 0 recurring shifts, measured before and after in dev and in a production build. The one-time ~0.35 CLS jump in the first 40 ms of every load is untouched and filed in [scratch.md](./scratch.md). Now in `../done/fixes/`.

## P0 — use it outside, with a blind user

Everything the code can prove about itself is proven (498 tests, plus the
end-to-end matrix in `VERIFICATION.md`, including a live internal-webcam run).
What is still unverified is the only thing that matters: whether the narration is
useful to the person it is for. An Arabic-speaking user now hears every sentence
with its short vowels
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
- **Ask a question at runtime.** `ask` mode + `--question` covers "start with a
  question"; the web HUD covers the same with one-shot modes, but the _CLI_ still
  needs a way to type a new question without restarting. `installKeyboard()`
  already has raw-mode key handling and `engine.setQuestion()` exists — it needs
  a line-read loop.
- **Voice activation** (wake word) via the Web Speech API in `apps/web` (it is
  browser-native, so it is free there and costs a native module in the CLI). Nothing
  in either host listens today: `ask` is a typed box on **/** and `--question` on the
  command line, so this is the first microphone in the product.
- **Check that a held ring press is reachable.** A held `L` `V` is the only button that
  interrupts speech, and a hold is timed between the ring's own two letters — so it works
  only if that second letter waits for the finger. `r1-keys` is `status: 'confirmed'` for
  its **codes**; this timing was never measured on the device. One run settles it
  (`docs/RING-MAP.md` → "How long a press may take"): hold a button for a second with
  `--remote-log all --plain` and read the stamps of the two letters. If they land in the
  same millisecond, `longPressMs` in `DEFAULT_TUNING` comes down and the map stops
  promising a held press at 600 ms.
- **Say why a ring press never arrives.** The wizard on **/ring** asks "Press the button
  you want to name" and keeps asking, forever, when the ring is a device whose buttons are
  not keys at all, and a bound code this surface can never receive (the browser's own
  volume keys, the joystick on a page) binds quietly. Both are silence where an explanation
  is available: the surface knows which codes it can see, and the reason for one such device
  is written down in `docs/archive/RING-S22.md`. Start at `reask()` in
  `apps/web/src/components/remote-learn.ts` and `profileWarnings()` in
  `packages/remote/src/profiles.ts`.
- **Ask the ring a question in voice.** The `O` `G` button of `docs/RING-MAP.md` is
  empty for exactly this reason. It needs the recorder above first, and then one
  `RemoteCommand` for "start listening", the same press ending it; the
  terminal needs the same through a `packages/core` recorder, which means a second
  implementation of one contract (D14). Decide per surface, and refuse the command
  where it cannot be carried out, the way `speechPause` is refused today.
- **Change the camera from a button.** The ring has no button for the camera or the
  model, and both are chosen on **/setup** — a person wearing the ring cannot switch
  from the laptop's camera to the phone's without a keyboard. A `camera-next` command
  would follow the same rules as any other: the host that can list and open devices
  carries it, the one that cannot refuses it with a reason. The web session owns the
  source, so start at `apps/web/src/server/` and `listVideoDevices()`.
- **Wayfinding language.** `find` outputs clock positions; a walking user needs
  step/turn language ("two steps left, doorway ahead"). Cheap first step: widen
  the `find` prompt to include a distance guess + turn suggestion, and compare
  against `guide`. Start: `MODES.find` in `packages/core/src/vision/prompts.ts`.
- **Hazard confidence tiering.** Today the hazard model's word is final
  (`priority: high`, interrupt). Consider two tiers — "stop" (path blocked) vs
  "watch" (something near the feet) — with different cues. In the browser the
  cheap low-tier cue is an `AudioContext` beep; in the CLI `'\x07'` is free.
- **Hear it on headphones in the browser.** `SpeechSynthesis` has no
  output-device selection; if the phone/laptop routes narration to the wrong
  device, that is a real accessibility blocker. Investigate `setSinkId` on an
  `<audio>`-routed speech alternative.

## P2 — platform completion

- **Run `pnpm run doctor` on a real Windows and Linux box.** Capture formats and
  TTS tables are written per-OS but only macOS is executed (M5/M6). Expect to
  tune `platformCaptureFormat()` dshow naming and PowerShell SAPI quoting. The
  web Environment panel makes this a 30-second check on each OS.
- **iOS/Android `FrameSource`** (ARCHITECTURE §7): React Native + `VisionCamera`
  is the shortest path — implement `latest()` from frame events and do the
  platform resize _inside_ the source.
- **Mobile speech**: `expo-speech` implementing `SpeechEngine`.
- **On-device inference**: replace `OllamaVision` with an llama.cpp/MNN binding
  while keeping `describe()`'s deadline + reserve semantics (D3/D4 apply on
  device too).
- **Phone-browsable UI over the network.** The web app binds `127.0.0.1` on
  purpose (D25) and the phone's own camera is a mobile build, not a network
  stream. Serving the desktop's camera to a phone browser means HTTPS +
  authentication, which is out of scope while the app is single-user on one
  machine.

## P3 — engineering hygiene

- **E2E for the manual sections.** `VERIFICATION.md` §5 (webcam), §8 (real
  speakers) and §10f (real browser) are still hand-run. A Playwright + `--demo`
  CI job would close §10f; §5 can't be automated on shared hardware, and §9's
  folder replay is the closest automatable stand-in.
- **Reasoning-vs-fast preference with the user.** `qwen3-vl:4b` describes more
  richly at ~25 s vs ~1.9 s. `pnpm run doctor` already hints when a reasoning
  model is selected; ask which the user wants outdoors.
- **Put the domains into service.** `PrivaticEye.com` is the canonical product
  site and `PrivaticAI.com` redirects to it (`BRANDING.md` → Domains). Point DNS
  for both, then set the repo homepage to `https://privaticeye.com`.
