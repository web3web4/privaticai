# Setup agent

Sets up [PrivaticEye](../../README.md) on a customer's Mac, for live captions of a
talk or for describing what a camera sees. The requirements are
in [section 6 of the requirements](../../docs/REQUIREMENTS.md#6-privaticai-setup-agent).

## Run

Install [Ollama](https://ollama.com) and download `qwen3-vl:2b-instruct` to let
the agent read free text. Without them the customer answers with buttons.

Set a consultant code in `.env.local` at the repository root. Without it the
server starts but nothing can be approved:

```sh
SETUP_CONSULTANT_CODE=choose-a-code
```

Then, from the repository root:

```sh
pnpm install
pnpm build
pnpm --filter @web3web4/privatic-setup-agent start
```

`pnpm setup-agent` runs the same app in watch mode. Open
<http://127.0.0.1:3100>. The customer uses **Customer setup**. The consultant
uses **Consultant review** and enters the code. The server listens on
`127.0.0.1` and accepts only requests addressed to `127.0.0.1` or `localhost`.

## How one setup goes

The agent first asks what the software should do, how many people use it, the
budget and where data may go. The customer answers in their own words or with
buttons. Buttons then ask whether to keep this computer or buy a new or a used
one and, for a purchase, where to look for prices. The customer sees what was
understood, can change each fact, and confirms it.

The agent hands the request to a consultant instead of deciding when the need is
another product or unclear, when the data rules are unclear, when this is not
macOS, or when the disk is too small for a model that is not downloaded yet. The
consultant can reply to such a request but cannot approve it.

The consultant reads checks with each proposal. For captions they say that each
room needs its own computer and microphone, which four languages work, that
phones of the audience cannot open the captions, and that a real speaker must be
tested in the room. A computer with less memory than the size of the model gets a
warning.

For a purchase a fixed rule recommends the MacBook Pro for captions, because it
moves between rooms, and for one person. It recommends the Mac Studio for more
people who use vision. The consultant can change it. Two approvals are needed: the
consultant approves the proposal, and the customer starts each step. A changed
answer ends the approval.

The steps are fixed in code. Each one shows its command, download size and source
before the customer starts it. An installed Ollama, model or launcher is skipped
and never changed. A step that needs Ollama or the model is blocked until it is
there.

Each need has its own steps:

| Step                                                          | Captions     | Vision                 |
| ------------------------------------------------------------- | ------------ | ---------------------- |
| Install and start Ollama                                      | yes          | yes                    |
| Download the model, with percent progress                     | `gemma4:e4b` | `qwen3-vl:2b-instruct` |
| Build PrivaticEye and write `PrivaticEye.command`             | yes          | yes                    |
| Check captions with a short synthetic English talk            | yes          | no                     |
| Check PrivaticEye with one synthetic picture                  | no           | yes                    |
| Measure the speed on synthetic pictures and report the median | no           | yes                    |

The captions check sends the talk through the same pipeline as the Conference
page. It reports the wrong words, the translated parts and the time the models
need for each sentence, without the pause that ends it. It fails when more than a quarter of the words are wrong or when half of
the parts or more have no translation. To use captions, start PrivaticEye and open
**Conference**. Choose the language of the room and the languages to show: at
first the page shows only the room's own language.

`~/.privatic/setup-agent/state.json` holds the answers with the customer's quoted
words, the proposal and the step results. Only the account that runs the agent
can read it. `execution.jsonl` in the same folder holds events, results and
times, and no customer message or answer. **Start again** clears the state.

## Hardware and prices

The agent offers to keep this computer, or to buy a MacBook Pro with a Max chip,
a Mac Studio with an Ultra chip, or a PC with an RTX 4090 or 3090 Ti.

It does not read market sites. It builds the search link for the chosen market,
the consultant opens it and enters the prices, and the agent shows their median
with the market and date.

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

- macOS only, requests in English only, one need at a time. For captions and vision on the
  same computer, finish one, choose **Start again** and ask for the other.
- Captions work in English, German, Turkish and Arabic, including Egyptian
  Arabic.
- Captions show on the computer and on a screen connected to it. The web app
  that the agent installs answers only on its own computer, so phones of the
  audience cannot open them.
- The captions check uses a synthetic voice. It says nothing about noise, accents
  or the microphone in a real room.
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
