---
created: 2026-12-08 21:36
created_by: Strata (unsloth-q8_0)
edits:
  - date: 2026-12-18 07:12
    author: '[AI: Copilot SDK]'
---

## Context

PrivaticEye is driven by a terminal keyboard or a browser page. A blind user's hands are on
the camera and a ring remote, not on a keyboard. The task (from
`task-plans/others/prompts/2026-12-08-PROMPT_BLUETOOTH_RING_REMOTE_CONTROL.md`) is to accept
presses from two Bluetooth HID ring remotes — the R1 (mini joystick + one or two buttons,
worn on a finger, so it gets brushed constantly) and the S22 (directional + media keys) —
without firing by accident, and with a way to discover the codes a real device sends instead
of inventing them.

Three findings from the code set the shape of the plan:

- Neither host can answer **"is it talking right now"**. `Speech` (`packages/core`) keeps
  `current` and `queue` private; the web has `speechSynthesis.speaking`. The emergency-exit
  button needs this, so the state becomes real before the button is built.
- **A terminal has no key release.** `installKeyboard` reads stdin bytes, so a long press
  cannot be told from a short one there, and OS auto-repeat arrives as more bytes, not as a
  repeat flag. The browser has `event.repeat` and `keyup`. The two hosts can honestly carry
  different intents, and a host that cannot honour a mapping must say so at startup.
- **The page claims `Tab` and `Space` regardless of focus** (`apps/web/src/components/use-hud.ts`
  calls `preventDefault()` on both), so a keyboard user cannot leave a focused button or
  reach the next control. That is a live accessibility bug in the surface this task extends,
  and the prompt folds the fix into scope.

## Plan

### 1. New package `packages/remote` — `@web3web4/privatic-remote` (0 dependencies)

- [x] Scaffold like `packages/settings`: `package.json` (`type: module`, `exports`,
      `sideEffects: false`, no `dependencies`), `tsconfig.json`, `tsconfig.typecheck.json`,
      `vitest.config.ts`, `src/`, `test/`. No `node:*`, no DOM: importable from Node and
      from a Next client component, and testable in node.
- [x] `src/types.ts` — the neutral surface: `RemoteInput` (`code`, `kind: press|repeat|release`,
      `at`), `RemoteCommand` (`describe`, `stop`, `repeat-last`, `mute`, `run`, `pause`,
      `mode-next`, `mode-previous`, `mode <string>`, `quit`), `RemoteCue`
      (`accept|stop|ignore`), `RemoteDecision` (accepted with a cue, or ignored with a
      reason), `RemoteState`, `RemoteCapabilities`, `RemoteBinding` (`single` / `long`),
      `RemoteProfile`.
- [x] `src/state.ts` — the explicit app state the controller resolves against:
      `'idle' | 'speaking'`, exported as a list plus `resolveCommand(command, state)`, so a
      future `'listening'` is one more case. `stop-or-describe` stops while speaking and
      describes when quiet, and is the only state-dependent command.
- [x] `src/codes.ts` — `normalizeCode()`: trim, lowercase alphanumerics, fold the aliases a
      terminal or a browser produces (`\t`→`Tab`, `playpause`→`MediaPlayPause`,
      `\x1b[C`-style names) onto one canonical name.
- [x] `src/controller.ts` — `createRemoteController({ profile, capabilities, tuning, now })`
      with `feed(input): RemoteResult`, `tick(at?): RemoteDecision[]`, `setState(state)`.
      **The package never sets a timer**: a result carries `retryInMs` and the host schedules
      `tick()`, so the host owns every timer and every test is deterministic.
      Rules to implement and test: - a release-capable host (`capabilities.release`) suppresses labelled `repeat` events
      and acts on the first `press`; - a byte host has no release, so every code is a **burst**: the first press waits
      `settleMs` of silence, which kills auto-repeat and joystick chatter in one rule; - directional codes (`Arrow*`) wait the settle window on both hosts; two opposite
      directions in one window are ignored as `jitter`, a perpendicular pair keeps the
      first and ignores the other as `diagonal`; - `long` needs a `release` after `longPressMs`; a code that maps `long` defers its
      `single` to that deadline (immediacy is kept for codes that map only `single`); - a `long` binding on a host without release, and a `quit` command on a host that
      cannot quit, are ignored with a reason and reported by `profileWarnings()` at startup; - every decision carries a cue: `stop`, `accept`, or `ignore`.
- [x] `src/profiles.ts` — `REMOTE_PROFILES` for `r1`, `s22`, `custom`, each with
      `status: 'assumed'` (no hardware here: the code set is a documented assumption over
      ordinary HID keyboard codes, never a claim), `parseCustomMap(text, { modes })` —
      hand-rolled line grammar with line-numbered errors, no validation library — and
      `profileWarnings(profile, capabilities)`.

### 2. Core: make "is it talking" answerable

- [x] `packages/core/src/audio/speech.ts` — `get speaking(): boolean` (an utterance running
      or queued) and an optional `engine` in `SpeechOptions` so the state is testable without
      an OS TTS binary. No new dependency, no new process.
- [x] `packages/core/test/speech.test.ts` — speaking across a queued utterance, after the
      child exits, after `stop()`, and never while muted.

### 3. CLI host

- [x] `src/terminal-keys.ts` — decode a stdin chunk (including multi-byte) into
      `RemoteInput[]` plus a printable `raw` for the logger: SS3/CSI arrows, Home/End,
      Insert/Delete, PageUp/Down, F1–F12, modifier forms; unknown bytes are reported, not
      guessed.
- [x] `src/cue.ts` — the accepted / stopped / ignored sounds, host-side: one short OS sound
      on macOS (`afplay`, one child at a time, killed on shutdown), the terminal bell
      elsewhere. Silent while the run is muted.
- [x] `src/remote.ts` — glue: build the controller from the profile (custom map read from
      `~/.privatic/remote.map` or `--remote-map`, parsed by the package), print the startup
      warnings, feed decoded input, execute decisions against `Engine` / `Speech` / HUD, play
      the cue, own the `tick()` timer, and print one logger line per raw event when asked.
      A remote that cannot be set up disables the remote layer and says why: a broken map
      must not stop the app from starting.
- [x] `src/ui/keyboard.ts` — keep the one stdin reader; hand it the remote as a collaborator
      for the bytes it does not already claim, so `q`, Ctrl+C, raw-mode restore and the
      existing letters are untouched.
- [x] `src/config.ts` — three `FLAGS` entries, so `--help` and the README stay generated:
      `--remote <off|r1|s22|custom>`, `--remote-map <file>`, `--remote-log`, with
      `PRIVATIC_REMOTE`, `PRIVATIC_REMOTE_MAP`, `PRIVATIC_REMOTE_LOG` as environment
      defaults. They are CLI configuration, not stored settings.
- [x] `src/main.ts` — build the cue player and the remote layer, pass them to
      `installKeyboard`, stop both in `shutdown()`, and print nothing when the layer is off.

### 4. Web host

- [x] `src/components/remote-keys.ts` — the pure decision module a node test can drive:
      `pageOwns(facts, modeLetters)` (the single source of truth for who owns a key: `Tab`,
      `Space` and the arrows are never claimed while focus sits on a control or in a text
      field), and `toRemoteInput(eventFacts, at)`.
- [x] `src/components/remote-settings.ts` — the per-browser choice in `localStorage`
      (`privatic.remote`): profile, logger, custom map. Per-browser because the key events
      arrive at the tab, not at the server; `packages/settings` gains nothing.
- [x] `src/components/cue.ts` — three short WebAudio tones plus `navigator.vibrate` where it
      exists (that is the phone, not the ring — the label says so), never throwing on a
      browser without either, silent while the page is muted.
- [x] `src/components/use-remote.ts` — controller lifecycle, `keydown`/`keyup` wiring, the
      `tick()` timer, dispatch to the existing HUD callbacks, the recent-input log for the
      inspector, and the startup warnings.
- [x] `src/components/use-hud.ts` — mount the bridge, route the existing handler through
      `pageOwns` (the `Tab`/`Space` focus fix), expose `stopSpeech`, `repeatLast` and
      `cycleMode(dir)`; no second keyboard layer.
- [x] `src/components/remote-panel.tsx` — the live inspector (recent codes, the last
      decision and its reason) shown only while the logger is on, plus the remote section on
      the Settings page: profile picker, logger switch, custom map with its parse errors.

### 5. Tests

- [x] `packages/remote/test/` — repeat bursts on a byte host, labelled repeats on a browser
      host, debounce and jitter, diagonal and opposite presses, single vs long (deferred
      single), unsupported-intent rejection, the `idle` / `speaking` branch of the emergency
      button, cue per outcome, custom-map parsing and its errors, code normalisation.
- [x] `packages/cli/test/` — chunk decoding (single byte, SS3, CSI, split chunk, unknown
      sequence), the cue player (mute, one child at a time, kill on close, fallback), the
      three new flags through `parseFlags` plus their env defaults and `--help`.
- [x] `apps/web/test/` — `pageOwns` (Tab/Space/arrows against focus, mode letters,
      modifiers), `toRemoteInput`, `remote-settings` load/save/clear with a fake storage, and
      the command dispatch table.
- [x] Nothing needs a DOM: every decision lives in a pure module.

### 6. Documentation and gates

- [x] `README.md` — the user-facing section (pair, logger, remap, what the buttons assume),
      the two new env tables, the repository layout, the import-rules block and the subpath
      table; `.env.example` for the three CLI variables.
- [x] `docs/ARCHITECTURE.md` module map; `docs/DESIGN-DECISIONS.md` D39 (D38 was taken by
      another decision while this work was in flight) — why a package, why the two hosts carry
      different intents, why the choice is per-browser and not stored; `docs/VERIFICATION.md`
      a dated pass section with the real commands and output.
- [x] `AGENTS.md` — the package list and the test counts.
- [x] Quality gates from `AGENTS.md`, with the exact output recorded in `Outcome`:
      `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm format`, `pnpm lint:md`,
      `pnpm run once -- --demo --plain --mute`, plus a `--remote r1 --remote-log` run
      (`--demo --duration`), and the leftover-process check
      (`ps -eo pid,etime,command | grep -E "dist/main|next-server|ffmpeg|/usr/bin/say|afplay"`).

## Rationale

- **Why a package instead of two host copies**: the accept/ignore rules are the whole safety
  of a worn ring, and a blind user must not get two different behaviours in the terminal and
  the browser. The same reason `history` and `settings` exist: plain logic, zero deps, one
  vitest suite, portable to a phone.
- **Why zero dependencies, not even types from core**: the controller must not know what an
  assist mode is. `mode` carries a string; the host validates it with `isAssistMode`, and the
  custom-map parser receives the valid mode keys from the host, so a typo is caught at load
  time without importing core into a browser bundle.
- **Why the host owns the clock and the timers**: `Core owns no process concerns` extends to
  the new package. `feed()` returns `retryInMs`; a host that cannot schedule anything (a
  future port) still gets correct behaviour by calling `tick(at)`. It also makes every
  timing test a plain function call.
- **Why the burst rule instead of a per-host special case**: the R1-on-a-finger failure mode
  and the auto-repeat failure mode are the same event stream — the same code again very soon.
  One rule (a code must stay quiet for `settleMs` before it counts) covers chatter, jitter
  and auto-repeat, and its cost is one short delay, which is paid only where release is
  invisible.
- **Why no double-tap intent**: "a press must do something useful immediately" and
  double-tap detection are incompatible — a double-tap mapping forces every single press to
  wait for the second press. `single` and `long` are enough for these two remotes, and `long`
  is offered only where release is real.
- **Why `localStorage` and not `packages/settings`**: keys arrive at the terminal or at one
  browser tab. A row in the shared settings file would let a laptop tab change the profile of
  the phone tab that is actually holding the ring.
- **Cue choice in the CLI**: `afplay` of one short system sound is audible on the verified
  machine where the terminal bell is often disabled or visual-only; the bell is the portable
  fallback and no file is added to the repo.
- **Open risk**: no hardware is available in this session, so both shipped profiles are
  `assumed` by construction and the logger is the way to make them true. The device photos
  are not readable here (no image input in this model), so nothing about the button count was
  taken from them either.

## Procedure 3 checklist (adapted)

- [x] **Boundary validation** — the custom map (a file, and a browser textarea) and the
      profile name are parsed through hand-rolled validators with line-numbered, actionable
      errors; every new env value and CLI flag is validated where `AGENTS.md` says it is.
- [x] **Type safety** — no `any`, no cast from the parsed map: unknown commands and unknown
      codes are rejected as data, and mode strings are narrowed with `isAssistMode`.
- [x] **Failure handling** — an unreadable or invalid map, a missing sound file, a browser
      without `AudioContext` or `navigator.vibrate`, and a command the host cannot perform
      all end in one clear line, never a silent dead button.
- [x] **Interface quality** — `--help` documents the flags; the logger prints codes; the
      Settings page states which profile is an assumption; a blind user gets a cue for every
      accepted press, and nothing at all when muted.
- [x] **Code organization** — press logic in `packages/remote`, decoding and output in the
      hosts, engine access only through the host's existing callbacks.
- [x] **Comment hygiene** — only the non-obvious WHY (no-release hosts, deferred single,
      per-browser storage), no "added for the ring" narration.
- [x] **Testing** — the package's whole surface is pure; host tests cover the adapters and
      the flags; anything that cannot run here (a real ring, a real speaker) is stated, not
      skipped quietly.

---

## Outcome

**Completed:** 2026-12-09

**Notes:**

- **The web host had never received the package.** `apps/web/package.json` did not declare
  `@web3web4/privatic-remote`, so the Next build failed to resolve it and the page never saw a
  press — while `pnpm typecheck` and the tests stayed green, because pnpm's symlink farm
  resolves a dependency the manifest never claims. The user's report ("some commands not
  supported, media keys") was this, plus the three rule gaps below.
- **Rule gaps fixed in `packages/remote`, both hosts following:**
  - `RemoteCapabilities.quit`, and a command the surface cannot carry out is now refused with
    the `command-unavailable` reason instead of accepted and dropped in silence. A page reports
    `quit: false`, a terminal `quit: true`, and `profileWarnings()` names a `quit` button that
    can only be dead there.
  - A release that carries no decision returns `{ type: 'none' }` rather than an ignored press,
    so the key log holds one line per press instead of a "dropped press" under every button.
    `'unconfirmed'` was unreachable and is gone from `IgnoreReason`.
  - `describeCommand()` moved into the package and both hosts print those words, so a command
    is named one way; the two host-local vocabulary tables are deleted.
  - The page claims `Play` / `Pause` / `Stop` through `navigator.mediaSession` and feeds them
    back as presses, which is the only way a ring that arrives as a media key reaches a tab.
- **Deviations from the plan**, each deliberate:
  - A custom map that cannot be read or parsed is a **startup failure (exit 2)** naming the
    line, not a disabled layer. `prepareRemote()` separates `problems` from `notes` for this:
    a person should not discover a mistyped map by pressing every button. `--remote-map` is
    required with `--remote custom` (no `~/.privatic/remote.map` default), and naming a map or
    asking for the logger turns the remote on by itself.
  - The web Details panel always shows the mapping and what this browser cannot do; the key log
    appears with the logger on. The plan had the whole inspector behind the logger.
  - `packages/remote` exports no cue at all: each host owns its own sound, and the package only
    says which cue an outcome deserves (`cueFor`), because a browser buzz and an `afplay` child
    have nothing in common.
- **Gates (2026-12-09):** `pnpm typecheck` 10/10 · `pnpm build` 6/6 · `pnpm test` 847 (remote 53
  · cli 163 · web 261 · core 334 · history 22 · settings 14) · `pnpm lint` clean ·
  `pnpm format:check` clean · `pnpm lint:md` 0 issues ·
  `pnpm run once -- --demo --plain --mute` exit 0 · the leftover-process check empty after every
  run.
- **Live evidence** is in `docs/VERIFICATION.md`, "Ring remote pass deltas (2026-12-09)": the
  browser log (`Up → next mode`, `V → voice on or off`, `Play/pause → describe now`,
  `Q ignored: this app cannot do that action here`), the /settings warning line, a terminal run
  under a real pty (`Up (ArrowUp) press raw ESC[A` → `Up → next mode` → `mode -> social`), and
  the two exit-2 startup failures.
- **Written into the live docs:** README section 4 ("A ring on your finger"), the CLI env table,
  the repository layout, the import rules and the subpath table; `.env.example`;
  `docs/ARCHITECTURE.md` (both host tables plus a `packages/remote` table); D39; the
  VERIFICATION pass; `AGENTS.md` (package list, test counts, task counts).
- **Still unproven:** no ring hardware was available, so both shipped maps are
  `status: 'assumed'` and the key logger is the way to make one true; the web ring was driven
  with real keyboard events and a real media-session callback, not Bluetooth. A phone browser
  (Android Chrome, where `navigator.vibrate` and the media session matter most) was not
  reachable from this machine. The `ask` one-shot in the same source prompt (`askOnce`,
  `/api/ask`, `--remote-ask-timeout`) is not in this tree and was not restored by this task.
