---
created: 2026-12-17 22:20
created_by: '[AI: OpenCode]'
summary: 'A public static site for PrivaticEye.com as a new apps/site package; the app itself stays on 127.0.0.1.'
issue:
pr:
edits:
  - date: 2026-12-17 23:01
    author: Copilot (Claude Sonnet 5)
---

## Context

`docs/BRANDING.md` makes `PrivaticEye.com` the canonical product domain and
`PrivaticAI.com` the company root that redirects to it. Nothing is served at either name
today. `todo/scratch.md` already asks for this — the `[P3]` "Point the domains at something"
item — and
the deploy analysis settled where a public page is allowed to live: rationale 9 keeps the
org cloud stack out of the **product** and explicitly permits "static UI, marketing site,
docs" there.

This is that static site. It is not a hosted app: the product keeps binding `127.0.0.1` with
no account and no server-side state. The page's whole job is to make the product
understandable and installable to someone who has never heard of it.

Two more facts the page has to reflect honestly:

- the repository `github.com/web3web4/privaticai` is **public** and readable, so a visitor
  can be sent there;
- the npm name `privaticai` is **not published** — `npm view privaticai` answers "not in this
  registry" — so the page must not print `npx privaticai` as an install step. Until the
  package is actually published, the install section says: clone and build, with the version
  pinned to a tag. Publishing is not in `todo/scratch.md` yet; if the site should be able to
  print an `npx` line, that is a separate decision and a separate task.

## Where the boundary is

| Property  | Site                | App (`apps/web`)                              |
| --------- | ------------------- | --------------------------------------------- |
| URL       | `PrivaticEye.com`   | `127.0.0.1:3000` on the user's machine        |
| Server    | none — static files | Node process with the engine                  |
| Data      | none                | local settings DB, local record, local Ollama |
| Analytics | none                | n/a                                           |
| Package   | new `apps/site`     | unchanged                                     |

**Import rule: the site never imports `@web3web4/privatic-core`.** It is a marketing and
documentation surface, not a host. A build-time dependency drags the engine's dependency
budget into a package that must stay trivially deployable.

## Plan

### A — Build it

- [ ] Create `apps/site` in the workspace, Next 16 with `output: 'export'` and static
      generation, mirroring `../../../apps/web/package.json` for the toolchain (TypeScript
      strict, Tailwind 4 through `@tailwindcss/postcss`, `dotenv -e ../../.env.local` where a
      script needs it). No server code, no route handlers, no runtime data fetches —
      anything a build cannot produce statically does not belong here.
- [ ] Give it `dev`, `build`, `typecheck` and `clean` scripts in the same shape as the web
      app's, and bind `dev` to `127.0.0.1` on a **different port** (3005) so the site and the
      app can run at once without an engine port collision. Do not copy the web app's `start`
      script: `next start` refuses to serve an `output: 'export'` build, so the built site is
      opened with a static server instead.
- [ ] Add one static landing route plus the docs the page links to. Prefer keeping `docs/` as
      the source of truth and writing genuinely new copy for the site; if a page needs real
      documentation, **copy** it into the site at build time rather than importing a package
      to do it. If that duplication starts to hurt, revisit a generated docs site then — not
      now.
- [ ] Add the package to the root scripts and to the workspace globs only if the workspace
      needs it (`pnpm-workspace.yaml` already covers `apps/*`); confirm `pnpm build` builds it
      and `pnpm typecheck` typechecks it. Two config files have to know about the export
      directory, and neither does today: `build.outputs` in `../../../turbo.json` lists only
      `dist/**` and `.next/**`, so add `out/**` or the site rebuilds every run and the cache
      never hits; and the root `clean` script removes `apps/*/.next` and `apps/*/dist` but not
      `apps/site/out`, so add it there too.

### B — What the page says

Structure, in the order a stranger needs it:

1. **One sentence and the slogan.** Use an existing line from `docs/BRANDING.md` — "Your
   camera. Your model. Nobody else's cloud." is the brand and the technical claim in six
   words. Do not write a new slogan.
2. **What it is like to use it**, in the first person: a line of what the user sees, a line
   of what they hear. `docs/BRANDING.md` → Voice rules decides how that copy is worded:
   never promise "understanding", say "works with the camera you already own" rather than
   "any camera", and say "runs locally on your machine" rather than "private" alone.
3. **Proof.** Two or three screenshots of the actual HUD, taken from a `--demo` run (see
   Rationale for why not the real camera), plus the terminal HUD. Screenshots are the entire
   argument for a tool like this; a page of text about an assistive tool is not a demo.
4. **How it works**, one short section: camera → a vision model you run yourself → one
   spoken sentence. Name the four languages it answers in and the fact that nothing leaves
   the machine.
5. **Install**, two paths: the terminal (`pnpm build` from the repo, then `pnpm run doctor`)
   and the browser host. Name macOS as the verified platform and say the others are built
   for but not yet verified — `docs/BRANDING.md` opens the slogans section with the same
   rule: nothing on the page may be a claim you cannot demo.
6. **Links**: the repository, `docs/SPEECH-LANGUAGES.md` for voices, and an email or issue
   link for contact. No form, because a form needs a server.
7. **The app host**, stated once and clearly: it runs on your own machine, and a public page
   will never ask for your camera.

- [ ] Write the copy in English only, and keep every page free of idioms, matching the
      project's plain-English rule. The product supports four languages; the site does not
      need to, and a half-translated site is worse than one honest language.
- [ ] No cookie banner and no consent dialog — there is nothing to consent to and a banner
      would be a lie about the site's own behaviour.

### C — Accessibility, which is the brand

The audience is blind and low-vision people and the people who set tools up for them. A page
that fails an accessibility check contradicts the product, so treat these as acceptance
criteria, not polish:

- [ ] semantic landmarks and one `h1`; real headings, not styled `div`s;
- [ ] text contrast at WCAG 2.2 AA, and no information carried by colour alone;
- [ ] a visible focus ring on every link and control; all interactions by keyboard;
- [ ] a text alternative for every screenshot that says **what the screenshot shows** — the
      spoken sentence in the caption text is usually the better alternative than a description
      of the layout;
- [ ] `prefers-reduced-motion` honoured, and no auto-playing motion;
- [ ] `lang` set, and the page tested with VoiceOver before it is published.

### D — Deploy

- [ ] Deploy static output for `PrivaticEye.com` and redirect `PrivaticAI.com` to it. Any
      static host is acceptable; **GitHub Pages is the recommended target** because the repo
      is already public on GitHub and the org owns the domains.
- [ ] Add the deploy workflow under `.github/workflows/`: build `apps/site`, publish the
      static output, and keep it **out of** `.github/workflows/ci.yml`, which runs the repo's
      quality matrix and must not gain a dependency on a deploy key.
- [ ] The matrix in `ci.yml` runs `build`, `typecheck`, `lint`, `format:check`, `lint:md` and
      `test`. The site must pass all six with no special cases — do not disable a check for
      this package.
- [ ] Confirm `PrivaticEye.com` answers over HTTPS and that `www.` and the company root both
      land on the canonical URL.

### E — Quality bar for this task

- [ ] **Type safety** — strict TypeScript, no `any`, same `tsconfig.base.json` as the other
      packages.
- [ ] **Boundary validation** — nothing to validate: there are no inputs. Any search box,
      theme switch or form is a new state that must be justified, because it is the first
      thing on this site that can be wrong.
- [ ] **Failure handling** — the page is fully static, so a missing image or a broken link is
      the failure mode. Check every link with a link checker in the deploy job.
- [ ] **Interface quality** — readable at 320 px, at 200% text zoom, and with images
      disabled.
- [ ] **Code organization** — no `node:*`, no package import from `packages/`, no environment
      variables read at request time.
- [ ] **Comment hygiene** and **testing** — no test suite for prose. `pnpm lint:md` and
      `pnpm typecheck` are the checks.

### F — Verification

- [ ] `pnpm build` produces `apps/site/out` (or the export directory) with no server
      functions listed in the build output.
- [ ] Serve the export locally and walk it with VoiceOver and with keyboard only.
- [ ] Lighthouse or an equivalent accessibility audit on the built output, recorded in this
      file under `Outcome`, along with any check that was not run.
- [ ] After deploy: `curl -sI https://PrivaticEye.com` returns 200 with HTTPS, and the
      company root redirects to it.

## Rationale

**Why a separate package instead of a route in `apps/web`.** That app binds `127.0.0.1`,
carries the engine, and starts a model on boot. A public page must be deployable as static
files, and a page that sits inside a running assistive host cannot be. The cost is a second
`next` dependency in the workspace; the gain is that the site has no runtime at all.

**Why Next and not a plain-HTML or docs-framework site.** Same toolchain, same Tailwind
setup, same lint and typecheck configuration as `apps/web`, so the CI matrix needs no new
rules. A VitePress or Astro site would be fine too and is a reasonable alternative; nothing
here needs React, and if the build turns out to be heavier than the content justifies,
switching is cheap because the site has no dependencies to unwind.

**Why screenshots must come from `--demo`, not the real camera.** A public page that shows a
frame from a laptop camera can publish a stranger's face, a home address, a document, or
medical paperwork. The synthetic `demo` source exists exactly for this:
`packages/core/src/sources/demoSource.ts` produces labelled scenes with no real-world content.
Take the HUD screenshots over demo frames and say in the caption that the scene is synthetic.

**What the page must not claim.** No hosted demo, no "try it online", no account-free cloud.
Verified on macOS is the honest statement about other operating systems. And no `npx
privaticai` install line until the package is actually published — an install command that
404s on a page for a tool that helps blind people is a bad way to demonstrate care.

**Depends on:** nothing to build. Deploying needs the domains pointed, which is the
`todo/scratch.md` item this artifact closes. Pairs with
`2026-12-17-2220-web-ui-structure-and-visuals.md`: the site's screenshots and the app's
visual layer should be the same thing, so do that task's visual phase before publishing the
final screenshots.

---

## Outcome

[Filled when the work moves to done/]

### Notes

Reviewed against the code on 2026-12-17. Corrected: the demo source is
`packages/core/src/sources/demoSource.ts`; the "we support / we recommend" phrasing is not in
`docs/BRANDING.md` — its actual Voice rules are quoted instead, and the verifiable-claims rule
comes from the slogans section; there is no "Publish on npm" item in `todo/scratch.md`, so the
unpublished npm name is stated as an observed fact rather than a waiting task; the export
directory is not in `turbo.json` `build.outputs` and not in the root `clean` script, both of
which need the new entry; and an `output: 'export'` build has no `next start`, so the site's
script list drops it.
