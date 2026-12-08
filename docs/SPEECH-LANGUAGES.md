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
caption shows what actually came back.

## 8. How the sentence is written

A voice pronounces what it is given. For Arabic that matters: `باب مفتوح علي
يسارك` and `بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ` are the same letters, but only the
second one carries the short vowels that decide how they are read. So the
Arabic answer asks the model for the full form — short vowels, the hamza on its
seat (`أ` `إ` `آ`), the rounded `ة` rather than `ه`, and `ى` rather than `ي` —
and those marks are **kept** all the way to the voice and into the record.

Two things are still cleaned out of the text, because they stand for no sound:
tatweel (`ـ`, the decorative join a model sometimes emits to stretch a word)
and a vowel mark that has no letter in front of it.

The vision model does not supply many marks on its own — measured on a still
scene, `qwen3-vl:2b-instruct` voweles 0–2% of the letters, and rewording the
question does not change that. A separate text model does: when the language is
Arabic, PrivaticEye looks at the finished sentence word by word and asks
`qwen3-vl:4b-instruct` to vowel **every word whose letters are not all marked
yet**. A half-voweled sentence is therefore completed, not skipped. It keeps
only the words that come back as the same word, and only when they carry more
marks than the word it replaced — so the pass can add marks but never lose one.
That lands around 50–70% of the letters voweled and adds about 1–2 s to the
sentence. `--no-tashkeel` / `PRIVATIC_TASHKEEL=off` turns it off,
`--tashkeel-model` / `PRIVATIC_TASHKEEL_MODEL` picks the model, and the hazard
mode never waits for it. A word the model rewrites instead of voweling is thrown
away, and so is a sentence it reorders — see D35.

The first Arabic sentence of a session waits longer than the rest, because
Ollama unloads a model once it has been idle and loading the voweller back costs
3.1–4.3 s against 1.2–3.4 s once it is resident. The pass allows 8 s for that,
which is what the cold load actually needs; a shorter budget does not report a
problem, it just speaks the sentence without marks.

Some letters take no short vowel, and marking them would be wrong, so those
words are left alone: the alef and the hamza carriers, a letter followed by an
alef (`بَابٌ` — the alef _is_ the long vowel), the `و` and `ي` that carry a long
sound at the end of a word, and the `ل` of `ال-` when the next letter is
doubled (`الشَّخْصُ`, where the lam merges into the shadda).

To see it in the web HUD: the host must be rebuilt and restarted after the
engine changes (`pnpm build`, then restart — a running server keeps the bundle
it started with), `qwen3-vl:4b-instruct` must be present
(`ollama pull qwen3-vl:4b-instruct`), and the language must be العربية, since
the pass only runs on Arabic. A caption that appears in a few hundred
milliseconds had every word marked already, or the answer failed the fidelity
check; a completed one takes about 1–2 s longer.

**Settings → Arabic pronunciation** shows what the server was started with:
whether the pass is on and which model does the vowelling, with a warning when
that model is not in Ollama. It is a start-up setting like the model address,
so the page reports it instead of offering a switch the server cannot honour.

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

A small local model vowels part of each sentence, not all of it, and a mark it
supplies can still be wrong. The gap is worst with the shadda, the doubling
mark: `قَدِْمَة` and `قِدِّمَة` are both written, and `qwen3-vl:4b-instruct`
chooses between them freely even when asked again. The lever is a better
vowelling model (`--tashkeel-model` / `PRIVATIC_TASHKEEL_MODEL`), and "better"
means trained for Arabic: the larger general models on this machine
(`qwen3-vl:4b`, `deepseek-r1:8b`, `gpt-oss:20b`) answered the pass request with
nothing at all, so a size upgrade alone is not the route. The checkers, not the
model, decide how far a sentence is taken. If your voice
reads the marks badly, that is a reason to change the voice (sections 3–6), not
the spelling.

## 9. When nothing matches

What you see depends on which half failed.

| Message                                                                             | Meaning                                                                                                     |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `no installed voice speaks Arabic — speaking English with the system default voice` | the language is supported but no local voice speaks it: install one (sections 3–5) or pick another language |
| `No installed voice speaks Turkish — captions only` (web)                           | the browser has no matching voice; captions still show                                                      |
| `The selected model cannot answer in Arabic.` (web)                                 | a model limit: change the model with `OLLAMA_MODEL`, or change the language                                 |
| `no voice installed` in `--language list`                                           | nothing is installed for that language, or the OS cannot report voices (see Linux, section 5)               |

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
