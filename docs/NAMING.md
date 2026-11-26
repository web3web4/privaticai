# Naming: from `blind-cam` to **Privatic AI / PrivaticEye**

This document records two things:

1. **[Part 1](#part-1--the-naming-decision)** — the full reasoning, every candidate that was
   checked, how availability was verified, and the outcome.
2. **[Part 2](#part-2--ai--eye-branding-system)** — how to interchange **AI ⇄ Eye**, the slogan,
   and the marketing/branding vocabulary that goes with it.

The rename has since been **applied in full**; [Where the rename landed](#where-the-rename-landed)
below records the settled decisions and what each one cost. `NAMING.md` is the only
file that carries the history — everywhere else in the repo reads as if this name
had been chosen first, which is what a fresh, unpublished product should look like.

Decided 2026-11-26. Repository at the time: pnpm + Turborepo monorepo
(`packages/core`, `packages/cli`, `apps/web`), internal name `blind-cam`.

---

# Part 1 — the naming decision

## 1.1 The brief

The project started as a POC called `blind-cam`, and the working name for the POC was **`local-eyes`**.
Before it becomes a real product it needs a launch name, and the constraints turned out to be:

| # | Constraint | Where it came from |
|---|---|---|
| C1 | Follow the house pattern: `<root> + ic` + `AI` | Existing portfolio: **Analyzic AI**, **Solidic AI** (solidity/solid), **UXic AI** |
| C2 | The `.com` must be **free for direct registration** — no broker, no backorder, no aftermarket price | Stated as a hard requirement |
| C3 | Should carry the "eye / seeing" idea, since the product is a camera → local vision model → spoken sentence | `local-eyes` was the working name |
| C4 | Should also be sayable as a company, not only a gadget | it will sit next to the other `…ic AI` brands |
| C5 | Not mean something else, unfortunate, or rude in English | learned from `Homic*` (see 1.5) |

C1 and C2 are in tension: **almost every short Latin-root eye word + `ic` is already registered**,
because optics, VR and medtech companies bought that entire word-space years ago. The whole exercise
was therefore: generate the pattern systematically, then filter it against reality rather than opinion.

## 1.2 How availability was verified

Every claim in this document was tested, not guessed. The recipe is worth keeping — re-run it
before registering, because availability changes daily.

```bash
# .com — authoritative, and the free one to use. 404 = unregistered, 200 = registered.
curl -s -o /dev/null -w '%{http_code}\n' https://rdap.verisign.com/com/v1/domain/privaticai.com

# .ai and most other TLDs — rdap.org routes to the right registry (301 then 404/200).
curl -sL -o /dev/null -w '%{http_code}\n' https://rdap.org/domain/privatic.ai

# GitHub org/user handle free  -> HTTP 404
curl -s -o /dev/null -w '%{http_code}\n' https://github.com/privatic

# exact-name GitHub repos (a handle can be free while repos exist)
gh search repos "privatic in:name" --limit 30 --json fullName

# npm package/scope-name free  -> registry 404
curl -s -o /dev/null -w '%{http_code}\n' https://registry.npmjs.org/privatic
```

Method was validated against the six names the brief already listed as available
(`PrivaticAI`, `PrivaticEye`, `HomicAI`, `HomicEye`, `LocalicAI`, `LocalicEye`) — all six returned
404, confirming the harness was reporting what the brief expected.

**Two caveats to keep in mind:**

* **"Unregistered" is not the same as "registrable."** Registries hold names back as *premium* and
  resellers park names behind a price. `privatic.com` is exactly this: registered (GoDaddy, NS
  `namefind.com`, expires 2027-10-12), i.e. a domainer holding it. Always confirm the checkout price
  at the registrar before treating any name in this document as obtainable.
* The `https://www.npmjs.com/org/<name>` page answers **403** for both existing and non-existing
  orgs; use the registry 404 test above instead.

## 1.3 Candidates that passed (Tier 1 — free on `.com` + `.ai` + GitHub handle + npm)

These are the pattern-consistent names that were completely clear. Availability was measured
2026-11-26 and **must be re-verified** before acting.

| Name | Root / meaning | `…AI.com` | `…Eye.com` | `.ai` | GH handle | npm | Notes |
|---|---|---|---|---|---|---|---|
| **Foveic** | *fovea centralis* — the tiny patch of the retina with the sharpest vision; "foveal" = centre of attention | free | free | free | free | free | Best pure word. See trademark caution below |
| **Ocellic** | *ocellus* — the simplest possible light-sensing eye-spot; also a peacock-feather "eye" | free | free | free | free | free | The most precise "a machine eye" etymology in the set |
| **Maculaic** | *macula lutea* — the yellow spot you read with | free | free | free | free | free | Accurate, slightly clinical |
| **Pupilic** | *pupilla* — the pupil, and originally "girl/doll"; Latin root for both pupil-and-learner | free | free | free | free | free | Lovely double meaning, reads a little school-ish |
| **Corneic** | *cornea* — the window at the front of the eye | free | free | free | ⚠ handle taken | free | |
| **Vitreic** | *vitrum* — glass; the vitreous humour inside the eyeball | free | free | free | free | free | "Glass" is also the lens and the screen |
| **Lacrimic** | *lacrima* — tear; the eye's own fluid | free | free | free | free | free | Poetic; risks reading "lacrimose/sad" |
| **Ocuic** | *oculus* compressed | free | free | free | free | free | Very short, but the vowel cluster is hard to say |

**Caution on the earlier favourite.** *Foveic* was my top pick on word-quality alone, and it is the
one I would want if a trademark search comes back clean: **FOVE Inc.** is a Japanese company that
makes eye-tracking VR headsets, and **"foveated rendering"** is standard VR jargon. Since this
product is *also* eye-related and camera-related, that is a real category overlap. So it is ranked
below `Privatic` for this launch, and only reconsidered with counsel's opinion.

## 1.4 Candidates that partly passed (Tier 2 — `…AI.com` free, bare `.com` taken)

The house pattern already includes the word `AI`, so a taken bare `.com` is survivable: you register
`<Name>AI.com` and `<Name>Eye.com`, and simply do not own the bare word.

| Name | Root / meaning | `…AI.com` | bare `.com` | verdict |
|---|---|---|---|---|
| **Privatic** | *privatus* — private, one's own; a coinage in the house `ic` style | **free** | taken (parked) | **chosen** — see 1.6 |
| **Localic** | *locus* — place; localism, and literally the "local" of local-only AI | free | taken | strong runner-up; `localic` already used by two small repos |
| **Argusic** | *Argus Panoptes* — the hundred-eyed giant who never slept | free | taken | best mythic option; GitHub handle taken |
| **Ocularic** | *ocular* + `ic` | free | taken | instantly understood, but 4 syllables |
| **Retinic** | *retina* | free | taken | reads close to "retinal detach-" |
| **Oculic** | *oculus* | free | taken | |
| **Gazic** | gaze | free | taken | rejected: reads as "gassy" |
| **Lucidic** | *lucidus* — clear, bright | free | taken | collides with "lucid" OCR/accessibility tools |
| **Clairic** | *clarus* / clairvoyant | free | taken | |
| **Cyclopic** | *cycles* — the eye-socket; also the one-eyed giant | free | taken | rejected: *Cyclops* is a **screen-reader** for blind users, and it reads near *cycloplegic* (an eye-drug). Actively bad for an accessibility product |

## 1.5 Candidates that were dead ends

Checking these is what made the list credible. Registered `.com` = not obtainable.

* **Every obvious optic word**: `OpticAI`, `OpticEye`, `ScopicAI`, `PhoticAI`, `OcuAI`, `OcuLens`,
  `RetinAI`, `IriAI`, `IridiaAI`, `OcellusAI`, `OcularisAI`, `Ocus`, `Fovea.ai`, `Fovei`, `FoveAI`,
  `Eyeic`, `AirocAI`.
* **Every "mind/noo-" word**: `NoeticAI`, `CognicAI`, `MindicAI`, `GnosticAI`, `SensicAI`,
  `SentricAI`, `LimbicAI`.
* **The `local-` family the brief started from**: `local-eye` (9 exact GitHub repos), `local-eyes`
  (25), `loc-ai`/`loc-ai`-adjacent `Locai`, `locus`-derived `loci` (an existing 511★ project),
  `ocelli` (a Netflix project). All taken.
* **`PrivateEyeAI.com`** — registered. **`Privatica.com`** — registered (NameSilo).
  **`privatic.com`** — registered and parked (see 1.2). The near-neighbour **`Privatix`** was a
  privacy-protection product; different word, different spelling, worth knowing it exists.
* **`HomicAI` / `HomicEye`** — listed in the brief as available, and they *are* available
  (both RDAP-404, confirmed). **They were rejected, and this is the one genuinely important warning
  in this document.** Latin *homo/homin-* means "human", which is clearly the intention — but in
  English the first and only thing a reader hears is **homicide**. A safety product for blind people
  must not be one keystroke from a violent-crime word. Do not use `Homic*` for anything, ever.

## 1.6 Outcome

**Company / brand: Privatic AI. Product: PrivaticEye.**

`Privatic` is the choice for four concrete reasons:

1. **It is the only shortlisted name whose meaning *is* the product's actual differentiator.**
   Everything this system does, it does on the user's own machine: local Ollama model, no cloud API,
   no account, no telemetry, camera credentials only ever in the environment (a rule written into
   [docs/DESIGN-DECISIONS.md](./DESIGN-DECISIONS.md)). "Private by construction" is not a slogan
   bolted onto the product; it is the architecture. `Foveic` and `Ocellic` describe the *eye*;
   `Privatic` describes the *promise*, which is also what the `…ic AI` portfolio is for.
2. **It fits the house pattern exactly** — `Analyzic` / `Solidic` / `UXic` / `Privatic`, all
   `<root> + ic`. And unlike the Latin anatomical roots it is a coinage nobody owns, so the brand
   can grow past vision into the rest of "private AI" without a second rename.
3. **The eye is still in there.** `PrivaticEye` satisfies C3 and C4 at once: the company is
   `Privatic AI`, the thing you point at the room is `PrivaticEye`.
4. **The whole surface is free.** Verified 2026-11-26, all clear:

   | Surface | Status |
   |---|---|
   | `PrivaticAI.com` | **available** |
   | `PrivaticEye.com` | **available** |
   | `PrivaticEyeAI.com` | available (defensive) |
   | `PrivaticAIoT.com` | available (edge/on-device story) |
   | `privatic.ai` / `privaticai.ai` / `privaticeye.ai` | available |
   | `privatic.dev` / `privatic.app` | available |
   | `privaticlabs.com` / `privaticlabs.ai` | available |
   | `getprivatic.com` / `tryprivatic.com` | available |
   | GitHub `github.com/privatic` | free |
   | GitHub `privatic-ai`, `privatic-eye` | free |
   | GitHub repo `web3web4/privaticai` | free — **recommended slug** (mirrors `web3web4/analyzicai`) |
   | npm `privatic` (and a `@privatic` org scope, if you ever want one) | free — confirm org at signup |

   Not obtainable: `privatic.com` (parked), `privatica.com`, `PrivateEyeAI.com`.

**The last-mile caveat:** `privatic.com` being parked means a domainer is active on this word. Both
`PrivaticAI.com` and `PrivaticEye.com` are unregistered today; register them promptly rather than
treating this table as a reservation. And "private eye" is a well-known English idiom (and the name
of a long-running UK magazine) — `PrivaticEye` deliberately steps *around* that phrase while still
evoking it, which is the point of the coinage.

---

## Where the rename landed

Applied in full on 2026-11-26 — identifiers, environment variables, brand strings,
persistence keys, tests and every document except this one. The one trap worth
recording: `packages/core/src/audio/speech.ts` interpolates two environment names
*inside* a PowerShell string, so a partial change works on macOS and silently
breaks on Windows. Four decisions were settled on 2026-11-26:

| Decision | Outcome |
|---|---|
| Env vars | **clean break** to `PRIVATIC_*` plus the canonical `OLLAMA_URL` / `OLLAMA_MODEL`; no aliases, no deprecation shims (org rule: no compatibility layers). Tests assert that unrelated env names are ignored. |
| Licence | **MIT**, holder `Web3Web4` — already true in `LICENSE` and every `package.json`, so nothing to change |
| `localStorage` | `privatic.speech`, **no migration**; any previously stored voice/mute preference is simply orphaned |
| History | kept here, in `docs/`, and nowhere else |

Repo name under the org: **`web3web4/privaticai`** (mirrors `web3web4/analyzicai`). Root package
`privatic-monorepo`, shared libraries `@web3web4/privatic-*`, CLI package `privaticai` with
`bin: privatic`, display name **Privatic AI**, product **PrivaticEye**.

# Part 2 — AI ⇄ Eye branding system

## 2.A The interchange rule

The coinage is the company; the eye is the product. That single split resolves almost every naming
question, because each surface picks whichever half describes it:

| Surface | Form | Why |
|---|---|---|
| Company / legal / press | **Privatic AI** | sits correctly beside Analyzic AI, Solidic AI, UXic AI |
| The product you use | **PrivaticEye** | the domain, the wordmark, one word |
| Spoken aloud | "Privatic Eye" | two words read better out loud, and this is a *voice* product |
| CLI command | `privatic` | short to type; `privatic --help` is a sentence |
| Code scope | `@web3web4/privatic-core`, `@web3web4/privatic-web` | the org scope every library already uses |
| Repo | `web3web4/privaticai` | mirrors `web3web4/analyzicai` |
| Env prefix | `PRIVATIC_*` | a prefix is not a product name |
| Docs / handbook | `PrivaticEye Handbook` or `PrivaticEye Docs` | |

Direction of substitution: **`AI` ⇄ `Eye` is a one-character-slot swap.** Anything that is an
`AI` surface can have an `Eye` twin minted on demand by replacing the suffix — `PrivaticAI.com` →
`PrivaticEye.com` (both verified free today), `PrivaticAI Docs` → `PrivaticEye Docs`,
`privaticai` (repo) → `privatic-eye` (a public-facing nickname, never the repo slug). Keep the rule
documented so the family stays coherent
instead of drifting into `PrivaticVision`/`PrivaticLook`/`PrivaticSight` on a whim.

Two cautions inside this system: don't use **`Privatic Eye`** as the *trademarked product* form —
"private eye" is a well-known idiom and a long-running UK magazine; the closed-up `PrivaticEye` is
the mark, and the coinage is precisely what keeps it clear of the phrase. And avoid the
back-formation **`PrivaticAi`** — camel-casing the suffix reads like a variable name.

## 2.B Names you can mint today (all on the verified-free roots)

* **`PrivaticEye CLI`** — the terminal narrators, the `g r f p s h a` keyboard.
* **`PrivaticEye HUD`** — the browser panel.
* **`Privatic Eye OS` / `PrivaticAI Edge`** — the eventual on-device/camera-appliance line
  (`PrivaticAIoT.com` is free if the IoT angle matters).
* **`Argus`** — keep as the codename for the capture layer (`FrameSource`, five implementations).
  `Argus Panoptes`, the hundred-eyed giant who never slept, is a good internal name for the seam
  that makes the camera swappable, and `ArgusicAI.com` is free if it ever needs to go external.
* **`Ocellus`** — codename for a single frame going in and one sentence coming out: *ocellus* is the
  most primitive eye there is, which is an honest description of the pipeline.
* Subdomain shapes: `eye.privatic.ai`, `docs.privatic.ai`, `status.privatic.ai`. (Note these imply
  you bought `privatic.ai`, which *is* free — cheaper and cleaner than four separate TLDs.)

## 2.C Slogans

Anchored on what is actually true of this build, because a slogan you cannot demo is a liability.
The four real differentiators are: on-device, no account/telemetry, one short spoken sentence, and
camera-agnostic.

**Tier A — pick one of these:**

1. **Your camera. Your model. Nobody else's cloud.** — the whole architecture in three noun phrases
2. **Vision that never leaves the room.**
3. **Private by construction.**
4. **See with your own data.**

**Tier B — supporting lines:**

* One sentence, spoken out loud. *(the honest product spec — it narrates a short sentence, not a
  transcript, and that restraint is a feature: see the newest-frame-only and silence-is-an-answer
  decisions in [docs/DESIGN-DECISIONS.md](./DESIGN-DECISIONS.md))*
* Nothing to sign up for. Nothing to send.
* It runs where you are.
* Local eyes.
* A camera that reads to you.
* Assistive vision without the assist from someone else's data centre.
* No cloud. No account. No third party.

**Voice rules that keep the brand honest:** never promise "understanding" — the model emits one
grounded sentence and its chain of thought is architecturally incapable of being spoken; that is a
safety property worth marketing, not hiding. Say "works with the camera you already own" rather than
"any camera" (the target IP camera is supported through five `FrameSource` implementations, but only
ever proven against local stub servers). Say "runs locally on your machine", not "private" alone —
`Privatic` makes the claim, so the copy has to be able to cash it.

## 2.D Brand vocabulary

**Own words** — *privatic*, *your own eyes*, *local*, *on-device*, *in the room*, *spoken*,
*one sentence*, *no account*, *no telemetry*, *first glance*, *read to you*, *hands-free*,
*guide*, *hazard check*, *frame*, *wordmark `PrivaticEye`*.
**Avoid** — *AI-powered* (the name already ends in AI), *cloud*, *platform*, *ecosystem*,
*revolutionary*, *seamless*, *smart glasses* (this is not glasses), *surveillance* (hard no for an
accessibility product), *blindness is blindness-adjacent wording that isn't user-led*, *miracle*,
*guaranteed safe*.
**Accessibility copy rules** — this is an assistive product, so the copy is part of the product:
"blind and low-vision users" not "the blind"; name the capability, not the deficit; put the
keyboard shortcut next to the feature it triggers; and never put information in colour alone
(the HUD already has this as a stated rule).
**Assist modes as brand assets** — the seven modes are already single letters with plain meanings
(**g**uide, **r**ead, **f**ind, **p**erson, **s**ocial, **h**azard, **a**sk). They are the best
built-in feature story the product has: seven keys, seven things you can ask a room. Use them
literally in marketing rather than inventing marketing nouns for them.

---

## Appendix — re-verify before you buy

```bash
for d in privaticai.com privaticeye.com privaticeyeai.com privaicaio.com \
         privatic.ai privaticai.ai privaticeye.ai privatic.dev privatic.app; do
  code=$(curl -sL -o /dev/null -w '%{http_code}' --max-time 15 \
         "https://rdap.org/domain/$d")   # rdap.verisign.com/com/v1 for .com only
  [ "$code" = 404 ] && echo "$d AVAILABLE" || echo "$d taken ($code)"
  sleep 0.5
done
for h in privatic privatic-ai privatic-eye; do
  echo "$h -> $(curl -s -o /dev/null -w '%{http_code}' https://github.com/$h) (404=free)"
  sleep 0.5
done
curl -s -o /dev/null -w 'npm privatic -> %{http_code} (404=free)\n' https://registry.npmjs.org/privatic
```

Remember 1.2: 404 means *unregistered*, not *registrable at registry price*. Confirm at checkout.
