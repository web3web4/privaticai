# PrivaticEye — local-first vision and speech

PrivaticEye uses capable language, speech and vision models suited to responsive
use on a consumer laptop or desktop. It is a proof of concept for:

- **Assistive vision:** describe a scene, read text or look for an object using
  the terminal or the web app.
- **Spoken conversation:** translate between two people on `/talk` or
  `/translate`.
- **Live multilingual captions:** transcribe a speaker and translate the
  captions into selected languages on `/conference`.

The shared engine runs in a local Node.js process. It sends camera frames and
text to an Ollama-compatible model endpoint, and uses Ollama or an optional
local speech process for transcription. The terminal uses operating-system
speech; the web app uses browser speech.

## Privacy and scope

Ollama runs on the same machine by default, without an account or a hosted
PrivaticEye service. `OLLAMA_URL` can point to another endpoint: frames, audio
and text sent to that endpoint leave the machine, so use one you trust. Model
and dependency downloads require network access.

The web app has no user authentication and listens on loopback by default. Do
not expose it to a network without appropriate protections. The SQLite record
is opt-in and can contain images and conversation text. Conference audio and
captions can also be saved when explicitly enabled. Protect and delete these
files as appropriate.

The project does not provide a hosted multi-user service, podcast editing or
network-camera sources. It is a proof of concept, not a certified safety aid.

## Quick start

Install Node.js 20.9 or newer, pnpm, and [Ollama](https://ollama.com). Install
`ffmpeg` for a webcam or audio conversion. Start Ollama and download the
default vision model:

```sh
ollama pull qwen3-vl:2b-instruct
corepack enable
pnpm install
pnpm build
pnpm check
pnpm demo
```

The demo generates its own images; it does not need a camera. `pnpm check`
reports missing dependencies, models and devices. For a live camera:

```sh
pnpm devices                  # list capture devices
pnpm start                    # describe the webcam view
pnpm run once -- --plain --mute  # one analysis without speech
```

To open the web app:

```sh
pnpm web
```

Open <http://localhost:3000>. Use **Live** for vision, **Talk** or
**Translate** for conversation, and **Conference** for captions. Configure
the models on **Models**. Conversation and conference need a microphone and
the selected speech and text models. The web app starts with the demo source;
choose a webcam on **Setup**.

The project runs end to end on macOS arm64. Windows and Linux paths are
implemented but have not been verified on real hardware. See the
[reference](docs/REFERENCE.md#3-cross-platform) for platform details.

## Setup agent for a customer's Mac

`apps/setup-agent` is a separate local app. A customer says what they need in
their own words, the agent reads this Mac and drafts a proposal, and a consultant
approves it. The customer then starts each fixed step: install Ollama, download
the model, build PrivaticEye from this repository and write a launcher, then
check and measure the result. It sets up live captions, checked with a synthetic
talk, or vision, checked with synthetic pictures. It is not part of the engine and
does not change the code of the terminal or the web app.

Set `SETUP_CONSULTANT_CODE` in `.env.local`, because nothing can be approved
without it. Then:

```sh
pnpm install
pnpm build
pnpm setup-agent   # http://127.0.0.1:3100
```

The server listens only on this computer. It reads free text with
`qwen3-vl:2b-instruct`; without Ollama and that model, the customer answers with
buttons. See the [setup agent guide](apps/setup-agent/README.md) and
[section 6 of the requirements](docs/REQUIREMENTS.md#6-privaticai-setup-agent).

## Configuration and help

- [Reference guide](docs/REFERENCE.md): CLI and web configuration, modes,
  conversation, conference, records, developer commands and troubleshooting.
- [Speech languages](docs/SPEECH-LANGUAGES.md): voices, languages and setup.
- [Ring map](docs/RING-MAP.md): supported controls and mappings.
- [Architecture](docs/ARCHITECTURE.md): data flow, packages and ports.
- [Requirements](docs/REQUIREMENTS.md), [design decisions](docs/DESIGN-DECISIONS.md)
  and [verification](docs/VERIFICATION.md).
- [Setup agent guide](apps/setup-agent/README.md): the customer conversation,
  the consultant review and the fixed install steps.
- [Environment example](.env.example): configuration variables and defaults.
- [Agent instructions](AGENTS.md): repository rules and development workflow.

## License

Copyright © 2026 Web3Web4. All rights reserved. See [LICENSE](LICENSE).
