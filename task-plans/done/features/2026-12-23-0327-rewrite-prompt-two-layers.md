---
created: 2026-12-23 03:27
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'Both editable model rules are stored on the server only; their environment variables are gone'
issue:
pr:
edits:
  - date: 2026-12-23 04:34
    author: 'Copilot (Copilot SDK in VS Code), review pass'
---

## Context

Two rules the model is given can be edited without editing code: the translation rule (the words used when one language is written as another, followed by `/talk`, `/translate` and `/conference`) and the dialect rewrite rule (the conference-only words that turn Egyptian Arabic, say, into Standard Arabic). Both were seeded at start from `PRIVATIC_TRANSLATE_PROMPT` and `PRIVATIC_REWRITE_PROMPT`, and the value stored in `~/.privatic/settings.db` won over the variable — so the variables were a first-run default nobody could see in the page, and a second place to keep a rule in step.

The person using the product tunes these rules in the page, where the live text and the built-in it replaces are both shown. Keeping an environment path for the same text adds a precedence layer for no benefit: an editing surface that is already editable at runtime does not need a boot-time default.

The ask is therefore to drop both variables and keep exactly one place the rules live: the settings file, edited on `/setup` (translation) and `/conference` (rewrite).

## Plan

- [x] `apps/web/src/server/settings.ts`: remove `PRIVATIC_TRANSLATE_PROMPT` and `PRIVATIC_REWRITE_PROMPT` from the environment schema, the `WebSettings` fields and the header documentation
- [x] `apps/web/src/server/session.ts`: the live configuration starts both rules empty and takes them from the stored rows only; comments that said the environment seeded them are corrected
- [x] `apps/web/test/session.test.ts`: a rule set in the environment is ignored at start
- [x] `.env.example`: the two variables are gone; the block says the rules live in the settings file and name the way back to the built-in
- [x] `README.md`: both rows removed from the web variable table; the conference section says where a rule is stored and how it returns to the built-in
- [x] Page copy checked: the translation rule card says the rule is stored on the server alone, not in the environment file
- [x] Gates: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm format`, `pnpm lint:md`, `actionlint`, `plans.mjs check`, `pnpm run once -- --demo --plain --mute`

---

## Outcome

Both environment variables are gone. The translation rule and the dialect rewrite rule now live in exactly one place: their rows in `~/.privatic/settings.db`, edited on `/setup` and `/conference`.

`apps/web/src/server/settings.ts` no longer declares `PRIVATIC_TRANSLATE_PROMPT` or `PRIVATIC_REWRITE_PROMPT`, and `WebSettings` has no fields for them; the header comment now states where the rules live instead. `envLive()` in `apps/web/src/server/session.ts` seeds both as empty, which means the rules this build ships with, and `applyStored()` still applies a stored row — an empty row is a value, so it also means the built-in. The page path is untouched: saving a rule writes the row and pushes the new text into the running session, so an edit needs no restart.

Documentation followed: `.env.example` keeps a short prose block in place of the two variables, the `README.md` web table lost both rows, and the conference prose plus the `/setup` rule card say that a rule is stored on the server alone and that **Reset to server defaults** returns it to the built-in.

Verified: `pnpm typecheck`, `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm test`, `pnpm lint:md`, `actionlint` and `pnpm run once -- --demo --plain --mute` all pass, including the new test "ignores an environment value, since only the page stores a rule" in `apps/web/test/session.test.ts`. A built web host was started and answered `/`, `/setup`, `/conference` and `/talk` with `200`; the `state` event carried both rules as unedited, i.e. the built-in text with `edited: false`. Its processes were then killed and none were left running.

### Review

2026-12-23, reviewed by Copilot (Copilot SDK in VS Code) at the request of the person
carrying the board — the user asked for the review and the acceptance in the same turn,
which is what lets a card be accepted by the same tool that wrote it.

**Verdict: accepted.** The card's central claim holds against the code, not only against
the write-up. `PRIVATIC_TRANSLATE_PROMPT` and `PRIVATIC_REWRITE_PROMPT` appear nowhere in
the working tree except the one test that proves an environment value is ignored; the only
remaining mentions are inside `task-plans/` artifacts. `envLive()` seeds both rules empty,
`applyStored()` applies a stored row outside the `settings.talk` / `settings.conference`
gates, and the transport for an edit (`{ type: 'prompt', kind, text }` in
`apps/web/src/server/http.ts`, bounded by `MAX_PROMPT`) validates the kind and treats empty
text as "back to the built-in". `setTranslatePrompt()` / `setRewritePrompt()` push the new
text into a running `Conversation` and `ContinuousSession` instead of rebuilding them, so
an edit does not drop queued audio; the deliberate exclusion from `conversationKey()` is
correct.

Gates re-run on this tree: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`,
`pnpm format:check`, `pnpm lint:md`, `actionlint`, `plans.mjs check` and
`pnpm run once -- --demo --plain --mute` — all green. A built host served `/`, `/setup`,
`/conference` and `/talk` and reported both rules unedited with `settingsFile: null`; it
was shut down and no `next-server` remained.

Findings:

1. **The control named in `README.md` did not exist.** The conference prose said
   **Reset stored settings**; the button on `/setup` is **Reset to server defaults**
   (`apps/web/src/components/settings-cards.tsx`). Fixed in `README.md`, and in this
   Outcome. The page copy in `apps/web/src/components/boards/setup.tsx` already used the
   real label.
2. **`.env.example` block tidied.** The new "Rules the model is given" header had no blank
   line before it, unlike every other block, and its last sentence claimed
   `PRIVATIC_SETTINGS=0` was the only way back to the built-in wording apart from clearing
   a rule — it omitted the reset button. Both fixed; the lines were re-flowed to the width
   the rest of the file keeps.
3. **Two findings parked instead of blocking the card** (`task-plans/todo/notes.md`): the
   same stale label in `docs/DESIGN-DECISIONS.md` D36, which predates this change; and
   `setTranslatePrompt()` having no server-side gate, so a hand-made request can store a
   translation rule on a server that never shows the card, where `setRewritePrompt()`
   refuses.

Nothing was staged or committed: the change lives in the working tree, which also carries
unrelated uncommitted conference work, and git belongs to the person using the board.
