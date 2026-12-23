---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'Two hazard tiers - stop (path blocked) and watch (near the feet) - so the interrupt matches the danger; measure on saved frames first.'
issue:
pr:
---

## Context

Today the hazard model's word is final: every hazard answer is `priority: high` and
interrupts the current sentence. A step-back warning and "something near your feet" get the
same shout. The ordered work asks for two tiers — "stop" (path blocked) and "watch" (near
the feet) — with different cues, and the haptics note pairs with it: the cheap low-tier cue
per surface is an `AudioContext` beep in the browser, `'\x07'` in the terminal,
`navigator.vibrate()` on Android Chrome (iOS waits for the native port). The prompt lab
already measured that `hazard` over-speaks on open doors, so whether a small model can tell
the tiers apart is the first question, and it is measurable on saved frames before any code.

Two things the first draft missed. The saved prompt-lab frames (`frame1-4`, `sign`, `wall`)
hold no real obstacle, so a tier measurement needs new fixtures. And a tier is metadata:
the leading word must be stripped before speech, or the tag is spoken aloud and breaks
Non-negotiable 1. The browser already vibrates (`navigator.vibrate` in the web `cue.ts`),
so that part is not new work. This card is gated on question 2 of the walk test
(`user-walk-test`): build it only if a walker wants two levels of warning.

## Plan

- [ ] Wait for the walk-test answer, then capture a small fixture set with a real obstacle
      in the path and one near the feet (the saved frames have neither).
- [ ] Measure before deciding: a two-tier `hazard` prompt through `tools/prompt-lab/run.mjs`
      on the saved frames; count false "stop" and false "watch" against the current one-tier
      answers. If `qwen3-vl:2b` cannot separate the tiers, record that in `Outcome` and
      stop — a wrong "stop" is worse than today's uniform shout, and a "watch" that is
      really "stop" is dangerous.
- [ ] `MODES.hazard` (`packages/core/src/vision/prompts.ts`): the answer carries its tier as
      a fixed leading word, and the tier is parsed in core, not in a host — hosts never
      branch on model wording.
- [ ] The tier crosses the core ↔ host boundary in one place: one field on the analysis
      record in `packages/core/src/types.ts`, declared once; no new event kind, the `engine`
      still emits the same `analysis`.
- [ ] Speech interrupts only for the "stop" tier (D10 stays the rule that hazard may
      interrupt). The "watch" tier plays the surface's own cue and never talks over a
      sentence: a short oscillator beep through `AudioContext` in the browser (no sound
      file, no dependency), `'\x07'` in the terminal, `navigator.vibrate()` where the page
      runs on Android Chrome.
- [ ] Dedup: a stationary "watch" object must not beep every frame — route it through the
      existing dedup so one object means one cue.
- [ ] The tier word is removed before the sentence reaches `normalizeForSpeech`; a test
      proves a tier word is never spoken.
- [ ] Tests: tier parsing per language, the engine's interrupt decision, the dedup of a
      standing "watch". Then a live run with the ps and speech checks from AGENTS.md.
- [ ] iOS vibration is explicitly out (native port); say so in the docs rather than
      half-implement a silent no-op. Check whether the D10 note on browser interruption
      (`docs/DESIGN-DECISIONS.md`) is stale: the browser `speak()` already interrupts for
      high priority (`apps/web/test/speech.test.ts`).

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
