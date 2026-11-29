---
type: "Roadmap Item"
title: "Document chooses the frame around a diagram embed"
description: "A diagram embed takes frame=none|plain|card (card is today's grey frame, the default); a document design can set the default frame for its diagram embeds; frame=none draws the picture edge to edge in the text column with no padding, fill or border, keeping caption, provenance, draft badge and expand control as overlays."
tags: ["roadmap", "DG-467"]
timestamp: "2026-11-29T10:05:00Z"
status: "active"
mcp: "in-item"
---

# Document chooses the frame around a diagram embed

## Goal

A diagram embed takes frame=none|plain|card (card is today's grey frame, the default); a document design can set the default frame for its diagram embeds; frame=none draws the picture edge to edge in the text column with no padding, fill or border, keeping caption, provenance, draft badge and expand control as overlays.

## Why it matters

Owner report 2026-11-29: every ::diagram embed is drawn in the document's muted figure frame around the diagram's own canvas panel, a framed panel inside a framed panel inside the page, and the author has no way to turn the outer frame off.

## Milestones

- [ ] Dialect and validation: ::diagram accepts frame none, plain and card in document-references.mjs; any other value stays not-in-enum; existing frame=card texts read unchanged
- [ ] Web view: frame=none draws no padding, fill or border; plain draws a hairline border and radius with no fill; card or no attribute draws today's frame; the draft badge and expand control stay visible over the picture in all three
- [ ] Pages view and PDF: none and plain draw like today's unframed paper figure; card keeps the white card of DG-167
- [ ] Document design: an optional figures.diagram-frame key (none|plain|card) in the document design schema sets the default for diagram embeds without a frame attribute; the embed's own frame wins
- [ ] MCP: the document guide and the skill's document reference list the three values and the design default; tool contract version bumped; pnpm mcp:reference --check passes
- [ ] Browser proof: a hosted walk step screenshots one embed in each frame value and checks the computed padding, background and border

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Notes

- `frame="card"` already exists (DG-167). In the Web view it draws the same figure frame as no attribute, so `card` stays today's default there; on paper it keeps the white card. `plain` is new: a hairline border and radius, no fill (assumption, 2026-11-29; the owner's report named the value without defining it).
- The one-frame rule for the diagram's own panel is [DG-468](../DG-468-frameless-diagram-canvas/item.md)'s; built on one branch with it.
