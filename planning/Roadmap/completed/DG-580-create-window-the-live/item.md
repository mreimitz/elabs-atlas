---
type: "Roadmap Item"
title: "Create window: the live sheet"
description: "A person picks a picture of what they want, sees the real result beside it and names it there, the same way for all five types."
tags: ["roadmap", "DG-580"]
timestamp: "2026-12-08T08:53:09Z"
status: "done"
mcp: "n/a: the window changes how a person chooses a start; every create it offers exists in MCP or is unchanged"
---

# Create window: the live sheet

## Goal

A person picks a picture of what they want, sees the real result beside it and names it there, the same way for all five types.

## Why it matters

The owner judged today's dialog terrible on 2026-12-07 and approved this design on 2026-12-08; the coming release waits for it.

## Milestones

- [x] At 1456×821 the window has the same size for all five types, and Name does not move between them.
- [x] For every built-in start, what Create saves is the text the sheet drew. Changing the design changes the preview of a document and of a story.
- [x] With the keyboard only: search a form, Enter, type a name, Enter; the asset opens.
- [x] Choosing, clicking and leaving Name empty never shows an error.
- [x] Each state in section 9 of the concept can be reached in a test and shows one reason.
- [x] All five types can be created at 390×667 without sideways page scrolling.
- [x] The five types are walked in the hosted browser check, in light and dark.

## Linked research

- [RS-43](/Research/RS-43-create-dialog-live-sheet/topic.md)
- [Concept](/Research/RS-43-create-dialog-live-sheet/outputs/2026-12-08-create-dialog-concept.md), approved by the owner on 2026-12-08; its sections bind this item.
- [Building plan](/Research/RS-43-create-dialog-live-sheet/outputs/2026-12-08-create-dialog-plan.md)

## Log

- 2026-12-08: The owner chose to build it at once, with one reviewer at the end.
- 2026-12-08: All five types draw an unsaved asset in `scripts/tests/create-preview-browser.mjs`. Diagrams (22 starts) took 4 to 197 ms, documents (6) 914 to 1,332 ms, stories (3) 34 to 45 ms, whiteboards (3) 1 to 3 ms, charts (38 forms) 0 to 3 ms before their marks grow in. Each picture was looked at and shows what Create makes.
- 2026-12-08: A document is laid out by the PDF export and its first page is shown whole. The layout's page styles reach that layout alone (`apart`), so a Pages view open behind the window does not change in any frame.
- 2026-12-08: The gallery offers 38 chart forms, not the 41 marked `buildable`: the chart sheet does not draw a donut or a key figure, and a filled map has no borders until DG-566.
- 2026-12-08: Several chart forms say little with the one shared example table (candlestick, pie, treemap, funnel, unit chart). Atlas creates them that way today. New starters are outside this item.
- 2026-12-08: The sentence "PDF prints Plain for now." (owner decision in DG-329, round 3) is gone from the window. It stopped being true: the PDF is printed in the document's published design, and the sheet shows that page.
- 2026-12-08: A chart made from sample numbers is headed by its name, as a chart on own data already was. The chart insert dialog shares the reader of pasted data and so says "The data has a header row but no rows of values." and refuses data above the size limit.
- 2026-12-08: Create pressed while the window still loads is kept and creates when loading ends, if nothing was changed and nothing else is missing. Without it the keyboard path failed for a quick typist.
- 2026-12-08: One independent reviewer read the branch before its browser checks: nothing critical, two important findings and one graded up, all fixed with a test that failed first. The release lead read the commits after that.
- 2026-12-08: 18 steps of the hosted browser check passed, on the branch's successive commits; `createDialogWalk` (five types, light and dark, 1456×821 and 390×667, keyboard only) and `createTemplateWalk` passed again on the final product code. `designPickerWalk` compares the picture before and after a design change, for a story and a document.
- 2026-12-08: Every state of the concept's section 9 has a unit test in `scripts/tests/create-window.test.mjs`, `create-sheet.test.mjs` or `create-draft-model.test.mjs`.
- 2026-12-08: Checked by hand: reduced motion, and a phone keyboard simulated in the browser (Name and Create stay above it). Not checked on a real phone.
