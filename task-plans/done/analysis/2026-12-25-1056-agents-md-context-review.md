---
created: 2026-12-25 10:56
created_by: 'Copilot SDK in VS Code'
summary: 'Review AGENTS.md: stale text, duplicates, and what to move out to save agent context'
issue:
pr:
---

## Context

Every agent session loads `AGENTS.md`. The owner asked for a review of the recent
edit and of the whole file, asked what can move to other files, and then asked to
implement both the fixes and the moves.

## Plan

- [x] Review the staged edit and check the doubtful claims against the code.
- [x] Fix stale and conflicting text.
- [x] Say repeated rules once.
- [x] Move task-specific text to `agents-instructions/` and `docs/`.
- [x] Check that no code name, path or command was lost, and run the document
      gates.

---

## Outcome

`AGENTS.md` went from about 36.7 KB to 19.9 KB. A task that changes code also
reads `code-rules-reference.md` (about 7 KB), so the saving for that task is
smaller. Tasks that change no code get the full saving.

### Where the text went

| Was in `AGENTS.md`                                                                                  | Now in                                                |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Rules for modes, conversation, continuous session, setup, record, UI state; web details in Overview | `agents-instructions/code-rules-reference.md` (new)   |
| "Dev Scripts"                                                                                       | `agents-instructions/dev-commands-reference.md` (new) |
| Five of the seven gotchas                                                                           | `agents-instructions/gotchas-reference.md`            |
| "Verified Environment"                                                                              | `docs/VERIFICATION.md`                                |
| "Documentation Map" and "Architecture & Stack"                                                      | "Read before you work on" list                        |

The same rules left `architecture-reference.md`, so each is written once. That
file now points to the code rules.

### Fixed

- Decision ranges named different last numbers. No range is named now.
- "Core never speaks" is now "the engine never speaks".
- The gates are listed only under "Commands".
- The place for Markdown files includes `agents-instructions/`.
- `apps/site` is in the overview.
- The dated "Documentation current as of" line and the "gates are green" claim
  are gone.
- "rule 6 in `AGENTS.md`" pointed to nothing.
- Non-negotiable 1 asks for the D3 and D4 sections, not the whole decisions file.
- The three rules about files and chat are now one, in the org template wording.

### Verification

- `pnpm format:check`, `pnpm lint:md`, `actionlint` and `plans.mjs check` pass.
  Relative links and listed paths exist.
- `typecheck`, `build`, `test` and the smoke run were not run. Only documents
  changed, and a build would replace the output of the running web host.

### Review

2026-12-25, reviewed by Claude Opus 4.6 (reviewer), asked by the user. Verdict:
accepted.

- The full gate set was re-run in this tree, including the four commands this
  card had deliberately skipped: `pnpm typecheck`, `pnpm build`, `pnpm test` and
  `pnpm run once -- --demo --plain --mute` all exit 0. `pnpm format:check`,
  `pnpm lint:md` (0 issues), `actionlint` and `plans.mjs check` also pass.
- Nothing was lost in the move out of `AGENTS.md`. Each distinctive string that
  left the file was grepped for in the whole tree and found in the destination
  this card names: the extensionless-import and `settle()` gotchas and the
  dynamic `await import()` rule in `agents-instructions/gotchas-reference.md`;
  the mode, conversation, session, setup, record, UI-state, prompt-lab, exit-code,
  keyboard, `SpeechRecognition`, ring-layout and `PRIVATIC_SETTINGS=0` rules in
  `agents-instructions/code-rules-reference.md`; the pnpm literal `--` rule in
  both the rules file and `dev-commands-reference.md`; `qwen3-vl`, `shell.test.ts`
  and the dev scripts in `dev-commands-reference.md`; the verified-environment
  table in `docs/VERIFICATION.md`.
- Every path in the "Read before you work on" list exists. No `D1–Dxx` range is
  named anywhere any more, and the dead "rule 6 in `AGENTS.md`" reference is gone.
- `standards.yml` now byte-matches the shared template in `web3web4/.github`, and
  the `AGENTS.md` structure and `## Commands` script checks of that workflow pass
  here. The `task-plans/board.json` → `card-data/` migration left `board.json`
  deleted and `card-data/` present, as recorded.
- One note for the owner, not a defect: `task-plans/board.json` deletion is
  staged, so committing the index as it stands is what finalizes the migration.
