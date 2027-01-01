---
created: 2026-12-30 08:26
created_by: 'Copilot SDK in VS Code'
summary: 'Rethink web navigation, page titles, header and in-page controls.'
issue:
pr:
---

## Context

The web app has eleven pages. Its current navigation groups them under **Now**,
**Doing**, and **This machine**, but names such as **Live**, **Modes**, **Talk**,
**Translate**, and **Record** do not explain their differences. The header shows
many status chips and three actions on every page. Conference places setup,
listener controls, advanced rules, and captions in one long page.

This is a plan for the web app, not the public landing page. It covers the shared
shell and each existing page. It does not change application behavior or introduce
new routes. The separate
[controls plan](../../todo/features/2026-12-28-1907-per-page-controls-readonly-status-bar.md)
already records a user decision to make the status bar read-only and place
actions where they are needed. This plan builds on that decision; it does not
reopen or implement that card.

## Plan

- [x] Inspect the shell, navigation, responsive layout, page boards, existing
      controls plan, requirements, and the shared Conference browser page.
- [x] Propose page names, navigation groups, header, and page-level control
      organization without removing capabilities.
- [x] Define implementation order, accessibility checks, and acceptance criteria.

## Proposed design

### Navigation and titles

Keep the existing URLs and route ownership. Use one navigation entry per page
and derive navigation labels, page headings, and document titles from `nav.ts`.
The following names are proposals for user review, not tested terminology.

| Group | Page title and menu label | Existing URL   | Purpose                                          |
| ----- | ------------------------- | -------------- | ------------------------------------------------ |
| Use   | Camera                    | `/`            | See the current picture and description.         |
| Use   | Camera modes              | `/modes`       | Choose what the camera looks for and its timing. |
| Use   | Conversation              | `/talk`        | Translate a two-person conversation at a desk.   |
| Use   | Conversation on phone     | `/translate`   | Use the phone layout and read printed text.      |
| Use   | Conference captions       | `/conference`  | Run or follow a room with multiple languages.    |
| Use   | History                   | `/record`      | Control recording and inspect saved results.     |
| Setup | Ring                      | `/ring`        | Pair, map, and test the ring.                    |
| Setup | Models                    | `/models`      | Choose and download models for each job.         |
| Setup | Speech                    | `/voice`       | Configure speech for this browser.               |
| Setup | Camera and server         | `/setup`       | Choose the source, server, and shared settings.  |
| Setup | Diagnostics               | `/diagnostics` | Inspect checks, configuration, and shortcuts.    |

Keep Talk and Translate as separate views of the same conversation. Add a
descriptive link between them; explain that the phone view also reads printed
text. Do not merge their routes or change their shared state. Keep disabled
features visible and reachable at their existing URLs with an explanation;
do not describe a working link as disabled to assistive technology.

On desktop, use a clearly labelled vertical navigation with the current page
identified in text and with `aria-current`. On narrow screens, replace the
long horizontal row with a clearly labelled **Menu** disclosure containing the
same grouped links. Show the current page name beside the menu. Use a native
disclosure if it meets the keyboard and screen-reader checks; do not introduce a
focus trap without a demonstrated need. Keep the skip link and move focus to
the new page heading or main region after client navigation.

### Header and status

Keep the product name as a home link. Give the page title visual priority over
the tagline; remove the tagline from the persistent app header or show it only
where it does not displace task content. The header must not look like the
control panel for the current page.

Follow the existing controls plan: move Start, Describe now, and Voice to the
relevant task areas and keep status read-only. Distinguish the camera analysis
loop, conversation availability, conference session, this tab's microphone,
recording, speech, ring, and connection. Preserve every current status fact and
its route to the owning setting; group less urgent details in an accessible
status disclosure rather than silently dropping them. Keep errors and
disconnection visible without opening that disclosure. Status updates must not
interrupt spoken output with a stream of announcements.

Avoid a fixed sticky offset based on an assumed header height. Check that the
header and navigation do not cover content at different widths, text sizes,
languages, and status lengths. A compact header must not hide a running
microphone or recording state.

### Page organization

Place the primary task and its feedback first. Keep less frequent configuration
near its subject but behind clearly named sections or native disclosures. Do
not hide errors, unsafe recording state, or an active stop control.

| Page                  | Primary area                                                                | Secondary and advanced areas                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Camera                | Picture, description, start/stop, describe now, and speech state.           | Question, mode/ring controls, last exchange, and history preview.                                                                                                                      |
| Camera modes          | Mode choices with current selection.                                        | Timing and repeated-description settings. Keep ring mapping visible.                                                                                                                   |
| Conversation          | Language pair, conversation state, microphone action, and current exchange. | Model summary and conversation history.                                                                                                                                                |
| Conversation on phone | Large microphone action and current exchange.                               | Language pair and the separate read-printed-text action.                                                                                                                               |
| Conference captions   | Session state and stop control, followed by captions.                       | Group presenter setup, this browser's listener settings, and advanced dialect rules and terms separately. Keep the presenter microphone and listener speech settings visibly distinct. |
| History               | Recording state and saved results.                                          | Storage details and record controls, with explicit privacy wording.                                                                                                                    |
| Ring                  | Connection and press feedback.                                              | Mapping and device setup; retain caption feedback while testing.                                                                                                                       |
| Models                | Current model for each job and its availability.                            | Download and advanced model details, grouped by job.                                                                                                                                   |
| Speech                | This browser's speech switch, language, and voice.                          | Voice availability and first-use guidance.                                                                                                                                             |
| Camera and server     | Camera source and model server.                                             | Stored settings, shared translation rules, and precedence information.                                                                                                                 |
| Diagnostics           | Current failures and actionable checks.                                     | Counters, running configuration, and keyboard shortcuts.                                                                                                                               |

Maintain current behavior, per-browser versus server-wide scope, privacy
notices, and failure feedback. Controls that reflect the same underlying state
must remain synchronized. In particular, keep the global keyboard and ring
actions specified in the existing controls plan. Do not move shared model
selection out of Models or shared translation rules into only one activity.
Confirm each proposed ordering against the live page before changing it.

## Implementation sequence and acceptance

1. Review the labels and grouping with the user. Reconcile this plan with the
   existing controls card before implementation; do not independently implement
   its header and control relocation twice. Agree which card owns shared edits.
2. Update the navigation source, shell, page metadata, and affected copy
   together. Keep all existing URLs, including `/conference/<channel>`, working;
   the full-screen channel remains outside the shared shell. Preserve feature
   gates and make their explanations accessible.
3. Implement the existing header and action decision, then reorganize each page
   without changing the engine, permission handling, or saved settings. Update
   the directly affected shell tests and current documentation.
4. Verify every page at 320, 375, 768, 900, and 1280 CSS pixels and at 200%
   text zoom. Navigation, primary actions, errors, and active states must remain
   visible and usable; the page must not require horizontal scrolling except
   within a clearly identified data table. Test long labels and a disconnected
   server. Check the sticky header does not cover focused content.
5. Test keyboard-only navigation, visible focus, menu open/close, skip link,
   focus after route changes, current-page announcement, and logical heading
   order. Check screen-reader names and state changes, touch targets of at
   least 44 by 44 CSS pixels, contrast of at least 4.5:1 for normal text and
   3:1 for large text and control boundaries, forced colors, and reduced
   motion. Verify microphone, recording, stop, and error states in words as
   well as color.
6. Exercise start, stop, describe, speech, conversation, conference presenter
   and listener controls, ring, history, and disabled-feature paths in a
   rebuilt browser host. Confirm that settings and controls retain their
   original scope and that no recording or microphone starts on navigation.
   Run the repository quality gates. Record real-device and screen-reader
   checks separately; do not claim them from static inspection.
7. With a blind participant and a phone user, ask them to find the camera,
   translate a conversation, start and stop captions, and locate recording
   status without coaching. Record completion, wrong turns, and their words.
   Use findings to revise names or grouping before treating this design as
   validated. Coordinate with the existing
   [user walk test](../../todo/analysis/2026-12-21-2319-user-walk-test.md)
   without claiming that the walk test covers this navigation study.

---

## Outcome

Prepared a concrete proposal for the web app's page names, navigation, header,
and controls, with an implementation sequence and accessibility checks. The
shared Conference tab showed a disconnected server, so its screenshot and
accessibility snapshot are evidence of the rendered layout only, not a live
functional test. Other pages were assessed from source, not visually tested.
No application code was changed.

Verification: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`,
`pnpm format:check`, `pnpm lint:md`, `actionlint`, and `plans.mjs check` passed.
The cached build reported Turbopack dynamic filesystem tracing warnings in
`tashkeelSidecar.js`. The demo smoke command exited 0 but reported
`nothing to report (guide)` and `0 descriptions`, so it did not verify the
expected sentence. The existing web server was left running.

### Review

2026-12-30: @Muhammad-Altabba approved the analysis and requested a separate
feature plan in `todo` for implementation.
