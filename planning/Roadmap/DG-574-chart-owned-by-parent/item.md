---
type: "Roadmap Item"
title: "Charts owned by a document, story or whiteboard"
description: "A chart can belong to one document, story or whiteboard instead of a folder: made from inside it, readable by whoever may read that parent at the revision it pins, kept out of the library, and carried along when the parent is moved, trashed, restored, copied, published or backed up. Move to library turns an owned chart into a folder chart and Make a local copy makes an owned copy of a library chart; neither changes the chart's text."
tags: ["roadmap", "DG-574"]
timestamp: "2026-12-07T09:16:39Z"
status: "planned"
depends_on: ["DG-554"]
mcp: "in-item"
---

# Charts owned by a document, story or whiteboard

## Goal

A chart can belong to one document, story or whiteboard instead of a folder: made from inside it, readable by whoever may read that parent at the revision it pins, kept out of the library, and carried along when the parent is moved, trashed, restored, copied, published or backed up. Move to library turns an owned chart into a folder chart and Make a local copy makes an owned copy of a library chart; neither changes the chart's text.

## Why it matters

Most charts in a story or report exist only for that one piece. Today each one must live in a folder, which clutters the library and shows readers of the parent a placeholder when the chart itself is not published. RS-42 decided one chart format with two homes; this item builds the second home. It was split out of DG-554 on 2026-12-06 because it reaches every parent's lifecycle, policy and backup.

## Milestones

- [ ] Storage and reading: an owned chart records its parent, always shares the parent's folder, visibility and trash state, and a reader of the parent's publication may read the chart revision that publication pins
- [ ] Lifecycle: moving, trashing, restoring and purging a parent carries its charts; private copies, proposals and folder publications carry or remap them; backup, export and import keep the parent link; lists, home views, trash and MCP find leave owned charts out
- [ ] Create from inside a document, story or whiteboard; Move to library and Make a local copy keep the chart text byte for byte; sharing, moving or proposing an owned chart alone is refused with a clear error
- [ ] Interface: a new-chart entry in the parent's reference picker and Move to library and Make a local copy in the chart's More menu, with a browser walk step
- [ ] MCP: chart create takes a parent, and the two moves are verbs, documented and in the skill reference, with the contract version bumped

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)

## Log

- 2026-12-06: Split out of DG-554 (product call, charts track). A builder's investigation found that a chart with a parent reaches every parent's lifecycle, the reading rules and backup, so it is its own item; DG-554 retires without it.
  - Design chosen: the chart stays one document of kind `chart` with a nullable parent link (`documents.parent_document_id`, a parent of kind doc, story or whiteboard, one level only). A deferred check keeps the chart's folder, visibility and trash state equal to its parent's, so folder moves and folder trash work unchanged.
  - Rejected: reusing document Blocks (DG-165). It is cheaper for Markdown documents only, but it would store one chart format in two places, has no stories or whiteboards, and gives an owned chart no history, comments or used-in. That breaks RS-42's one chart, two homes.
  - Open work found in code: readers of published versions only need a pin-based read rule (a reader of the parent's publication reads the chart revision it pins); folder publication, private copies and proposals must carry or remap owned charts; single-document move, trash, restore and purge cascade; backup, operator export and import keep the link; the document list, recent, home views, trash and MCP find leave owned charts out; sharing, moving or proposing an owned chart alone is refused.
  - Delivery order: (1) migration, policy and lifecycle cascades; (2) create, Move to library, Make a local copy, API and MCP; (3) interface and walk step. A whiteboard's new-chart entry and owned-chart list are the whiteboard track's UI (DG-537 hook).
