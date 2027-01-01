---
created: 2027-01-01 11:10
created_by: 'copilot-sdk'
summary: 'Forecast: the setup agent installs on a Windows or Linux PC with an RTX 3090 Ti or 4090'
issue:
pr:
---

## Context

Forecast feature. The agent offers a PC with an RTX 4090 or 3090 Ti, but it
installs on macOS only. It hands another operating system to a consultant.
PrivaticEye works on Windows and Linux by construction and has never run on
either.

## Plan

- [ ] Run PrivaticEye by hand on a real Windows PC and a real Linux PC with one
      of the cards: camera, speech, the model. Record results in
      `docs/VERIFICATION.md`
- [ ] Decide which systems to support from that run. Buy or borrow the hardware
      only after the user agrees
- [ ] Detect the graphics card and its memory with a fixed command
      (`nvidia-smi`)
- [ ] One fixed action set for each system: Ollama installation (`winget` on
      Windows, the official installer on Linux), model download, PrivaticEye
      build and a launcher (`.cmd` or `.desktop`)
- [ ] Keep the rules: exact command shown, one approval for each step, nothing
      removed or replaced
- [ ] Choose a larger model for 24 GB of graphics memory only with a measured
      comparison
- [ ] Tests for each system's detection and actions, then one real run on each

## Rationale

The real run comes first. Without it, an installer could finish and leave a
product that does not work.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
