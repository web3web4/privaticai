---
name: prompt-authoring-guide
description: How to write and review handoff prompts that instruct a fresh agent session to produce a plan artifact. Use when asked to create, draft, refine, or review a prompt for a task - especially prompts saved under task-plans/others/prompts/.
---

# Prompt Authoring Guide

A handoff prompt gives one task to a fresh agent session. Unless the user says otherwise, that agent's first job is to write a plan artifact, not code.

## The file

`task-plans/others/prompts/YYYY-MM-DD-HHmm-<slug>.md`, named like an artifact. Create it as soon as the discussion about the prompt starts, and refine it there. One prompt per task or phase.

Frontmatter: `created` (`YYYY-MM-DD HH:mm`), `created_by`, and an `edits` entry (`date`, `author`) for each later change.

## What goes in it

The prompt states what and why. The receiving agent's plan handles how.

- A goal that someone can judge as met or not met.
- What is in scope, what is out, and what must not be touched.
- The constraints that are painful to get wrong, not implementation steps.
- Files by path, not their contents.
- Last, the instruction to write a plan artifact in `task-plans/` and wait for approval before implementing.

A prompt longer than about 80 lines is doing the plan's job: tell the user before you trim it.

## Review

Check the prompt against the list above, and against the code for stale paths, conflicts and hidden assumptions. Propose the exact edits, not only the concerns.
