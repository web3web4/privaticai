---
created: 2026-12-30 12:15
created_by: 'Copilot SDK in VS Code'
summary: 'Suggest a ring button map that a blind wearer can learn and trust.'
issue:
pr:
---

## Context

The user asks for a better ring map for a blind wearer: which buttons, which
shortcuts, and what is easy to remember.

## Plan

- [x] Read the map, the press rules and what each host says after a press.
- [x] Propose feedback changes and a button map.

---

## Outcome

This is a proposal. No code changed. It comes from reading the code, not from
testing with a blind user.

### What gets in the way now

1. A mode press plays the same beep for all seven modes. Neither host says the
   mode name, and no button asks which mode is active.
2. A mode press does not look at once. The answer comes at the next interval.
   While the app is paused, no answer comes.
3. Pressing the button of the active mode again does nothing.
4. `Answer a question` uses a typed standing question. The ring cannot change it.
5. Choosing any mode other than `Hazards` stops the hazard-only warnings.

### Feedback first (more useful than moving buttons)

1. Say the mode name, one or two words, in the chosen language: "Hazards".
2. A mode press selects the mode **and looks now**, also while paused. Pressing
   it again looks again. One press then always gives one answer.
3. Holding `D` says the status: mode, running or paused, and any fault.

### Proposed map

One rule per group: **stick = moving around, top = information, front = voice**.

| Button             | Now             | Proposed            | How to remember           |
| ------------------ | --------------- | ------------------- | ------------------------- |
| Stick forward      | Find door       | **Hazards**         | What is ahead of me       |
| Stick back         | Describe scene  | Describe scene      | Step back, see everything |
| Stick left         | Find person     | Find person         | People                    |
| Stick right        | Read people     | **Find door**       | The way out               |
| Top `A`            | Read text       | Read text           |                           |
| Top `B`            | Hazards         | **Read people**     | Faces and mood            |
| Top `C`            | Typed question  | **Spoken question** | I ask                     |
| Top `D`, short     | Start or pause  | Start or pause      |                           |
| Top `D`, held      | nothing         | **Status**          | Where am I                |
| Front return arrow | Pause or repeat | unchanged           | Quiet; hold to hear again |
| Front circle       | Translate talk  | unchanged           | Speak to the other person |

Only two modes move (`Hazards` and `Find door`, with `Read people` taking
`Hazards`' place).

### Order of work

1. **Say the mode name, and look at once.** Small. Do this first.
2. **Move the three buttons.** Small: the map, the drawn pad and `RING-MAP.md`.
3. **Status on held `D`.** Small to medium.
4. **Spoken question on `C`.** Medium. It needs a microphone, so web only.
5. **Later:** keep hazard warnings on in every mode. It costs a second model
   call per frame or a combined prompt, so measure latency first.

Another option is to merge `Find person` and `Read people` into one `People`
mode. It gives a simpler set and frees one button, but changes core modes.

### Found while reading

`docs/RING-MAP.md` says a short press of the return arrow, with nothing spoken,
repeats the last sentence, and a held press ends and then repeats. The code
(`packages/remote/src/state.ts`) does this: short press describes now; held
press stops a sentence, or repeats the last one when quiet. The tests agree with
the code. Correct the document.
