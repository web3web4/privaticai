---
created: 2026-12-31 19:24
created_by: 'Copilot SDK in VS Code'
summary: 'Shorten the README and move detailed guidance to documentation without losing it.'
issue:
pr:
---

## Context

The README combines the first-run introduction with detailed operating,
configuration, architecture and troubleshooting references. Readers need a
short entry point without losing the existing guidance.

## Plan

- [x] Keep the product overview, prerequisites, first-run commands, privacy
      boundaries and documentation links in the README.
- [x] Move detailed operating and developer guidance to a linked reference,
      preserving commands, configuration, useful details and working links.
- [x] Keep directly affected documentation references and privacy statements
      accurate, including configurable model endpoints and optional audio storage.
- [x] Check the resulting links, Markdown formatting and task artifact.

---

## Outcome

Shortened the README to the product overview, privacy boundaries, first-run
commands and links. Moved the detailed operating and developer reference to
`docs/REFERENCE.md` and updated live references to the moved sections.

Corrected the privacy wording: a remote model endpoint receives the data sent
to it, and conference audio can be saved explicitly. No product features or
configuration were removed.

Verified local Markdown links and headings, `pnpm lint:md`,
`pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`,
`actionlint`, and `plans.mjs check`. Build, typecheck and test used Turbo's
cache where available. The demo smoke test passed with the endpoint forced to
loopback, stored settings disabled and recording off.

The cached web build reported a Turbopack warning that dynamic filesystem
access in `tashkeelSidecar.js` causes the whole project to be traced.
