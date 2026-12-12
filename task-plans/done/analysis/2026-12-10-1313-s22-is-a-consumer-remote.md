---
created: 2026-12-10 13:13
created_by: Strata (unsloth-q8_0)
---

## Context

Reported from real hardware: the Ring page names a key pressed on the keyboard ("like
letters"), but names nothing from the ring. One ring button moves the system volume — the
operating system shows the volume — and the page sees neither that button nor any other.

The ring is paired with this machine, so the device was read instead of guessed. The answer
is in its own HID report descriptor, and it says the feature as written cannot work with
this device: **no button on this ring is a key**, so there is no key event for the page or
the terminal to read.

## Plan

- [x] Read the paired device from the operating system (`ioreg`) and decode its report
      descriptor: which collections, which usages, which report ids.
- [x] State what a browser can and cannot receive for each class of usage, and what a
      terminal can.
- [x] Compare that with `s22`, with the media-session claim on the Ring page, and with the
      words the wizard says while it waits.
- [x] Correct the live docs that promise more than a page can hear: README §4, D39, the
      dated pass in `docs/VERIFICATION.md`.
- [x] Record the fix work as ordered items, with the two decisions that are not ours to make
      alone (make the page a media target; a remap bridge).
- [ ] Needs the person and the ring in hand: confirm on the page which buttons send nothing
      at all, and whether a swipe on the touch surface arrives as a pointer or wheel event.

## Rationale

### The ring is a Consumer Control device, not a keyboard

From `ioreg -c IOHIDDevice` on this Mac, 2026-12-10:

```text
"Product"          = "S22"
"Transport"        = "Bluetooth Low Energy"
"PrimaryUsagePage" = 12          ← Consumer page
"PrimaryUsage"     = 1           ← Consumer Control
"DeviceAddress"    = "80-c5-e7-28-8c-32"
```

The device registers **one** HID interface, and its primary usage is Consumer Control. The
report descriptor (340 bytes, decoded) is:

| Report  | Contents                                                                                                                                                                                                                                                                                           | Who acts on it                                            |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 3       | 24 one-bit **Consumer** buttons: Play `0xB9`, Play/Pause `0xCD`, Stop `0xB7`, Next `0xB5`, Previous `0xB6`, Eject `0xB8`, Mute `0xE2`, Volume up `0xE9`, Volume down `0xEA`, Power `0x30`, Menu `0x40`, plus 13 Consumer application/browser controls (`0x182`…`0x227`, `0x192`, `0x1B1`, `0x204`) | the operating system                                      |
| 2, 5, 6 | a 16-bit Consumer **usage array** (usages 1…652): the same buttons in another encoding                                                                                                                                                                                                             | the operating system                                      |
| 1       | a touch surface: tip switch, in range, contact identifier, absolute X and Y over 0…1000 — the shape of a touch screen                                                                                                                                                                              | macOS has no external touch screen to drive               |
| 4       | a standard keyboard report: 8 modifier bits, 6 simultaneous keycodes, LED outputs                                                                                                                                                                                                                  | declared, but no button on this ring is routed through it |

So every button path this device has is a Consumer-page control. The keyboard report exists
in the descriptor and is not used by these buttons. That single fact explains the report:
a letter from the built-in keyboard arrives as a key event and is named; a ring button never
produces a key event, so the capture listener has nothing to take.

### What the operating system does with a Consumer control

- **Volume up, volume down, mute** — the system's own. The volume HUD appears and the press
  ends there. No application receives a key event for it: not a browser page, not a
  terminal's `stdin`. This is the button in the report.
- **Play/pause, next, previous, stop** — the system's media-key routing. In a browser these
  arrive as **Media Session actions**, never as key events. In a terminal they are not bytes
  on `stdin`.
- **Application and browser controls** (open, search, back, home) — macOS acts on them or
  drops them. A press can open something instead of telling the page anything.

### What a page can and cannot hear

- `keydown` never fires for volume or mute, in any browser. `navigator.mediaSession` has no
  volume action, so there is no other door either.
- Play, pause and stop reach a page only while it holds a Media Session action handler, and
  only when the browser chooses that page: the UA selects **at most one** active media
  session, and its metadata is "the media your web app is playing". A tab that plays nothing
  is normally not chosen.
- Our page registers `play`, `pause` and `stop`, which is necessary and not sufficient. It
  plays only short WebAudio cues, so on a normal desktop the media button belongs to
  whichever tab or app is actually playing media.
- Chrome and Edge can read a Consumer device's raw reports through **WebHID** — but only in a
  secure context (localhost or HTTPS), only after a user gesture and a permission, and not in
  Safari at all, which is the browser on an iPhone.

### What that makes `s22`

Three things in the shipped profile are wrong for this device:

1. It binds `Enter`, `Home`, `Escape`, `KeyV`, `ArrowUp`, `ArrowDown`, `ArrowLeft`,
   `ArrowRight` and `KeyC` (held). This device sends none of those.
2. Its three media codes can only arrive as Media Session actions. The profile's summary
   calls the device "media keys plus arrows" — there are no arrows in the descriptor.
3. `status: 'assumed'` is honest, but nothing in the UI says that a code may be one this
   device can physically never send, or that a press the operating system keeps cannot be
   named at all.

### Why the failure is silent, and why that is the real defect

A person who cannot see the screen gets no answer: press the button, hear nothing, press
again. After eight seconds the wizard repeats the same question — "Nothing has arrived yet.
Press the button you want to name" — with no reason and no way out. The rules are correct
and the code works; what is missing is the page admitting what it cannot hear and saying so
in words. That is the part worth fixing now, and it needs no hardware.

Sources: the device descriptor read from this machine; MDN _Media Session API_ ("the user
agent is responsible for calling the correct page's action handlers"); W3C _Media Session_
("the user agent MUST select at most one of the MediaSession objects"); MDN _WebHID API_
(experimental, Chrome and Edge); MDN `KeyboardEvent` key values for the media keys.

## Ordered fixes

Each is separately shippable. All of them are words or rules, except the two that need a
decision and the ring in hand.

1. **Break the silence with a reason.** While the wizard waits, the first timeout must say
   what the silence usually means: a button that changes the volume or plays music is kept
   by the computer, and only a key the computer passes on can be named here. The second
   timeout must offer the way out (Escape), as it does today.
2. **Know which codes can never arrive.** In `packages/remote`, say which codes no surface
   can receive (`VolumeUp`, `VolumeDown`, `VolumeMute`) and which need a media-session
   surface (`Media*`). `profileWarnings()` names them the way it already names a held press
   the surface cannot see, the wizard refuses to bind one, and says why. A map can still hold
   one, but not silently.
3. **Write `s22` for the measured device.** Play/pause, stop, next, previous — reachable only
   as a media-session action — no arrows, no letters, no volume. The profile's own doc comment
   repeats the same wrong claim ("a button remote that ships as media keys plus arrows"), so
   the map and the comment change together. Say in the summary what a page has to be for those
   to arrive.
4. **Decide about the media button.** To make play/pause/next/prev reach this page for real,
   the page must become the browser's media target: set `mediaSession.metadata` and
   `playbackState`, register `nexttrack` and `previoustrack`, and possibly keep an inaudible
   looping audio element playing. That takes the media button away from the person's music
   app while the page is open. It is worth trying only with the ring present, because only
   the ring can say whether the button then arrives.
5. **Decide about a device that sends no keys.** Either the ring is made to send its keyboard
   report (a vendor app or a mode switch, if it has one), or something on the computer
   converts its consumer usages into ordinary keys — Karabiner-Elements, or a small helper
   with Input Monitoring permission, mapping them to `F13`–`F24`, which the wizard names
   today with no change. A browser cannot do this for itself except Chrome or Edge over
   localhost or HTTPS through WebHID, and that path does not exist on iPhone.
6. **Measure the touch surface.** The page logs keys only. If a swipe on that 0…1000 surface
   arrives as a pointer or wheel event, it is a signal worth naming too; nothing in the tree
   knows about pointer input today.

## Outcome

The report has a root cause, read off the device: the ring paired as **S22** on this Mac is a
Bluetooth LE **Consumer Control** device (usage page 12). Every button sends a Consumer usage
— volume up, volume down, mute, play/pause, next, previous, stop, power, menu and a set of
application controls — and macOS keeps that class of press. Volume and mute never reach any
application, and a browser can receive play/pause/stop/next/previous only as Media Session
actions, at the one tab the browser picks as the media target. A terminal sees none of it on
`stdin`. So the page is not missing a key: the ring never sent one, and the keyboard report
in its descriptor is not used by its buttons.

The feature as shipped cannot drive this device, and the shipped `s22` map is wrong for it:
its letters, arrows, `Enter`, `Home` and `Escape` bindings can never fire, and its media
bindings depend on the page being the media target. The real defect a person meets is that
none of this is said out loud — the wizard repeats "nothing has arrived" forever with no
reason. The fixes are ordered above: the words first, then the rule that a code which can
never arrive must be named rather than silently bound, then the rewritten `s22`, then the
two decisions that need the ring in hand (make the page a media target; or convert the
consumer usages to ordinary keys outside the browser).

### What became of it

`s22` is out of the product: `RemoteProfileId` is `r1-keys | r1-stick | custom`, a browser
that had saved `s22` starts on **No ring**, and the media and volume codes stay in the
codec because a keyboard can send them.

The findings are filed as a frozen record at `docs/archive/RING-S22.md`: the descriptor,
what each usage class can reach, the options considered, and what this analysis does not
prove. That file also carries the **Magicsee R1** descriptor read the same day — 7 consumer
buttons plus a real keyboard report with a 6-keycode array — which is the comparison that
makes the rule testable on the next unknown ring, and it corrects one line of this
artifact: `PrimaryUsagePage = 12` is not evidence of anything, because the working ring
reports it too. D39 carries the reachability rule; `docs/RING-MAP.md` says which codes the
shipped ring's own buttons are.

Two items from the ordered fixes above are **not** implemented, and are ordered work rather
than findings: making the wizard say why nothing has arrived while it waits, and warning
when a bound code can never arrive on the surface in front of the person. Both are in
[../../todo/backlog.md](../../todo/backlog.md).

### Notes

- No code changed. The live docs that overpromised about the media button were corrected in
  this pass: README §4, D39 and the dated pass in `docs/VERIFICATION.md`. The earlier
  browser evidence named a media button by invoking the handler the page registers — that
  proves the page's routing, not that the operating system hands the button to this tab. The
  docs now say so.
- The claims about macOS and browser behaviour are platform facts, not measurements taken
  here: no volume or media key could be pressed in this environment. Everything attributed to
  the device is read from the descriptor.
- Whether this ring can be made to send keys is unknown from the descriptor alone; the
  descriptor says it is able to, not that its buttons can be told to.
