---
created: 2026-12-31 18:47
created_by: 'Copilot SDK in VS Code'
summary: Rewrite README and docs so the product's jobs and its limits are stated up front.
issue:
pr:
---

## Context

The question asked of the repo: "is this project to run AI locally (and optionally
remotely/on the cloud) for several cases — helping blind and low-vision people,
talk translation, conference multi-language translation, podcasting?"

Checked against the code, not the docs:

- Assistive vision: shipped. `packages/core/src/pipeline/engine.ts`, seven modes
  in `packages/core/src/vision/prompts.ts`.
- Two-person spoken translation: shipped. `packages/core/src/conversation/`
  (requirement X4), pages `/talk` and `/translate`.
- One room captioned into several languages: shipped (requirement X5), page
  `/conference`.
- Podcasting or any audio post-production: no code, no requirement, no card.
- Cloud inference: no. R1 in `docs/REQUIREMENTS.md` is local-first, and the
  deployment analysis under `task-plans/todo/analysis/` is unimplemented.
  "Remote" today means pointing `OLLAMA_URL` at another machine the user owns,
  which `tokenMayTravelTo()` in `packages/core/src/llm/endpoint.ts` restricts to
  loopback, `.local`, private ranges, or https with a token.

The README leads with "assistive vision, locally" and never lists the three jobs
together or says what the product is not, so the question is reasonable. The
documentation was the gap.

## Plan

- [x] State the three jobs and the boundary (local-first, what "remote" means,
      podcasting absent) in the README opening.
- [x] Add a short "What this is" section to the README naming each job, the page
      or command that runs it, and the requirement behind it.
- [x] Add the same boundary to `docs/REQUIREMENTS.md` §4 Non-goals: no hosted
      service, and audio post-production is not a job the system claims.
- [ ] Fix the stale tense in `AGENTS.md` non-negotiable 2 ("Those numbers make"
      rather than "make … the mobile port a port"), per the live-docs rule.
- [x] Keep every flag, variable and default already documented; do not invent
      behaviour that is not in code.
- [x] Run `pnpm lint:md` and `node .agents/skills/task-plans/scripts/plans.mjs check`.

## Outcome

The question was checked against the code first. Three jobs ship: assistive
vision, two-person spoken translation, and one-room multi-language captioning.
Cloud inference is out of scope, and podcasting or any other audio
post-production does not exist anywhere in the repo. The old README led with
"assistive vision, locally" and never named the other two jobs or the boundary,
which is what made the question reasonable.

- `README.md`: new title and opening that name all three jobs in a table with
  the page or command that runs each and the requirement behind it. The
  dependencies sentence now says what the machine actually runs (`ffmpeg`,
  Ollama, and the loopback sidecars). A new "What this is not" block states four
  boundaries: not a hosted service, not cloud inference (including what
  `OLLAMA_URL` and `PRIVATIC_TOKEN` do and do not allow), not a transcription or
  audio tool, not a network camera. Quick start opens by saying the demo source
  needs no camera, no microphone and no permission.
- `docs/REQUIREMENTS.md` §4 Non-goals: added the hosted deployment and
  third-party-API inference boundary, and audio post-production, each with its
  reason.
- `AGENTS.md`: Project Overview names the three jobs, and the local-first
  paragraph states the endpoint rule and the jobs the system does not claim.
- `task-plans/done/analysis/2026-12-28-2219-per-step-pipeline-timings.md`: fixed
  a stale folder in a card path that `plans.mjs check` reported.

### Notes

Plan item 4 is unticked because its premise was wrong. The sentence in
`AGENTS.md` non-negotiable 2 already reads "Those numbers are what make the
mobile port a port instead of a rewrite" — present tense, nothing stale to fix.

No flag, variable or default was removed or invented. Every name in the new text
exists in `packages/cli/src/config.ts`, `apps/web/src/server/settings.ts`,
`packages/core/src/llm/endpoint.ts` or `tools/`.

Verified with `pnpm lint:md` (clean), `pnpm format:check` (clean, after
`prettier --write README.md`), `plans.mjs check` (all artifacts OK) and
`pnpm run once -- --demo --plain --mute` (exit 0, one frame to one sentence).
Only Markdown changed, so the gates that cover code are unaffected by this card.
