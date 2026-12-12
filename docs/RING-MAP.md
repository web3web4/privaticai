# Ring button map

PrivaticEye reads a Bluetooth ring as a small keyboard worn on a hand. The
Magicsee R1 answers one press with **two letters**, so a button is a pair of
letters, not one key. This page is that device in full: what each press does,
what the ring declares about itself, what no button can do, how long a press has
to be, and how to change the map.

The ring must be in **keyboard mode** (mode 1): it is the only mode this app is read with,
and it is the mode that makes the gear send letters. In mouse mode the ring is a pointer and
this app reads no pointer. Both hosts use the map in this page, so a press does the same
thing in the terminal and in the browser.

## Set the ring to keyboard mode

Hold **M** — the small button at the side of the gear — and, keeping it held, short press a
button of the top surface. `M` is a mode modifier, not a key: on its own it sends no
character, and it does nothing except together with one of those four buttons. The LED
flashes to say which mode the ring is now in:

| LED      | Mode         | What the ring sends                |
| -------- | ------------ | ---------------------------------- |
| 3 blinks | 1 — keyboard | Two letters per press              |
| 2 blinks | 2 — joystick | Stick directions and a stick press |

Mode 3 is the mouse. Three blinks is the mode this app wants, and the combination the vendor
names for it is **M** with the top-surface **D**. If the ring does not blink three times, hold
`M` and try the next top-surface button: `M` works with each of the four, and the blinks are
the only way to see the mode you landed in. The ring remembers its mode, so this is done once
per ring.

What the mode really changes is the **gear**, because the gear is the ring's stick. In
joystick mode its four directions are stick steps, and `r1-stick` is the map for them. In
keyboard mode the same four directions are four ordinary buttons that send letters, and then
the whole ring is a keyboard — the map in this page. Whether the other six buttons keep
sending letters in joystick mode was never measured: this app reads the ring in keyboard mode
only.

**A mode switch sends the app nothing on its own.** `M` is a modifier and sends no character,
so it cannot reach a host. What the second button of the switch sends during a switch was not
measured, and that button is the ring's **start / pause**: if a mode change ever looks like it
paused a running app, the key log names the letter that did it — `--remote-log press` in the
terminal, **Last keys** on **/ring**. A letter that belongs to no pair of the map does reach
the app and falls through to the host's own key for that letter: `m` is mute in both hosts, so
a keyboard `m` at the desk mutes a running app.

Nothing is installed for the ring and no driver is involved: it is a HID keyboard to
the operating system, so a press arrives as ordinary keystrokes in whichever window
has focus. macOS lists it as **Magicsee R1**, connected over Bluetooth Low Energy
(`Vendor ID: 0x004C`, `Product ID: 0x014C` in `system_profiler SPBluetoothDataType`),
which is how to tell it apart from any other ring the machine remembers. The same
list may still hold a device named **S22**: that one is a different kind of remote
whose buttons are not keys, and the record of what it can and cannot do is in
[archive/RING-S22.md](archive/RING-S22.md).

## The ten buttons

The buttons sit in three groups, and the group tells you which kind of button you have
found by touch: the **gear** is four directions, the **top surface** is four buttons two
by two, and the **front** has two buttons, one above the other. The two pages that offer
the modes — **/Live** and **/modes** — draw those three groups one under the other and put
each mode in the group and the place its own button has, so a name on the screen and a
button under a finger are the same object. A button of the pad shows its name; the two
letters are in its tooltip and in what a screen reader reads out.

Each keycap below is one button and shows its two letters: the left letter arrives when
the button goes down, the right one when it comes up, and the app answers once the two are
together. The small column at the left of a keycap is what the ring prints on that button —
a letter on the top surface, a picture on the two front buttons, and nothing on the gear.

```text
  GEAR — forward at the top, then left and right, back at the bottom

        ┌───────────────┐
        │   W        E  │
        └───────────────┘
               find
  ┌───────────────┐ ┌───────────────┐
  │   A        Q  │ │   D        C  │
  └───────────────┘ └───────────────┘
       person            social
        ┌───────────────┐
        │   X        Y  │
        └───────────────┘
              guide


  TOP SURFACE — four buttons, two by two

  ┌───────────────┐ ┌───────────────┐
  │ A U        F  │ │ B H        R  │
  └───────────────┘ └───────────────┘
        read              hazard
  ┌───────────────┐ ┌───────────────┐
  │ C Z        T  │ │ D J        N  │
  └───────────────┘ └───────────────┘
         ask          start / pause


  FRONT — two buttons, one above the other

  ┌───────────────┐
  │   O        G  │  the empty circle is the microphone: press it to speak a
  ├───────────────┤  sentence, press it again to send what you said. The return
  │   L        V  │  arrow is the sentence: pause or continue, and held it ends
  └───────────────┘  the sentence and says the last one again
```

The gear and the first three buttons of the top surface are the seven modes: one press
selects the mode, and the next analysis answers in it. `J` `N` and `L` `V` follow what the
app is doing, so what they mean depends on the moment, and so does `O` `G`: its meaning is
whether a sentence is being recorded.

**Those ten are everything this app can use.** The gear can also be pressed, and the side
`M` button can be held, and in keyboard mode neither sends a letter: neither appears in a
log, and neither can be bound.

The table below is the same ten buttons in words, in the order of the diagrams. Each row
is one press of one button: the ring sends that row's two letters and the app answers once,
whichever letter arrives first. Hold the press for about half a second to get the **held**
action instead of the short one. The bold words are the labels the app shows on **/modes**
and **/Live**; the diagrams use the shorter mode names, which are also what `--mode` takes.

| Press   | On the ring         | Short press                                   | Held                                       |
| ------- | ------------------- | --------------------------------------------- | ------------------------------------------ |
| `W` `E` | gear, forward       | **Find door** — where is the doorway          | —                                          |
| `A` `Q` | gear, left          | **Find person** — describe the person         | —                                          |
| `D` `C` | gear, right         | **Read people** — faces and expressions       | —                                          |
| `X` `Y` | gear, back          | **Describe scene** — a general sentence       | —                                          |
| `U` `F` | top surface, `A`    | **Read text** — the text in front             | —                                          |
| `H` `R` | top surface, `B`    | **Hazards** — what to watch out for           | —                                          |
| `Z` `T` | top surface, `C`    | **Answer a question** — the standing question | —                                          |
| `J` `N` | top surface, `D`    | Start the app, or pause it                    | —                                          |
| `L` `V` | front, return arrow | Pause the sentence, or start it again         | End the sentence, then repeat the last one |
| `O` `G` | front, empty circle | **Speak** — start recording, or send it       | —                                          |

`O` `G` opens the microphone on the page, where the two-language conversation lives
([README section 3](../README.md#a-conversation-in-two-languages)): the first press starts a recording, the
next one ends it and sends the sentence, and the answer comes back in the other
language. The button is the same in the terminal and is refused there with a reason,
because a recording needs a browser: the terminal prints why at startup, and a press
answers with the refusal rather than silence.

### Three buttons that follow what the app is doing

`L` `V` and `J` `N` do not name one action; their meaning depends on the moment.

| Right now            | `L` `V` short   | `L` `V` held | `J` `N` |
| -------------------- | --------------- | ------------ | ------- |
| A sentence is spoken | Pause it        | End it       | Pause   |
| A sentence is paused | Continue it     | End it       | Start   |
| Nothing is spoken    | Repeat the last | End it       | Start   |
| The app is stopped   | —               | —            | Start   |

Holding `L` `V` is the one button that interrupts speech: a sentence is never cut
off by itself. A pause keeps the sentence where it is. Pausing is available where
the speech can actually be stopped — the browser's own voice, and the terminal's
`say` or `espeak-ng`. macOS `speech` cannot be held, so there the press is refused
with a beep and the reason is logged.

`O` `G` follows a different thing — the recording, not the voice:

| Right now                        | `O` `G`                                      |
| -------------------------------- | -------------------------------------------- |
| Nothing is being recorded        | Open the microphone and listen               |
| A sentence is being recorded     | End it and send what was heard               |
| The conversation is switched off | Refused: the page says to switch it on first |

A recording left open is thrown away by `L` `V` held, which is the app's "be quiet"
press, and the microphone is never opened by a press of any other button.

## What the ring declares

The device describes itself to the operating system before any button is pressed. Read
from this Mac (`ioreg -r -c IOHIDDevice -a`, 2026-12-10, in keyboard mode), it registers
one Bluetooth Low Energy HID device with **two** reports:

| Report | What it is                                                                                                | Who acts on it              |
| ------ | --------------------------------------------------------------------------------------------------------- | --------------------------- |
| 2      | 7 consumer buttons: volume up, volume down, play/pause, mute, previous, next, AC Home — and one spare bit | the operating system        |
| 3      | a standard keyboard report: 8 modifier bits, a constant byte, 5 LED outputs, then a **6-keycode array**   | whichever window is focused |

Report 3 is why this app can use the ring at all, and it is the limit of what it can
use: a press arrives as ordinary HID keycodes, and the app sees only keycodes. Report 2
is why the ring's volume, mute and play buttons never appear in a log here. A ring is a
HID keyboard to the machine, so no driver and no permission is involved, and nothing can
be read about a press beyond the key it is.

The declared `PrimaryUsagePage` is 12 (Consumer) on this ring and on a ring that cannot
be driven at all, because it names only the first collection. Which buttons a ring can
reach this app with is answered by the second collection and by pressing the buttons —
never by the usage page alone. A ring that pairs as **S22** is the device with no keys to
press, and its record is in [archive/RING-S22.md](archive/RING-S22.md).

## What no button does

- **Volume.** The consumer report above carries the ring's volume up, volume down and
  mute buttons, and the operating system answers those itself: the volume changes and the
  press ends there — in a browser and in a terminal alike. Neither host can read them.
- **The camera.** A button cannot change the camera or the model. Those are chosen
  on **/setup**, and the ring has no button left to give them: the ten pairs use every
  button that sends a letter, and the two that do not — the gear's press and the side
  `M` — cannot be bound.
- **Media buttons.** The browser hands a media button (play/pause, stop) to one tab
  at a time — the one it treats as the media target — so a page that only plays
  short cues usually never receives them. This map uses no media codes.
- **Mute.** None of the ten buttons mutes the app. A held `L` `V` ends the sentence that
  is being spoken; the standing mute stays on the keyboard's `m`, in both hosts.

None of that closes a control off: every action also answers a keyboard key, and the keyboard
keeps what no button carries — `m` for mute, `tab` for the next mode, `space` to describe now,
and the camera and the model, which are chosen on **/setup** or with a flag. The terminal
prints its keys with `privatic --help`.

## One press is two letters

The ring's firmware sends one letter when a button goes down and its partner when it
comes up. The app folds the two back into one button:

- **One control, either order.** The letter that arrives first opens the button and the
  other one runs it, because a person aims a press at a button and not at a letter.
- The gap between the two letters is how long the button was held, which is why a held
  press works even in a terminal that cannot see a key release.
- A letter that arrives on its own, with its partner missing for four seconds, is
  reported as `pair-incomplete` and does nothing. Two presses in a row of the same
  letter are one press, not two.
- **Both letters of every pair belong to the ring.** A page shortcut or a terminal
  key that uses one of those letters stops answering the keyboard while a ring is
  on. In the terminal the keys the ring takes are named at startup, and `Ctrl+C`
  still ends a run — it arrives as a different key.

```text
 the letters the ring owns while it is switched on — 20 of the 26

 Q W E R T Y U I O P       ×  a ring letter: the page shortcut or the
 × × × × × × × · × ·           terminal key that uses it goes quiet
 A S D F G H J K L       ·  still the keyboard's: I  P  S  K  B  M
 × · × × × × × · ×
 Z X C V B N M
 × × × × · × ·
```

Five of the seven mode shortcuts are ring letters — `g` `r` `f` `h` `a` — and `p`
and `s` keep working. `tab`, `space` and `m` (mute) are never ring letters. `q` is
one, so a terminal run that is driven by a ring ends with `Ctrl+C`.

This is why the map has a second kind of line. `KeyE describe` binds what a button
does; `pair KeyW KeyE` says these two letters are one button. The pairing is a fact
about the device, so it cannot be typed as a binding.

## How long a press may take

Three windows decide what a press means. They are one object in the code —
`DEFAULT_TUNING` in `packages/remote/src/controller.ts` — not a setting, and both
hosts read the same numbers.

| Window  | What it decides                                                                                    |
| ------- | -------------------------------------------------------------------------------------------------- |
| 120 ms  | A letter that repeats inside this window is one press, not several, so a held button cannot stack. |
| 600 ms  | How far apart the two letters must be for the press to be **held** instead of short.               |
| 4000 ms | How long an open button waits for the letter that closes it, then it is dropped.                   |

The 4000 ms is also the longest hold this ring can time: the second letter arrives when
the finger comes up, so holding a button for two seconds is a two-second wait, and a
letter that never gets its partner is answered as
`half a press: its other half never came, so nothing was meant`.

**The 600 ms is the one number that depends on the device.** A held press is measured
between the ring's own two letters, so it works only if that second letter waits for the
finger. One run says whether it does — hold a button for about a second with the logger
on:

```sh
privatic --remote r1-keys --remote-log all --plain
```

The stamps on the two letters of one press are the measured hold. Two letters in the same
millisecond means this ring sends its pair as one stroke, and no held press can be
reached on it: the fix is a smaller `longPressMs`, not a slower finger. The stamps are
UTC, so they compare with each other and not with the wall clock.

## When a press does nothing

The logger is the diagnosis: `--remote-log press` in the terminal, **Last keys** on
**/ring**. Read the letter in the log against the diagrams above: they say which button on
the ring sends it, so a press that arrived as the neighbouring button was a finger in the
wrong place, not a wrong map. What each line rules out:

| The log says                                         | What it means                                                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| nothing at all                                       | The ring is asleep, in joystick or mouse mode, or another window has focus.                                 |
| nothing at all, on the gear's middle or the side `M` | Neither sends a letter in keyboard mode: there is nothing to log.                                           |
| `nothing bound to this key`                          | A map of your own that leaves that button empty. The shipped map binds all ten.                             |
| `half a press: its other half never came…`           | One letter of a button arrived on its own: the ring left keyboard mode mid-press, or a press meant nothing. |
| `an auto-repeat of a press already taken`            | Normal. The button was held and its letter repeated.                                                        |
| `X → <something>` but nothing you expected           | The action ran. What a press does depends on the moment — the tables above.                                 |
| a volume or mute press is missing entirely           | The operating system keeps those keys — see **What no button does**.                                        |
| the microphone press is refused                      | In the terminal, which has no microphone to open. On the page, the conversation is switched off.            |
| a keyboard `g` `r` `f` `h` `a` or `q` goes dead      | The ring owns that letter while it is on; only switching it off gives the letter back.                      |

A press that reaches one host and not the other is a focus question, not a map question:
keystrokes go to the focused window only. On the web that is why the ring is chosen per
browser rather than on the server.

## Change the map

On **/ring**, press **Name a button**, press the ring, and say what that button
should do. The page hears both letters of the press, binds the button, and keeps the
pairing. Nothing is saved until a binding is chosen; **Escape** cancels. The same
map is open as text under **Advanced**, and both write that one text.

A browser keeps this choice for the tab that made it, so two tabs can run two different
maps. The terminal is a separate process and chooses its map with `--remote`.

In the terminal:

```sh
privatic --remote r1-keys                      # the map in this page
privatic --remote r1-stick                     # the stick, if the ring is in mode 2
privatic --remote-log press                    # print every key that arrives
privatic --remote custom --remote-map ./ring.txt
```

A map file takes one button per line, plus the pairings:

```text
pair KeyW       KeyE
KeyE            mode find
KeyV            pause-or-resume
KeyV            stop-or-repeat hold
```

A `pair` line names one button and binds nothing. A mode name follows `mode`, and
`hold` goes last, on the line that is the held press. A line that cannot be understood is
reported with its number, and what happens next differs by host on purpose. The terminal
refuses the whole map and the run does not start: a map that quietly lost its hazard button
is worse than no map. The page keeps the buttons that do parse and lists the bad lines above
the map, because the wizard next to it names a button by pressing it and one typo should not
take away an emergency button that already works.

`r1-stick` is the only shipped map still marked **assumed**: its codes were written
down without that mode of the ring in hand. Read it with `--remote-log press` and fix
the lines that do not match.
