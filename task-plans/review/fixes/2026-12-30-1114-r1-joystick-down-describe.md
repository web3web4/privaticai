---
created: 2026-12-30 11:14
created_by: 'Copilot SDK in VS Code'
summary: 'Make the R1 joystick down input describe the scene.'
issue:
pr:
---

## Context

The R1 joystick down sends `x` and `y` in keyboard mode. It must select
Describe scene in both hosts. The shared map already binds this pair to the
`guide` mode, which has that label.

## Plan

- [x] Verify the shared mapping and host dispatch without changing existing behavior.
- [x] Test that the terminal selects guide from another mode for both letter orders.
- [x] Run the applicable quality gates and report any failures.
- [x] Find why x y does not select Describe scene in the user's browser.
- [x] Name a letter in the web host by what the layout types, with tests and docs.

---

## Outcome

The shared map was correct. The web host read `event.code`, the key's position,
so the user's German layout swapped `y` and `z`: joystick down arrived as `x z`
and the `C` key as `y t`. The web host now takes a Latin letter from
`event.key` and falls back to the position otherwise. `docs/RING-MAP.md`
describes this. A layout with no Latin letters, such as Arabic, still reads the
position.

Added a web test for the layouts and a terminal test for joystick down. In the
running web host, simulated German-layout events selected Describe scene. Web
tests, web typecheck, `pnpm lint` and `pnpm lint:md` passed. `pnpm format:check`
reports three `packages/core/src/vision/tashkeel*` files that this task does not
change. The build was not run because the user's web server is running. The
physical ring has not been tried with the fix.
