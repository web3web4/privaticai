---
created: 2027-01-01 11:10
created_by: 'copilot-sdk'
summary: 'Forecast: install PrivaticEye on a computer that does not have this repository'
issue:
pr:
---

## Context

Forecast feature. The setup agent builds PrivaticEye from this repository and
writes a launcher. A customer's computer has no repository, no Node.js and no
pnpm, so a consultant must prepare it first.

## Plan

- [ ] Choose the package: a signed macOS application that carries Node.js, or a
      published command-line package that needs Node.js
- [ ] Decide licensing and distribution first. The repository is proprietary and
      its packages are private
- [ ] Build a versioned release with a checksum, from CI
- [ ] Replace the build step with: download the release, check the checksum,
      install, write the launcher
- [ ] Show the download size and source before the step, and never replace an
      installed version without a separate approval
- [ ] Include the setup agent itself, so the customer starts one file
- [ ] One real run on a Mac that has no developer tools

## Rationale

High level on purpose. The package choice and the signing account are the user's
decisions.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
