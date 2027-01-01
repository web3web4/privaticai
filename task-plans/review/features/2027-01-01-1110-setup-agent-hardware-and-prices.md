---
created: 2027-01-01 11:10
created_by: 'copilot-sdk'
summary: 'Setup agent: recommend one of three hardware classes, prepare a market price check, and install PrivaticEye'
issue:
pr:
---

## Context

The championship description says the setup agent drafts a hardware proposal
and sets up the customer's device. On 2027-01-01 it recommended no hardware,
quoted no price and did not install PrivaticEye.

The user set the scope:

- Hardware is a MacBook Pro with a Max chip, a Mac Studio with an Ultra chip,
  or a PC with an RTX 3090 Ti or 4090.
- The agent asks whether used hardware is wanted. Used hardware is priced on
  eBay and new hardware on Amazon. The list of regional markets can grow.
- What cannot be built now becomes a written plan.

Facts checked on 2027-01-01 that limit the price check:

- eBay's Buy APIs in production are for approved partners only
  (<https://developer.ebay.com/api-docs/buy/static/buy-requirements.html>).
- Amazon's Creators API needs Associates enrolment and 10 qualifying sales in
  the past 30 days
  (<https://affiliate-program.amazon.com/creatorsapi/docs/en-us/introduction>).
  The older Product Advertising API is deprecated.
- eBay challenges an automated browser. Reading market pages with code is not an
  option.

## Plan

- [x] Add hardware classes and markets to the dated catalog, each with a source
- [x] Ask which computer will run it (this one, new, used) and, when buying, which market
- [x] Recommend a class with a fixed rule, and prepare a search link for each class on the chosen market
- [x] Take the prices the consultant finds; code computes the median and compares it with the budget
- [x] Add a fixed step that installs PrivaticEye: build the web app and write a launcher, never replacing one
- [x] Tests for the recommendation, the market rules, the price text and the new step
- [x] Update requirements section 6, the app README and `.env.example`
- [x] Gates, then the buy and the install paths in a browser, including starting the launcher

## Rationale

A link that a person opens needs no partner approval, breaks no terms and sends
nothing from the agent to the internet. The consultant already reviews every
proposal, so entering the prices adds no new approval step.

---

## Outcome

The agent now asks which computer will run PrivaticEye: this one, a new one or a
used one. For a purchase it asks for a market, recommends a class with a fixed
rule and builds one search link for each class. The consultant enters the prices
found, and code shows the median with the market and date. A new step builds
PrivaticEye and writes a launcher that never replaces a file.

Checked on 2027-01-01 in the browser against a production build, with a
simulated customer and consultant:

| Case                                  | Actual                                     |
| ------------------------------------- | ------------------------------------------ |
| Used computer on dubizzle             | Four links; recommended the MacBook Pro    |
| Price list written `9500,10000`       | Approval blocked                           |
| Three prices in dirhams               | Median 13,000 AED shown to the customer    |
| Install PrivaticEye                   | Built in 6.5 s, launcher written           |
| Start the launcher from a clean shell | PrivaticEye answered on port 3000          |
| PrivaticEye check and benchmark       | Sentence in 5.2 s; 3.06 s for each picture |
| Both pages 360 px wide                | No sideways scroll                         |
| Execution log                         | No customer words                          |

The prices in this test were invented, not read from a market. The dubizzle,
eBay US and Amazon UAE link formats were opened once and showed results. The
other six market links were not opened.

Gates: typecheck, build, test, lint, format check, Markdown lint, actionlint and
`plans.mjs check` pass. The evaluation score did not change.

### What is only planned

- `todo/features/2027-01-01-1110-setup-agent-automatic-price-check.md`
- `todo/features/2027-01-01-1110-setup-agent-pc-install.md`
- `todo/features/2027-01-01-1110-privaticeye-standalone-installer.md`

### Notes

- The model used 2.6 GB of memory. All the offered classes have much more, so the
  list suits larger models better than this product. The consultant sees this.
- The service fee stays "to be confirmed by the consultant" until the user gives
  one.
- A state file written by the earlier version cannot be read. Move
  `~/.privatic/setup-agent/state.json` away once.
- The rule that picks a class uses the number of users only.
