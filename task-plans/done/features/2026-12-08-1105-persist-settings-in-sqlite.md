---
created: 2026-12-08 11:05
created_by: Copilot (Claude, VS Code / Copilot SDK)
edits:
  - date: 2026-12-08 14:40
    author: Copilot (Claude, VS Code / Copilot SDK)
---

## Context

The web settings page can already change most of the running configuration — source, device, interval, hazard cadence, dedup, vision model, Ollama address, Arabic vowelling model, record on/off — but every one of those values lives in memory only. A restart puts the server back to `.env.local`, so a setup that took a visit to tune has to be tuned again. Three values have no control at all: Arabic vowelling on/off, the record row limit, and speech (which is per browser tab, not per server).

The ask: everything changeable from the UI, and every change kept in the local SQLite so it survives a restart.

Three decisions from the user:

1. **Separate database.** Settings go to their own file, not a table in the record DB — "clear the record" must never be able to erase the setup, and rebuilding the record must never touch config.
2. **Stored value wins.** A value set in the UI is the new default on the next start; `.env.local` and the environment are the first-run defaults. A "reset to environment" button clears the stored rows.
3. **The CLI reads the same values.** The web page and the terminal follow each other.

## Plan

### Storage

- [x] New workspace package `packages/settings` (`@web3web4/privatic-settings`, zero runtime dependencies, `node:sqlite` like `packages/history`): `openSettings(path?)` → `{ store } | { failure }`, `defaultSettingsPath()` (`~/.privatic/settings.db`), one table `settings(key, value, updated_at)`, `get`/`all`/`set`/`remove`/`clear`/`close`, plus a `Record<SettingsKey, string>` map with one parse function per key so a corrupt row cannot reach the domain.
- [x] `PRIVATIC_SETTINGS_DB` overrides the file path, `PRIVATIC_SETTINGS=0` ignores it completely. A store that will not open is one warning line and a run on environment values — never a failed start.

### What is persisted, and what is not

- [x] Persisted: source kind, device, interval, hazard cadence, dedup, vision model, Ollama address, vowelling on/off, vowelling model, mode, question, answer language, speech on/off, record on/off, record row limit.
- [x] **Never persisted**: the `Authorization` token (`docs` are explicit that it never reaches disk) and `PRIVATIC_HISTORY_DB` (a startup path, not a preference). Both keep their current behaviour and the reason stays documented.

### Web host

- [x] `session.ts`: open the store at startup, validate every stored key, apply the valid ones over the environment values (invalid ones are dropped with one warning naming the key), then write on change.
- [x] `protocol.ts`: `RuntimeDto` gains `mode`, `question`, `language`, `speak`, `tashkeel`, `historyLimit`; `ClientCommand` gains `tashkeel`, `speak`, `historyLimit`, `resetSettings`.
- [x] `http.ts`: Zod schema + error message + dispatch for each new command; `resetSettings` runs the same apply path as startup.
- [x] `use-hud.ts` senders + `settings-form.tsx` controls for the three missing settings and the reset button.

### CLI

- [x] `parseFlags()` / `finishConfig()` split: the stored values are applied between them, so one rule holds in both hosts — **typed flag > stored value > env var > built-in default**. A flag that only writes through an `apply` function needs `marks` in `FlagDef` so the overlay knows it was typed (`--demo` → `source`, `--quiet` → `speak` + `intervalSec`, `--history-db` → `record`).
- [x] A stored value that is in use is named on stdout (`note  model qwen3-vl:4b-instruct`), and one this CLI cannot honour is named too, instead of being silently dropped.
- [x] `--settings-clear` forgets the stored setup; `--history-clear` still deletes only the record. The two were kept separate — the plan's original "let `--history-clear` clear both" was reversed, because the record and the setup have different lifetimes (the same reason the files are separate).

### Quality bar

- [x] **Boundary validation** — stored rows are parsed through the same Zod shapes as the HTTP commands; a bad row is dropped and named, never thrown at startup.
- [x] **Type safety** — no `any`; the key set is a single `SettingsKey` union used by both hosts.
- [x] **Failure handling** — every settings read/write is best-effort: warn once, keep running; a write failure does not roll back the live value that already took effect.
- [x] **Interface quality** — the page shows the stored-vs-environment state and explains what the reset button does; every control is driven by `stats.runtime`.
- [x] **Code organization** — SQL stays inside the new package; the hosts only see typed values. Core still has exactly 1 runtime dependency, both storage packages still have 0.
- [x] **Comment hygiene** — only non-obvious WHY.
- [x] **Testing** — settings package: round-trip, schema, corrupt row, bad path. Web: startup overlay, drop-on-invalid, write-on-change, reset, no token persisted. CLI: stored value beats env, flag beats stored, `--settings=0` ignores it.

## Rationale

**Why a third package instead of a module in the web host:** the CLI has to read the same rows, and the CLI must not depend on the web app. `packages/history` already proves the `node:sqlite` pattern with zero dependencies and its own `openDatabase()` shim for Nodes without the module; duplicating that shim inside `history` would mix two unrelated lifetimes (an append-only analysis record vs. configuration) in one package. A separate package keeps each file's contract single-purpose and keeps the mobile-port argument intact: the storage layer stays npm-free.

**Why `settings.db` and not a table in `history.db`:** the record is a bounded ring buffer the user is encouraged to delete; settings are the opposite. Sharing one file makes `clearRecord()` a destructive config operation and lets a `PRIVATIC_HISTORY_DB` change silently move the configuration.

**Why stored-first precedence:** "preserved in the local sqlite" is meaningless if `.env.local` re-asserts itself at every start — the user could never change a default without editing a file. The escape hatch is the reset button, plus `PRIVATIC_SETTINGS=0` for a one-off clean run.

**Why the CLI reads but does not write:** a flag-tuned CLI run should not silently rewrite what the web page opens with tomorrow. The web host is the only writer (`store.set()` is reached from `apps/web/src/server/session.ts` alone).

**Risk to check while implementing:** both hosts share one SQLite file. WAL mode lets a reader work alongside a writer, so the CLI reading while the web writes is fine; a CLI write and a web write at the same instant can still hit `SQLITE_BUSY`, which is why writes are best-effort and reported, never fatal.

---

## Outcome

Every setting the product has is now changeable from `/settings` and is kept in
`~/.privatic/settings.db`, which the CLI reads too, so the terminal follows the
page and both survive a restart.

- **`packages/settings`** (`@web3web4/privatic-settings`, 419 lines, **0 runtime
  dependencies**, `node:sqlite`): one `settings(key, value, updated_at)` table,
  `openSettings()` → `{ store } | { failure }`, `load()` returning typed values
  plus the names of the rows it refused, `defaultSettingsPath()`,
  `settingsPath()`/`settingsEnabled()`, and a `…/limits` subpath that exports
  `HISTORY_LIMIT_MAX` without touching `node:sqlite`. `PRIVATIC_SETTINGS_DB`
  moves the file, `PRIVATIC_SETTINGS=0` skips it, `off` skips it for tests.
- **Web host**: reads the file at startup (`applyStored()`), writes every change
  through one `persist()`, and honours four new commands (`tashkeel`, `speak`,
  `historyLimit`, `resetSettings`). `RuntimeDto` carries the live values plus
  `settingsFile`, so the page can show where the setup lives. The three settings
  that had no control — vowelling on/off, the record row limit, the server speech
  default — now have one, next to a _Reset settings_ button.
- **CLI**: `withStoredSettings()` sits between `parseFlags()` and
  `finishConfig()`, so one precedence rule covers both hosts, and every applied
  or refused stored value is named on stdout. `--settings-clear` deletes the setup
  and reports how many rows went; `--history-clear` was left alone.
- **Never stored**: the `Authorization` token and the record path. Verified by
  reading the file after every command in the live pass.
- **Docs**: README (settings file, layout, subpaths), `docs/ARCHITECTURE.md`
  (diagram, module map, §4 protocol), `docs/DESIGN-DECISIONS.md` **D36**, D34's
  tail (only `PRIVATIC_HISTORY_DB` needs a restart now),
  `agents-instructions/architecture-reference.md`, `AGENTS.md`,
  `docs/VERIFICATION.md` (new pass section + section 1 roll-up).

Validation: `pnpm typecheck` 8/8, `build` 5/5, `test` 8/8 (**643 tests** — core
289 · cli 84 · history 22 · settings 14 · web 234), `lint` clean,
`format:check` clean, `lint:md` 0 issues in 33 files, `pnpm run once -- --demo
--plain --mute` exit 0. The precedence rule, the invalid-row behaviour, the
restart round-trip and `resetSettings` were all re-run against the built hosts;
the real output is in `docs/VERIFICATION.md`, "Stored-settings pass deltas".

### Notes

- **Two defects the gates caught**: a new package that includes `test` in its
  typecheck config must set `rootDir: "."` or `tsc` fails with TS6059; and
  `openSettings()` returns a `{ store } | { failure }` union, so a test must
  narrow it before touching `.store` (no `!`, no `as`).
- **`state.settings` stays the env snapshot on purpose.** Stored rows are part of
  the start-up configuration now, but the UI reads `stats.runtime` for every live
  value, so `/api/state`'s `settings` block still means "what the process was
  launched with". Nothing reads it for a live value; a grep over `apps/web/src`
  confirms it. Changing it was not part of the ask.
- **`model` is only checked for being non-blank**, in both hosts, because only
  the Ollama server knows the list. A typo is therefore stored and costs one
  parked analysis. The fix (validate against `/api/sources` / `ollama show`) is
  parked in `todo/scratch.md` together with the unmeasured Arabic vowellers.
- **`TASHKEEL_TIMEOUT_MS` (8 s)** is sized for the 4b voweller; a 7–8B Arabic
  model selected from the new control may need more. Also in `todo/scratch.md`.
- **`packages/settings/test/store.test.ts` documents that `set()` is raw and
  `load()` filters**: writing a key outside `SETTINGS_KEYS` succeeds and the row
  is simply never returned. That is what keeps a row written by a future version
  from breaking an older binary.
