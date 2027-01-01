---
created: 2027-01-01 11:10
created_by: 'copilot-sdk'
summary: 'Forecast: the setup agent reads hardware prices from eBay and Amazon through their official APIs'
issue:
pr:
---

## Context

Forecast feature. Today the agent builds a market search link, and the
consultant reads the prices and types them in. An automatic lookup would save
that work. It is not buildable before the championship deadline.

Facts checked on 2027-01-01:

- eBay's Buy APIs in production need an application through the eBay Partner
  Network. Approval is not guaranteed
  (<https://developer.ebay.com/api-docs/buy/static/buy-requirements.html>).
- The eBay API License Agreement forbids using eBay content to "suggest or model
  prices for items listed on eBay Site"
  (<https://developer.ebay.com/join/api-license-agreement>). A median computed
  from API results may break this. Ask eBay before building it.
- Amazon's Creators API needs Associates enrolment in each marketplace and 10
  qualifying sales in the past 30 days
  (<https://affiliate-program.amazon.com/creatorsapi/docs/en-us/introduction>).
- dubizzle: no public API was looked for.

## Plan

- [ ] The user applies to the eBay Partner Network, and asks eBay whether the
      agent may show listing prices and their median to a customer
- [ ] If eBay allows it: a lookup that uses the Browse API `item_summary/search`,
      with the marketplace header of the chosen market, the condition filter and
      fixed-price listings only. Keys come from `.env.local`
- [ ] Without permission for a median: show the first listings, each with title,
      price and link, and let the consultant choose
- [ ] Filter accessories and parts: the title must name the computer and chip
- [ ] Amazon: only after the account meets the sales rule. Use `SearchItems`
- [ ] Add a `provider` field to each market in `catalog.json`. A market with no
      provider keeps the link and manual entry
- [ ] Say on the customer page that the search term leaves the computer. No
      customer words and no customer data are sent. Update requirements section 6
- [ ] A failed or empty lookup falls back to manual entry and says why

## Rationale

The market list and the manual path already exist, so each provider can be added
alone. Terms and approval come first, because code written without access cannot
be tested.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
