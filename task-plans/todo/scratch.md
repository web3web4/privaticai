# Scratch

Small things noticed while working in the repo; each is independent and can be
picked up separately.

- The `pnpm doctor` name collision is documented in `README.md`, `AGENTS.md`
  and `docs/HANDOVER.md`, which means three places have to keep saying "use
  `run`". Renaming the root script (e.g. `check`) would delete the caveat
  instead of repeating it. `pnpm run doctor` verified working 2026-11-27.
- The archived availability evidence in `docs/archive/NAMING.md` is a snapshot
  (measured 2026-11-26). If a name from it is ever actually minted, re-run the
  appendix script first, and record the new result where the live doc says to.
