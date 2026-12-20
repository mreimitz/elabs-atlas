---
type: "Research Output"
title: "Whiteboard paired first-use study kit"
description: "Facilitator script, counterbalancing table, the two equivalent content sets, the prepared clipboard content and the participant-number result sheet for the six-person paired first-use study of Atlas Whiteboards."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-20T09:52:04Z"
status: "review"
---

# Whiteboard paired first-use study kit

This kit is for launch-acceptance row G14: six people do the same six tasks in Atlas Whiteboards
and in a mature general-purpose whiteboard editor they already use. The owner, or a facilitator
the owner names, runs the sessions. An agent prepared the kit and does not run sessions or stand
in for a participant.

With six people this study is a formative signal, not a statistical claim. The finding says so.

## Ground rules

- **No personal data.** Record only a participant number from 1 to 6. No names, no emails, no
  recordings of faces or voices. A screen recording of the board area alone is allowed if the
  participant agrees, and it stays off the repository.
- **The comparison editor.** It is named by its class only: "a mature general-purpose whiteboard
  editor". Its product name never appears in any tracked file, including the result sheet.
- **Same conditions.** Both editors run on the same desktop, mouse and keyboard, browser and
  network. Atlas runs on the integrated hosted build of the release.
- **Who qualifies.** People who have not used Atlas Whiteboards and who use a whiteboard editor
  at least once a week.

## Content sets X and Y

The two boards are in the repository:

- `tests/fixtures/whiteboards/study-x.yaml`: an online shop order.
- `tests/fixtures/whiteboards/study-y.yaml`: a library book loan.

They share every object id, type, position, size, colour and link; only the words differ. A unit
test pins that (`scripts/tests/whiteboard-fixtures.test.mjs`). Each board has five frames, one
per task area:

- **Task 1:** an empty area to build a flow in.
- **Task 2:** an empty area to paste into.
- **Task 3:** eight scattered stickies.
- **Task 4:** three steps whose first connector points at the wrong step.
- **Task 5:** a group of four objects.

**For Atlas:** before each participant, import a fresh copy of the set's YAML as a new board in
a test folder.

**For the comparison editor:** before the first session, build the same board once by hand from
the YAML: the same frames, the words in the same places, and the connector on the wrong target.
Duplicate that board for each participant. Check it against a screenshot of the Atlas board.

**Clipboard content for task 2:** prepare one text file per set with the ten lines below, one
note per line, and two PNG images per set. The images are 1200 × 800 pixels and under 500 KB
each. Record their file names and sizes on the result sheet. Use the same image pair for both
editors within a set.

| Set X notes | Set Y notes |
| --- | --- |
| Track parcel | Track loan |
| Split payment | Split fine |
| Save for later | Save for later reading |
| Express option | Express hold |
| Wrong size | Wrong edition |
| Late courier | Late van |
| Refund issued | Fine waived |
| Loyalty points | Reading points |
| Out of stock | Out on loan |
| Bundle offer | Series offer |

## The six tasks

Read each prompt aloud, word for word, then start the clock. Stop the clock at the success
state. Say nothing else while the clock runs. Any hint makes the task "assisted": write down the
hint and keep going.

| # | Prompt (set X / set Y words) | Success state |
| --- | --- | --- |
| 1 | "In the Task 1 area, make a flow of five connected steps: Order placed, Payment checked, Items packed, Parcel shipped, Order delivered." (Y: Request made, Member checked, Book found, Book issued, Book returned) | Five objects with those words, joined in that order by four connectors |
| 2 | "Paste the ten notes and the two images from the prepared files into the Task 2 area." | Ten separate notes and two images inside the Task 2 frame |
| 3 | "Select the eight notes in the Task 3 area and tidy them into neat rows." | All eight aligned in rows with even spacing, none outside the frame |
| 4 | "In the Task 4 area, one connector goes to the wrong step. Make it go from Checkout to Payment." (Y: from Request to Shelf check) | That connector now ends at the middle step; the other connector is unchanged |
| 5 | "Move the group in the Task 5 area somewhere else, then undo the move." | The group is back where it started, still grouped |
| 6 | "Close the board, open it again and check that your work is still there." | The reopened board shows tasks 1 to 5 as left |

For each task, write down:

- completed without help (yes or no);
- the time from the end of the prompt to the success state, in seconds;
- the failed attempts (an action undone or redone toward the goal);
- the wrong placements (something landing outside its frame or in the wrong place);
- in a few words, where the participant hesitated.

## Order (counterbalancing)

Participants 1 to 3 start with Atlas, and 4 to 6 with the comparison. Within each half, the
content set alternates, so neither editor always comes first and neither is tied to one set.

| Participant | First editor | Its set | Second editor | Its set |
| --- | --- | --- | --- | --- |
| 1 | Atlas | X | Comparison | Y |
| 2 | Atlas | Y | Comparison | X |
| 3 | Atlas | X | Comparison | Y |
| 4 | Comparison | X | Atlas | Y |
| 5 | Comparison | Y | Atlas | X |
| 6 | Comparison | X | Atlas | Y |

Each content set meets each editor three times.

## Session script

1. "Thank you for helping. We are testing the editor, not you. I will read six short tasks;
   please do each one as you normally would. I cannot help while the clock runs. You can stop
   at any time."
2. Ask: "How often do you use a whiteboard editor?" Write the answer as weekly, or more than
   weekly.
3. **First editor:**
   - Give one minute of free looking around on an empty board, untimed.
   - Run tasks 1 to 6.
4. A two-minute break.
5. **Second editor:** the same minute of free looking around, then tasks 1 to 6.
6. Ask: "Which parts were harder in either editor?" Write down the answer in their words,
   without names of people.

A session takes about 40 minutes.

## Pass

- Each task is completed without help by at least five of six participants in Atlas.
- The median total time over the six tasks in Atlas is at most 110% of the median total time in
  the comparison editor.
- A missed target is the owner's decision: block the release, or ship with the gap recorded.

## Result sheet

One row per participant and task. Copy this table into the finding once all six are done.

| P | Editor | Set | Task | Unassisted (y/n) | Seconds | Failed attempts | Wrong placements | Hesitated at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Atlas | X | 1 | | | | | |
| 1 | Atlas | X | 2 | | | | | |
| … | | | | | | | | |
| 6 | Atlas | Y | 6 | | | | | |

Summary lines for the finding:

- unassisted completions per task in Atlas (out of 6);
- the median total seconds for Atlas and for the comparison, and their ratio;
- the three most common places people hesitated;
- the facilitator's role (owner, or named facilitator by role), the date, and the release name;
- the image file names and sizes.

# Citations

- [Whiteboard launch acceptance item, "Paired first-use study" and row G14](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md).
- [Whiteboard editor launch acceptance](2026-12-05-whiteboard-editor-acceptance.md).
- [Study content set X](../../../../tests/fixtures/whiteboards/study-x.yaml) and [set Y](../../../../tests/fixtures/whiteboards/study-y.yaml).
- [The fixture test that pins both sets](../../../../scripts/tests/whiteboard-fixtures.test.mjs).
