# Scratch

Discovered while writing the Privatic rename plan; each is independent of the rename and can be picked up separately.

- README documents four environment variables that the code never had: `BLINDCAM_CAMERA_USER`, `BLINDCAM_CAMERA_PASS`, `BLINDCAM_SNAPSHOT_PATH`, `BLINDCAM_SNAPSHOT_PARAMS`. Real behaviour is `--user` / `--pass` flags and a snapshot URL passed as `--device http://…jpg`. [README.md](../../README.md)
- README troubleshooting tells users `--log-level debug`; no such flag exists. Debug logging is `LOG_LEVEL=debug`. [README.md](../../README.md)
- `packages/cli/src/config.ts` reads an undocumented `BC_QUESTION` env var — the only `BC_`-prefixed name in the repo. Either document it or drop it.
- The CLI and the web app read *different* names for the same settings: `OLLAMA_HOST` / `VLM_MODEL` (CLI) vs `OLLAMA_URL` / `OLLAMA_MODEL` (web). One product should not need two spellings. `OLLAMA_HOST` is the name the Ollama ecosystem itself uses.
- The repo ships no `dotenv` at all, while the org standard (`web3web4/.github` → `project-setup/standards/env-loading.md`) requires `dotenv-cli` + a single root `.env.local` for every monorepo project, Next included.
- No `.github/workflows/` here, so the org `agents-md-check`, `secret-scan` and `deploy-check` actions never run on this repo, and no `skills/` are installed.
- `AGENTS.md` uses bespoke headings; the org template's required sections (Project Overview, Project Status, Architecture & Stack, Non-negotiables, AI Agent Workflow, Dev Scripts, Commands, Git, …) are almost all absent, and `## Commands that matter` is not `## Commands`.
