# The **S22** ring: a remote with no keys

> **Archived 2026-12-10.** This is the record of one device: the Bluetooth ring that
> pairs as **S22**, what its own HID descriptor says, and why PrivaticEye cannot drive
> it. It is a frozen record, not a supported configuration. The live rules about a worn
> ring are in [`docs/RING-MAP.md`](../RING-MAP.md) and
> [`docs/DESIGN-DECISIONS.md`](../DESIGN-DECISIONS.md) D39; the working ring described
> there is the **Magicsee R1**, a different device.

## What was reported

The Ring page names a key pressed on the keyboard — it prints the letter — but names
nothing pressed on the ring. One ring button moves the system volume: the operating
system shows the volume. The page sees neither that button nor any other.

The symptom is complete, and it is silence: the page asks "Press the button you want to
name. Press Escape to stop." and says it again every eight seconds for as long as the
person waits (`CAPTURE_TIMEOUT_MS` and `reask()`), with no reason given and no hint that
the reason is the device itself.

## What the device is

Read from the Mac it is paired with, 2026-12-10, with
`ioreg -r -c IOHIDDevice -a` and `system_profiler SPBluetoothDataType`:

```text
"Product"          = "S22"
"Transport"        = "Bluetooth Low Energy"
"PrimaryUsagePage" = 12          ← Consumer page
"PrimaryUsage"     = 1           ← Consumer Control
"DeviceAddress"    = "80-c5-e7-28-8c-32"
```

Its report descriptor is 340 bytes and holds four reports:

| Report  | Contents                                                                                                                                                                                                                                                                                               | Who acts on it                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| 3       | 24 one-bit **Consumer** buttons: Play `0xB9`, Play/Pause `0xCD`, Stop `0xB7`, Next `0xB5`, Previous `0xB6`, Eject `0xB8`, Mute `0xE2`, Volume up `0xE9`, Volume down `0xEA`, Power `0x30`, Menu `0x40`, plus 13 Consumer application and browser controls (`0x182`…`0x227`, `0x192`, `0x1B1`, `0x204`) | the operating system                        |
| 2, 5, 6 | a 16-bit Consumer **usage array** (usages 1…652): the same buttons in another encoding                                                                                                                                                                                                                 | the operating system                        |
| 1       | a touch surface: tip switch, in range, contact identifier, absolute X and Y over 0…1000 — the shape of a touch screen                                                                                                                                                                                  | macOS has no external touch screen to drive |
| 4       | a standard keyboard report: 8 modifier bits, 6 simultaneous keycodes, LED outputs                                                                                                                                                                                                                      | declared, and never used by its buttons     |

Every button path this device has is a Consumer-page control. A keyboard report is
present and no button is routed through it: no key was ever observed from this ring, on
any surface, while volume and media presses were observed. That is the fact that ends
the matter, and it is why the page has nothing to name.

## Why no application can hear it

**What the operating system does with a Consumer control:**

- **Volume up, volume down, mute** — the system's own. The volume appears and the press
  ends there. No application receives a key event: not a browser page, not a terminal's
  `stdin`.
- **Play/pause, next, previous, stop** — the system's media-key routing. In a browser
  these arrive as **Media Session actions**, never as key events. In a terminal they are
  not bytes on `stdin`.
- **Application and browser controls** (open, search, back, home) — macOS acts on them or
  drops them. A press can open something instead of telling the page anything.

**What a page can and cannot receive:**

- `keydown` never fires for volume or mute, in any browser. `navigator.mediaSession` has
  no volume action, so there is no second door.
- Play, pause and stop reach a page only while it registers a Media Session action
  handler, and only when the browser chooses that page: the UA selects **at most one**
  active media session, and its metadata is "the media your web app is playing". A tab
  that plays nothing is normally not chosen. This page registers `play`, `pause` and
  `stop` — necessary, and not sufficient, because it plays only short cues.
- Chrome and Edge can read a Consumer device's raw reports through **WebHID**, but only
  in a secure context, only after a user gesture and a permission, and not in Safari —
  which is the browser on an iPhone.

Sources: the device descriptor read from this machine; MDN _Media Session API_; W3C
_Media Session_ ("the user agent MUST select at most one of the MediaSession objects");
MDN _WebHID API_; MDN `KeyboardEvent` key values for the media keys.

## What the shipped `s22` profile claimed

The product shipped a profile named `s22` beside the R1 profiles. Three things in it
were wrong for this device:

1. It bound `Enter`, `Home`, `Escape`, `KeyV`, `ArrowUp`, `ArrowDown`, `ArrowLeft`,
   `ArrowRight` and `KeyC` (held). This device sends none of those codes.
2. Its three media codes can only arrive as Media Session actions, while its own summary
   called the device "media keys plus arrows" — there are no arrows in the descriptor.
3. `status: 'assumed'` was honest, but nothing anywhere said that a code could be one
   this device can physically never send, or that a press the operating system keeps
   cannot be named at all.

`s22` is out of the product. `RemoteProfileId` is `r1-keys | r1-stick | custom`, the
media and volume **codes** are still in `packages/remote/src/codes.ts` because a keyboard
can send them, and a browser that had saved `s22` (or the old `r1`) starts on **No
ring**. D39 carries the rule that came out of this: a key the system passes on is
nameable everywhere, a media-session code is nameable only where the browser routes that
button, and a volume code is nameable nowhere.

What is true now is narrower than the rule above. The `Volume*` and `Media*` tokens still
parse, because a real keyboard can send them, and a browser reports `mediaKeys: true`
whenever it has `navigator.mediaSession` — so a custom map in a browser accepts
`VolumeUp`, warns about nothing, and is never answered, because that press is the
operating system's. The rule that was written down and not built is the one that names a
code this surface can never receive, instead of binding it quietly.

The real defect a person met was silence, not the descriptor. The rules were correct and
the code worked; what was missing was the page admitting what it cannot hear. That is
still the part worth doing, and it needs no hardware: it is ordered work in
`task-plans/todo/backlog.md`.

## The R1 as the control case

The same command run against the ring that does work, 2026-12-10, is the correction that
matters for the next device:

```text
"Product"          = "Magicsee R1"
"Transport"        = "Bluetooth Low Energy"
"PrimaryUsagePage" = 12          ← the same Consumer page
"PrimaryUsage"     = 1           ← the same Consumer Control
"VendorID"         = 0x004C   "ProductID" = 0x014C   "ReportDescriptor" = 99 bytes
```

Its 99-byte descriptor has two reports:

| Report | Contents                                                                                                                                                                | Who acts on it         |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| 2      | 7 one-bit **Consumer** buttons: Volume up `0xE9`, Volume down `0xEA`, Play/Pause `0xCD`, Mute `0xE2`, Previous `0xB6`, Next `0xB5`, AC Home `0x0223`, and one spare bit | the operating system   |
| 3      | a standard **Keyboard** report: 8 modifier bits, a constant byte, 5 LED outputs, padding, then a **6-keycode array** (usage page 7, `0x00`…`0xFF`)                      | whatever has the focus |

So `PrimaryUsagePage = 12` says nothing on its own: it is the same on both rings,
because it is only the first collection in the descriptor. What differs is the second
collection. The R1 declares a keyboard report with a keycode array and its buttons are
routed through it, so a press arrives as up to six ordinary HID keycodes — which is what
makes twenty letters per ten buttons possible, and what makes `docs/RING-MAP.md`
possible at all. The R1's Consumer report is the same trap as the S22's: its volume,
mute and play buttons are answered by macOS and never reach the app, in any mode.

The honest procedure for an unknown ring is therefore: read the descriptor to see which
collections exist, then **press buttons and read what arrives** (`--remote-log all` in the
terminal, **Last keys** on **/ring**). The descriptor says what a device is able to send;
only a press says what its buttons do.

## What it would take to drive this device

Recorded as the options considered, none of them adopted.

1. **Make the page the browser's media target.** Set `mediaSession.metadata` and
   `playbackState`, register `nexttrack` and `previoustrack`, and possibly keep an
   inaudible looping audio element playing. This may take the media button away from the
   person's own music app while the page is open, and only the ring itself can say
   whether the button then arrives.
2. **Convert the consumer usages to ordinary keys outside the browser.** Karabiner-Elements
   or a small helper with Input Monitoring permission, mapping them to `F13`–`F24`, which
   the wizard names today with no change. This is a second thing to install and keep
   working, on every machine, and it does not exist on a phone.
3. **WebHID**, Chrome and Edge only, localhost or HTTPS only, with a permission prompt.
   It excludes Safari, so it excludes the iPhone.
4. **A vendor app or a mode switch**, if this device has one. The descriptor says the
   keyboard report exists; it does not say its buttons can be told to use it.
5. **Measure the touch surface.** Report 1 is a 0…1000 absolute surface. If a swipe on it
   arrives as a pointer or wheel event, it is a signal worth naming. Nothing in this tree
   reads pointer input, and it was never measured.

## What this record does not prove

- The macOS and browser behaviours above are platform facts, not measurements taken here:
  no volume or media key could be pressed in this environment. Everything attributed to
  the device is read from its descriptor, plus the one press that moved the volume.
- "No button on this ring is routed through the keyboard report" is an inference from
  observed behaviour plus the descriptor. The descriptor alone cannot prove it — it says
  the device is able to send keycodes, not that its buttons will.
- Which buttons send nothing at all, and what a swipe on the touch surface produces, were
  never confirmed on the page: that needs the person and the ring together.
- The S22 entry is still in this Mac's Bluetooth list as a paired device, now
  disconnected. Removing it from the list is a system setting, not an app setting.
