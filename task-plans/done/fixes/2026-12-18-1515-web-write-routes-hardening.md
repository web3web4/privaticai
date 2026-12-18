---
created: 2026-12-18 15:15
created_by: GitHub Copilot (Copilot SDK in VS Code)
summary: Same-origin guard on POST /api/command, a content-length pre-check on /api/talk, and policy refusals answered 409 instead of 500.
---

## Context

Three findings from `task-plans/todo/scratch.md`, all in the two routes a browser
writes to, all verified against the current code:

1. `POST /api/command` has no same-origin check. `sameOrigin()` exists in
   `apps/web/src/server/http.ts` and only `/api/talk` calls it. Any other site a
   user happens to have open can POST a cross-origin form to `localhost:3000` and
   switch the mode, the model, the source, or erase the record. These are simple
   content-type requests, so no preflight asks the browser first.
2. `/api/talk` caps the body at 2 MB **after** `req.formData()` has already
   buffered it. The ceiling stops a huge transcription; it does not stop a huge
   upload. A `content-length` check before parsing closes the other half.
3. A policy refusal answers 500. `applyCommand()` reaches session methods that
   `throw new Error(...)` for things the user is simply not allowed to do right
   now — `PRIVATIC_TALK=0`, two identical languages, "recording is off, so there
   is nothing to erase". The route's `catch` turns all of them into 500, which
   tells the page "the server broke" when the truth is "this cannot be done now".
   `/api/talk` already answers `refused` with 409, so the two routes disagree.

## Plan

- [x] Add `RefusedError` in `apps/web/src/server/errors.ts`; a `catch` that maps
      it to 409 and everything else to 500 (`errorResponse()` in `server/http.ts`).
- [x] Throw `RefusedError` at the policy-refusal sites in `apps/web/src/server/session.ts`
      (talk off, equal language pair, no talk models, nothing to erase/clear/reset).
      Leave genuine failures (`engine was not created`, a source that sent no
      frames, a record write that failed) as plain errors.
- [x] Guard `POST /api/command` with `sameOrigin()` before the body is read, using
      the same 403 shape and wording as `/api/talk`.
- [x] Refuse an oversized `/api/talk` body on `content-length` before parsing, and
      keep the parsed-size check for a chunked request that declares nothing.
- [x] Tests: 403 on a cross-origin `/api/command` before the command runs; 409 for
      a refusal with its message; 413 on a declared oversized body with the session
      untouched; the existing parsed-size test still passes.
- [x] `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`, `pnpm lint:md`.

## Rationale

One refusal type instead of a status on every throw: the session should not know
HTTP, and the route should not match on message text. 409 (conflict with the
server's current state) matches what `/api/talk` already returns for a refusal,
so the two write routes agree without either changing its contract.

The origin rule stays "no `Origin` header is allowed" — that is what lets the CLI
and the local health probes through, and it is already the rule on `/api/talk`.
`GET` routes are deliberately untouched: a cross-origin read cannot change
anything here, and adding `no-cors`-proof hardening to them is a bigger change.

---

## Outcome

`POST /api/command` now opens with the same `sameOrigin(req)` guard `/api/talk` uses, before the
body is read, so a cross-origin form can no longer switch the source, the model or erase the
record. `apps/web/src/server/errors.ts` holds one `RefusedError`; every policy refusal in
`apps/web/src/server/session.ts` (talk off, an equal language pair, no talk models, nothing to
erase or clear) throws it, and `errorResponse()` in `apps/web/src/server/http.ts` turns it into 409
with the message and everything else into 500. Genuine failures — no engine, a source that sent no
frames, a failed record write — stay plain errors and still answer 500. `/api/talk` refuses a body
whose `content-length` is over `MAX_BODY_BYTES` before `formData()` reads it, and keeps the
parsed-size check for a request that declares nothing.

`apps/web/test/command-route.test.ts` (new) locks the command contract: the page's own origin runs
a command, a client with no `Origin` at all is allowed, a foreign origin gets 403 with the session
untouched, a bad body gets 400, a refusal gets 409 with its message, a real failure still gets 500.
`apps/web/test/talk-routes.test.ts` gained the declared-size 413 and a malformed `content-length`
that must not read as enormous. `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`,
`pnpm lint:md` and `pnpm run once -- --demo --plain --mute` are green.

### Notes

- `isRefusal()` also accepts an error whose `name` is `RefusedError`. The web app loads the session
  through `instrumentation.ts` and the route through the server bundle; a refusal that reaches the
  route from a second copy of the module is still a refusal, and `instanceof` alone would report it
  as a crash.
- `MAX_BODY_BYTES` is `MAX_AUDIO_BYTES + 4096`: a multipart body carries the boundary and the part
  headers as well as the audio, so the declared ceiling has to be slightly looser than the parsed
  one. The parsed check stays the authority.
- `GET` routes were deliberately left alone, as planned: a cross-origin read cannot change anything
  here.
- The scratch finding about a 500 body carrying an upstream message was not part of this artifact
  and stays in `task-plans/todo/scratch.md`.
