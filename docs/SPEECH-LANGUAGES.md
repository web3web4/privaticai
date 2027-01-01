# Speech languages

One setting picks the language of the whole output: the model answers in that
language and the voice that reads it out speaks it. It is `--language` on the
CLI and the **Spoken language** select in the web app.

Only four languages ship: `en` English · `de` German · `ar` Arabic · `tr`
Turkish. A language is useful only when two separate things can handle it — the
**model** has to answer in it, and the **machine** has to speak it. This
document is about the second one, because that is the part you install.

## 1. What this machine can speak right now

```bash
privatic --language list      # one row per language, with the voice found for it
privatic --doctor             # the same answer, next to the other readiness checks
```

The web app needs no command: the **Spoken language** select only offers what
the browser can speak, and a language the browser cannot speak says so under the
select.

`privatic --language list` on a Mac with the four voices installed:

```text
Spoken languages:
  en  English           Albert        default here
  de  German · Deutsch  Anna
  ar  Arabic · العربية  Majed
  tr  Turkish · Türkçe  Yelda

Switch with --language <code> or PRIVATIC_LANGUAGE. Only the languages listed above can be spoken.
```

A row that reads `no voice installed` is installable — sections 3 to 6 below. A
row that reads `<model> may answer in English instead` is a model limit, not a
missing voice; [section 7](#7-which-models-answer-in-which-language) covers it.

With no `--language`, PrivaticEye speaks the language your computer is set to,
when a voice can speak it. Otherwise it speaks English.

## 2. How a voice is chosen

The language is a code (`de`). Each OS names its voices differently, so the code
is matched against the language tag the voice reports: `de_DE`, `de-DE`, `de`
and `de_DE#_!` all count as German. Only the first part of the tag is compared,
so `ar-001` (Modern Standard Arabic) matches `ar`.

The system default voice is used when nothing matches. Reading a German sentence
with an English voice sounds wrong, but it is better than saying nothing at all
— so PrivaticEye says what it did and tells you how to fix it
([section 9](#9-when-nothing-matches)).

`--voice <name>` still works and always wins over the language, which is how you
pick one specific voice out of several.

## 3. macOS

Voices live in Spoken Content. Open **System Settings → Accessibility → Spoken
Content → System Voice → Manage…**, tick the language you want and click
**Download**.

| Language | Voices to download                                      |
| -------- | ------------------------------------------------------- |
| German   | Anna, or any `de_DE` voice (Eddy, Flo, Rocko, Sandy, …) |
| Arabic   | Majed                                                   |
| Turkish  | Yelda                                                   |

The higher-quality "Enhanced" and "Personalized" voices appear in the same list
and any of them works; they are only larger. To check what is installed:

```bash
say -v '?' | grep -E 'de_|ar_|tr_'
```

That is the exact command PrivaticEye runs, so its output is the truth for both.

## 4. Windows

Windows ships speech with .NET (`System.Speech`), so PrivaticEye needs no extra
software — it needs a voice. Add one under **Settings → Time & Language →
Language & region → Add a language**, pick the language, then on that language's
page choose **⋯ → Language options → Add features → Speech**. Sign out and back
in so the voice is registered.

To list what the API can see — this is exactly what PrivaticEye sees:

```powershell
powershell -NoProfile -Command "(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name }"
```

Only desktop (SAPI 5) voices appear there. The voices the Narrator or "Voice
Access" download are a separate set and may not be listed, so verify with this
command rather than assuming.

## 5. Linux

`espeak-ng` is the one package that gives you all four languages at once. Its
voices are built in, so there is nothing else to install:

```bash
sudo apt install espeak-ng                    # or dnf / pacman / zypper install espeak-ng
espeak-ng --voices | grep -E ' German| Arabic| Turkish'
```

Each language has a default voice named after its code (`de`, `ar`, `tr`) plus
regional variants. `espeak-ng` voices are synthetic and clearly robotic; that is
the trade for zero setup. If you prefer the more natural voices of your
distribution's speech server, `spd-say` from `speech-dispatcher` works too — but
it cannot report its voice list, so PrivaticEye cannot verify a language and
`--language list` shows `no voice installed` on every row. Install `espeak-ng`
alongside it if you want to choose a language.

PrivaticEye uses the first of `espeak-ng`, `espeak`, `spd-say` that it finds on
`PATH`. `festival` is not used.

## 6. Browser (web app)

The web app speaks with `speechSynthesis`, which borrows the operating system's
voices — so the OS steps above apply to the browser as well, on the machine the
browser runs on. That can be a different machine from the server: a phone
connecting to a server on a desktop uses the phone's voices.

- **Safari** uses the voices already installed on macOS or iOS
  ([section 3](#3-macos)); iOS adds them under **Settings → Accessibility →
  Spoken Content → Voices**.
- **Chrome** and **Edge** ship their own voice set and download more on demand,
  including offline voices for the languages they support. If a language is
  missing, install it on the OS first and restart the browser.
- On Android, install or enable **Google TTS** and download the language pack
  inside its own app settings.

Installing a voice while a page is open does not refresh the list on its own.
Browsers fire a "voices changed" event and PrivaticEye re-reads the list when it
arrives, but reloading the page is the sure option.

### A conversation is read in two voices

A spoken exchange has two lines, in two languages, and they are read one after
the other — the second queued behind the first, so the change of language is
audible rather than a single run-on sentence.

- Each line is read in **its own** language, with the voice chosen for that
  language on `/models`, or the best match for it on this machine.
- The mute switch applies to both lines, and so does the browser's own rule that
  nothing may be spoken before the first interaction with the page.
- A turn that was refused — nothing heard, the wrong language back, an answer too
  long to be a translation — is not spoken at all. It is shown with its reason, so
  a failure never arrives as a confident sentence in someone else's language.
- Both people usually need a voice for their own language installed: the person
  who pressed hears their sentence read back, and the other person hears theirs.
  `speakTheirs` (off with `PRIVATIC_TALK_SPEAK_THEIRS=0`) decides whether the
  second line is read aloud in the browser at all.

### A room is read in the caption's own variety

A continuous session (`/conference`) shows several languages on one screen at the
same time, so the page's spoken language cannot decide the voice — the caption
does.

- A caption is read in the language of **its own variety**, with the voice chosen
  for that language, exactly as in a conversation. A standard-Arabic caption and an English
  caption on the same screen each get a voice that can pronounce them.
- Only the browser that **follows** that channel and asked for speech says it.
  Both choices live in that browser (`privatic.conference` in `localStorage`), so
  one listener turning speech on cannot make everyone else's phone talk, and two
  tabs on one machine can disagree. The server's `PRIVATIC_CONFERENCE_*` variables
  decide what the room hears and which channels exist; the server has no speech
  switch because it is not the machine that would speak.
- A caption is read only when it is the channel's own answer (`ok`). A
  `source-only` caption is the room's words shown because the answer was refused;
  reading it out with the channel's voice would speak words nobody translated as
  if somebody had, so it stays on the screen next to its reason.
- Nothing is spoken before the first interaction with the page, and the page's own
  mute switch stops a room mid-sentence.
- Because each channel needs a voice for its own language, a room with three
  channels needs three voices installed on each listener's machine. `speakableLanguages()`
  on `/voice` lists what this browser can actually pronounce.

## 7. Which models answer in which language

The voice is only half of it: a small local model may answer a German prompt in
English. PrivaticEye knows the combinations it recognises and shows an honest
`may answer in English instead` for the rest.

| Model family                                                      | Answers in                                  |
| ----------------------------------------------------------------- | ------------------------------------------- |
| `qwen3-vl:*-instruct` (the default)                               | all four                                    |
| `minicpm-v*`                                                      | all four                                    |
| `gemma*` (vision)                                                 | English, German, Arabic                     |
| `granite-vision*`                                                 | English, German                             |
| `paligemma*`, `llava*`, `bakllava*`, `llama*vision`, `moondream*` | English                                     |
| anything else                                                     | unknown — offered all four, marked untested |

An untested model is offered every language rather than being limited to
English: a model that turns out to handle Arabic is worth trying, and the
caption shows what actually came back. Only a family the table lists as
answering in one language greys the others out.

The language list and the model are separate choices. A model that cannot take
an image at all — the Ollama server says so, and the Setup page repeats it —
is still useful as the vowelling model of section 8, so it is listed there.

### The models of a conversation

A spoken exchange uses two models by default, and never the vision model. The
table above is about pictures; hearing and writing a sentence is a different
job, and on this machine the shipped vision model is measurably bad at it —
`Eczane nerede?` came back as `أينarmacy؟`.

| Setting (`/models`) | Environment                    | Job                                                               | Rule                                                                                            |
| ------------------- | ------------------------------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| speech model        | `PRIVATIC_TALK_SPEECH_MODEL`   | reads the microphone into words                                   | it must accept audio, or every press fails                                                      |
| text model          | `PRIVATIC_TALK_TEXT_MODEL`     | writes the sentence in the other language, and names the language | a model that answers in one language gives one-sided exchanges                                  |
| language model      | `PRIVATIC_TALK_LANGUAGE_MODEL` | works out which language a spoken sentence is in                  | empty by default, which means the text model does it; a name here is a third model to keep warm |

Both required models default to `gemma4:e4b`, which does both jobs on the four
languages this build speaks. `/diagnostics` checks the speech model against the
Ollama server's own list and names the models on that machine that can take
audio, because the route that hears a recording answers `400 … does not support
audio input` for one that cannot.

Naming the language is worth a model of its own only when the answering model is
weak at it, because every extra name is a model Ollama may have to load before
the person hears the first word. One turn is capped at three different names,
and the web host refuses a fourth with that reason written in the refusal.

An exchange is as wide as the two voices allow: each line is read in its own
language, so a pair needs a voice for both (sections 3–6).

### The models of a room

A continuous session uses the same two jobs — hear the audio, then write the
sentence — with choices of their own on `/models`, so a room can be tuned apart
from a conversation:

| Setting              | Environment                        | Default                      | Job                                           |
| -------------------- | ---------------------------------- | ---------------------------- | --------------------------------------------- |
| session speech model | `PRIVATIC_CONFERENCE_SPEECH_MODEL` | `PRIVATIC_TALK_SPEECH_MODEL` | hears the room                                |
| session text model   | `PRIVATIC_CONFERENCE_TEXT_MODEL`   | `PRIVATIC_TALK_TEXT_MODEL`   | rewrites a dialect, then answers each channel |

The same rules apply: the speech model must accept audio, and the text model must
answer in more than one language. A room runs the two jobs many times a minute
rather than once per press, which is the stronger reason not to spend the vision
model on them.

Every non-English prompt states the positive case first ("is a person visible?
then say where") and names the one-word silence answer only as the exception
("only if nobody is visible, reply with one word"). A small model that reads
the silence word first answers it on frames that do have content. The answer is
also treated as silence when a German, Arabic or Turkish prompt gets the English
`none` or `nothing` back.

## 8. How the sentence is written

A voice pronounces what it is given. For Arabic that matters: `باب مفتوح علي
يسارك` and `بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ` are the same letters, but only the
second one carries the short vowels that decide how they are read. So the
Arabic answer asks the model for the full form — short vowels, the shadda (`ّ`)
on every doubled letter, the hamza on its seat (`أ` `إ` `آ`), the rounded `ة`
rather than `ه`, and `ى` rather than `ي` —
and those marks are **kept** all the way to the voice and into the record.

Two things are still cleaned out of the text, because they stand for no sound:
tatweel (`ـ`, the decorative join a model sometimes emits to stretch a word)
and a vowel mark that has no letter in front of it.

The vision model does not supply many marks on its own — measured on a still
scene, `qwen3-vl:2b-instruct` voweles 0–2% of the letters, and rewording the
question does not change that. So when the language is Arabic, PrivaticEye looks
at the finished sentence word by word and adds the marks in a second step. A
half-voweled sentence is therefore completed, not skipped, and the hazard mode
never waits for the pass. `--no-tashkeel` / `PRIVATIC_TASHKEEL=off` turns it off.
The second sentence of a spoken exchange goes through the same pass with the same
settings, because it is the same voice reading both.

Choose one or more of `ichkil`, `catt`, `kuwain`, and `llm` on **/models**.
Choose a preferred engine from the selected engines. The CLI flag
`--tashkeel-selection ichkil,catt:catt` and environment variable
`PRIVATIC_TASHKEEL_SELECTION=ichkil,catt:catt` make the same choice.

**The local voweller (`ichkil`, the default)** is a 5.6 million parameter model
that runs on the CPU inside the app. It labels characters, not words: it has no
vocabulary, so it cannot reword, reorder or re-punctuate a sentence, and it
vowels a whole caption in 3–5 ms. It is not part of the install — the app keeps
one runtime dependency in core — so a machine opts in:

```sh
pnpm --filter @web3web4/privatic-core add ichkil
```

That pulls the ONNX Runtime it needs (~185 MB); the first Arabic sentence then
downloads a 22 MB model into `~/.cache/ichkil` and later starts are immediate.
Nothing is downloaded or loaded unless the local engine was chosen, and a
caption never waits for a load: this engine does not contribute until it is
ready. `--doctor` says whether the engine is present.

**The text model (`llm`)** asks a model through Ollama, `gemma4:e4b`
unless another is chosen on `/models` or named by
`--tashkeel-model` / `PRIVATIC_TASHKEEL_MODEL`. The measured error rates are on
`/models`. It keeps only the words
that come back as the same word, and only when they carry more marks than the
word it replaced — so the pass can add marks but never lose one. A word the
model rewrites instead of voweling is thrown away, and so is a sentence it
reorders — see D35.

**CATT** and **Kuwain** run in Python, one local process for each:

```sh
pnpm tashkeel:setup
```

The setup creates `~/.privatic/tashkeel-venv` (`PRIVATIC_TASHKEEL_VENV` names
another folder), installs the pinned Python requirements, and downloads both
models. Kuwain uses the public, ungated `Misraj/kuwain-1.5B` repository and needs
no Hugging Face token. Nothing is downloaded by a caption or by a status read.

A process starts when its engine is selected and Arabic is being written, and
stops when it is deselected. A caption never waits for it to load.

- **CATT** is the encoder-only ONNX variant, run on the CPU. It labels letters,
  so like Ichkil it cannot reword.
- **Kuwain** is a 1.5 B base model, so it can reword. Its marks are used only
  when its answer holds the caption's letters in the same order. It does that for
  short sentences and rarely for long ones, takes seconds, and holds several
  gigabytes of memory.

The selected engines run in parallel. For each letter, the mark set supported by
more than half of the usable answers wins. Without a strict majority, the
preferred engine's marks win. If it did not answer, the caption's original
marks stay. With no usable answers, the sentence stays as written. No
unselected engine is called. The timing details for each output show whether
each selected engine contributed or why it did not.

Every engine only adds marks to the caption's own letters, punctuation and
digits. How the engines compare is measured in `docs/VERIFICATION.md`,
section 15.

When the text model is the one answering, the first Arabic sentence of a session
waits longer than the rest, because Ollama unloads a model once it has been idle
and loading `gemma4:e4b` back costs about 3 s. The pass allows 8 s for the load
and the sentence together; a shorter budget does not report a problem, it just
speaks the sentence without marks.

Some letters take no short vowel, and marking them would be wrong, so those
words are left alone: the alef and the hamza carriers, a letter followed by an
alef (`بَابٌ` — the alef _is_ the long vowel), the `و` and `ي` that carry a long
sound at the end of a word, and the `ل` of `ال-` when the next letter is
doubled (`الشَّخْصُ`, where the lam merges into the shadda).

To see it in the web HUD: the host must be rebuilt and restarted after the
engine changes (`pnpm build`, then restart — a running server keeps the bundle
it started with), the language must be العربية, since the pass only runs on
Arabic, and the engine must be present (`--doctor` reports it; for the text
model that means `ollama pull gemma4:e4b`). A caption that appears in
a few hundred milliseconds had every word marked already, or the answer failed
the fidelity check; a completed one takes about 1 s longer when the text model
answers.

**Arabic tashkeel** on `/models` has separate engine and text-model choices.
It states plainly which engines are installed and keeps a stored but unavailable
engine readable. A change applies to the next Arabic sentence, with no restart.

The checkers that decide whether a sentence is worth speaking — the framing
openers ("I see", "The image shows", "أنا جالس") and the non-answers ("nothing",
"لا شيء") — ignore the marks and accept either spelling of those letters, so a
voweled refusal is still recognised as a refusal. A wrong short vowel is still
possible: the model is a small local one, and the voice is the final word on how
it sounds.

Hearing test, macOS voice `Majed`: the same sentence unvoweled, fully voweled,
and as the model wrote it. The voweled readings were clearly better, so the
prompt keeps asking for the full form. Compare them yourself:

```sh
say -v Majed "باب مفتوح علي يسارك"
say -v Majed "هُنَاكَ بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ"
```

A small model vowels most of each sentence, not all of it, and a mark it supplies
can still be wrong. The gap is worst with the shadda, the doubling mark: `قَدِْمَة`
and `قِدِّمَة` are both written, and a text model chooses between them freely even
when asked again. The local voweller is the reason that gap narrowed — it is a
model trained for exactly this job, and it never changes a letter — but it is not
installed by default. The text-model lever is `--tashkeel-model` /
`PRIVATIC_TASHKEEL_MODEL`, and "better" means trained for Arabic: the larger
general models on this machine (`qwen3-vl:4b`, `deepseek-r1:8b`, `gpt-oss:20b`)
answered the pass request with nothing at all, so a size upgrade alone is not the
route. The checkers, not the model, decide how far a sentence is taken. If your
voice reads the marks badly, that is a reason to change the voice (sections 3–6),
not the spelling.

### A sentence written in two scripts

A small vision model sometimes writes one word of an Arabic sentence in another
script:

```text
الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ، وَالْ沙发上 يَمِينُهُ
```

No Arabic voice reads those letters, so that sentence is never spoken as
written. Every answer is checked for letters outside the language's scripts
(`isScriptContaminated()` in `packages/core/src/vision/prompts.ts`), and a hit is
repaired before it reaches a voice. `read` is exempt: its content is the text on
the sign, in whatever script the sign uses. Latin inside an Arabic answer is
allowed, because a brand name or a `WIFI` label is what the scene says.

The repair is a ladder. It stops at the first step that leaves a true sentence:

1. **Ask again about the same frame.** A second answer is a fresh one and is
   usually clean; it costs about 0.3–0.5 s on a warm model, and only on an answer
   that was already rejected. `hazard` skips this step — it never waits for a
   second call.
2. **Drop the mixed clause.** Every clause that still holds a foreign letter is
   removed whole and the rest is spoken. `guide`, `person` and `social` allow
   this. `find`, `ask` and `hazard` do not: their answer is one statement that
   answers a question, and deleting part of it can leave a sentence that answers
   nothing.
3. **Say nothing.** When no clause survives, the frame reports silence, the same
   as a non-answer.

A clause goes whole, never cut short. `وَالْ يَمِينُهُ` — "and on its right" with
the object missing — tells a listener to reach for something that was never
named.

The rejected sentence stays visible, because a leak is only fixable while
someone can still read it. The web page shows a **Not spoken** card with the
answer as written and what was said instead; it is hidden from assistive
technology on purpose, so those letters reach the eye and no ear. The terminal
prints one summary line — `mixed-script answer (guide) — the mixed clause was
dropped` — and keeps both answers on the debug log (`LOG_LEVEL=debug`). When the
whole answer is rejected, the record's row for that frame is `empty` and holds
the text as written.

## 9. When nothing matches

What you see depends on which half failed.

| Message                                                                             | Meaning                                                                                                     |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `no installed voice speaks Arabic — speaking English with the system default voice` | the language is supported but no local voice speaks it: install one (sections 3–5) or pick another language |
| `No installed voice speaks Turkish — captions only` (web)                           | the browser has no matching voice; captions still show                                                      |
| `The selected model cannot answer in Arabic.` (web)                                 | a model limit: change the model with `OLLAMA_MODEL`, or change the language                                 |
| `Arabic is untested with this model — it may answer in English.` (web)              | the model family is not in the table above: the language stays selectable, try it and read the caption      |
| `no voice installed` in `--language list`                                           | nothing is installed for that language, or the OS cannot report voices (see Linux, section 5)               |
| `<model> is a text-only model: it cannot take an image` (web)                       | the model answers text but has no vision; it is a vowelling model, not the one that reads the camera        |
| `Both are the same language…` (web, `/talk`)                                        | the conversation pair is one language, so a sentence has nowhere to be answered into                        |
| `speech model <model> cannot take audio` (web, `/diagnostics`)                      | the model named for the microphone has no audio input; the line lists the ones on that server that do       |

Setting the language explicitly always takes effect for the caption, even when
no voice can speak it — a caption you can read beats a wrong-sounding sentence.

## 10. Where the setting lives

| Host | How to change it                                                    |
| ---- | ------------------------------------------------------------------- |
| CLI  | `--language de` · `PRIVATIC_LANGUAGE=de` · `--language list`        |
| Web  | the **Spoken language** select — applies at once, every tab sees it |

The web app keeps the language on the server, not in the browser: the model has
to answer in it, so every tab must agree. Voice, rate and pitch stay local,
because those are per-device preferences.

A conversation's pair of languages lives on the server for the same reason — a
turn has to be answered in the pair the server used, not the one a tab happens to
be showing — and is changed on **/talk**. Which language a given sentence was
spoken in is not a setting at all: the script decides it when the two are written
differently, and one short model call decides it otherwise.

A room is split the same way. Which variety the room speaks and which channels
exist live on the server, because the models have to answer them; which channel
this browser follows and whether it speaks stay local, because that is a
per-listener preference — and it is on **/conference**, not on `/voice`.
