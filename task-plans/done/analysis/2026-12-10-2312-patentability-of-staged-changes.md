---
created: 2026-12-10 23:12
created_by: GitHub Copilot (Claude)
edits:
  - date: 2026-12-11 00:30
    author: GitHub Copilot (Claude Opus 5.5)
---

## Context

The user asked whether anything in the staged changes (132 files, about 16 000 lines:
the ring remote package, the mixed-script repair, the web app shell, speech pause, docs)
could be patented. Then the user asked for a complete EPO filing package as a natural
person resident in Germany, filing in English, with a follow-up plan. Two facts arrived
later: the R1 ring's keyboard mode is the ION iCade protocol, and the repository was
public only from 2026-12-07 to 2026-12-10 and is private again.

This is a technical novelty assessment, not legal advice.

## Plan

- [x] Read the staged diff and the decision record (D38–D40).
- [x] Establish what was public: `origin/main` = `e7abe2b`, the repository was public
      2026-12-07 to 2026-12-10.
- [x] Prior-art search for each candidate (two research passes, sources below).
- [x] Prepare filing documents for the candidate that survives, with the EPO formal
      requirements checked.
- [x] Write the filing guide with options, costs, steps and a follow-up timeline.

## Rationale

### What was public

`git grep` on `e7abe2b` finds none of `isScriptContaminated`, `dropForeignClauses`,
`prunable` or `DiscardedInfo`. The public commit does contain
`task-plans/others/prompts/2026-12-08-PROMPT_BLUETOOTH_RING_REMOTE_CONTROL.md`, which
describes the settle window, short and long press, the stop-or-describe button and the
three cues. Under Art. 54(2) EPC that counts as disclosed: the test is availability, not
readers. Everything in the staged diff is undisclosed while the repository stays
private.

### Candidate A — two-code button as one control: anticipated

The R1 in keyboard mode sends a letter on press and a different letter on release. That
is the ION iCade protocol (ION, "iCade Developers Resource" v1.3, 2011: a "Key Down
character" and a "Key Up character" per button). Published decoders already do what
claim 1 of the A draft claimed:

- Linux `drivers/hid/hid-icade.c` (Bastien Nocera, 2012, mainline) maps the press
  letter to key down and the release letter to key up, and never passes the letters on.
- iCadeReaderView (Stuart Carnie, 2011) does the same inside an iOS app. Carnie (2011,
  gaming.stackexchange 24774) states the reason: iOS gave apps no key-up events, so the
  second letter is how an app learns a button was released.
- RetroArch, Provenance and a Flash library do the same and block the raw letters.

What the prior art lacks (either-order opening, a timeout that reports a lone half,
learning a pair from two codes within 150 ms, refusing commands a surface cannot carry)
is a set of routine improvements to a known decoder. Manual pair capture exists
(MeSNEmu issue 4, 2013). Not worth filing. The draft is kept in
`epo-filing/archive/A-paired-control/`.

### Candidate B — foreign-script check and repair before speech: filable, weak

Code: `packages/core/src/pipeline/engine.ts` (`recoverScript`),
`packages/core/src/vision/prompts.ts` (`isScriptContaminated`, `dropForeignClauses`,
`ModeSpec.prunable`), `DiscardedInfo` in `packages/core/src/types.ts`, D38.

| Prior art found                           | What it discloses                                                                                         |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Marchisio et al., arXiv 2406.20052 (2024) | Detecting characters outside the expected script; mitigation on the model, not on the output              |
| Guardrails AI (2023)                      | Validate, then re-ask with a corrective prompt up to N times, filter items of structured data, or refrain |
| LangChain RetryOutputParser (2023)        | Retry with the failed completion and a correction instruction                                             |
| Coqui TTS tokenizer                       | Drops characters the voice does not know, one by one                                                      |
| Qwen/QwQ issue reports (2025–2026)        | The problem: Chinese characters in Arabic and German answers                                              |

Not found: a retry gated on the first call's latency and on output urgency, a retry
that repeats the identical input, clause-level removal limited to prunable classes, and
the ordered combination in front of a speech synthesiser. The patent search was
incomplete: Google Patents blocked full-text reads, so patent claims were seen only as
snippets (Meta WO2022178066A1 on reading out non-Latin content is the one to check).

Under COMVIK the "prunable" classification (meaning) and the screen-reader-hidden display
(presentation) will likely be discounted. The technical core is the gated, unchanged
retry plus clause removal before speech, which an examiner may call an obvious design
choice over Guardrails + Marchisio. A grant with useful scope is possible but less
likely than not.

### Other items in the diff

Not patentable: the app shell and page structure (UI arrangement), speech pause with
`SIGSTOP`/`SIGCONT` (textbook process control), burst debounce and direction jitter
cancellation (known from gamepad libraries), the Arabic prompt rule, the HUD flicker fix.

### Inventorship

The design record of B (`task-plans/done/fixes/2026-12-08-2147-repair-mixed-script-answers.md`)
was written by an AI coding agent. Only a natural person can be designated (J 8/20); a
person who used AI can be (German Federal Court of Justice, DABUS, 2024). The user has to
decide whether their own contribution to the concept supports the designation. The guide
says so plainly.

### Value

The project is MIT-licensed with no commercial channel. About EUR 4 000 to grant is only
worth it with a licensing or enforcement use. A cheap DPMA filing in English (EUR 120
online, EUR 180 on paper, no search) secures a priority date and 12 months to decide.

### The public window, and whether anything is worth a patent

Asked on 2026-12-11: patent what was public for three days anyway ("nobody saw it"),
only for recognition, and is anything worth it at all?

**What was public.** `e7abe2b` holds the whole POC up to D37: newest-frame analysis,
modes as data, two-layer de-duplication, the chain-of-thought filter (D3/D4), the
hazard pass, the analysis record, and the Arabic vowelling pass with its fidelity gate
(D35: a vowelled word is accepted only if its mark-free form equals the caption word and
it carries more marks). Plus the ring prompt.

**Filing it at the EPO anyway.** Novelty fails on availability, not on readers
(Art. 54(2) EPC), so a patent on it would be invalid from the start and revocable by
anyone who finds the evidence. The evidence is likely to exist: Software Heritage
archives public GitHub repositories, GH Archive logs public push events, and the commit
dates are in the repository. Filing is not an offence, but a patent the owner knows to
be invalid is a poor credential: the first reviewer who checks it has an easy story.

**The lawful route for that material: a German utility model (Gebrauchsmuster).** It
ignores the applicant's own disclosure in the six months before filing (§ 3(1) GebrMG),
so the 2026-12-07 window is harmless until **2027-06-07**. Cost EUR 30 online, EUR 40 on
paper (PatKostG 321 000/321 100); it is registered without examination and lasts up to
10 years. Limits: no method claims (§ 2 Nr. 3 GebrMG), so claims must be a system,
device or data carrier; and an unexamined registration says nothing about validity. The
US also has a 12-month grace period for the inventor's own disclosure, but costs more.

**Is anything worth a patent?** Commercially, no. Every candidate is a careful
engineering refinement on known parts:

| Idea                                                       | Public? | Verdict                                                                                                        |
| ---------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| Camera → local VLM → one sentence → speech for blind users | yes     | Not new: Seeing AI, Be My AI, Envision                                                                         |
| Chain-of-thought never spoken (D3/D4)                      | yes     | Known output filtering                                                                                         |
| Newest frame, dedup, hazard pre-emption (D1, D6, D13)      | yes     | Known real-time patterns                                                                                       |
| Vowelling fidelity gate (D35)                              | yes     | Most original public idea; diacritization is a crowded field and the base-letter check is an obvious safeguard |
| Two-code ring button (A)                                   | no      | Anticipated by iCade                                                                                           |
| Script repair ladder (B)                                   | no      | Filable; weak inventive step                                                                                   |

The project has no business model that a patent could serve, and self-filed claims tend
to come out narrow. Recognition is better earned, and costs less, through a written
technical report with the measured results (leak rate per model, vowelling coverage and
fidelity, a worn iCade ring for blind users), a demo at an accessibility venue, and the
project itself. A dated report is also a defensive publication.

If a registered title is still wanted: B at the DPMA (EUR 120–180, "patent pending" is
accurate), or a utility model on the D35 gate as a system claim (EUR 30–40, filed before
2027-06-07). Neither should be described as an examined patent.

---

## Outcome

- **A: do not file.** Anticipated by the iCade protocol and its published decoders.
- **B: filable, low-to-moderate odds.** Prepared for filing: description (28 paragraphs,
  background citing the prior art above), 14 claims (method, system, program/medium),
  148-word abstract, 2 drawing sheets, DOCX and PDF in the EPO format (page and line
  numbers, A49 margins, lettering at least 3.2 mm).
- **Recommended path:** free inventor consultation, then a DPMA filing in English without
  search, then decide on the EPO within 12 months. EPO direct is the alternative when an
  early official search opinion is worth EUR 1 211.
- Everything is in the local folder `epo-filing/`, which `.git/info/exclude` keeps out
  of git. It must never be committed while the method is unfiled. Start with
  `epo-filing/GUIDE.md`.

### Notes

- The first pass of this assessment ranked A as the strongest candidate and advised
  filing before pushing. The iCade fact and the end of the public window replaced both
  conclusions.
- The iCade comparison found that 2 of the 10 R1 pairs in `R1_KEYS` differ from the
  iCade pairs (X/Y and Z/T against iCade X/Z and Y/T). If the ring is pure iCade, the
  `guide` and `ask` buttons never fire. Parked in `task-plans/todo/scratch.md` with the
  one-run check that settles it.
- Follow-up check-ins are listed in `epo-filing/GUIDE.md` section 8. Record the
  application number and the filing date here when the receipt arrives.

### Resume here

Status on 2026-12-11 00:40: **no filing made, no decision taken.** The user will come
back to it later.

Open decision — one of:

1. Write a technical report (recognition and defensive publication).
2. German utility model on the vowelling gate (D35), system claims, EUR 30.
3. B at the DPMA in English, EUR 120–180, then the EPO within 12 months.
4. Both 2 and 3.
5. Nothing.

Deadlines and conditions:

| Date or condition                                        | Why it matters                                                                                                        |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **2027-06-06** (to be safe; window opened 2026-12-07)    | Last day to file a German utility model on anything in `e7abe2b`. After this the public window counts against it too. |
| Repository stays private until a filing date for B       | Once B is public, the EPO and the DPMA patent routes are closed for it. A utility model would still have 6 months.    |
| No talk, post or demo of the repair ladder before filing | Same reason.                                                                                                          |
| `epo-filing/` is never committed                         | It is excluded through `.git/info/exclude`; the filing drafts belong to the user, not the repository.                 |

Not done yet:

- Read the claims of Meta WO2022178066A1 (readout of non-Latin content), the one patent
  the B search could only see as a snippet.
- Draft the utility model for D35 (no draft exists).
- Write the technical report (no draft exists).

Where everything is:

- `epo-filing/GUIDE.md` — options, costs, filing steps, timeline, check-ins.
- `epo-filing/B-script-repair/` — the B filing package (DOCX, PDF, drawings, sources).
- `epo-filing/archive/A-paired-control/` — the A draft, not for filing.
- `epo-filing/research/01-epo-dpma-procedure.md` — fees, deadlines and rules, with sources.
- `epo-filing/research/02-icade-prior-art.md` — why A is anticipated.
- `epo-filing/research/03-script-repair-prior-art.md` — the B prior-art search.

### Session log

| Time             | Request                                                                                    | What was done and concluded                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-10 23:11 | "Is anything in the staged changes patentable?"                                            | Read the staged diff and D38–D40. Ranked A (two-code ring button) first and B (script repair) second. The repository was public, so the advice was to file before pushing.                                                                                                                                                                                                                                                                 |
| 2026-12-10 23:18 | "Fully prepare the EPO submission; Germany, English; where, how, follow-up."               | Researched the EPO and DPMA procedure (`research/01`). Drafted A (15 claims, 5 figures) and B (12 claims, 2 figures) as DOCX and PDF, and wrote the first guide.                                                                                                                                                                                                                                                                           |
| 2026-12-10 23:50 | "The R1 uses the iCade protocol; the repository was public 7–10 Dec and is private again." | Researched iCade (`research/02`). A is anticipated by iCade and its published decoders since 2011. Filing before pushing is no longer urgent.                                                                                                                                                                                                                                                                                              |
| 2026-12-11 00:02 | "Look with fresh eyes, re-assess and rewrite."                                             | Researched B prior art (`research/03`). Verified `e7abe2b` contains none of B. Archived A. Rewrote the B background with the prior art, moved the display feature out of claim 1 (now 14 claims), added page and line numbers, redrew the figures to A49, and matched the Fig. 2 text. Rewrote the guide with DPMA-first as the default and added the inventorship question. Found and parked the X/Y and Z/T pair mismatch against iCade. |
| 2026-12-11 00:28 | "Patent the public material anyway, for recognition? Is anything really worth it?"         | At the EPO the public material is not new: the test is availability, not readers. The lawful route is a German utility model (6-month grace, EUR 30, no method claims). No idea in the project has commercial patent value. Recognition is better earned with a dated technical report.                                                                                                                                                    |
| 2026-12-11 00:40 | "Add full information and logs; I may work on this later."                                 | Saved the three research reports in full, added this resume section and log, added the utility-model route to the guide, and recorded the deadline in `task-plans/todo/scratch.md`.                                                                                                                                                                                                                                                        |
