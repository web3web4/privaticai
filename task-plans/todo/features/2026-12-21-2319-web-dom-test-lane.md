---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'Test the microphone recorder in use-talk.ts in the node lane by extracting listen() with injectable browser globals; no jsdom.'
issue:
pr:
---

## Context

`apps/web/vitest.config.ts` runs `test/**/*.test.ts` in a `node` environment, so nothing in
`components/` that touches the browser is tested. The part that matters is `listen()` in
`apps/web/src/components/use-talk.ts`: the permission prompt, the level gate, the three ways
a recording ends, and the microphone always released. The server half of a spoken turn is
covered; the half a blind person meets is not. `speech.ts` is already covered by
`apps/web/test/speech.test.ts`, so it is out.

`listen()` does not render anything. It needs only `navigator.mediaDevices`,
`MediaRecorder` and `AudioContext`, which a node test can stub in a few lines. A jsdom lane
and `@testing-library/react` would add two dependencies and a second test environment to
test code that has no markup. The cheaper design is to move `listen()` into its own module
that takes those three as parameters, and test it in the existing node lane. The ring-pad
cell logic is out: its fix is a pure per-cell function (parked as its own note).

## Plan

- [ ] Extract `listen()` from `use-talk.ts` into its own module (for example
      `components/mic-recorder.ts`) with the browser globals passed in; the hook passes the
      real ones. No behaviour change.
- [ ] Tests in `apps/web/test/` with small hand-written fakes: permission granted and
      denied, the level gate, the three ways a recording ends, and the microphone released
      on every path including failures.
- [ ] No new dependency. If the extraction shows a need for a DOM after all, stop and say so
      in `Outcome` before adding `jsdom`.
- [ ] No snapshots of markup and no visual claims: the browser pass in
      `docs/VERIFICATION.md` owns those. CI runs the same `pnpm test`; verify that rather
      than assume it.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
