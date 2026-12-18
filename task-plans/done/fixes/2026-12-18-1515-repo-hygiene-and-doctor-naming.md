---
created: 2026-12-18 15:15
created_by: GitHub Copilot (Copilot SDK in VS Code)
summary: Delete the stray tracked files and rename the pnpm doctor script off pnpm's built-in name.
---

## Context

Two findings from `task-plans/todo/scratch.md`, both verified:

1. Two files are tracked in git and belong to no build: `docs/VERIFICATION.md.bak`
   (a stale copy of a live doc, 711 lines) and `tmp-block.ts` at the repo root
   (37 lines, a duplicate of `writeRemotePair`, which really lives in
   `packages/remote/src/profiles.ts`). `git ls-files` confirms both; nothing
   imports or references them.
2. The root `doctor` script collides with pnpm's own `pnpm doctor`. The workaround
   — "always type `pnpm run doctor`" — is written out in `README.md` (three
   places plus the troubleshooting table) and in `AGENTS.md` (twice). A script
   named `check` has no built-in above it, so the caveat can be deleted instead
   of repeated.

## Plan

- [x] `git rm` is the user's call; remove `docs/VERIFICATION.md.bak` and
      `tmp-block.ts` from the working tree so they leave the repo with the next commit.
- [x] Rename the root script `doctor` → `check`, and the `packages/cli` script
      `doctor` → `check`. The `--doctor` CLI flag and `packages/cli/src/doctor.ts`
      keep their names: they are the thing itself, not the pnpm spelling of it.
- [x] Update every place the command is written: `README.md` (quick start, its
      explanation, the settings example, the layout tree, the commands table, the
      troubleshooting rows) and `AGENTS.md` (dev-scripts block, the name-collision
      note, the gotcha). Drop the caveat text that only existed because of the
      collision.
- [x] `docs/REQUIREMENTS.md` acceptance row A3 names the command; keep it in step.
- [x] `pnpm check` reaches the environment report; `pnpm doctor` prints pnpm's own
      config warning and nothing of ours.
- [x] `pnpm lint:md` and `pnpm format:check` stay green.

## Rationale

The user chose the rename over keeping the documented workaround. The CLI's own
surface (`--doctor`, `--devices`, `--once`) is unchanged, so a person following a
terminal instruction from the HUD or the help text sees no difference; only the
pnpm script name moves.

---

## Outcome

`docs/VERIFICATION.md.bak` and `tmp-block.ts` are gone from the working tree (unstaged deletions;
staging and committing stay the user's call). The pnpm script is `check` in the root `package.json`
and in `packages/cli/package.json`; both still run `--doctor`, and `pnpm check` was run to
confirmation — it prints the notes and the environment report and exits 0.

The `--doctor` flag, `packages/cli/src/doctor.ts`, and the "doctor" prose in
`docs/DESIGN-DECISIONS.md` and `docs/SPEECH-LANGUAGES.md` keep their names: they name the check
itself, not the pnpm spelling of it. `README.md` (quick start, its explanation, the settings
example, the layout tree, the commands table, the troubleshooting rows), `AGENTS.md` (dev-scripts
block, commands section, the gotcha), `.env.example` and `docs/REQUIREMENTS.md` row A3 now say
`pnpm check`, and the "always type `run`" caveat is deleted rather than repeated.

### Notes

- Two `pnpm doctor` references the plan did not name turned up in a final grep and were fixed: the
  generated `USAGE` line in `helpText()` (`packages/cli/src/config.ts`) and the script-alias list in
  `docs/REQUIREMENTS.md`. `helpText()` is generated from `FLAGS`, but that line is literal, so the
  fix had to be made in the string.
- `pnpm run doctor` still works — it resolves to pnpm's own built-in, which is the collision the
  rename removes. Nothing depends on it any more.
- The three scratch entries claiming `pnpm format:check` failed, `next start` could not find a
  build, and `next dev` writes `apps/web/AGENTS.md` were re-checked and are no longer true, so they
  were dropped from `task-plans/todo/scratch.md` rather than implemented.
