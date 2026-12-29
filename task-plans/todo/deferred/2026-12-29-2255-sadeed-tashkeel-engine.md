---
created: 2026-12-29 22:55
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'Add the gated Sadeed Arabic vowelling engine'
issue:
pr:
---

## Context

Sadeed is a gated fine-tune of `Misraj/kuwain-1.5B`. Its weights are not available anonymously
and must be reached through the user's machine with an access request and `HF_TOKEN`. The public
Sadeed Demo Space is not a runtime path: it sends captions to a third party and is quota-limited.
This task remains deferred until the weights can be used safely and locally.

## Plan

- [ ] Add the Sadeed client and a Sadeed-sidecar pipeline for the exact public Demo inference
      recipe: system prompt, greedy generation and mark alignment.
- [ ] Keep `trust_remote_code=False`; load only pinned model revisions.
- [ ] Keep the public Space out of runtime and setup paths.
- [ ] Add the access-gated download to `tashkeel:setup`; prompt for `HF_TOKEN` in the terminal
      and report a 3 GB download as progress.
- [ ] Add `sadeed` to `TashkeelEngine` and all engine registries, status, UI and CLI surfaces
      after the main sidecar architecture exists.
- [ ] Reject letter mismatches exactly like a model refusal and never speak unproduced text.
- [ ] Add warm-time and timeout behavior, fake-server tests and tests skipped when weights are absent.
- [ ] Report Sadeed as "needs access" in the board and `--doctor`, with the Hugging Face request
      page and `HF_TOKEN` instructions.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
