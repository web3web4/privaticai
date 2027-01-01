---
created: 2026-12-30 10:41
created_by: 'Copilot SDK in VS Code'
summary: 'Implement the approved web navigation, header and page organization plan.'
issue:
pr:
---

## Context

Implement the
[approved UI and navigation analysis](../../done/analysis/2026-12-30-0826-web-ui-ux-navigation.md)
for the web app. It proposes clearer page names and groups, a smaller header,
discoverable phone navigation, and task-first page layouts. The names are a
design baseline, not evidence of usability testing.

The existing
[per-page controls plan](./2026-12-28-1907-per-page-controls-readonly-status-bar.md)
owns removal of header actions, placement of those actions, and the read-only
status facts. Complete and coordinate that work before the overlapping header
and page-layout steps here; do not implement it twice. This is a work
prerequisite, not a change to board dependencies. Preserve its user-approved
behavior and resolve any conflict with the analysis before implementation.
Do not change the public landing page, routes, engine behavior, or saved
settings.

## Plan

- [ ] Before editing, read the approved analysis, the controls plan, the
      applicable project rules, and the current web implementation. Check the
      controls plan's outcome and reconcile the status facts and action
      placement with the current code. If it is unfinished, stop and coordinate
      rather than duplicate its work.
- [ ] Update `apps/web/src/components/nav.ts` as the single source of navigation
      labels, headings, and page metadata. Use the analysis's **Use** and
      **Setup** groups and its proposed names for all eleven existing pages.
      Keep their existing URLs and route ownership. Keep the conference
      full-screen channel outside the shared shell.
- [ ] Update the shared shell and styles: retain the home link, skip link, focus
      after client navigation, and current-page indication. Provide grouped
      vertical navigation on desktop and a labelled **Menu** disclosure on
      narrow screens, with the current page visible. Keep gated pages reachable
      and explain unavailable features without marking working links disabled.
- [ ] Reduce header clutter without losing the status facts, links to their
      owning pages, or the actions placed by the controls plan. Show connection
      errors and active microphone and recording states without opening a
      disclosure. Group less urgent status details accessibly. Avoid a fixed
      sticky offset that can cover navigation or focused content as the
      header wraps.
- [ ] Reorder each page according to the analysis's page-organization table:
      show the main task, its actions, and feedback first; group less frequent
      settings with their subject. On Conference, keep session state and stop
      visible, put captions before advanced controls, and distinguish presenter
      microphone controls from this browser's listener settings. Keep errors,
      recording state, and active stop controls visible.
- [ ] Add descriptive links between the two conversation views and explain
      the phone view's printed-text action. Preserve their shared state and
      both routes. Keep model selection on Models, shared translation rules in
      their shared location, ring mapping and global shortcuts intact, and
      controls synchronized with their existing state.
- [ ] Preserve local-first behavior, browser versus server scope, privacy
      notices, explicit loading and failure feedback, feature gates, and
      existing permission handling. Navigation must not start recording or a
      microphone. Do not add a dependency without the required architecture
      review and disclosure.
- [ ] Update directly affected shell and page tests for navigation names,
      groups, gated routes, status facts, and behavior introduced or changed.
      Keep strict TypeScript and existing shared types and helpers. Update
      `README.md`, `docs/ARCHITECTURE.md`, and the relevant
      `docs/DESIGN-DECISIONS.md` section where their current descriptions change.
- [ ] Build and check every page at 320, 375, 768, 900, and 1280 CSS pixels and
      at 200% text zoom. Check long labels, disconnected state, and scrolling.
      Primary actions, errors, and active states must remain visible and usable;
      only an identified data table may require horizontal scrolling.
- [ ] Check keyboard navigation, visible focus, menu open and close, skip link,
      client-navigation focus, heading order, current-page announcement,
      accessible names and state changes, forced colors, and reduced motion.
      Check touch targets at least 44 by 44 CSS pixels, normal-text contrast at
      least 4.5:1, and large-text and control-boundary contrast at least 3:1.
      Convey microphone, recording, stop, and error states in words, not color
      alone.
- [ ] Exercise camera start and stop, describe, speech, both conversation views,
      conference presenter and listener controls, ring, history, and disabled
      features in a rebuilt browser host. Confirm settings scope, feedback,
      existing routes, and no new microphone or recording on navigation.
      Record unavailable hardware or screen-reader checks as unverified.
- [ ] Run the repository quality gates from `AGENTS.md`, inspect the diff, and
      check for processes started during validation. Report failures and
      warnings without changing unrelated work.
- [ ] Arrange a separate uncoached usability check with a blind participant and
      a phone user using the tasks in the approved analysis. Record completion,
      wrong turns, and their words. If participants are unavailable, record
      this as unverified; do not claim the design is user-validated. Coordinate
      with the existing
      [walk test](../../todo/analysis/2026-12-21-2319-user-walk-test.md)
      without treating it as a substitute.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
