---
type: "Roadmap Item"
title: "References on every element and in published pages"
description: "Every element that can stand for something accepts both reference forms: ERD tables gain references and process lanes accept workspace diagrams; a catalog protocol placed as a node draws as a normal node; published pages keep and embed the workspace diagrams referenced by participants, tiles, regions and drill-in subprocesses so their cards and drill-in work offline."
tags: ["roadmap", "DG-115"]
timestamp: "2026-10-27T15:52:08Z"
status: "done"
---

# References on every element and in published pages

## Goal

Every element that can stand for something accepts both reference forms: ERD tables gain references and process lanes accept workspace diagrams; a catalog protocol placed as a node draws as a normal node; published pages keep and embed the workspace diagrams referenced by participants, tiles, regions and drill-in subprocesses so their cards and drill-in work offline.

## Why it matters

Owner decisions 2026-10-10: the reference rule has no exceptions (tables and lanes included), placement decides appearance (a protocol as a node is a node, not a note), and published pages behave like the editor. DG-114 delivers connections and cards first; this item removes the remaining holder and publishing gaps.

## Owner decisions (2026-10-10)

- New holders: ERD tables gain both reference forms, and process lanes accept workspace diagrams as well as catalog items.
- A catalog item tagged `protocol` placed as a node draws as a normal node with its icon and card, no longer as a note.
- Published pages behave like the editor: the workspace diagrams that participants, tiles, regions and drill-in subprocesses reference are kept and embedded, so their cards and drill-in work offline.
- Starts after DG-114, which supplies the shared card these elements use.

## Owner decisions (2026-10-27)

Answers to the five design questions raised when work started, each the recommended option.

1. ERD table with a `ws/` reference: the table shows the shared card (wide, with preview) and drills in read-only on Enter or double-click. Columns stay authored on the table; the referenced diagram supplies none.
2. ERD table with a `catalog/` reference: the card (icon, description, documentation, "View in catalog") and a title when none is written. `name` stays required and still derives the id. Tables draw exactly as today: the header keeps its table or view icon, and the catalog icon appears only in the card.
3. Process lanes: the lane's title strip becomes a hover and keyboard target showing the shared card for either reference form; a `ws/` lane drills in on Enter or double-click. The lane body stays click-through. One tab stop per lane that has a reference, a description or documentation.
4. A catalog entry of kind `protocol` placed as a node draws like a service box (catalog icon, ports, card with a "Protocol" eyebrow); its usable kinds stay architecture and sequence. Accepted consequence: such nodes, removed from published pages as private notes until now, appear when a diagram is republished.
5. Published pages keep the `ws/` references of participants, tiles, regions and drill-in subprocesses and embed offline copies, writing derived ids and tile labels explicitly so the published picture is otherwise unchanged; a drill-in subprocess keeps its reference without `expand`. Limits stay at 100 documents and 12 MB: a page over them fails to publish with today's message, and no reference is dropped silently.
6. A drill-in or expansion whose document is missing or unreadable, anywhere in the embedded set, refuses the publish with a clear message (asked after the first build, decided 2026-10-27). The refusal names each missing or unreadable document, the diagram that links to it, and tells the author to fix or remove the link and publish again. Visible change, recorded in the delivery: a diagram whose nested drill-in target was missing published before, without that link; it is now refused until the link is fixed or removed.

## Acceptance criteria

1. An ERD table with `ref: ws/<existing diagram>` or `ref: catalog/<existing entry>` compiles with no issue; a missing `ws/` file yields one `ref-missing` and an unreadable one `ref-invalid` at `entities[i].ref`; a missing catalog entry yields `ref-missing` with its nearby-name suggestion. A table without `title` takes the referenced title. The table's rendered markup (header icon, columns, size) is identical with and without the reference.
2. An ERD table with a reference, a description or documentation opens the shared card after a 500 ms hover and with `?`; Escape closes it and returns focus; a table with none opens nothing. A `ws/` table opens the diagram read-only on Enter and double-click.
3. A process lane with `ref: ws/<existing diagram>` compiles with no issue (no `bad-ref`); missing and unreadable files report as in criterion 1 at `lanes[i].ref`. A catalog lane behaves as today plus the card.
4. A lane's title strip with a reference (lanes have no description or documentation keys; a catalog entry supplies both) is focusable, opens the card on hover and `?`, and a `ws/` lane drills in on Enter and double-click; pointer events on the lane body still reach the steps and canvas beneath it; lanes with none add no tab stop.
5. A node whose catalog entry has `kind: protocol` compiles to the service node type, draws its catalog icon and ports, opens the card with the "Protocol" eyebrow, and is kept in published pages; a node with an authored `type: note` is still removed from published pages.
6. Publishing a diagram whose participants, tiles, regions, drill-in subprocesses, ERD tables and lanes name `ws/` diagrams succeeds; the published text keeps each reference renamed to its embedded copy, with ids and tile labels written so the published scene is unchanged; drill-in subprocesses carry no `expand`.
7. In the exported offline page, with the network disabled, each of those elements shows the diagram's card with its preview and opens the drill-in, and the page makes no external request.
8. A publish whose embedded documents exceed 100 or 12 MB fails with today's message; no reference is dropped.
9. A publish that reaches missing or unreadable documents fails once, naming every such document with its linking diagram ("this diagram" for the one being published) and ending "Fix or remove the link and publish again" ("each link" when there are several).
10. Schema, `docs/dialect-v1.md`, `docs/dialect-v2.md`, editor completion for `ref:` on ERD tables and lanes, and the authoring guidance are updated.
11. `pnpm gate --full` passes; every test that asserted the old behaviour is listed with its change; the hosted browser proof covers one published page with a drilled-in participant.

## Milestones

- [x] ERD tables accept catalog and workspace references
- [x] Process lanes accept workspace diagram references
- [x] Catalog protocol entries placed as nodes draw as normal nodes
- [x] Publisher keeps and embeds workspace references on participants, tiles, regions and drill-in subprocesses; cards and drill-in work in published pages

## Linked research

- [RS-08](/Research/RS-08-diagram-kinds-and-layout-families/topic.md)
