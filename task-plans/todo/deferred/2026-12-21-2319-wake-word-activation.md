---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'A wake word on /talk starts the recording a button starts today, opt-in, and never reaches the transcript (D46).'
issue:
pr:
---

## Context

Every spoken path needs a free hand: the mic control on **/talk**, `listen-or-send` on the
ring, `O` `G` on the keyboard. For a person whose hands are busy — a white cane, a door —
the one missing activator is a word. The web host can take it for free: `SpeechRecognition`
is browser-native, so it costs no dependency; in the terminal it would cost a native
module, so this stays a web-only feature, decided per surface.

It is also the first thing in this product that listens without being asked — exactly why
it is opt-in, visibly on, and says so. D46 (`docs/DESIGN-DECISIONS.md`) is the boundary:
the transcript is recorded with `getUserMedia`, never with the Web Speech API. This card
may use speech recognition to hear one word only; the recording itself stays
`use-talk.ts` → `POST /api/talk`.

## Plan

- [ ] Decide the word first: one fixed word per interface language, not user-typed, so the
      setup page never asks a blind person to spell it. Record the decision before code.
- [ ] Prototype the listener on the target browser before committing further: continuous
      `SpeechRecognition` must ignore everything but the word, produce no transcript,
      upload nothing, and stop cleanly when switched off. If the platform's continuous mode
      leaks partial transcripts or restart-loops, stop and record that here instead of
      shipping a listener that does not work.
- [ ] The control joins **/voice**, off by default: switching it on says what happens — the
      browser listens for one word on this page, nothing leaves the machine, the mic opens
      only after the word. Chrome needs mic permission and a secure context (`127.0.0.1`
      qualifies); say that where the control sits.
- [ ] A wake hit runs the exact path the mic control runs (`start()` in
      `apps/web/src/components/use-talk.ts`), so button, ring and word cannot drift into
      three recording implementations.
- [ ] The listening state is legible: a named status in the status row for a screen reader
      and a sighted helper, not only a colour. Reserve its height the way the
      status-row-load-jump card does, and keep the listener's state out of the server
      defaults path `serverVoiceApplied` guards.
- [ ] No new dependency anywhere; `packages/core` unchanged. A browser without the API
      shows the reason on the control and the feature stays off; the terminal keeps
      refusing `listen` until the cli-spoken-question card lands.

## Rationale

Deferred on review: the card's central claim is false. Chrome's `SpeechRecognition`
streams the microphone audio to Google's servers by default, and continuous mode would
stream it for as long as the page listens. Chrome's on-device option needs a downloaded
language pack and is not in every browser, so no page can promise it. D46
(`docs/DESIGN-DECISIONS.md`) rejects exactly this, and "nothing leaves the machine" is the
first requirement. Calling it "browser-native, so free" ignores that cost.

A wake word that respects D46 needs an on-device keyword spotter running in the page or the
host. That is a new dependency decision (D14) and a measurement of false wakes on a person
walking in traffic noise, not a feature to scope from here. Take it up again only if the
walk test shows that people cannot reach a button for a spoken question.

Wake-word activation is also where a product starts listening on its own; the person's
choice and the local-only rule would be build rules, not release notes.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
