# Setup agent

Sets up [PrivaticEye](../../README.md) on a customer's Mac. The requirements are
in [section 6 of the requirements](../../docs/REQUIREMENTS.md#6-privaticai-setup-agent).

## Run

Install [Ollama](https://ollama.com) and download `qwen3-vl:2b-instruct` to let
the agent read free text. Without them the customer answers with buttons.

Set a consultant code in `.env.local` at the repository root:

```sh
SETUP_CONSULTANT_CODE=choose-a-code
```

Then, from the repository root:

```sh
pnpm install
pnpm build
pnpm --filter @web3web4/privatic-setup-agent start
```

Open <http://127.0.0.1:3100>. The customer uses **Customer setup**. The
consultant uses **Consultant review** and enters the code.

## Hardware and prices

The agent offers three classes of computer: a MacBook Pro with a Max chip, a Mac
Studio with an Ultra chip, or a PC with an RTX 4090 or 3090 Ti. For a purchase
it recommends the MacBook Pro for one person and the Mac Studio for more.

It does not read market sites. It builds the search link for the chosen market,
the consultant opens it and enters the prices, and the agent takes the median.

Hardware classes and markets are in [`catalog.json`](src/data/catalog.json).
Add a market with one entry: `id`, `label`, `condition` (`new` or `used`),
`currency` and a search `url` that contains `{query}`.

## Settings

Set these in `.env.local` at the repository root.

| Variable                | Use                                                            |
| ----------------------- | -------------------------------------------------------------- |
| `SETUP_CONSULTANT_CODE` | Required for a review                                          |
| `SETUP_STATE_DIR`       | State and `execution.jsonl`, default `~/.privatic/setup-agent` |
| `SETUP_LAUNCHER_DIR`    | Folder of `PrivaticEye.command`, default `~/Applications`      |

## Limits

- macOS only, English only, one setup for each computer.
- The steps set up the computer the agent runs on. It cannot set up a computer
  that is not bought yet, or a PC.
- The PrivaticEye step builds this repository and writes a launcher. The
  repository must be on the computer, with its dependencies installed.
- Prices come from the consultant. Only prices in US dollars and UAE dirhams are
  compared with the budget.
- The consultant reviews on the customer's computer. A person who knows the code
  and uses that computer can approve.
- The small model sometimes misses a fact or reads one wrongly. A miss leads to a
  question with buttons. The customer corrects a wrong fact in the list.
- A fresh installation of Ollama through Homebrew is not covered by a test.
