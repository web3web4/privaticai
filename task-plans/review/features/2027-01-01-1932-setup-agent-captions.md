---
created: 2027-01-01 19:32
created_by: 'claude-opus-5.6'
summary: 'The setup agent also sets up live captions for event and training organizations, with one model download and a measured check'
issue:
pr:
---

## Context

The championship entry now presents UAE organizations that run events or training
as the customer. Live captions come first and vision second. The user decided
this and approved the build on 2027-01-01. The agent sets up vision only, and
hands a captions request to a consultant. Stop time: 2 January, 6 PM Dubai time.

## Plan

- [x] Write new test messages, with unseen ones, before the prompt changes
- [x] The need has a third value, `live-captions`. The local model chooses between
      captions, vision, something else and not said. Code checks the quote
- [x] Each need has its own fixed steps. A step of the other need is refused
- [x] Two new steps: download `gemma4:e4b`, and check captions with a synthetic
      talk through the same `ContinuousSession` a room uses. Report word errors,
      translated parts and time. Fail when the result is not usable
- [x] Keep the rules: two approvals, command, size and source shown, nothing
      installed is changed, a full disk goes to a person
- [x] Tell the consultant: one computer for each room, and no audience phones
- [x] Domain, session and detection tests. Score the real model
- [x] Update Requirements section 6, the guide, Reference and Architecture
- [x] All gates, then one real run in a browser with a separate state folder. Stop
      every process that the run started
- [x] Self-check: tell the customer and the consultant which caption languages work
- [x] Self-check: warn the consultant when this computer has less memory than the model size
- [x] Self-check: report a partial caption as a caption, and name the time as processing time
- [x] Self-check: say that the presenter must choose the languages on the Conference page
- [x] Bring every document that describes the agent up to date, and record the run in docs/VERIFICATION.md

## Rationale

Captions are a page of the app that the agent already installs, so the build and
launcher step stays the same. One step checks and measures, because one synthetic
talk gives both results.

---

## Outcome

The agent sets up live captions or vision. The local model chooses between them
from the customer's words, and code checks the choice. Captions have their own
model, steps and consultant checks. Guide: `apps/setup-agent/README.md`.

### Measured on 2027-01-01 (Apple M1 Max, 64 GB)

Captions check, `gemma4:e4b`, 8 synthetic English sentences into Arabic:

| Run              | Words wrong | Parts translated | Median processing time | Model memory |
| ---------------- | ----------- | ---------------- | ---------------------- | ------------ |
| Command line     | 0 of 87     | 8 of 8           | 1.3 s                  | 9.0 GB       |
| Through the page | 0 of 87     | 8 of 8           | 0.9 s                  | 9.1 GB       |

Model reading, `qwen3-vl:2b-instruct`, invented messages, four facts each:

| Messages    | Facts right | Wrong values |
| ----------- | ----------- | ------------ |
| 19 tuning   | 75 of 76    | 0            |
| 20 held out | 74 of 80    | 1            |

- 8 of the 20 held-out messages are new. They were written before the prompt
  changed. Their first run got 31 of 32 facts right and every need right. One
  author wrote the messages and the prompt.
- The wrong value reads "a system that translates our meetings" as another need.
  The customer then goes to a consultant.
- The expected need of that old message changed from "something else" to captions.

### Test log

Simulated organizer and consultant, production build, browser.

| Case                                                                | Expected               | Actual                               |
| ------------------------------------------------------------------- | ---------------------- | ------------------------------------ |
| Forum with 150 guests, data stays local                             | Captions, budget asked | As expected                          |
| A step before the approval                                          | Refused                | Refused                              |
| A vision step in a captions setup                                   | Refused                | Refused (test suite)                 |
| Ollama and the model are already installed                          | Skipped                | Skipped                              |
| Build and launcher                                                  | Installed              | 6.2 s                                |
| Captions check                                                      | A caption and measures | 15.7 s, result above                 |
| Model missing                                                       | Fails with the reason  | Exit 1, "model not found"            |
| Speech sent to the built web app, default settings, no vision model | Captions               | 6 of 6 in English, Arabic and German |
| Execution log                                                       | No customer words      | None                                 |

The web app run sent two synthetic sentences through the route the browser uses.
Captions came 1.3 to 2.0 s after the pause, and 4.0 to 4.8 s for the first
sentence, which loads the model. The vision engine stayed paused.

### Self-check before review (2027-01-01, claude-sonnet-5.6, the author)

Fixed: plan items 10 to 13. The agent accepted any caption language, but the
product has English, German, Turkish and Arabic.

To decide in review:

- For a purchase, captions now get the MacBook Pro for any number of people,
  because it moves between rooms. The author chose this rule.
- The captions check covers an English talk and an Arabic caption only.
- The median time in the table is processing time. It leaves out the pause that
  ends a sentence.

### Found and fixed

- The model read "read the lesson in their own language" as a need for vision. A
  prompt example did not help. Code now asks again when a message is about a talk
  and has no word about sight.

### Not done

- A fresh download of the captions model: this Mac already had it.
- Real speech, a real room and a microphone.
- Captions on the phones of the audience. The web app answers only on its own
  computer.
