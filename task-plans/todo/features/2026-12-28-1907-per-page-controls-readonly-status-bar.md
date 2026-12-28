---
created: 2026-12-28 19:07
created_by: 'copilot'
summary: 'Move Start, Describe now and Voice into the section that uses them, and rebuild the top bar as read-only status that names what is currently running.'
issue:
pr:
---

## Context

The always-on top bar carries three action buttons — **Start/Stop**, **Describe now**, **Voice on/off** (`apps/web/src/components/status-bar.tsx`, `.app-status-actions`) — on all eleven pages. The user read them as belonging to `Live` only and asked for them to be checked and relocated.

The check (code plus the running dev server):

- **Start/Stop** is engine-global: `session.setRunning()` starts or stops the analysis loop for the whole process and frees the camera, while Talk, Conference and Translate keep working. It is a global control.
- **Voice on/off** is global too: `speech.ts speak()` returns early on `settings.speak`, and every page speaks through it — Live captions, Talk turns, Conference captions, the `/translate` read-aloud.
- **Describe now** is the one that is Live-only in effect. It writes `hud.caption`, and only Live renders a caption (`CaptionCard` / `FrameView` / `DiscardedCard`). On the other nine pages the press makes speech but shows nothing, so it looks dead. `/translate` already has its own "Read this" press, and Live already has "Say what it sees, right now".

So the three are not one group, and the page already contradicts itself: `/modes` and `/voice` duplicate two of them, and `/voice` the third. The stated rule in `docs/DESIGN-DECISIONS.md` is "a setting appears in exactly one place".

The user chose: **every section carries the buttons it needs, and the bar becomes read-only status that also names which functionality is currently started.** No code change was made for that decision; this card is the plan.

## Plan

- [ ] Decide the bar's chip set in `apps/web/src/components/status.ts`: keep the read-only facts and add the "what is started" naming, so a person reads the running functionality, not just a word. Working set: `Analysis` running / paused (the loop), `Conversation` on / off plus this tab's microphone, `Room` reading / off with its channel count, `Record`, `Voice` (now a link to `/voice`, the page that owns it), `Ring`, `Link`. Drop nothing that `statusItems()` reports today without saying so in `Outcome`.
- [ ] Add the "started" chips to `statusItems()`; its input already reaches `stats.runtime.session` and `stats.runtime.talk` (`src/shared/protocol.ts` `RuntimeDto`), so no protocol change is needed. A tab's own microphone (`hud.mic.phase`) is not server state and is passed in like `voiceIsOn` already is.
- [ ] Remove the `.app-status-actions` block from `status-bar.tsx` and delete `RunButton`, `DescribeButton`, `VoiceButton` from `components/controls.tsx` if nothing else imports them after the board work below; `AskBox` and the rest of the file stay.
- [ ] `apps/web/src/components/app-shell.tsx`: the header keeps brand, tagline and the read-only bar. No page needs a new `title`/`subtitle` prop.
- [ ] Live (`components/boards/live.tsx`): give the board its own action row with **Start/Stop**, **Describe now** and this tab's **Voice**, placed with the frame and caption it affects. The `RingPad` cells on the same page already cover start and voice and must stay in sync with the new row, not fight it.
- [ ] Modes (`components/boards/modes.tsx`): `RingPad` already owns start and voice there; confirm nothing on the page loses a way to start the loop.
- [ ] Setup (`components/boards/setup.tsx`): `hud.setSource()` does not start the loop, and `/setup` is where a person picks a camera. Give the source picker its own start control (`setRunning(true)`), or the page loses the ability to start watching now that the bar has no Start.
- [ ] Talk and Translate: each already owns press-to-talk and the conversation switch; give the page the voice switch its own speech needs, and leave `/translate`'s "Read this" as the page's one forced analysis.
- [ ] Conference and Voice: already own their start/stop and their speech switches (`boards/conference.tsx` `ViewerControls`, `boards/voice.tsx`); no new control, only confirm the bar no longer duplicates them.
- [ ] Keep the global keyboard shortcuts (`space`, `m`, the mode letters in `use-hud.ts`) exactly as they are: they are documented in README as working anywhere, they are not buttons, and the ring mapping depends on the same handlers. Say so in `Outcome`.
- [ ] `apps/web/src/app/globals.css`: delete `.app-status-actions` and re-measure the header at 900px and above — `.app-rail { top: 10rem }` is a measured constant tied to the header's height, and the actions row is what makes it tall. Related note: `task-plans/todo/fixes/2026-12-21-2319-status-row-load-jump.md`.
- [ ] Tests: `apps/web/test/shell.test.ts` `describe('status bar')` covers `statusItems()` ids, tones, hrefs and order; extend it for the new chips, including "no server" and "no snapshot yet", and the microphone chip. Nothing tests the three buttons today, so removing them breaks no test.
- [ ] Docs in the same change: `README.md` (the "buttons sit beside the name at the top of every page" paragraph, the source-tree line, the troubleshooting row that says "click **Voice on**"), `docs/ARCHITECTURE.md` (the `app-shell.tsx`, `status-bar.tsx` and `controls.tsx` rows of the module table), and the shell section of `docs/DESIGN-DECISIONS.md` (the bar is derived and read-only; which page owns which action).
- [ ] Coordinate the wording with `task-plans/todo/fixes/2026-12-21-2319-ring-wording.md`, which already tracks "what the start button starts" and "what the status chip names". Do not ship a chip word that card will contradict; if this card settles the naming, record the decision there.
- [ ] Quality gates from `AGENTS.md`: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm format`, `pnpm lint:md`, `actionlint`, `pnpm run once -- --demo --plain --mute`, `plans.mjs check`.
- [ ] Check in a browser on the rebuilt host: the bar on `/`, `/modes`, `/voice`, `/setup`, `/conference` with the loop paused, running, a room running, and recording on; every button in its new place does something visible on the page it sits on; the rail clears the header at 900px and above.

## Rationale

The bar keeps only what is true no matter which page you stand on, which is what its "derived, not written per page" rule already assumes. A button belongs to the page whose panel shows its result, so **Describe now** lives where a caption appears and the loop's start lives where watching is what the page is for. The bar gains the one thing the buttons implied but never said: which functionality is actually started — the analysis loop, a conversation, a room, the record — so a read-only bar is still enough to know what the machine is doing.

What this deliberately does not do: move all three controls to `Live` (Start and Voice are global, and `/setup` would lose the way to begin), and make the keyboard shortcuts page-local (the ring uses the same handlers).

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
