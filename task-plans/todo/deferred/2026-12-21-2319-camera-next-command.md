---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'A camera-next ring command: cycle to the next camera from the button, refused with a reason where devices cannot be listed.'
issue:
pr:
---

## Context

The ring has no button for the camera or the model, and both are chosen on **/setup** — a
person wearing the ring cannot move from the laptop camera to the phone camera without a
keyboard. The engine can already do the work (`listVideoDevices()` ships from
`packages/core`), and the remote package already carries the rules for what a button may
ask and which surface can carry it (`RemoteCommand` and `RemoteCapabilities` in
`packages/remote/src/types.ts`). What is missing is the command itself. Scope is the camera
only: a `model-next` button is a separate decision (which models are even interchangeable),
not folded in here.

## Plan

- [ ] `packages/remote`: add `camera-next` to `RemoteCommand`, a `cameras` capability
      (true where devices can be listed and opened), its words in `describeCommand()`, and
      the refusal so a surface without the capability says why, the way `mic` is refused
      today. Map file grammar and the starter maps move with it.
- [ ] `apps/web` session: cycle to the next listable camera and apply it through the same
      source-switch path `POST /api/command` already uses for `source` — one ffmpeg child at
      a time, the old device released (the AGENTS.md leftover-process check must stay
      clean), and a broadcast so every open tab shows the camera that is live now.
- [ ] `packages/cli`: the terminal can list devices too, so it carries the command — cycle,
      and the HUD says which camera is live. Where listing fails (permissions, no ffmpeg),
      the press is refused with that reason, never silently dropped.
- [ ] The shipped ring map changes: pick the cell, then move `docs/RING-MAP.md`, the starter
      map in `packages/remote` and the picker positions in
      `apps/web/src/components/ring-layout.ts` in one change — the picker fixes positions,
      never what a mode or command is.
- [ ] Feedback in words on every press: which camera, or why not.
- [ ] Tests: parse, dispatch and carryability in `packages/remote/test`; cycle order,
      device release and the refusal in `apps/web/test`; the CLI cycle against a stubbed
      device list.
- [ ] No new dependency anywhere (`packages/remote` stays at zero); a command the user can
      reach only from the keyboard is out — this is a button.

## Rationale

Deferred on review, for three reasons.

- **No free button.** Every short press of the ten pairs in `docs/RING-MAP.md` has an
  action. The only free cells are held presses, and whether a held press is reachable has
  never been measured (the `[high]` note "Check that a held ring press is reachable"). A held
  `J` `N` is also reserved for a suggestion the app cannot make yet. Picking a cell now would
  be a guess.
- **Rare during a walk.** The camera is chosen once, at setup, by a person who can see
  **/setup**. The card's "laptop camera to phone camera" case has no shipped source behind
  it: the sources are `webcam`, `file` and `demo`.
- **No evidence.** The walk test has not asked whether a wearer ever needs this.

Take it up again if the walk test shows a person changing the camera while moving, and after
the held-press measurement says a button exists for it.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
