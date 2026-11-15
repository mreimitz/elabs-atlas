---
type: "Research Note"
title: "Visual document editor — owner decisions of 2026-10-17"
description: "The owner's request and decisions that define the visual document editor: the target experience, where the engine lives, how much is built now, the diagram tool set, the paged view, and what must not appear in the repository."
tags: ["research", "RS-12", "decisions"]
timestamp: "2026-10-17T12:45:00Z"
status: "final"
---

# Visual document editor — owner decisions (2026-10-17)

## The request

The editor for documents (and, with other tools, for diagrams) gets a proper toolbar like
a modern web rich-text editor: formatting, pictures and references, editing pictures in
place, page breaks and reorganising paragraphs. Two presentations: a floating toolbar over
the selection and a fixed toolbar. A column grid block, inserted like a table, that lays a
section out like a web grid. A dialog to search and pick references with preview and
hierarchy, replacing the flat list. A media editor that resizes, crops and modifies
pictures and also embedded diagrams (to show a sub-area of a diagram). Further brand-ui
components as blocks: a couple of charts, a grid or table, a hero section and some others.

## Decisions

- **D1 Engine home.** Build the editor in Atlas now; lift the generic parts into brand-ui
  later. (Options compared in the concept §3.1.)
- **D2 Scope now.** Build as far as possible in the session, slice by slice, each
  browser-verified in the hosted runtime; everything filed as RS research and DG items first.
- **D3 Diagram tools.** The shared toolbar shell ships now with a minimal diagram tool set;
  the full diagram set is its own later item.
- **D4 Paged view.** The viewer keeps the current continuous page and adds a paged view that
  shows the real pages with their breaks, with zoom in and out to see several pages at once.
- **D5 Repository hygiene.** The editor products that inspired the request are studied and
  borrowed from but not named or linked anywhere in the repository.

# Citations

- [Concept](../outputs/2026-10-17-visual-editor-concept.md), [RS-12](../topic.md).
