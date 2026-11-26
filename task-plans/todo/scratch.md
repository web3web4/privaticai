# Scratch

Small things noticed while working in the repo; each is independent and can be
picked up separately.

- The repo ships no `dotenv` at all, while the org standard
  (`web3web4/.github` → `project-setup/standards/env-loading.md`) requires
  `dotenv-cli` + a single root `.env.local` for every monorepo project, Next
  included. Today `apps/web` reads `.env.local` because Next does it internally,
  and the CLI reads the raw process environment only.
- No `.github/workflows/` here, so the org `agents-md-check`, `secret-scan` and
  `deploy-check` actions never run on this repo, and no `skills/` are installed.
- `AGENTS.md` uses bespoke headings; the org template's required sections
  (Project Overview, Project Status, Architecture & Stack, Non-negotiables, AI
  Agent Workflow, Dev Scripts, Commands, Git, …) are almost all absent, and
  `## Commands that matter` is not `## Commands`.
