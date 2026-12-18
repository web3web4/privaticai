---
name: task-plans
description: The process for non-trivial tasks - one Markdown artifact per task that moves through todo/doing/done, the script that lists, creates and checks artifacts, and how a task is completed. Use when starting or resuming a non-trivial task, writing a plan, creating, moving or completing an artifact, or parking a finding in scratch.md.
---

# Task Plans

A non-trivial task gets **exactly one** Markdown artifact under `task-plans/`. The artifact moves through `todo` → `doing` → `done`. This skill defines the process. The project defines the details in `AGENTS.md`. Read them there and never assume them:

1. **Category names**, under `AI Agent Workflow`. Code projects usually use `features` / `fixes` / `analysis`.
2. **The quality bar**, under `Development Rules`. Procedures 1 and 3 apply it.
3. **Quality-gate commands and git conventions**, under `Commands` and `Git`. Procedure 4 runs them.

Never edit this skill to record project details. `npx skills update` overwrites it, and CI fails on a local edit.

## The script

`scripts/plans.mjs` in this skill's folder reads the folders, so nobody keeps an index of artifacts by hand. It needs Node 18 or newer and has no dependencies. Run it from anywhere inside the repository:

```sh
node .agents/skills/task-plans/scripts/plans.mjs                 # todo and doing, one line each
node .agents/skills/task-plans/scripts/plans.mjs done -n 10      # the 10 newest finished
node .agents/skills/task-plans/scripts/plans.mjs new <category> <slug> --summary "<one line>" --by "<model and version>"
node .agents/skills/task-plans/scripts/plans.mjs check [<file>]  # exit 1 if an artifact breaks the template, or a path names its old folder
```

`--help` lists every option and exit code. The list shows the state of the work. It is not a source of work: never start an artifact from it on your own. The user decides what to work on.

## Procedure 0 — Route the task

Run this before any planning or implementation. The first case that matches applies:

- **Trivial, single-step change**: no artifact. Do the work directly.
- **The user attached or named an artifact**: work from it. Check that its plan still matches the code. If it looks outdated, say so and ask. Move it to `doing/` when you start.
- **The task continues earlier work, and no artifact is known in this conversation**: run the script, show the user the `doing` list, and ask which artifact it is. Do not guess, and do not create a second one. If the user says none exists, treat it as a new task.
- **New non-trivial task**: run the script to confirm the task is not already open. If the project keeps `todo/backlog.md`, check it too: the task may already be planned there. Then create the artifact ([Procedure 1](#procedure-1--create-an-artifact)) before touching code or content.

A task is **non-trivial** when any of these hold:

- It needs investigation before the approach is clear.
- It changes more than a couple of files, or takes more than a few steps.
- It spans sessions, or a future session will need it as context.
- The user asked for a plan.
- The deliverable is an assessment: a review, audit, critique, comparison, or gap analysis, even when no file changes come out of it. Write it into the artifact it assesses when one exists, otherwise into a new one. The chat reply is a link plus a short summary.

When in doubt, treat the task as non-trivial. An artifact is cheap; lost context is not.

## Procedure 1 — Create an artifact

1. Choose the category from `AGENTS.md`. Add a new category only when none fits: create `todo/<category>/` first, because `new` accepts only a category that already has a folder.
2. Run `plans.mjs new <category> <slug>` with a one-line `--summary` and your model name and version as `--by`. It writes to `doing/`; add `--todo` if the work does not start now. It creates the status folder if a fresh clone lacks it, because git does not keep empty folders. The script sets the timestamp, names the file `YYYY-MM-DD-HHmm-<slug>.md` and writes the [template](#artifact-file-template).
3. Fill `Context` and `Plan`. For implementation work, add each rule from `AGENTS.md` → `Development Rules` that this task can touch as a `Plan` item.

Without Node, write the file by hand: get the timestamp with `date +%Y-%m-%d-%H%M` (never guess it) and copy the template.

One file per task. Never split a task across two artifacts.

## Procedure 2 — Move an artifact

The folder is the status. Never write a status inside the file.

- `todo/<category>/`: work has not started. A fully planned item stays here until it does.
- `todo/deferred/`: moved to a later project phase. No category subfolders. Do not pick these up. `list deferred` shows them; the default list does not.
- `doing/<category>/`: work is happening now.
- `done/<category>/`: work is implemented and verified.

1. Move with `mv`, not `git mv`: `git mv` stages the change, and git belongs to the user. Move the single file. Never copy it, and never leave the old file behind. Create the target folder first if it is missing.
2. Keep the original timestamp in the filename. It records when the task was opened.
3. Run `plans.mjs check <moved file>` after each move. A move changes the path, so every Markdown file that names the old folder is now wrong; `check` lists each one with the new path. Fix them.
4. Move to `doing/` when you start, and to `done/` after the work is verified, not when it is merely written.
5. Move an artifact only because its own work changed status. If an artifact you were handed looks outdated, abandoned or wrong, say so and ask. Never reclassify or cancel one on your own.

## Procedure 3 — Implement

`AGENTS.md` → `Development Rules` is the quality bar. Apply it to everything you write.

Keep the artifact current while you work. Check off `Plan` items as they finish. Record each deviation from the plan when it happens, not at the end. The artifact must always describe what is actually being built.

## Procedure 4 — Complete

1. **Plan.** Walk each `Plan` item and confirm the work matches its intent. Mark finished items `[x]`. Keep a skipped item unchecked and record why under `Notes`; never delete it. Record anything else left undone under `Notes` too.
2. **Quality gates.** Run the commands from `AGENTS.md` → `Commands`. Fix every failure.
3. **Diff review.** Read the full diff against the base branch and compare it with the `Plan`. Confirm there are no unintended changes, no debug output, and no disabled lint rule or type escape hatch without a stated reason.
4. **Knowledge.** Record a reusable pattern or an architectural decision where `AGENTS.md` says documentation lives. Append ideas and findings worth keeping beyond this task to `task-plans/todo/scratch.md`. Do not create artifacts in `todo/`: the user decides what becomes tracked work.
5. **Outcome and move.** Add `issue` and `pr` to the frontmatter if they exist, and an `edits` entry if you are not the original author. Fill `Outcome`. Move the file to `done/<category>/` ([Procedure 2](#procedure-2--move-an-artifact)). Run `plans.mjs check <moved file>` and fix what it reports, including paths in other files that still name the old folder. Name the file: a check of the whole tree also reports older artifacts that are not part of this task.

## Artifact file template

```markdown
---
created: YYYY-MM-DD HH:mm
created_by: [LLM name and version]
summary: [One line: what this task is]
issue: [number, only if one exists]
pr: [number, only if one exists]
edits:
  - date: YYYY-MM-DD HH:mm
    author: [LLM name and version]
---

## Context

[Concisely: why this task exists]

## Plan

- [ ] Step 1

## Rationale

[Optional. Why this approach over the alternatives, key findings, constraints, assumptions to verify]

---

## Outcome

[What was done and why, concisely. Filled when the work moves to done/]

### Notes

[Optional. Trade-offs, skipped items, deferred work, follow-ups]
```

- **Required**: frontmatter with `created`, `Context` and `Plan` when the file is created, `Outcome` when it moves to `done/`. Write `summary` in every new artifact (`new` does): it is the line `list` shows. For older files without one, `list` shows the title or the first sentence of `Context`.
- **Optional**: `edits` (only after another author changes the file), `Rationale` (when the approach is not self-evident or rests on investigation a reviewer would otherwise miss), `Notes`.
- Dates use the 24-hour format: `2026-03-24 14:30`.

`todo/backlog.md` and `todo/scratch.md` belong to the project. `scratch.md` holds stray findings, one short entry each. `backlog.md`, when a project keeps one, is its ordered list of work. The skill does not index artifacts in either file.

## Related skills

- **`prompt-authoring-guide`**: follow it when writing or reviewing prompts for major work. If it is not installed in this project, add it with `npx skills add web3web4/.github --skill prompt-authoring-guide --copy -a github-copilot -y`.
