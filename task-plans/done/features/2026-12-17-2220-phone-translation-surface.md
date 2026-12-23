---
created: 2026-12-17 22:20
created_by: '[AI: OpenCode]'
summary: 'A phone-first /translate page: two people, two languages, press to speak, plus reading printed text aloud and translating it.'
issue:
pr:
edits:
  - date: 2026-12-17 23:01
    author: Copilot (Claude Sonnet 5)
  - date: 2026-12-21 18:10
    author: Copilot (Copilot SDK in VS Code)
---

## Context

X4 in `../../../docs/REQUIREMENTS.md` asks for two people who share no language to hold a
conversation: one sentence in, the same sentence out in the other language, never an
answer. The engine for that is built and tested — `../../../packages/core/src/conversation/`
plus `/api/talk` and the `turn` event.

Its only surface is `/talk`, and that page is a control panel: eight stacked sections
covering the pair of languages, the two models, the microphone, the typed fallback and the
transcript. It is the right page for the person setting the machine up. It is the wrong
page to hold out towards another person across a table.

This task adds a second surface for the same conversation, made for the moment of use:

- one large press-to-talk target,
- the sentence and its translation shown large, each in its own direction,
- and a way to translate **printed text** — a sign, a menu, a letter — which reuses the
  `read` vision path instead of a microphone.

Three decisions are already made and are not reopened here:

1. **A route inside `apps/web`, not a new app.** Same process, same engine, same SSE
   stream, same record. A second host would duplicate `Conversation` wiring for nothing.
2. **Camera off by default, camera available for printed text.** Nothing on this page
   streams a picture continuously.
3. **Voices plus printed text**, as the scope.

## What exists already (checked before planning)

This page needs **no new endpoint and no change to `packages/core`**:

| Need                                         | Already there                                                                                                                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| record a sentence, or send a typed one       | `POST /api/talk` takes an `audio` file or a `text` field as `multipart/form-data` — `../../../apps/web/src/app/api/talk/route.ts`, 2 MiB and 2000-character caps, same-origin only  |
| the recorder itself                          | `../../../apps/web/src/components/use-talk.ts` owns `getUserMedia`, the level meter, silence detection and the 12-second cap. Reuse it; do not write a second recorder              |
| speak what arrived                           | `turnSpeech()` in `../../../apps/web/src/components/speech.ts`, driven by `turn.speak`                                                                                              |
| one vision pass on the current picture       | `{ type: 'describe', mode: 'read' }` → `session.describeNow(mode)` → `engine.describeNow(mode)` (`../../../apps/web/src/server/http.ts`). The sentence arrives as a `caption` event |
| put a sentence into the conversation as text | `use-talk.ts` already posts `{ text }`                                                                                                                                              |
| swap which language is on top                | `{ type: 'talkPair', my, their }` already exists as a `ClientCommand`, with its schema and its "two different languages" rule in `server/http.ts`. Nothing new is needed            |

`use-talk.ts` and the `caption` event are the two halves this page joins.

One correction worth keeping in mind while building: the `analysis` event is **server-side
only** — it carries the `AnalysisRecord` to the record writer and never reaches the browser.
What a page receives after a vision pass is `caption` (`CaptionDto` in
`../../../apps/web/src/shared/protocol.ts`), which carries `text`, `mode` and `frameSeq`.

## Hard constraint: the phone part is gated on HTTPS, not on this page

A phone cannot use the microphone here yet, for two independent reasons, and neither is
fixed by this artifact:

- `getUserMedia` exists only in a secure context, so `http://<lan-ip>:3000` has no
  microphone even when the page loads. Recorded in
  `../../doing/analysis/2026-12-07-1012-deploy-online-bring-your-own-local-ai.md`,
  rationale 12 and Phase 6.
- the host binds `127.0.0.1` and has no auth (D25), so a phone cannot reach the page at
  all. Lifting that is that artifact's Phase 3 and Phase 4, not this task's.

Loopback **is** a secure context, so the whole page is built and verified at
`http://127.0.0.1:3000/translate` on the machine that runs the host. Do not add TLS, do not
change the bind address, and do not accept a cross-origin request to get the phone working:
that is the other artifact's decision, with an auth model attached to it.

Printed text on that machine is the same camera the engine already owns, so the `read` path
works there today. A phone's **own** camera is a different mechanism — the upload-fed
`FrameSource` of Phase 6 in the deploy artifact — and is out of scope.

## Plan

### A — Where it lives

- [x] Add `/translate` as a server `page.tsx` under `../../../apps/web/src/app/` rendering
      a client board that wraps its content in `<AppShell>`; a board that forgets the shell
      loses the rail and the status line.
- [x] Add one `NAV` entry in `../../../apps/web/src/components/nav.ts` with `needs: 'talk'`,
      so a server started with `PRIVATIC_TALK=0` shows the closed-feature line instead of a
      broken page. Keep the route mounted either way.
- [x] Keep the title and subtitle coming from `NAV`; never pass a heading into the shell.

### B — One control, two reading halves

- [x] One large press-to-talk target, with the live level meter `use-talk.ts` already
      produces. A person who cannot see the screen needs to know the microphone is open.
- [x] Show the exchange as two halves: the heard sentence and the translation, each with its
      own `dir`, the far person's sentence on top and larger. Reuse `ExchangeCard` rather
      than a new card, so both pages change together.
- [x] Show **who spoke** from `turn.heard`, not from which control was pressed. The system
      detects the language by script or by one short model call; see Rationale.
- [x] Offer a swap that sends `{ type: 'talkPair', my: their, their: my }`, for the person
      who wants their own language on top. The pair stays server state: two tabs must not
      offer a different pair, and a turn must be answered in the pair the server used.
- [x] Keep the typed fallback available, collapsed. A noisy street, or a person who cannot
      speak, uses the keyboard.
- [x] Do not put the pair of languages, the two model pickers or `speakTheirs` on this page.
      They stay on `/talk` and `/setup`. This page shows them as text and points at the page
      that changes them.

### C — Printed text

- [x] One action, "Read what the camera sees", that sends `{ type: 'describe', mode: 'read' }`
      and does not touch the standing mode or the loop. `describeNow()` must not emit a `mode`
      event — locked by `../../../apps/web/test/session.test.ts`.
- [x] Take the sentence from the `caption` event that follows the press, show it as text, and
      let the person correct it before sending it as `{ text }` to `/api/talk`. Correlate it
      deliberately: the engine emits a `caption` for **every** analysis, the standing loop
      included, and `CaptionDto.mode` is the only thing that tells them apart. Accept the
      caption only while a read is in flight and only when `mode` is `read`; a page whose
      standing mode happens to be `read` needs a second check, so compare `frameSeq` against
      the frame the press asked for rather than trusting the mode alone.
- [x] Let that read sentence be spoken, as a caption is spoken today. A person pointing a
      camera at a letter wants to hear what it says; muting it for this tab would also mute
      the other tab of the same browser, because speech preference is per browser.
- [x] Explain, in the page, what to do when the engine has no camera at all — a `demo` or
      `file` source has nothing to read — with a link to `/setup`. A dead button needs a
      reason, not a spinner.

### D — Verification

- [x] `pnpm --filter @web3web4/privatic-web build && pnpm --filter @web3web4/privatic-web start`,
      then `/translate` in a browser: a turn spoken and heard end to end, and a `read` pass
      turned into a translated sentence.
- [x] `curl -sN --max-time 6 localhost:3000/api/events` while pressing, to confirm the
      sentences arrive only in the `turn` event.
- [x] Arabic pair: both lines render right-to-left and the spoken line carries vowel marks.
- [ ] A pass with VoiceOver, a pass at 200% text zoom, and one run with the mic permission
      denied, on headphones.
- [x] `ps -eo pid,etime,command | grep -E "dist/main|next-server|ffmpeg|/usr/bin/say" | grep -v grep`
      after the run: no leftover child process.
- [x] `pnpm typecheck && pnpm build && pnpm test && pnpm lint && pnpm format && pnpm lint:md`
      and `pnpm run once -- --demo --plain --mute`.

### E — Quality bar for this task

- [x] **Boundary validation** — nothing new crosses the boundary. Reuse the existing
      `/api/talk` limits; if a new field is ever needed, it is validated in
      `../../../apps/web/src/server/http.ts` like every other body, not in a component.
- [x] **Type safety** — anything new on the wire is declared once in
      `../../../apps/web/src/shared/protocol.ts` and never redeclared in a component.
- [x] **UI state** — the pair, the models and whether the other sentence is spoken are read
      from `stats.runtime.talk`, never from `state.settings.*`, or the page shows the value
      the server booted with.
- [x] **Failure handling** — a refused, silent or failed turn is shown as what it was and is
      never spoken as if it had worked. `turnSpeech()` returning no line means silence; do
      not route around it.
- [x] **Interface quality** — usable one-handed on the smallest supported phone, operable by
      keyboard, and every state (idle, listening, waiting, answered, refused) has wording.
- [x] **Code organization** — no new `if (mode === …)` branch in a host, and the conversation
      stays out of `MODES`, the prompt table, the tab cycle and the mode picker (D42).
- [x] **Comment hygiene** — comment only where the WHY is non-obvious.
- [x] **Testing** — a new `apps/web/test/` file locks the route contract, in the style of
      `../../../apps/web/test/talk-routes.test.ts`: the response body carries no sentences,
      and the `turn` event is the only carrier.

## Rationale

**Why not one button per language.** `Conversation.run()` takes the pair the server holds
and decides who spoke — by script when the two languages are written differently, otherwise
by one short model call. Which side of the exchange a person is on is therefore detected,
not declared, and two buttons that look like they choose the speaker would promise something
the system does not do. One control plus two reading halves is both honest and less to get
wrong under pressure.

**Why not a new app, PWA, or CLI feature.** A second package duplicates the conversation
wiring and the settings precedence for no gain. A PWA adds nothing until HTTPS exists
(deploy artifact Phase 6). The terminal refuses the microphone by design — `mic: false` in
`../../../packages/cli/src/remote.ts` — because recording lives in a browser (D46).

**Why not upload a frame from the browser now.** It would be the first endpoint in this
process that accepts a file, in an unauthenticated host, before the auth decision in the
deploy artifact. And on the machine that runs the host it buys nothing: the engine already
owns a camera, and `describe('read')` on its current frame is the same result.

**Why the read sentence is spoken.** For a blind user the read pass is the caption, and the
caption is spoken. Suppressing it here would be a per-browser mute, not a per-page one,
because speech preference is stored per browser rather than per tab.

**Open, and it is the real risk:** no turn has yet been run with a real microphone and an
installed voice on this machine. That is the first `[P0]` item of `../scratch.md`. Do that test
before building the second half of this page.

**Depends on:** nothing, to be built and verified at loopback. The phone arrives with Phase
4 of `../../doing/analysis/2026-12-07-1012-deploy-online-bring-your-own-local-ai.md`.

---

## Outcome

`/translate` exists: a ninth route in `apps/web`, the same `Conversation` the desk page
uses, drawn for a phone held at arm's length.

**What was built**

- `apps/web/src/app/translate/page.tsx` — page metadata plus the board; `nav.ts` carries the
  entry with `needs: 'talk'`, so a server started with `PRIVATIC_TALK=0` shows the
  closed-feature line and the route stays mounted. Title and subtitle come from `NAV`.
- `apps/web/src/components/boards/translate.tsx` — the page in two halves. The far
  speaker's sentence is on top and set larger; one full-width press-to-talk button carries
  the live level meter from `use-talk.ts`; the typed field is open, not hidden, because
  correcting a heard sentence is the main use, not a fallback; the pair, the two models and
  whether the other sentence is spoken are shown as text with a link to the page that
  changes them.
- `apps/web/src/components/read-press.ts` — the rules for one press of "Read this", pure
  and separate: which `caption` answers the press (`mode: 'read'`, and either a newer
  `frameSeq` than the press asked for or different words), the 20-second deadline, the four
  ways a press can end, and the wording for each, said per frame source.
- `ExchangeCard` gained `farFirst` and `bigRole`; `labels.ts` gained `lineOrder()` and
  `speakerLabel()`. Both pages render the same card, so a change there shows on both.
- `use-hud.ts` tracks the last `silent` result so a read press can tell "nothing new" from
  "the model returned nothing".
- `apps/web/test/translate-press.test.ts` locks the two pure rules; `shell.test.ts` now
  covers the ninth board.

**How it was verified** — live at `http://127.0.0.1:3000/translate`, 390 × 844, production
build:

- A typed turn end to end with an Arabic pair: the exchange card shows
  `You · typed · 17:45:32`, the `answered` state, the Arabic line with its vowel marks and
  right-to-left, the English line left-to-right, and the `8.3 s · model → model` footer.
  `/api/events` during the press carried the two sentences only in the `turn` event.
- Far-speaker-first ordering in both directions, and the swap button moving the other
  language to the top live.
- The read path at each of its endings. `answered`: "Read this" produced the editable field
  holding `EXIT Second floor`; correcting it to `EXIT Second floor — boarding now` and
  pressing "Say it in the other language" sent the corrected sentence and produced the card
  `خُرُوجُ الطَّابِقِ الثَّانِيْ - الصعود الآن` over the corrected English. `quiet`: pressing
  on a source with nothing new and letting the deadline pass gave the "Nothing came back.
  The camera may not have moved…" line. `no-result`: with the real camera, the stop line
  appeared with a matching `silent` event on the stream. The `unusable` ending is covered by
  the unit test only.
- The gate that asks for a camera: on `demo` the button explains itself and links to
  `/setup`; no spinner, no dead press.
- The denied-microphone wording, and 200 % text zoom.
- `ps -eo pid,etime,command | grep -E "dist/main|next-server|ffmpeg|/usr/bin/say" | grep -v grep`
  after the runs: no leftover child process.
- `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm format:check`,
  `pnpm lint:md`, `actionlint` and `pnpm run once -- --demo --plain --mute` are green.

### Notes

Reviewed against the code on 2026-12-17. Corrected: `POST /api/talk` is `multipart/form-data`,
not JSON; the sentence from a vision pass reaches the browser as `caption`, not `analysis`
(`analysis` is server-side and feeds the record only) — which is why section C now states how
to tell a one-shot `read` caption from a standing-mode one; and `talkPair` is already a
`ClientCommand`, so the swap in section B needs no new wire field.

- **VoiceOver, a real microphone and a real phone could not be tested in this
  environment** — Plan D item 17 is deliberately left unticked. There is no audio input
  device (the browser reports no `navigator.mediaDevices.enumerateDevices`), so every press
  of the big button produced the denied-permission copy rather than a recording, and there
  is no screen reader available. 200 % zoom and the denied-permission path were checked.
  The card's own `[P0]` risk — "no turn has yet been run with a real microphone and an
  installed voice" — is therefore still open on this machine, and this page inherits it.
  The typed path, which needs no microphone, is fully verified.
- **Who spoke is answered from the pair, not from `turn.speaker`.** Core sets
  `speaker` to `input.speaker?.trim() || LANGUAGE_LABELS[heard]`
  (`packages/core/src/conversation/index.ts`), and the web server never passes a speaker, so
  `turn.speaker === 'me'` was never true. `speakerLabel(heard, myLanguage)` in `labels.ts`
  answers the question the page actually has — is this line mine or theirs — from the heard
  language and the pair in force. A parked note asks for the core field to be fixed instead.
- **The read gate is `sourceKind === 'webcam'`.** During verification it was temporarily
  widened to accept a `file` source, so that a folder of saved sign images could drive the
  `answered` and `quiet` endings without a camera; it was reverted and the production bundle
  was rebuilt afterwards. The shipped behaviour is the one in the plan: text can be read
  from a camera, and the folder replay is a testing source, not a surface.
- At 200 % zoom the nav rail overflows horizontally. That is pre-existing and shared by
  every page (it comes from `web-ui-structure-and-visuals`' shell, not from this board); a
  note records it so it is fixed once, in the shell.
- The card's "typed fallback, collapsed" was built **open** instead. Correcting what the
  model heard turned out to be the main thing a person does on this page — see the
  `answered` pass above — and a control that is the answer to the commonest problem should
  not be behind a disclosure. Everything else in section B is as planned.

### Review

2026-12-22, Copilot (Copilot SDK in VS Code), on the user's instruction to review and close
every card in `review/`. Verdict: **accepted**.

- All repo gates pass, including `apps/web/test/translate-press.test.ts` and `shell.test.ts`
  covering the ninth board.
- The design holds: no new endpoint, no core change, the read caption correlated by mode and
  `frameSeq`, and a sentence spoken only from the `turn` event. Building the typed field open
  instead of collapsed is a good deviation, and the reason is recorded.
- Finding, fixed: `AGENTS.md` said `/talk` is the only page that opens a microphone. This page
  has its own press-to-talk button on the same recorder, so the sentence now names both pages.
- The unticked item (VoiceOver, a real microphone, headphones) needs hardware; it moved into
  the real-hardware note in `todo/notes.md`. The `unusable` ending of a read press is covered
  only by a unit test, which is acceptable for a pure rule.
