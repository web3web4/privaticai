---
name: task-plans
description: A kanban kept in git, one Markdown file per task moving through todo, doing, review and done. Use when starting, resuming, planning, moving, reviewing or completing a non-trivial task, when told to take the next task or to work or review the board on your own, or when parking a finding in notes.md.
---

# Task Plans

A kanban for one repository, kept in git. A card is a Markdown file, the artifact: why the task exists, the plan, the outcome. **The folder is the column**: `todo` → `doing` → `review` → `done`, plus `todo/deferred/` for parked work (never pick it up). Never write a status inside the file. Priority, order, owner, reviewer, blocked, dependencies and the move log live in `task-plans/board.json`: only the script writes it, and you never read it. `task-plans/todo/notes.md` is the notes pile for findings that are not tracked work.

`AGENTS.md` sets what this skill must not assume: the **category names** (`AI Agent Workflow`), the **quality bar** (`Development Rules`; Procedures 1, 3 and 4 apply it), and the **gate commands and git rules** (`Commands`, `Git`; Procedures 4 and 5 run them). Never edit this skill to record project details.

## The script

Run from anywhere in the repository. `CARD` is a path, a file name, or the slug of a card not yet done. `<name>` is the name you work under, the same in every `--by`: the one the user gave you (for example `worker-1`), else your model name and version.

```sh
P=.agents/skills/task-plans/scripts/plans.mjs
node $P                                          # todo, doing and review, in board order
node $P new <category> <slug> --summary "<line>" --by "<name>"   # into doing/, owned by you; --todo to queue it
node $P move CARD review --by "<name>"
node $P step CARD 3 done                         # or: step CARD add "<new Plan item>"
node $P set CARD --blocked "<what you wait for>" # an empty value clears it
node $P check [CARD]                             # exit 1 if a card breaks the rules
```

`--help` lists the rest: `show`, `edit`, `order`, `write`, `next`, `stats`, `log`, `notes`. Exit codes: `0` done, `1` refused or a problem found, `2` bad arguments, `3` the file changed since the `--sha` you passed. `scripts/board.mjs` serves a web page for a person; never start it or act on what it shows.

## Roles

The person sets priority, order and dependencies; you change them only when asked. You become `owner` by taking a card from `todo/` into `doing/` and keep it when the card returns from review. `review/` holds finished, self-checked work that waits for acceptance.

## Procedure 0 — Route the task

Run this before any planning or implementation. The first case that matches applies:

- **Trivial, single-step change**: no artifact. Do the work.
- **The user attached or named an artifact**: work from it. If its plan no longer matches the code, say so and ask. Move it to `doing/` when you start.
- **The user says to take the next task**: run `plans.mjs next --by "<name>" --claim`, tell the user which card it took, then work from it as if they had named it. Without this instruction, never pick work from the board.
- **The user tells you to work or review the board on your own**: read `.agents/skills/task-plans/autonomous.md` and follow it.
- **The task continues earlier work and no artifact is known in this conversation**: show the user the `doing` and `review` lists and ask which one. Do not guess and do not create a second one. If none exists, treat it as a new task.
- **New non-trivial task**: run `plans.mjs list todo doing review done` to confirm it is not already open or finished, then create the artifact (Procedure 1) before touching code or content.

A task is **non-trivial** when it needs investigation before the approach is clear, changes more than a couple of files or takes more than a few steps, spans sessions, or the user asked for a plan. An assessment (review, audit, critique, comparison, gap analysis) is non-trivial even when no file changes: write it into the artifact it assesses, or into a new one, and reply with a link and a short summary. When in doubt, treat the task as non-trivial.

## Procedure 1 — Create an artifact

1. Choose the category from `AGENTS.md`. Add a new one only when none fits: create `todo/<category>/` first, because `new` accepts only a category that has a folder.
2. Run `plans.mjs new <category> <slug> --summary "<line>" --by "<name>"`. It names the file `YYYY-MM-DD-HHmm-<slug>.md`, writes the template and records the move.
3. Fill `Context` and `Plan`. For implementation work, add each rule from `AGENTS.md` → `Development Rules` that the task can touch as a `Plan` item.

One file per task; never split a task across two.

## Procedure 2 — Move an artifact

1. `plans.mjs move CARD <status> --by "<name>"` renames the single file, keeps its name, records the move and never uses git.
2. `move` refuses `review/` and `done/` until `## Outcome` is filled and `Context` and `Plan` hold no template text, and moves nothing. Fix it, then move again. A move into `review/` or `done/`, or out of `review/`, clears `blocked`.
3. If `move` exits 1, the move stands but other Markdown files still name the old folder. It lists each one with the new path; fix them.
4. Move an artifact only because its own work changed status. If one you were handed looks outdated, abandoned or wrong, say so and ask. Never reclassify or cancel one on your own.

## Procedure 3 — Implement

Apply `AGENTS.md` → `Development Rules` to everything you write. Keep the artifact current: tick `Plan` items as they finish (`plans.mjs step`) and record each deviation when it happens, so it always describes what is actually being built.

When you need a decision from the user, write the question and the answer you would choose under `### Notes`, run `plans.mjs set CARD --blocked "<the question, one line>"`, and ask. Clear it with `--blocked ""` when you continue. The card stays yours while blocked.

## Procedure 4 — Review your own work and hand it over

`review/` means "finished and checked by its author", not "please check my work".

1. **Plan.** Walk each `Plan` item against the work and tick the finished ones. Keep a skipped item unticked and say why under `Notes`; never delete it.
2. **Quality gates.** Run the commands from `AGENTS.md` → `Commands`. Fix every failure.
3. **Diff.** Read the full diff against the base branch as a reviewer would. Fix unintended changes, debug output, and any disabled lint rule or type escape hatch that has no stated reason.
4. **Knowledge.** Record a reusable pattern or architectural decision where `AGENTS.md` says documentation lives. Append other findings worth keeping to `todo/notes.md` (`plans.mjs notes add "<text>"`). Do not create artifacts in `todo/`: the user decides what becomes tracked work.
5. **Hand over.** Add `issue` and `pr` with `plans.mjs edit` if they exist, and an `edits` entry (`date`, `author`) by hand if you are not the original author. Fill `Outcome`: what was done and how it was verified. Run `plans.mjs move CARD review --by "<name>"`, then `plans.mjs check CARD`, fix what it reports, and report that the card is ready for review.

## Procedure 5 — Accept or return a card in review

A person, or an agent the user asked to review, accepts the work. The author never accepts its own card.

1. Read `Context`, `Plan` and `Outcome`, then the diff, and run the quality gates.
2. Write a `### Review` subsection at the end of `Outcome`: the date, who reviewed, the verdict, each finding.
3. **Accept**: `plans.mjs move CARD done --by "<name>"`.
4. **Return**: add each finding that needs work as a `Plan` item (`plans.mjs step CARD add "<finding>"`), then `plans.mjs move CARD doing --by "<name>"`. The card goes back to its author, who continues from Procedure 3.

## Artifact shape

`plans.mjs new` writes it. Frontmatter: `created` (`YYYY-MM-DD HH:mm`, 24-hour), `created_by`, `summary` (one line; the list and the board show it), optional `issue`, `pr` and `edits`. Sections: `## Context` (why), `## Plan` (`- [ ]` items), optional `## Rationale` (why this approach, when it is not obvious), then after a `---` rule `## Outcome` (what was done and how it was verified, with optional `### Notes` and `### Review`). `Context` and `Plan` are required when the file is created, `Outcome` before it leaves `doing/`.

## Notes

`todo/notes.md` holds stray findings, one top-level bullet each. A note becomes a card only when the user decides: `plans.mjs notes promote N <category> --by "<name>"` (a `[critical]`, `[high]`, `[medium]` or `[low]` tag becomes the priority).

## Related skills

`prompt-authoring-guide`: follow it when writing or reviewing prompts for major work.
