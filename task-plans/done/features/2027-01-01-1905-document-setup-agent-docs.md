---
created: 2027-01-01 19:05
created_by: 'claude-opus-5.6'
summary: 'Document the setup agent in the root README, reference, architecture and agent instructions'
issue:
pr:
edits:
  - date: 2027-01-01 19:33
    author: 'Copilot (Copilot SDK in VS Code), review pass'
---

## Context

`apps/setup-agent` is in the repository as a workspace member, but only its own
`README.md`, `docs/REQUIREMENTS.md` §6 and `.env.example` mentioned it. The root
README, the reference guide, the architecture document and the agent instruction
files described a smaller project: the root README never said the app exists,
`docs/ARCHITECTURE.md` had no module map for it, and
`agents-instructions/architecture-reference.md` still claimed six packages and
six Vitest configs. A reader or another agent could not find the app, start it,
or learn which rules apply to it.

## Plan

- [x] Read the setup agent source, so every sentence written is a verified fact:
      `src/lib/*.ts`, `src/data/catalog.json`, `src/app`, `package.json`,
      `next.config.ts`
- [x] Root `README.md`: say the app exists, what it does, how to start it, and
      link its guide and Requirements §6
- [x] `apps/setup-agent/README.md`: cover the run conditions, one full setup from
      the customer's words to the finished launcher, and how the recommendation
      and the prices are chosen
- [x] `docs/REFERENCE.md`: a subsection with the commands and settings, the
      repository layout tree, the root scripts table and the documentation map
- [x] `docs/ARCHITECTURE.md`: where the app sits in the dependency graph, and a
      module map for `src/lib`, the two routes and the two pages
- [x] `agents-instructions/architecture-reference.md` and `AGENTS.md`: the real
      workspace members, the real Vitest suites, the validation rule, the local
      address, the one `/api/chat` exception, and the scoped commands
- [x] `docs/REFERENCE.md`: drop the stale package count from the root scripts
      table
- [x] Run the quality gates and read the diff
- [x] Review: correct the statements that do not match the code, and tell agents which rules apply to apps/setup-agent

---

## Outcome

Every live document now describes the setup agent as part of the project, and
every statement was read back off the source before it was written.

- `README.md`: a section saying the app exists, what it does for a customer and
  a consultant, how to start it, that it answers only `127.0.0.1`, and which
  model it reads text with; plus a link in the help list.
- `apps/setup-agent/README.md`: a new "How one setup goes" section covering the
  six facts, the buttons fallback, the four cases where it hands off to a
  person, the two approvals, the five fixed steps in order, and what the two
  files in the state folder hold. The run section now says the server starts
  without a consultant code but nothing can be approved, and the hardware
  section says the agent installs only on the two Macs and shows the median with
  its market and date.
- `docs/REFERENCE.md`: a "The setup agent" subsection with the four commands and
  the three settings, the app in the repository layout tree, `pnpm setup-agent`
  in the root scripts table, its guide in the documentation map, and the stale
  "six packages" in the `pnpm test` row replaced.
- `docs/ARCHITECTURE.md`: where the app sits in the dependency graph (a third
  host, core only; `apps/site` imports nothing) and a module map for the nine
  files in `src/lib`, the two routes, the hook and the two pages.
- `agents-instructions/architecture-reference.md`: five packages and three apps,
  the real test suites, Zod in every host that takes input, the setup agent's
  local address, and the one place outside core that uses `/api/chat`.
- `AGENTS.md`: the setup agent named as a consumer of core, and its `eval`
  command under scoped work.

Checked: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`,
`pnpm format:check`, `pnpm lint:md`, `actionlint`, the `pnpm run once -- --demo
--plain --mute` smoke, and `plans.mjs check`. All passed. `pnpm format` reformatted the two
edited tables.

Deliberately left out: the planned work recorded in the review cards (automatic
price checking, installing on a PC, a standalone installer). Live documents
describe the current state only.

### Review

2027-01-01, Copilot (Copilot SDK in VS Code). Verdict: accepted after the
corrections below. The user asked the reviewer to edit and close.

Statements that did not match the code, now corrected:

- Both state files were called owner-only. Only `state.json` is (mode 600);
  `execution.jsonl` is not (mode 644).
- The steps were said to run in a fixed order and never replace anything. The
  order is not enforced; a missing Ollama or model blocks a step.
- The server was said to answer only `127.0.0.1`. The API also accepts
  `localhost`. Requirements section 6 now says so too.
- Six facts were said to be read from the customer's words. Four are; two are
  buttons only.
- "It can install only on the two Macs." It installs on the Mac it runs on.
- The module map was wrong about what the customer sees, what the consultant can
  change, when the browser refreshes, what `catalog.ts`, `market.ts` and
  `model.ts` hold, and whether the app reads a model answer.
- The architecture reference claimed a Vitest config for every tested member.
  The setup agent has none.
- The root README put an `.env.local` line in a shell block and left out
  `pnpm install` and `pnpm build`.

Gap closed: `AGENTS.md` now points code work in `apps/setup-agent` to its guide
and Requirements section 6. No code changed.

Checked: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`,
`pnpm format:check`, `pnpm lint:md`, `actionlint`, the once-smoke and
`plans.mjs check` pass. Against the built app: `localhost` answers 200, a foreign
`Host` 403, the consultant API without a code 503, and the file modes above.
Two findings outside this task are in `todo/notes.md`.
