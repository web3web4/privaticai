---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'Type a new question into a running terminal session: line input beside the raw-mode key handler, answered by ask mode.'
issue:
pr:
---

## Context

"Ask what you want" is one of the four things the app is for, and the terminal can only do
it at launch: `--question` sets the question, `ask` mode answers it, and changing it means
restarting. `engine.setQuestion()` already exists (`packages/core/src/pipeline/engine.ts`)
and applies to the next frame, and `installKeyboard()`
(`packages/cli/src/ui/keyboard.ts`) already owns the raw-mode single-key handler. What is
missing is the second input mode: one line of text. The web HUD covers the same need with
one-shot modes; the terminal has no equivalent.

## Plan

- [ ] `?` opens a question prompt. Raw-mode key handling and line reading cannot share
      `stdin` at once: on `?` suspend the key handler (`setRawMode(false)`), read one line
      with `readline`, call `engine.setQuestion(line)`, then re-arm raw mode. Say on screen
      which mode the terminal is in, so a sighted helper is never typing blind.
- [ ] An empty line cancels and leaves the standing question untouched; the HUD hint line
      shows the new question and that `ask` will answer it.
- [ ] A run that cannot reach `ask` mode refuses the prompt with the reason instead of
      collecting a question nothing will ask — the same rule as refusing a `switchMode` for
      an unreachable mode (`packages/cli/src/remote.ts` knows the shortcut set).
- [ ] Feedback in words at every step: the prompt appears, the accepted question is echoed,
      a cancel says so — the contract the remote command path already states, applied to
      the key path.
- [ ] Tests drive a scripted `stdin` (the keyboard tests in `packages/cli/test` are the
      pattern): enter, cancel, re-arm. A `--demo --once --plain --mute` run stays green.
- [ ] The argv parser is untouched — this is runtime input, not a flag. `helpText()` and
      the docs only change if a new key joins the hint line. Core needs no change:
      `setQuestion()` already does the job.

## Rationale

Deferred on review. A person walking cannot type into a terminal, so a typed question
serves only a sighted helper, and the spoken question (`cli-spoken-question`) serves the
wearer. Raw-mode key handling and line reading on one `stdin` is the fiddly part, and it
would be built for the smaller audience. A helper who needs another question today restarts
with `--question`. Take it up if the walk test shows helpers asking often.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
