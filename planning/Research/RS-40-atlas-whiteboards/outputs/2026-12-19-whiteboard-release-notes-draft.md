---
type: "Research Output"
title: "Whiteboard launch release-notes draft"
description: "Draft release-note entries for the Whiteboard launch for the owner to read: what ships since the first whiteboard release, the scope as a whole, and what is deferred, with the open points for the owner."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-20T09:52:04Z"
status: "review"
---

# Whiteboard launch release-notes draft

This draft is for launch-acceptance row G15: the owner reads the release notes and checks that
they name the shipped scope and the deferred items. The real entry is written by `/release` (step
1a) into the in-app release notes and the release folder when the release is cut. This text is
the input for that step; it is not a release record.

The release of 2026-12-08 already announced the first part of whiteboards:

- editing with stickies, text, shapes, connectors and frames;
- placing Atlas assets and images;
- snapping, guides, typed sizes and tidying;
- the pen and Smart assist;
- MCP tools behind the Whiteboards group.

The entries below cover what came after.

## Draft entries (new since 2026-12-08)

- **new:** Arrange a whiteboard with layouts: grid, bento, card and card grid.
- **new:** Paste a list as separate notes, crop a picture, and add an image from a public link.
- **new:** Review a whiteboard: link to one place on the board, comment there, and see where the
  board is used. Recover earlier versions, compare two, and restore only the parts you choose.
- **new:** Give a whiteboard a walkthrough of steps, and play it in a story as a scene of its
  own.
- **new:** Show a whiteboard in a document, whole or one part of it: a step, a frame, some
  objects or an area. Choose to show the latest version or keep a pinned one.
- **new:** Export a frame, a selection or the whole board as a PNG, or chosen frames and steps
  as one PDF in order. Copy a frame or some objects to another board.
- **new:** Merge one whiteboard into another from its More menu.
- **new:** Present a story with a whiteboard scene: the audience window follows the presenter
  step by step, and shows the scene's fallback text when it cannot show the board.
- **improved:** On a phone, step through a whiteboard's walkthrough and explore the board;
  editing stays on desktop and tablet.

## Scope statement

Whiteboards at launch are for one author at a time. Every save checks that nobody else saved
first. Desktop and tablet get full editing. Phones read, explore and present.

## Deferred, named in the release

- Editing the same board with other people at the same time. This is planned across all Atlas
  assets, not for whiteboards alone.
- Larger touch targets in the shared top bar, the story reader and the document chrome on
  phones. The board's own controls already meet the size.
- An audience window without the board's zoom controls.
- The steps that need the owner or the live system, listed under pilot acceptance:
  - the tablet session with finger and pen, and the tablet thresholds it sets;
  - the rerun of the journey on the deployed release;
  - the paired first-use study;
  - this read of the notes.

## Points for the owner's read

1. **Merge.** The launch item says merge is outside the first release, but merge was built and
   retired on 2026-12-19. Does the release name merge as shipped (as drafted above), or hide it
   until a later release?
2. **Paired study.** If the study misses a target, does the release wait, or ship with the gap
   named here?
3. **Tablet.** If the tablet session has not happened by the release, does the release name
   tablet editing as unmeasured?

# Citations

- [Whiteboard launch acceptance item, row G15](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md).
- [Whiteboards delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).
- [Real-time collaboration across Atlas assets](/Roadmap/DG-530-real-time-asset-collaboration/item.md).
- [Phone hit areas in the shared chrome](/Roadmap/completed/DG-616-phone-hit-areas-of/item.md) and [the audience window's zoom controls](/Roadmap/completed/DG-620-the-audience-window-draws/item.md).
- [Whiteboard merge](/Roadmap/completed/DG-543-whiteboard-merge/item.md).
- [In-app release notes](../../../../src/settings/release-notes.ts).
