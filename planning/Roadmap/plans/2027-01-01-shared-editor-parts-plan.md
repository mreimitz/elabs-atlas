---
type: "Roadmap"
title: "Shared editor parts: delivery order and dependencies"
description: "Delivery order of DG-676 to DG-681: the ground (words, token, rule tests and the eleven parts every editor needs first), then the table editor, documents and the parts for pages of a site, then the canvases and the parts where people meet. Atlas Sites (DG-648) needs four of them. Nothing is shipped."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T17:40:00Z"
status: "planned"
---

# Shared editor parts

**Place in the order (owner decisions 2027-01-01):** Round 1, lane B. DG-676 first and alone; DG-679 and DG-681 before DG-678 and DG-680, because Atlas Sites and governed reuse wait for them. See the [implementation plan](2027-01-01-implementation-plan.md).

The owner decided on 31 December 2026 that all Atlas editors are built from one shared set of parts (D70), built first as its own work with the table editor as first user (D71), and asked on 1 January 2027 for the roadmap items, six, each written in full. Nothing here is shipped; every item is `planned`.

Research: [RS-52](/Research/RS-52-atlas-sites/topic.md), above all the [contract draft](/Research/RS-52-atlas-sites/outputs/2027-01-01-shared-editor-parts-contract-draft.md) with the rules, the fourteen words, the motion tokens and each of the 41 parts with its checks, the [mockups](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md) and the [decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md), D70 to D72, D77 and D79 to D88. Earlier proposals for the same set: [RS-46](/Research/RS-46-shared-editor-shell/topic.md), [RS-47](/Research/RS-47-ui-states-feedback-undo/topic.md), [RS-49](/Research/RS-49-navigation-shared-surfaces/topic.md).

## Delivery order

| Level | Item | Needs | What it delivers | Parts | MCP | Size |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md) The ground | none | The words and their test, 58 strings changed, one easing token, the tests of the rules, and the parts every editor needs first: bar, stamp, toast, selection, add point, Add menu, tools and commands, right-click, keys | 11 | n/a | L |
| 1 | [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md) The table editor | DG-676 | Field control, the record modal in place of the slide-over, tabs and header menus; the table on the ground's parts | 4 | n/a | M |
| 1 | [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md) Documents | DG-676 | Handle, landing line, bubble, the edit dialog in place of the Block panel, block states, drop; the document on the ground's parts | 8 | n/a | L |
| 1 | [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md) Parts for pages | DG-676 | Catalog, source line, budget, the record row, the publish check, the walk-through | 6 | n/a | M |
| 2 | [DG-680](/Roadmap/DG-680-shared-editor-parts-canvases/item.md) Canvases | DG-676, DG-677 | View switch, tool tray, size and snap, zoom, docked panel, strip and outline, crop; four canvas editors on the ground's parts | 8 | n/a | L |
| 2 | [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md) Where people meet | DG-676, DG-679 | Request card, asset picker, find, the comment mark; the publish check and the record row on folders, tables and history | 4 | n/a | M |

```text
DG-676 -+-> DG-677 -+-> DG-680
        |           |
        +-> DG-678 -+-> DG-648 (Atlas Sites)
        |           |
        +-> DG-679 -+-> DG-681
```

DG-676 can start now. The three items of level 1 are independent of each other; the canvases wait for the table editor's field control. A part is built in exactly one item; the contract's checker holds that all 41 are placed.

## Why this order

- **The ground first.** The bar, the stamp and the toast are used by every editor, so their change shows everywhere at once and is proven before any editor is moved.
- **The table editor before documents in the owner's order (D71).** Both need only the ground, so they can also run side by side.
- **Parts for pages as an item of its own.** Sites builds its page editor from the parts from the start; the six parts it needs beyond a document's are proven on shipped surfaces first, so Sites does not carry them.
- **People last.** The request card and the asset picker replace surfaces that work today; nothing waits for them.

## What Atlas Sites needs

[DG-648](/Roadmap/DG-648-atlas-sites/item.md) now depends on DG-676, DG-677, DG-678 and DG-679: a page's blocks are a document's blocks, its records are the table's records, and its catalog, budget, source line, record of changes and publish check come from DG-679.

## Where the decisions land

| Decision | Item |
| --- | --- |
| D70 one shared set, D71 built first with the table editor as first user | all six; DG-676, DG-677 |
| D77 the command menu holds every action | DG-676 |
| D79 one dialog for a block, docked panels on canvases | DG-678, DG-680 |
| D80 one record view, the modal | DG-677 |
| D81, D84, D85, D88 fourteen words; D87 MCP names stay, descriptions follow | DG-676 |
| D83 the stamp is filled | DG-676 |
| D86 what lands may overshoot once | DG-676 |
| D72 "published" everywhere | DG-676 (stamp), DG-679 (publish check) |

## Assumed, not asked

Made while writing the items, each a line to overturn:

- The parts are built in Atlas under `src/shell/`, on the component library's primitives, and not added to the library first.
- The publish check is proven on a document's publication before folders and tables take it.
- The source line also stands under a document's block that shows a table or a diagram, not only on pages.
- The diagram page gets no second toolbar from this track; its tool set stays [DG-164](/Roadmap/DG-164-diagram-tool-set-for/item.md).
- A description change in MCP is made with the words in DG-676; whether it needs a new contract version is decided there.

## Owner steps

- Look at the 27 strings marked "to confirm" when DG-676 lists them, or leave the call to the builder.

## Not in this track

- The page editor, the page language, records on a page and everything else of Sites: [DG-648](/Roadmap/DG-648-atlas-sites/item.md).
- Live editing of documents ([DG-660](/Roadmap/DG-660-live-documents/item.md)) and the people parts beyond the face ([plan](2026-12-31-people-parts-plan.md)). DG-678 touches the same editor and coordinates.
- A dark-theme pass of the mockups, touch sizes, and the parts drawn inside slides, the whiteboard and the chart editor.

## Size

Rough estimates, not commitments: three items of one to two weeks and three of two to three weeks. The path to the table editor is three to five weeks; after the ground, three items can run side by side.
