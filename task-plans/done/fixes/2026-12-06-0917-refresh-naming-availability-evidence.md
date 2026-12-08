---
created: 2026-12-06 09:17
created_by: GitHub Copilot (Claude Sonnet 4.5)
edits:
  - date: 2026-12-06 09:45
    author: GitHub Copilot (Claude Sonnet 4.5)
---

## Context

The scratch note says the naming evidence in `docs/archive/NAMING.md` is a
snapshot measured 2026-11-26, and that a fresh result must be recorded where
the live doc points. The user read the same note as "the name itself is out of
date". Those are two different claims, so the task started with an audit of
whether the chosen name **Privatic AI / PrivaticEye** is actually applied
everywhere, and then re-ran the availability probes.

## Plan

- [x] Audit the repo for any place still carrying a pre-rename name
      (`blind-cam`, `local-eyes`) or a brand-rule violation.
- [x] Check external surfaces: GitHub repo slug, homepage, description,
      topics, CI workflows, npm/GitHub org names.
- [x] Re-run the appendix probe script from
      [`docs/archive/NAMING.md`](../../../docs/archive/NAMING.md) and record
      the result there with today's date.
- [x] Point the live "verified free at decision time" line in
      [`docs/BRANDING.md`](../../../docs/BRANDING.md) at the new measurement.
- [x] Drop the scratch bullet once the docs carry the current measurement.
- [x] Run the Markdown gates (`pnpm format:check`, `pnpm lint:md`).

## Rationale

The archive is deliberately stale: its header says availability claims are
"stale by definition; re-run the appendix before acting on any name", and the
artifact that created the split (`done/analysis/2026-11-27-0903-…`) says to
edit `BRANDING.md`, not the frozen Part 2 copy. So a new measurement belongs in
the **Appendix — re-verify before you buy**, dated, and nowhere else. Part 1
and Part 2 tables stay as historical text; `AGENTS.md` forbids rewriting
history into live docs and forbids rename narratives.

---

## Outcome

The rename was already complete; only the availability evidence was stale.

Audit result: no file outside `docs/archive/NAMING.md` (intentional history)
and the `Local eyes.` slogan in `docs/BRANDING.md` (intentional Tier B copy)
mentions `blind-cam` or `local-eyes`. Package names (`@web3web4/privatic-core`,
`privaticai`, `@web3web4/privatic-web`), the `privatic` bin, the `PRIVATIC_*`
env prefix, the `localStorage` key, the CLI/web/HUD brand strings, `LICENSE`,
the repo slug `web3web4/privaticai` and its homepage `PrivaticEye.com` all use
the chosen name. No `PrivaticAi` or `Privatic Eye`-as-trademark violations.
Nothing in the org repo `web3web4/.github` references this project by any name.

Changed:

- `docs/archive/NAMING.md` — header now records the re-run date; the appendix
  gains a dated table of the 2026-12-06 probe results (every root still 404).
- `docs/BRANDING.md` — "Names available to mint" now says the roots were last
  verified unregistered on 2026-12-06.
- `README.md` — doc-map row for the archive carries both dates.
- `task-plans/todo/scratch.md` — the bullet now states the current measurement
  instead of asking for one.

`pnpm lint:md` 0 issues; `pnpm format:check` clean.

**Follow-up the same morning (09:45):** the user reported that
`privaticai.com` and `privaticeye.com` are registered. Both still return `404`
from `rdap.verisign.com/com/v1` and `whois: No match for domain` at 08:49Z, and
neither has NS or A records — so the order has not reached the registry yet.
The user confirmed the order is in progress and the intended DNS shape
(`PrivaticEye.com` canonical, `PrivaticAI.com` redirecting).

- `docs/BRANDING.md` gains a **Domains** section that states ownership and the
  redirect shape, and flags the pending registry record.
- `docs/BACKLOG.md` P3 gains the landing step (confirm RDAP, point DNS, set the
  repo homepage).
- The archive appendix notes that a 404 on those two roots now means
  _registration in progress_, and points ownership at `BRANDING.md`.
- The scratch bullet and `docs/BRANDING.md` → "Names available to mint" now
  exclude the two owned roots.

### Notes

- Part 1 and Part 2 of the archive were left untouched: they are frozen
  historical text, and `AGENTS.md` forbids writing history into live docs.
- The GitHub repo description and topics use generic wording and carry no
  `privatic`/`privaticeye` topic. That is an external surface, so it was
  reported rather than changed.
