---
type: "Roadmap Item"
title: "Image assets in document exports"
description: "A document that uses an Image asset exports that picture: as a file beside the Markdown with its link rewritten, drawn in the PDF, and as the restricted note when the person exporting may not read it."
tags: ["roadmap", "DG-155", "v2", "V2", "documents"]
timestamp: "2026-10-31T15:58:39Z"
status: "done"
deferred_by: "V2 parallel authoring track; follow-up of DG-141 step 11 and DG-145, recorded by the orchestrator at DG-145's retirement on 2026-10-17"
depends_on: ["DG-145", "DG-141"]
milestone: "V2"
release: "v2"
---

# Image assets in document exports

## Goal

A document that uses an Image asset exports that picture: as a file beside the Markdown with its link rewritten, drawn in the PDF, and as the restricted note when the person exporting may not read it.

## Why it matters

DG-141 left its step 11 to a follow-up because DG-145 was not yet on main. DG-145's export record now lists each Image asset as an image part, but the Markdown zip and the PDF still do not write the picture, and no browser step exports a document that holds one.

## Milestones

- [x] Unit tests: an Image asset reference becomes a file and a rewritten link in the Markdown zip, and an unreadable one becomes the restricted note
- [x] The PDF draws a readable Image asset and prints the restricted note for an unreadable one
- [x] Hosted walk step 21o exports one document with an Image asset

## Decisions

- 2026-10-31 (coordinator, accepted): a withdrawn Image asset becomes the standard `> [Part not available.]` note in the Markdown zip, as other unavailable parts export, while the PDF draws the reading page's withdrawn box. A restricted or over-budget one, or one whose bytes cannot be loaded, is the same note.

## Known gaps

- A standalone `::image{src="ws/…"}` directive outside a gallery is not exported as a file: the Markdown zip keeps it as written (an `asset:` source behaves the same today). Gallery pictures and Markdown images are written as files. Recorded, not built in this item.

## Linked research

No linked research yet.
