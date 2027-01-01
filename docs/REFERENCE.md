# PrivaticEye reference

This guide covers operation, configuration, troubleshooting and development.
For an introduction and first steps, see the [README](../README.md).

## 1. Quick start

The demo source draws its own pictures, so it needs no camera or microphone.
Ollama and the selected vision model must be available.

```bash
corepack enable                    # gets pnpm 10 from "packageManager"
pnpm install                       # workspace install, once
pnpm build                         # core -> dist/, cli -> dist/, web -> .next/
pnpm check                         # ffmpeg + Ollama + vision model + devices + TTS
pnpm demo                          # synthetic frames: no camera, no permissions
```

`pnpm check` prints `✓` for each passing check (ffmpeg, capture format,
capture devices, Ollama, vision model, text-to-speech) and a suggested fix
below each `✗`.

**Then, with a real camera:**

```bash
pnpm start                    # live webcam (device 0), spoken narration
pnpm once                     # one frame -> one sentence -> exit
pnpm devices                  # list capture devices and exit
```

Flags go after the script name. With pnpm, pass them after `run` and a `--`:

```bash
pnpm run start -- --mode person --interval 3
pnpm run once  -- --plain --mute
node packages/cli/dist/main.js --demo --once --plain --mute   # identical, no pnpm
```

`--language` sets the language the answer is written and spoken in (`en`, `de`,
`ar`, `tr`); bare `--language` lists the ones this machine can speak.
[docs/SPEECH-LANGUAGES.md](SPEECH-LANGUAGES.md) explains what to install
for each OS. For Arabic, Ichkil is the default local voweller:
`pnpm --filter @web3web4/privatic-core add ichkil`. CATT and Kuwain are installed
separately with `pnpm tashkeel:setup`. **/models** and `--doctor` show which engines
are installed. Select any combination of `ichkil`, `catt`, `kuwain`, and `llm`,
and choose one as preferred. For the CLI, `--tashkeel-selection ichkil,catt:catt`
selects Ichkil and CATT and prefers CATT when there is no strict majority.
`PRIVATIC_TASHKEEL_VENV` moves the Python environment of CATT and Kuwain.

**Keyboard during a live run:**

| Key                         | Action                                                            |
| --------------------------- | ----------------------------------------------------------------- |
| `g` `r` `f` `p` `s` `h` `a` | switch mode: guide · read · find · person · social · hazard · ask |
| `tab`                       | next mode (the web app leaves `tab` to the browser)               |
| `space`                     | analyse the current frame now (interrupts the voice)              |
| `m`                         | mute / unmute                                                     |
| `q`                         | quit                                                              |

`ask` mode answers the question you started with: `pnpm run start -- --question "What colour is the door?"`

**Exit codes:** `0` ok · `1` runtime failure (no frames / no output) · `2` bad flags.

### Environment variables

The CLI takes nearly all of its configuration from flags; only these variables
are read (the web app has its own table below).

| Variable                      | Same as                | Default                                         |
| ----------------------------- | ---------------------- | ----------------------------------------------- |
| `OLLAMA_URL`                  | `--ollama`             | `http://127.0.0.1:11434`                        |
| `OLLAMA_MODEL`                | `--model`              | `qwen3-vl:2b-instruct`                          |
| `PRIVATIC_QUESTION`           | `--question`           | empty                                           |
| `PRIVATIC_LANGUAGE`           | `--language`           | language your voice can speak, else `en`        |
| `PRIVATIC_TTS_VOICE`          | `--voice`              | OS default                                      |
| `PRIVATIC_TASHKEEL`           | `--no-tashkeel`        | on                                              |
| `PRIVATIC_TASHKEEL_SELECTION` | `--tashkeel-selection` | `ichkil:ichkil`                                 |
| `PRIVATIC_TASHKEEL_MODEL`     | `--tashkeel-model`     | `gemma4:e4b`                                    |
| `PRIVATIC_THINKING_RESERVE`   | `--thinking-reserve`   | `512` for reasoning models, else `0`            |
| `PRIVATIC_THINKING_BUDGET`    | `--thinking-budget`    | `0`                                             |
| `PRIVATIC_REMOTE`             | `--remote`             | `off` (`r1-keys` \| `r1-stick` \| `custom`)     |
| `PRIVATIC_REMOTE_MAP`         | `--remote-map`         | none — required with `custom`                   |
| `PRIVATIC_REMOTE_LOG`         | `--remote-log`         | `off` (`press` \| `all`)                        |
| `PRIVATIC_RECORD`             | `--record`             | off                                             |
| `PRIVATIC_HISTORY_DB`         | `--history-db`         | `~/.privatic/history.db`                        |
| `PRIVATIC_HISTORY_LIMIT`      | `--history-limit`      | `2000`                                          |
| `PRIVATIC_SETTINGS_DB`        | no flag — env only     | `~/.privatic/settings.db` (`off` disables it)   |
| `PRIVATIC_SETTINGS`           | no flag — env only     | on (`0` ignores the stored settings)            |
| `LOG_LEVEL`                   | no flag — env only     | `info` (`error` \| `warn` \| `info` \| `debug`) |
| `FFMPEG_PATH`                 | no flag — env only     | auto-found on `PATH` and the Homebrew dirs      |
| `NO_COLOR`                    | no flag — env only     | set to any value to disable ANSI                |

The web app is configured _only_ by environment variables, because a
`next start` process has no flag parser: `PRIVATIC_SOURCE`, `PRIVATIC_DEVICE`,
`PRIVATIC_MODE`, `PRIVATIC_QUESTION`, `PRIVATIC_LANGUAGE`,
`PRIVATIC_INTERVAL`, `PRIVATIC_HAZARD_EVERY`, `PRIVATIC_SPEAK`,
`PRIVATIC_TASHKEEL`, `PRIVATIC_TASHKEEL_SELECTION`, `PRIVATIC_TASHKEEL_MODEL`,
`OLLAMA_URL`, `OLLAMA_MODEL`.
Its defaults differ from the CLI's and are listed under
[The web app](#the-web-app).

A flag always beats the values you chose in the browser, and those beat the
environment (see [The settings file](#the-settings-file)). Env
values are parsed with Zod in each host: an unparseable value falls back to the
documented default instead of stopping the app, except an invalid vowel-engine
selection, which is reported as an error. Environment numbers are not
range-checked. Numbers from argv are range-checked and exit 2. Any name not in
these tables is ignored.

Both hosts load a single root `.env.local` through `dotenv-cli`
(`dotenv -e ../../.env.local` in the host wrapper scripts — the root
`demo`/`start`/`once`/`check`/`devices` scripts stay unwrapped because
`pnpm run <script> -- --flag` injects a literal `--`). A real shell
environment always wins over the file, and a missing file is tolerated.
[`.env.example`](../.env.example) documents every variable and its scope.

```bash
OLLAMA_MODEL=qwen3-vl:8b pnpm run once -- --plain --mute   # env + flags together
```

### Where the pictures come from

`--source` picks a `FrameSource`, and every one of them is something this
machine can reach directly — no network cameras to pair, no credentials to
manage, nothing to discover on a LAN.

| `--source`             | Device (`--device`, alias `--file` / `--dir`)                       | Needs    |
| ---------------------- | ------------------------------------------------------------------- | -------- |
| `webcam` **(default)** | capture-device index (or OS device name); `0` = the built-in camera | `ffmpeg` |
| `file`                 | folder of `.jpg`/`.png`/… images replayed in filename order         | —        |
| `demo`                 | ignored — draws a synthetic scene                                   | —        |

`pnpm devices` lists the capture devices. `--demo` (or `PRIVATIC_SOURCE=demo`)
runs the whole pipeline with no camera and no permissions, which is what the
tests and this README's examples use. Adding another source means implementing
`FrameSource` (`docs/ARCHITECTURE.md` §2) and export it from `packages/core`.

### The web app

```bash
pnpm web                     # dev server on http://localhost:3000
# or the production build:
pnpm --filter @web3web4/privatic-web build && pnpm --filter @web3web4/privatic-web start
```

Open the page: a status line that always shows the mode, the source, the model,
how often it looks, how long the last answer took, whether the record is open,
which remote this tab wears and whether this tab speaks — all over one SSE
connection. The **Start** / **Stop**, **Describe now** and **Voice** buttons sit
beside the name at the top of every page and drive the same engine the CLI drives.
Loading a page never opens a camera: press **Start** and the loop begins, and each
picture lands in the page with the sentence it produced. Click **Voice** to let the browser speak
(browsers only allow speech after a user gesture); the **Language** switch on
**/voice** changes the language the answer is written and spoken in, for every
tab.

The mode letters from the table above work anywhere on the page, and `m` mutes.
`space` analyses the current frame while nothing is focused. `Tab` is left to the
browser, so a keyboard can reach the buttons, the mode picker and every field — the
ring still carries "next mode" for a worn remote.

The web server starts from environment variables, because a `next start`
process has no flag parser:

| Variable                           | Default                            | Meaning                                                                                     |
| ---------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `PRIVATIC_SOURCE`                  | `demo`                             | `demo` \| `webcam` \| `file`                                                                |
| `PRIVATIC_DEVICE`                  | per source                         | webcam index for `webcam`, folder of images for `file`                                      |
| `PRIVATIC_MODE`                    | `guide`                            | starting assist mode                                                                        |
| `PRIVATIC_QUESTION`                | "What is directly in front of me?" | question for `ask` mode                                                                     |
| `PRIVATIC_LANGUAGE`                | `en`                               | `en` \| `de` \| `ar` \| `tr`, the opening spoken language                                   |
| `PRIVATIC_INTERVAL`                | `5`                                | seconds between analyses                                                                    |
| `PRIVATIC_HAZARD_EVERY`            | `0`                                | also run a hazard check every Nth analysis (0 = off)                                        |
| `PRIVATIC_SPEAK`                   | on                                 | `0`/`false`/`no`/`off` starts with browser speech off                                       |
| `PRIVATIC_TASHKEEL`                | on                                 | `0`/`false`/`no`/`off` stops the Arabic vowel pass                                          |
| `PRIVATIC_TASHKEEL_SELECTION`      | `ichkil:ichkil`                    | selected engines followed by `:` and the preferred engine                                   |
| `PRIVATIC_TASHKEEL_MODEL`          | `gemma4:e4b`                       | text model that adds the Arabic short vowels                                                |
| `PRIVATIC_TALK`                    | on                                 | `0`/`false`/`no`/`off` closes the spoken conversation                                       |
| `PRIVATIC_TALK_MY`                 | this machine's language            | your side of the exchange (`en` \| `de` \| `ar` \| `tr`)                                    |
| `PRIVATIC_TALK_THEIR`              | this machine's language            | the other person's side; the two must differ                                                |
| `PRIVATIC_TALK_SPEECH_MODEL`       | `gemma4:e4b`                       | model that hears the microphone; it must take audio                                         |
| `PRIVATIC_TALK_TEXT_MODEL`         | `gemma4:e4b`                       | model that writes the answer in the other language                                          |
| `PRIVATIC_TALK_LANGUAGE_MODEL`     | (empty)                            | model that names the language spoken; empty = the answer model                              |
| `PRIVATIC_TALK_SPEAK_THEIRS`       | on                                 | `0` answers the other person in writing only                                                |
| `PRIVATIC_CONFERENCE`              | on                                 | `0`/`false`/`no`/`off` closes continuous translation                                        |
| `PRIVATIC_CONFERENCE_VARIETY`      | this machine's language            | what the room is assumed to speak: `en` \| `de` \| `tr` \| `ar` \| `ar-eg`                  |
| `PRIVATIC_CONFERENCE_CHANNELS`     | the room's own words               | channels on show, e.g. `ar-eg,ar!,en`; `x` = the words as heard, `x!` = their standard form |
| `PRIVATIC_CONFERENCE_SPEECH_MODEL` | (empty)                            | model that hears the room; empty = `PRIVATIC_TALK_SPEECH_MODEL`                             |
| `PRIVATIC_CONFERENCE_TEXT_MODEL`   | (empty)                            | model that rewrites and answers; empty = `PRIVATIC_TALK_TEXT_MODEL`                         |
| `PRIVATIC_CONFERENCE_KEEP_AUDIO`   | off                                | `1` keeps each part of the room as audio and text                                           |
| `PRIVATIC_CONFERENCE_AUDIO_DIR`    | `~/.privatic/conference-audio`     | folder the kept audio goes into, one sub-folder per session                                 |
| `OLLAMA_URL`                       | `http://127.0.0.1:11434`           | vision server                                                                               |
| `OLLAMA_MODEL`                     | `qwen3-vl:2b-instruct`             | vision model                                                                                |
| `PRIVATIC_TOKEN`                   | none                               | Bearer token for a vision server off this machine                                           |
| `PRIVATIC_RECORD`                  | off                                | keep a SQLite record of every analysed frame                                                |
| `PRIVATIC_HISTORY_DB`              | `~/.privatic/history.db`           | record file (`PRIVATIC_RECORD` is what turns it on)                                         |
| `PRIVATIC_HISTORY_LIMIT`           | `2000`                             | newest records kept, older ones deleted                                                     |
| `PRIVATIC_SETTINGS_DB`             | `~/.privatic/settings.db`          | settings file (`off` disables it)                                                           |
| `PRIVATIC_SETTINGS`                | on                                 | `0` starts from the environment and ignores the file                                        |

```bash
PRIVATIC_SOURCE=webcam PRIVATIC_INTERVAL=3 pnpm web
```

Those are the startup values. Every one of them except the two file paths —
`PRIVATIC_HISTORY_DB` and `PRIVATIC_SETTINGS_DB` — can also be changed while the
server runs, from the page that owns it (see [The pages](#the-pages)). The cap on
the record is one of them: **/record** changes how many rows are kept without a
restart. A change applies to the running server and is remembered for the next
start.

One engine per server process, shared by every tab — the camera and the local
model are both single-tenant, so a second engine would fight itself. Two
browsers on the same server see the same captions; two servers can share one
Ollama, but only one may hold the camera.

### The pages

| Page           | What you get                                                                      |
| -------------- | --------------------------------------------------------------------------------- |
| `/`            | The live picture, the sentence, your question, the modes as the ring, recent rows |
| `/modes`       | Every mode where its button is on the ring, its pace, and the repeat rule         |
| `/talk`        | A spoken sentence, and the same sentence in the other language                    |
| `/translate`   | The same conversation on a phone: one big button, and text you can fix and speak  |
| `/conference`  | One room captioned live into several languages at once, one channel per phone     |
| `/ring`        | Name a ring button by pressing it, the button map, the last keys                  |
| `/models`      | The model for each job, downloads, a voice per language, Arabic vowelling         |
| `/voice`       | Speaking in this browser, the language, speed and pitch                           |
| `/record`      | The record switch and cap, the last picture, the older ones                       |
| `/setup`       | Frame source and device, model server address, stored settings, token             |
| `/diagnostics` | Environment health, the counters, the keys, the running configuration             |

Each page carries the settings for the thing it shows, so a switch is never on
a different page from the feature it changes. The one exception is the choice of
a model: all of them are on **/models**, and the pages that use one link there.
A choice there applies at once. Each model that was tried shows its speed and
quality. A suggested model that is not downloaded has a
**Download** button, which asks your Ollama to fetch it from ollama.com and shows
the progress. **/setup** is where the demo
becomes the real camera: choose **Webcam** and a device, and the server reopens
the frame source in place — same process, same page, run not interrupted. If
the camera cannot be opened — ffmpeg missing, device busy, permission denied —
the previous source keeps running and the page says why. **/setup** also lists
the cameras the machine reports. The analyse
interval and the hazard check sit on **/modes** beside the modes they apply to;
the language sits on **/voice** beside the
speech; the two languages and the conversation switch
sit on **/talk**; the record switch sits on **/record**. The status line under the
nav rail shows the live value of all of these, and each of those values is a
link to the page that changes it — the value is everywhere, the control is in
one place. **/translate** is the same
conversation built for a phone held at arm's length: the screen is split, the
speaker who is far away gets the top half and the larger text, and a sentence
you type is answered on the card without touching the microphone. Those are the
capabilities the CLI configures with flags; nothing in the system is CLI-only.

_/api/sources_ backs the page: the live values, the device list and the model
list in one response, refreshed whenever a change is applied.

### A ring on your finger

A Bluetooth ring is a small keyboard that happens to be worn on a hand. Both
hosts read it as one, and both answer every press with a sound and a buzz so the
wearer knows the press arrived:

| Where    | How it is chosen                                                                | Where to look                  |
| -------- | ------------------------------------------------------------------------------- | ------------------------------ |
| Terminal | `--remote r1-keys` · `r1-stick` · `custom --remote-map <file>` · `--remote-log` | a `remote` line above the HUD  |
| Browser  | **/ring** — name a button, or pick a map                                        | **/ring**, under **Last keys** |

The ring this is written for is a Magicsee R1 in **keyboard mode** (mode 1): hold the
**M** button at the side of the gear and, keeping it held, short press the top-surface **D**;
three LED blinks confirm the mode. In that mode one press answers with **two letters**, and
the shipped `r1-keys` map treats each pair as one button.
[docs/RING-MAP.md](RING-MAP.md) is that mapping in full — the ten buttons and where they
sit on the ring, what a short press and a held press do, what no button can do, and what to
read when a press does nothing:

| Press   | Does                                                                        |
| ------- | --------------------------------------------------------------------------- |
| `W` `E` | Immediate danger                                                            |
| `A` `Q` | Describe the person in front                                                |
| `D` `C` | Find the object you asked about                                             |
| `X` `Y` | A sentence about the scene                                                  |
| `U` `F` | Read the text in front                                                      |
| `H` `R` | Faces and expressions                                                       |
| `Z` `T` | Speak a question, or send it; the terminal answers your standing question   |
| `J` `N` | Start the app, or pause it; held says the mode, running and fault           |
| `L` `V` | Pause or continue the sentence, or describe now; held ends it or repeats it |
| `O` `G` | Speak into the microphone, or send what you said — on the page              |

A mode button says the mode name and looks at once.

**/Live** and **/modes** draw their mode picker in these same positions — the gear's four
directions, the four buttons of its top surface, the two on the front — all ten, so the
three that are not modes sit where a finger finds them. The screen shows where a button
is, not just what it does. The letters go in the button's tooltip and its accessible
name, because the label is what is read at a glance.

A ring in joystick mode is a different device and has its own map, `r1-stick`: the
four stick steps plus the stick press. Which of the two the ring answers to is the
mode you left it in, so the choice here and the LED blinks have to agree.

Both letters of a pair belong to the ring, so a keyboard shortcut that uses one of
them stops answering while a ring is on. The terminal names the keys it gave up when
the run starts, and `Ctrl+C` still ends it.

On **/ring**, press **Name a button**, press the ring, and say what that button
should do. The page hears both letters of one press, keeps them together, binds the
button, and saves it — from then on this browser drives the page with your own map,
and every button that already worked keeps working. Nothing is bound until you choose
an action, and a button you never meant to name is one press of **Escape** away. The
same map is open as text under **Advanced**, for a key you would rather type: both
write that one text, so they cannot disagree about a press. In the terminal the logger
is the way in: `--remote-log` prints each key it receives, and one line of
`--remote-map` fixes a button.

The web choice is remembered by **that browser on that machine**, not by the
server: keys arrive at whichever window has focus, so a phone wearing a ring and
a laptop that is not can share one server, each with its own map. The choice
never travels, and it is not one of the settings the server stores.

A page can also take a media button (play/pause, stop) through the browser's media
session. Two limits come with it. The browser gives that button to one tab at a time
— the tab it treats as the media target, usually one playing something — so the press
may belong to another app instead of this page. And a button the operating system
keeps for itself reaches neither host at all: volume up, volume down and mute change
the system volume and stop there, in any browser, because they were never keys. The
key log on **/ring** is the record of what this tab actually received. A ring whose
buttons are only that kind of control has no key for either host to read, so it cannot
drive this app at all: one such device is read off its own descriptor in
[docs/archive/RING-S22.md](archive/RING-S22.md). While
**Name a button** waits, a media button that does arrive answers its question instead
of a command, and it is named by the same word the map uses for it — **Play/pause** —
so the button means the same thing afterwards.

A button that asks for something the host cannot do is refused and the reason is
shown, not dropped: a web page cannot close its own tab, so a `quit` button
works in the terminal and says `this app cannot do that action here` on the
page, and **/ring** warns about that button as soon as the map is chosen.

### A conversation in two languages

**/talk** is a different job from the camera: two people who share no language,
one sentence at a time. Press **Talk**, say one sentence, press again — or stop
talking and the recording ends by itself. A local model hears the sentence, the
same model or another writes it in the other language, and the page reads both
lines aloud one after the other, each in a voice that speaks its own language.
The text is on the page either way, and every exchange stays in a transcript
under **The conversation**; **/Live** carries only the last one, because a person
who pressed a button needs to know it worked.

```text
microphone ─► the browser records ─► this machine's server ─► model that hears
             └─ the sentence in your language ◄── model that writes it back ◄─┘
             └─ the same sentence, in theirs    ─► read aloud, written, kept
```

Neither language is fixed in code: both default to the language this machine
already speaks, and the two selects on **/talk** ("I speak", "They speak") choose
the pair. A sentence is answered into whichever of the two it is not already in,
so either person can speak first — the page works out which language arrived.
When the two selects hold the same language the page says so and asks for two
different ones rather than offering a button whose only answer is a refusal.

Nothing is listened to until the page's **Have a conversation** switch is on, and
a recording is not stored: it goes to the model on this computer and is thrown
away. A browser that cannot record a microphone (no permission, or none offered)
still joins the conversation — the page takes the sentence as written text.

| You want                         | On **/talk**                                                     |
| -------------------------------- | ---------------------------------------------------------------- |
| Close the feature in this server | `PRIVATIC_TALK=0` — the page explains itself, no model is asked  |
| Change the two languages         | **I speak** / **They speak**; stored for the next start          |
| Say only your sentence aloud     | **Speak their sentence too** off                                 |
| Pick the models                  | **/models**, for hearing, translating and naming the language    |
| A model that cannot take audio   | **/diagnostics** says so and names the models that can           |
| Everything said, as a file       | the record: turns land in the same SQLite file as frames         |
| Erase the transcript             | **Clear the conversation** — turns only, never the frame records |

With recording switched on (`PRIVATIC_RECORD=1`, or **/record**) each exchange is kept
as a row of its own table, so what two people said can be read back later; closing the
record never erases it, and clearing the conversation leaves the frame records alone.
The models' work on a spoken sentence takes about 0.9 s on an M4 Pro once they are warm.
The time on the page is longer, because it also counts the quiet that ends the sentence,
the upload and the audio conversion. The first sentence after a model has left memory
pays the load, about 5 s.

The ring's front circle (`O` `G`) is this button on the page: one press opens the
microphone, the next sends what was heard. In the terminal the same press is
refused with a reason, because a browser has to hold the microphone.
[docs/RING-MAP.md](RING-MAP.md) is the whole map.

### How long each step took

Each exchange, vision sentence and room caption shows its total time, and
**details** under it opens with that total, then lists the steps: for example
speech to text, translation and vowel marks, each with the model that did it, and
the time Ollama spent loading that model. Every listed step is its own time,
measured from the end of the step before it, and the total is the sum of the
steps listed, so nothing is counted that the reader cannot see. The total of an
exchange and of the room's own column starts when the speaker stopped. A
translation column starts when the words were known, so its total leaves out the
silence, the upload and the shared transcription; it is printed beside the step
that closed it, and **details** ends with the full wait since the speaker
stopped.

An exchange also shows how long the recording was, and when its answer was ready.
A row of the conference table shows the length of its slice of the room, the
silence that ended it, and under each column how long that column's own work took.
Opening it lists each step with the model that did it, and says when the caption
was shown, counted from the end of the speech. The words a turn heard appear on the page before their
translation, and the room's own words before the standard form of a dialect. The
record keeps the step times, the audio length and the ready time; the time the
voice took to start is shown only in the tab that speaks. The record also keeps
the end-to-end time of a caption.

### Speech models this app runs

Ollama runs most models. The app runs three speech models that Ollama cannot, the
way it runs the local voweller: nothing to start and no port to set. It needs
Apple silicon and Python 3.10 or newer.

```sh
pnpm speech:setup    # once: a Python environment in ~/.privatic, and the models it needs
```

Then choose the model under **/models → Speech to text → Run by this app**. The
app loads it when you choose it, and frees its memory when you choose an Ollama
model. The download and the loaded models each take several gigabytes of
disk and memory.

| Model                    | For                                                     |
| ------------------------ | ------------------------------------------------------- |
| `cohere-transcribe-2.0`  | Arabic (standard, Egyptian, Levantine), English, German |
| `whisper-large-v3-turbo` | Turkish and the other languages Cohere does not read    |
| `sirocco-asr-v1`         | Arabic of the Gulf, the Maghreb and Yemen, mixed speech |

Every choice reads Turkish with Whisper, and finds out the language when it is
not known. A recording without speech gives no words.

**Sirocco is for non-commercial use only** (CC BY-NC 4.0). Never use it in a
commercial or paid product; use `cohere-transcribe-2.0` there. To add it:

```sh
pnpm speech:setup --non-commercial    # the model, into the same cache
```

### One room, several languages

**/conference** is the other audio job: not two people answering each other, but
one person talking and several people reading. The presenter presses **Start** and
says what the room speaks; each listener opens the same page on their own phone,
picks one channel, and reads the room's sentences in it. Speech is per browser and
off by default — captions are the service, and a row of phones reading aloud in
one room is noise.

The `dev` and `start` scripts listen on `127.0.0.1`, so with them only browsers on
this computer can open the page, on its own screen or a connected one. Phones need
a web app that you expose yourself, and it has no user authentication: see
[Privacy and scope](../README.md#privacy-and-scope).

```text
the presenter's tab ─► its microphone ─► this machine's server ─► model that hears
                                                        │
                                    one rewrite, then one answer per channel
                                                        │
        each listener's phone ◄── one shared channel per language ◄──┘
```

Sentences arrive as the room pauses: the audio is cut on silence, one transcription
is made for the whole cut, and every channel is answered from it, sentence by
sentence. A speaker who does not pause is cut at a short breath after ten seconds,
and at the latest after about twenty. Nothing is listened to until someone presses
**Start**, and only the tab that pressed it is the room's microphone.

A translation that is refused costs one sentence: the caption shows the others, a
"…" where it was, and the room's words for it underneath. A number that is missing
from a translation is named under the caption, so a reader can check it.

**Names and terms of this talk** on the page is a list the translator reads with
every sentence: speakers, places, the words of the subject, one a line.

A dialect is a **declared** rewrite, never a detected language. Declaring the room
**Egyptian Arabic** does two things: the transcription is asked for Egyptian, and the
rewrite rule is chosen. Nothing is guessed.

Two columns come out of that. The room's column keeps the words **exactly as heard**,
dialect and all, costs no model call and does not wait for the rewrite. The
**Standard Arabic** column is a channel of its own (`ar!`): once per sentence, the
session rewrites what it heard into Modern Standard Arabic, checks it and adds the
vowel marks (unless they are switched off). Every other language is translated from
that sentence. So a bad rewrite is visible next to the words it came from, and the
record still holds what was actually said. A rewrite that fails, that the model
refuses, or that comes back in the wrong script or at an impossible length is
dropped: the words as heard are translated instead, the page names the reason, and
the Standard Arabic column is never read out.

Both rules — the dialect rewrite and the translation — are shown on the page and can
be edited there, so tuning the wording does not mean editing code. Empty text hands a
rule back to the one this build ships with. Neither has an environment variable: the
stored settings file holds them, which is also why **Reset to server defaults** on
`/setup` returns every rule to its built-in wording.

The captions are a table, not a feed: one row per sentence of the room, read from
left to right in the order the work happens. **Said** holds when it was said, how
long it was and the silence that ended it. Then come the words as the room said
them, the standard form of a dialect, and a column for each translation. The
standard form has its column whether or not its channel is on show. Each column
header says which of the three it is — the words as the room said them, the
standard form, or a translation. Reading a talk in two languages means comparing
them, and side by side the comparison is one glance. A language still working on a
sentence leaves its cell empty; a cut the models never captioned takes a row of
its own across the whole table, saying how much is missing and why.

Each column header carries a **Full screen** link, and that address — say
`/conference/de!` — is a page of its own: one language, no navigation, nothing
else on screen. Open it in a second browser on a second screen and the two
screens show two languages of the same room, with no pairing and no account,
because every browser already receives every caption. Speech stays one language
per browser, so the two screens speak their own languages only when each is a
separate browser. The room's microphone stays on **/conference**: two tabs
sending the same room would feed the session every sentence twice. Opening the
full-screen page hides the **/conference** tab behind it, and that alone does not
stop the room — the tab keeps the microphone and keeps sending. If the browser
takes the audio away anyway, the page says the room has gone quiet and asks for it
back; bringing that tab to the front always returns it.

| You want                            | On **/conference**                                                           |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| Close the feature in this server    | `PRIVATIC_CONFERENCE=0` — the page explains itself, no tab can start one     |
| Say what the room speaks            | the room select, before **Start**; a dialect is listed with its standard     |
| Put a language on show              | the channel checkboxes — **As the room said it**, plus its standard variety  |
| Follow one channel on a phone       | **Follow a channel**; the choice is kept in that browser only                |
| Have that channel read aloud        | the **Speak it** switch on the same card                                     |
| Put one language on a second screen | the **Full screen** link in that column's header, or `/conference/<channel>` |
| Clear this session's captions       | **Clear the captions** — the record only, never the frames                   |
| Name the two models                 | **/models**, or `PRIVATIC_CONFERENCE_SPEECH_MODEL` / `_TEXT_MODEL`           |
| Keep what was said, to check it     | **Keep the audio of this room**; off until switched on                       |
| Hear a speaker far from the laptop  | **Microphone filters** — try with them off                                   |

What the page states as its limits: meeting audio works only when the machine can
put that audio in front of the capture path (a virtual device, or the room's
speakers), and a tab must not play out loud the audio it is also recording. Captions
are as fast as the slowest channel of the slowest cut; when the models fall behind
the room, whole cuts are dropped and the hole is announced on every channel rather
than left silent.

#### Measure the captions and compare models

With **Keep the audio of this room** on, each session gets a folder with every part
of the room as audio (`0001.wav`), the words heard (`0001.heard.txt`) and every
caption (`0001.de.txt`). The files hold voices: tell the people in the room, and
delete what you do not need.

To score the models, correct the text and save it beside the audio: `0001.ref.txt`
for the words, `0001.de.ref.txt` for the German caption. Then run:

```sh
pnpm build
node tools/conference-eval/run.mjs                       # newest session
node tools/conference-eval/run.mjs <folder> --speech gemma4:e4b,gemma4:12b \
  --text gemma4:e4b,translategemma:12b
```

`node tools/conference-eval/check.mjs --model gemma4:e4b` needs no recording. On
macOS it speaks a short synthetic English talk into a file, captions it in Arabic,
and reports the wrong words, the translated parts and the time. The setup agent
runs it after an installation.

The report (`report.md` in the folder) gives the word error rate of each speech
model, a character F-score (chrF, higher is better) for each translation model and
channel, the refused captions, and every text side by side. `--prompt <file>`
tries other translation rules. `--no-tashkeel` translates from the standard form
without vowel marks and writes `report-no-tashkeel.md`, to compare the two.

### Assist modes

| Key | Mode       | Answers                                                                                                 | Voice priority |
| --- | ---------- | ------------------------------------------------------------------------------------------------------- | -------------- |
| `g` | **guide**  | "Anything important about the scene in front of me?"                                                    | normal         |
| `r` | **read**   | "Transcribe the most prominent text."                                                                   | slow           |
| `f` | **find**   | "Is the object I asked about visible? Say only yes or no, then its position."                           | normal         |
| `p` | **person** | "Describe each visible face: apparent gender, apparent age, apparent emotion. Say 'no people' if none." | normal         |
| `s` | **social** | "How many people are visible, and what are they doing?"                                                 | normal         |
| `h` | **hazard** | "Only report immediate physical danger in my path. Answer 'clear' if none."                             | urgent         |
| `a` | **ask**    | Your own question, sent verbatim.                                                                       | normal         |

That is the English wording. `--language de`, `ar` or `tr` sends the same seven
tasks written in that language, and `ask` wraps your question in that language,
so a model that defaults to English still answers in the language you asked in.

Hazards outrank everything: while `--hazard-every N` is set, a hazard found on
a background check interrupts the voice mid-sentence. Modes that return nothing
say nothing — silence here means "nothing worth interrupting you for", so the
HUD shows it as a dim `nothing to report` line and a `nothing-to-report` stat
instead of a caption.

### The record: check what the model was shown and told

`--record` / `PRIVATIC_RECORD=1` keeps a local SQLite file of everything that
went into and came out of each analysis: the frame, the exact system and user
prompt in effect at that moment, the answer, and the outcome (`described`,
`nothing to say`, `no usable text`, `same as previous`, `model failed`). It is
off by default because the file holds camera images.

```bash
pnpm run start -- --record                              # ~/.privatic/history.db
pnpm run start -- --history-db /tmp/today.db            # a file of your choosing
node packages/cli/dist/main.js --history-list           # newest 20 records, then exit
node packages/cli/dist/main.js --history-list 50 --history-db /tmp/today.db
node packages/cli/dist/main.js --history-clear          # delete every record
```

The web app shows the same data: a **Latest in the record** panel on `/` with
the newest entries, and **/record** — the last picture processed plus a paged list
of earlier ones, each openable to the stored image, both prompts and every
detail. It is a read-only view of the same file, so the CLI list and the page
always agree. Rows are timed by the moment the frame was captured; a frame the
engine chose not to speak was still recorded, and says `Spoken: Not spoken`.
Turning the record on or off does not need a restart — **/record** opens or
closes the file in the running server.

```bash
PRIVATIC_RECORD=1 PRIVATIC_SOURCE=demo pnpm web          # then open /record
```

The file lives outside the repo (`~/.privatic/history.db`), rotates to the
newest `--history-limit` records (2000 by default), and is plain SQLite:
`sqlite3 ~/.privatic/history.db '.tables'` works. Deleting the file is the
documented way to erase everything — nothing else reads or uploads it.

### The settings file

The setup you chose is the next setup. Everything the pages can change is
written to a second SQLite file,
`~/.privatic/settings.db`, one row per setting. The next start — of the web
server or of the CLI — reads those rows, so a setup tuned once does not have to
be tuned again. A value stored there outranks `.env.local` and the environment;
a flag typed for this run outranks the stored value, and prints a `note` line
when it does. The stored file never holds the endpoint token: a secret is typed
per tab and kept in that tab only.

```bash
node packages/cli/dist/main.js --settings-clear         # forget every stored setting
PRIVATIC_SETTINGS=0 pnpm check                          # one run on the environment alone
PRIVATIC_SETTINGS_DB=/tmp/try.db pnpm web               # a different file
```

`--settings-clear` empties the settings file only; `--history-clear` empties the
record only. `PRIVATIC_SETTINGS=0` leaves both files alone and runs on the
environment, which is the way to test a flag without undoing your setup.

### The public landing page

`apps/site` is the page at `privaticeye.com`. It is not the app: no server, no
engine, no import from `packages/`, nothing read at request time. It builds to a
folder of static files.

```bash
pnpm site                                        # dev server on http://127.0.0.1:3005
pnpm --filter @web3web4/privatic-site build      # writes apps/site/out
node tools/site-check.mjs                        # what the publish job checks
```

`next start` cannot serve an `output: 'export'` build, so the built folder is
opened with any static server. `tools/site-check.mjs` checks the export the same
way the deploy job does: one top-level heading, an alternative text and explicit
dimensions on every picture, and every internal link and CSS asset present on
disk. External links are reported, not failed on, because a rate-limited host is
not a broken page. `.github/workflows/site.yml` runs the build and that check and
publishes `out/` to GitHub Pages; it is deliberately not part of `ci.yml`.

### The setup agent

`apps/setup-agent` sets up PrivaticEye on a customer's Mac: the customer states
the need (live captions or vision), a consultant approves the proposal, and the
agent runs fixed install steps. It is a separate Next.js app on `127.0.0.1:3100`; it imports core only and
changes neither host. [`apps/setup-agent/README.md`](../apps/setup-agent/README.md)
is the guide, and [Requirements §6](REQUIREMENTS.md#6-privaticai-setup-agent)
holds the acceptance criteria.

```bash
pnpm setup-agent                                   # dev server on http://127.0.0.1:3100
pnpm --filter @web3web4/privatic-setup-agent start # the built app
pnpm --filter @web3web4/privatic-setup-agent test  # the code
pnpm --filter @web3web4/privatic-setup-agent eval  # scores the local model's reading
```

Nothing can be approved until `SETUP_CONSULTANT_CODE` is set in the root
`.env.local`; `SETUP_STATE_DIR` and `SETUP_LAUNCHER_DIR` move the state folder and
the launcher. The model server address is fixed to this computer, so the
customer's words stay on it.

## 2. Repository layout

```text
.
├── package.json                root scripts -> turbo; user-facing aliases
├── pnpm-workspace.yaml         packages/* + apps/*
├── turbo.json                  build · dev · typecheck · test task graph
├── tsconfig.base.json          shared strict compiler options
├── packages/
│   ├── core/                   @web3web4/privatic-core — the library
│   │   ├── src/
│   │   │   ├── types.ts        Frame / FrameSource / AssistMode contracts
│   │   │   ├── logger.ts       level filtering + injectable sink (host seam)
│   │   │   ├── sources/        webcam · file · demo + ffmpeg helpers
│   │   │   ├── vision/         ollama client, prompts, output sanitiser
│   │   │   ├── pipeline/       engine loop, dedup, hazard wording
│   │   │   ├── tools/          checkEnvironment() — what `pnpm check` runs
│   │   │   └── audio/          OS speech engines + spoken-language table
│   │   └── test/               vitest suite
│   ├── history/               @web3web4/privatic-history — SQLite record of analysed frames
│   │   ├── src/                recorder.ts (openHistory store), forwarder.ts (engine -> store)
│   │   └── test/               vitest suite
│   ├── settings/              @web3web4/privatic-settings — SQLite store of the setup
│   │   ├── src/                store.ts (openSettings, key table), limits.ts (shared bounds)
│   │   └── test/               vitest suite
│   ├── remote/                @web3web4/privatic-remote — ring remote press rules
│   │   ├── src/                controller.ts (press rules), profiles.ts (button maps + parse),
│   │   │                       codes.ts (code names), state.ts, types.ts
│   │   └── test/               vitest suite
│   └── cli/                    privaticai — terminal host, installs `privatic`
│       ├── src/                main.ts (composition root), config.ts, settings.ts, terminal.ts,
│       │                       history.ts, remote.ts + terminal-keys.ts + cue.ts (the ring), ui/
│       └── test/               vitest suite
├── apps/
│   ├── setup-agent/            @web3web4/privatic-setup-agent — local setup agent
│   │   ├── src/lib/            domain (facts, steps) · session (state, log) · actions ·
│   │   │                       catalog (fixed commands) · hardware · market · model ·
│   │   │                       http · server
│   │   ├── src/data/           catalog.json — hardware classes, markets, cited figures
│   │   ├── src/components/     facts · use-setup
│   │   ├── src/app/            / /customer /consultant + /api/{customer,consultant}
│   │   └── test/               vitest suite + model-cases.json
│   ├── site/                   @web3web4/privatic-site — public landing page
│   │   ├── src/app/            page.tsx · layout.tsx · globals.css · icon.svg
│   │   ├── src/components/     screenshot.tsx
│   │   └── public/screenshots/ HUD pictures taken over `demo` frames
│   └── web/                    @web3web4/privatic-web — Next.js host
│       ├── src/
│       │   ├── server/         settings, session (engine singleton), http, health, shutdown
│       │   ├── shared/         protocol.ts — the wire types both sides compile against
│       │   ├── components/     app-shell + nav + status bar, boards/ (one per page),
│       │   │                   ring-pad + ring-layout (the picker drawn as the ring),
│       │   │                   caption/frame/health/record panels, ui.tsx,
│       │   │                   settings-cards.tsx + controls.tsx (every control, in context),
│       │   │                   use-hud + use-history + use-sources + use-talk hooks,
│       │   │                   use-transcript + exchange-card (the two-language turn),
│       │   │                   read-press.ts (what one press of "Read this" waits for),
│       │   │                   history-api.ts,
│       │   │                   speech.ts (speechSynthesis adapter), labels.ts (display labels),
│       │   │                   use-remote.ts + remote-keys/panel (the ring), cue.ts
│       │   ├── instrumentation.ts  Next register() -> installs the SIGTERM/SIGINT hook
│       │   └── app/            / /modes /talk /translate /ring /models /voice
│       │                       /record /setup /diagnostics +
│       │                       /api/{state,events,frame.jpg,health,command,history,history/[id],
│       │                       turns,talk}
│       └── test/               vitest suite
└── docs/                       requirements · architecture · decisions · verification · branding · speech languages
```

### Import rules (enforced by the package manifests)

```text
apps/web          ──► @web3web4/privatic-core, @web3web4/privatic-history,
                      @web3web4/privatic-settings, @web3web4/privatic-remote
                                             (plus next/react)
apps/setup-agent  ──► @web3web4/privatic-core (plus next/react, zod); see
                      apps/setup-agent/README.md
apps/site         ──► (next/react only — never a `packages/` import; the page is
                      a marketing surface, not a host)
packages/cli      ──► @web3web4/privatic-core, @web3web4/privatic-history,
                      @web3web4/privatic-settings, @web3web4/privatic-remote
packages/history  ──► node:sqlite          (0 dependencies; core for types only)
packages/settings ──► node:sqlite          (0 dependencies)
packages/remote   ──► (0 dependencies, no node:* and no DOM)
packages/core     ──► sharp                (1 dependency)
```

| Subpath                                | Contents                                                                |
| -------------------------------------- | ----------------------------------------------------------------------- |
| `@web3web4/privatic-core`              | engine, sources, vision, logger, health, devices, speech                |
| `@web3web4/privatic-core/modes`        | `MODES`, `MODE_ORDER`, `isAssistMode()` (the prompt/badge table)        |
| `@web3web4/privatic-core/types`        | types only (`Frame`, `FrameSource`, `AssistMode`, …), 0 runtime exports |
| `@web3web4/privatic-core/package.json` | for tooling that inspects the package                                   |
| `@web3web4/privatic-settings`          | the settings file: `openSettings`, `SETTING_KEYS`, the key table        |
| `@web3web4/privatic-settings/limits`   | shared bounds (e.g. `HISTORY_LIMIT_MAX`) a browser may import           |
| `@web3web4/privatic-remote`            | the ring: `createRemoteController`, the profiles, the map parser        |

Nothing else is importable: `package.json` `exports` lists only those, and
`sideEffects: false` lets bundlers drop what a host does not use.

## 3. Cross-platform

Capture and speech are selected per OS, and the web app adds a fourth platform:
the browser.

|        | macOS          | Windows                                     | Linux       | browser (web app)        |
| ------ | -------------- | ------------------------------------------- | ----------- | ------------------------ |
| Camera | `avfoundation` | `-f dshow`                                  | v4l2        | — (server captures)      |
| Speech | `say`          | SAPI `Add-Type -AssemblyName System.Speech` | `espeak-ng` | `window.speechSynthesis` |

Windows notes: list devices with `pnpm run devices` (names differ from indices)
and pass the exact name: `pnpm run start -- --device "Integrated Camera"`.
PowerShell speech is `System.Speech`, shipped with .NET — no driver or NuGet
package needed.

Mobile is a port, not a rewrite — implement `FrameSource` (camera API →
`Frame`) and `SpeechEngine` (`speak(text, priority, {interruptible})`) plus a
render loop; the engine, prompts, dedup, latency budget and failure ladder
come along unchanged. `apps/web` is the worked example of exactly that: a host
that replaced the terminal and `/usr/bin/say` with a browser and
`speechSynthesis`, without touching `packages/core`. Section 6 maps the rest.

### Model latency budget (measured on Apple M4 Pro)

| Model                                | ~Cold  | ~Warm | Quality                                            |
| ------------------------------------ | ------ | ----- | -------------------------------------------------- |
| `qwen3-vl:2b-instruct` **(default)** | ~2 s   | < 1 s | good; non-thinking, so the latency floor stays low |
| `qwen3-vl:8b`                        | ~3–4 s | ~3 s  | best local text rendering                          |
| `minicpm-v4.6:8b`                    | ~4 s   | ~2 s  | very good                                          |
| `qwen2.5vl:3b`                       | ~5 s   | ~4 s  | good; thinking traces need stripping               |
| `llama3.2-vision:11b`                | ~5–8 s | ~2 s  | strong but slow cold                               |

Warm = steady state at 1 frame/10 s. The default `qwen3-vl:2b-instruct` is the
right answer for an alertness aid: ~2 s cold on an M-class GPU, and it stays
under the 25 s deadline even on a cold first call. If your budget is tighter:
`ollama pull qwen3-vl:2b-instruct`.

## 4. How it works

```mermaid
flowchart LR
    subgraph core["@web3web4/privatic-core"]
      C[FrameSource<br/>webcam | file | demo] -->|newest frame| T[tick]
      P[prompt table] --> PB[prompt builder]
      T --> PB --> O[Ollama vision<br/>deadline + retries]
      O --> S[sanitise: strip chain-of-thought,<br/>timestamps, meta chatter]
      S --> D{dedup<br/>20 s window}
      D -->|new| EV[event bus<br/>caption | silent | error]
      D -->|repeat| SI[silent: no new info]
      T -.->|every Nth tick| H[hazard check<br/>priority=high]
      H -->|danger!| EV
      W[latest frame<br/>in-memory thumbnail]
    end
    EV --> CLI[cli: ANSI HUD + OS TTS<br/>interrupt on high priority]
    EV --> WEB[web: SSE -> React HUD<br/>+ speechSynthesis]
    W --> WEB
```

- **Decoupled capture** — every source honours `waitForFirstFrame(timeout)`
  (macOS can take ~2 s to deliver frames after the permission grant) and never
  blocks the engine. Each source also owns its child process and kills only
  what it started.
- **Host as subscriber** — the engine `EventEmitter`s `description`, `silent`,
  `error` and `vision-unsupported`. The CLI renders ANSI and calls OS speech;
  the web app forwards the same events as JSON over SSE. Neither imports the
  other.
- **Interruptible speech** — `priority: 'high'` (hazard) kills the current
  utterance, because danger outranks narration; `slow` reads text more
  deliberately.
- **Silence is visible** — when a mode says nothing, hosts still get a `silent`
  event with a reason (`no-result` / `empty`), so the user can tell "checked
  and clear" from "broken".
- **Duplicate suppression** — normalised-text key + a 20 s sliding window and a
  2.5 s minimum speech gap, since an unchanged scene should not repeat.
  Toggle with `--no-dedup`.
- **One log stream** — the core logs through `logger.ts`, whose level filter and
  sink the host injects (`setLogLevel`, `setLogSink`). The CLI pretty-prints to
  stderr; the web app forwards `warn`+ records into the HUD log box. Library
  code never writes to stdout directly, so hosts keep the terminal clean.

### Using the library directly

```ts
import {
  Engine,
  DemoSource,
  OllamaVision,
  setLogSink,
  type Description,
} from '@web3web4/privatic-core';

// Route the library's log stream wherever this host wants it.
setLogSink((rec) => console.error(`[${rec.level}] [${rec.ns}]`, ...rec.args));

const source = new DemoSource({ intervalSec: 2 });
const vision = new OllamaVision({
  baseUrl: 'http://127.0.0.1:11434',
  model: 'qwen3-vl:2b-instruct',
  timeoutMs: 25_000,
  temperature: 0.2,
  numPredict: 64,
  thinkingBudget: 0,
  keepAlive: '5m',
});
const engine = new Engine(source, vision, {
  mode: 'guide',
  analyzeIntervalSec: 5,
});

engine.on('description', (d: Description) =>
  console.log(`[${d.mode}] ${d.text}`),
);
engine.on('silent', (info) => console.log(`silent: ${info.reason}`));
engine.on('error', (err) => console.error(`vision: ${err.message}`));

await source.start();
await source.waitForFirstFrame(15_000);
engine.start();
// later: engine.stop(); await source.stop();
```

The CLI (`packages/cli/src/main.ts`) and the web session
(`apps/web/src/server/session.ts`) are the two reference composition roots:
source + vision + options in, events out. `EngineOptions` is plain data, so a
new host needs no config parser.

## 5. Scripts you'll actually use

Root (workspace):

| Command                                                                  | Effect                                                                   |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `pnpm dev`                                                               | watch mode for every package (turbo `--parallel`)                        |
| `pnpm build`                                                             | compile core, history, settings, CLI, then `next build`                  |
| `pnpm typecheck`                                                         | all packages, including tests                                            |
| `pnpm test`                                                              | vitest across every package and app that has tests                       |
| `pnpm lint` / `pnpm lint:fix`                                            | ESLint (flat config at the repo root) over the whole workspace           |
| `pnpm format` / `pnpm format:check`                                      | Prettier write / check                                                   |
| `pnpm lint:md`                                                           | markdownlint over every tracked Markdown file                            |
| `pnpm demo` / `pnpm start` / `pnpm once` / `pnpm check` / `pnpm devices` | the CLI, via `pnpm --filter privaticai …`                                |
| `pnpm web`                                                               | `next dev` for the web app                                               |
| `pnpm setup-agent`                                                       | `next dev` for the setup agent (`apps/setup-agent`)                      |
| `pnpm speech:setup`                                                      | install the [speech models this app runs](#speech-models-this-app-runs)  |
| `pnpm site`                                                              | `next dev` for the public landing page (`apps/site`)                     |
| `pnpm clean`                                                             | remove `dist/`, `.next/`, `.turbo/` (does **not** remove `node_modules`) |

Fast self-test of the pipeline without a camera or speakers — used constantly
during development:

```bash
node packages/cli/dist/main.js --demo --once --plain --mute     # exit 0 = a sentence was produced
node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute
```

Live run that will not make noise:

```bash
node packages/cli/dist/main.js --source webcam --duration 20 --plain --mute
```

## 6. Roadmap to mobile (from the POC's goal: "run on any platform")

| Target             | Camera → `FrameSource`                                                      | Speech → `SpeechEngine`                               | Notes                                                 |
| ------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------- |
| iOS                | `AVCaptureSession` still-image output                                       | `AVSpeechSynthesizer` + ducking (`AVAudioSession`)    | the `FrameSource` port is the whole camera story      |
| Android            | `CameraX` ImageAnalysis → JPEG                                              | `TextToSpeech` + `AUDIO_FOCUS_TRANSIENT`              | foreground service for continuous capture             |
| Browser / PWA      | `getUserMedia` on the client, or the server-side `webcam` source as shipped | **`speechSynthesis` — already shipped in `apps/web`** | the server holds the camera; captions stream over SSE |
| Raspberry Pi kiosk | `v4l2` (already supported)                                                  | `espeak-ng` (already supported)                       | run `pnpm start -- --plain` headless                  |

The web app is the second host and the pattern for a third: the camera→model
pipeline, prompts and failure ladder are portable by construction; per-platform
work is limited to the two small interfaces plus UI.

## 7. Troubleshooting

| Symptom                                                    | Cause & fix                                                                                                                                                                             |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Ollama is not running at http://127.0.0.1:11434`          | start Ollama (`ollama serve`), then `pnpm check`                                                                                                                                        |
| `Model "X" cannot read images`                             | pull the default: `ollama pull qwen3-vl:2b-instruct`                                                                                                                                    |
| `No frames arrived` (webcam)                               | wrong index → `pnpm devices`; macOS camera permission for your terminal app                                                                                                             |
| Speech silent                                              | `pnpm check` shows the TTS row; `--mute` may be set; speech fails silently **by design** — narration must never block vision                                                            |
| Model replies with a chain of thought                      | use a non-thinking model (`qwen3-vl:*-instruct`, `minicpm-v4.6`, `moondream`) — see `docs/DESIGN-DECISIONS.md` D4                                                                       |
| Every frame reads identical                                | expected for a static scene — that is what `nothing-to-report` means; `--no-dedup` disables the guard                                                                                   |
| `Unknown option "--"`                                      | you passed flags without `run` + `--`; use `pnpm run start -- --once`                                                                                                                   |
| Web page shows "waiting for the first frame" forever       | check the Environment panel (auto-runs a health check) or `curl localhost:3000/api/state`; run `pnpm check`                                                                             |
| Web captions appear but the browser is silent              | click **Voice on** — browsers block `speechSynthesis` until a user gesture                                                                                                              |
| It speaks the wrong language, or stays silent              | no voice installed for that language: `privatic --language list` (web: the select's note), then `docs/SPEECH-LANGUAGES.md`                                                              |
| Arabic comes out with few or no vowel marks                | `pnpm check` shows the voweller; install it with `pnpm --filter @web3web4/privatic-core add ichkil`, or use `--tashkeel-selection llm:llm`                                              |
| An Arabic sentence loses a phrase                          | the model mixed two scripts in one sentence and the engine repaired it — `docs/SPEECH-LANGUAGES.md` §8                                                                                  |
| Camera still held after `Ctrl-C` on `pnpm web`             | the server releases it via SIGTERM; check with `ps -eo pid,command \| grep ffmpeg` and kill the PID                                                                                     |
| The next run hangs silently                                | an orphaned `ffmpeg` holds the camera: `ps -eo pid,etime,command \| grep ffmpeg` and kill the PID                                                                                       |
| A `pnpm web` page reloads itself nonstop                   | a Next 16.4.x dev-cache bug: keep `turbopackFileSystemCacheForDev: false` in `apps/web/next.config.ts`, or delete `apps/web/.next`                                                      |
| One page returns 500, the others 200                       | a stale compiled chunk naming a symbol `grep` cannot find: delete `apps/web/.next` and restart the server                                                                               |
| Buttons answer "This request did not come from this page." | the page was opened at a different address than it sends as `Origin`, or a tab survived a server restart — reload it; the server answers `127.0.0.1`, `localhost` and `::1` on one port |

## 8. Documentation map

| File                         | Answers                                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                  | entry point for AI agents: commands, rules, gotchas                                                                                                 |
| `docs/REQUIREMENTS.md`       | what was asked for, acceptance criteria, standing instructions                                                                                      |
| `docs/ARCHITECTURE.md`       | how it is built: data flow, packages, contracts, port to mobile                                                                                     |
| `docs/DESIGN-DECISIONS.md`   | why it is built this way (ADR-style, includes the traps)                                                                                            |
| `docs/VERIFICATION.md`       | what was tested, with real observed output, and how to re-run it                                                                                    |
| `docs/BRANDING.md`           | brand system in use: AI ⇄ Eye rule, owned domains, slogans, voice rules, vocabulary                                                                 |
| `apps/setup-agent/README.md` | run the setup agent, how one setup goes, its hardware and price rules, its limits                                                                   |
| `docs/SPEECH-LANGUAGES.md`   | install a voice for a language on each OS and browser, which languages each model answers in                                                        |
| `docs/archive/NAMING.md`     | archived naming research: how the current names were chosen                                                                                         |
| `task-plans/`                | task-plan artifacts (`todo/` → `doing/` → `review/` → `done/`) and `todo/notes.md`, which holds the ordered next work                               |
| `agents-instructions/`       | static agent guidance: tech stack, engineering patterns, architectural decisions, operational gotchas, deliberate divergences from the org standard |

## 9. License

Copyright © 2026 Web3Web4. All rights reserved — see `LICENSE`. For licensing, collaboration, or permissions, please contact Web3Web4.
