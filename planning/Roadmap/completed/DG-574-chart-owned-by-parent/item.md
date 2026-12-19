---
type: "Roadmap Item"
title: "Charts owned by a document, story or whiteboard"
description: "A chart can belong to one document, story or whiteboard instead of a folder: made from inside it, readable by whoever may read that parent at the revision it pins, kept out of the library, and carried along when the parent is moved, trashed, restored, copied, published or backed up. Move to library turns an owned chart into a folder chart and Make a local copy makes an owned copy of a library chart; neither changes the chart's text."
tags: ["roadmap", "DG-574"]
timestamp: "2026-12-19T13:50:17Z"
status: "done"
depends_on: ["DG-554"]
mcp: "in-item"
---

# Charts owned by a document, story or whiteboard

## Goal

A chart can belong to one document, story or whiteboard instead of a folder: made from inside it, readable by whoever may read that parent at the revision it pins, kept out of the library, and carried along when the parent is moved, trashed, restored, copied, published or backed up. Move to library turns an owned chart into a folder chart and Make a local copy makes an owned copy of a library chart; neither changes the chart's text.

## Why it matters

Most charts in a story or report exist only for that one piece. Today each one must live in a folder, which clutters the library and shows readers of the parent a placeholder when the chart itself is not published. RS-42 decided one chart format with two homes; this item builds the second home. It was split out of DG-554 on 2026-12-06 because it reaches every parent's lifecycle, policy and backup.

## Milestones

- [x] Storage and reading: an owned chart records its parent, always shares the parent's folder, visibility and trash state, and a reader of the parent's publication may read the chart revision that publication pins
- [x] Lifecycle: moving, trashing, restoring and purging a parent carries its charts; private copies, proposals and folder publications carry or remap them; backup and export keep the parent link; lists, home views, trash and MCP find leave owned charts out
- [x] Create from inside a document, story or whiteboard; Move to library and Make a local copy keep the chart text byte for byte; sharing, moving or proposing an owned chart alone is refused with a clear error
- [x] Interface: a new-chart entry in the reference picker of a document and a story; Move to library on the chart's page and in the menu of a chart placed in a document, and Make a local copy in that menu; with a browser walk step
- [x] MCP: chart create takes a parent, and the two moves are verbs, documented and in the skill reference, with the contract version bumped

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)

## Log

- 2026-12-06: Split out of DG-554 (product call, charts track). A builder's investigation found that a chart with a parent reaches every parent's lifecycle, the reading rules and backup, so it is its own item; DG-554 retires without it.
  - Design chosen: the chart stays one document of kind `chart` with a nullable parent link (`documents.parent_document_id`, a parent of kind doc, story or whiteboard, one level only). A deferred check keeps the chart's folder, visibility and trash state equal to its parent's, so folder moves and folder trash work unchanged.
  - Rejected: reusing document Blocks (DG-165). It is cheaper for Markdown documents only, but it would store one chart format in two places, has no stories or whiteboards, and gives an owned chart no history, comments or used-in. That breaks RS-42's one chart, two homes.
  - Open work found in code: readers of published versions only need a pin-based read rule (a reader of the parent's publication reads the chart revision it pins); folder publication, private copies and proposals must carry or remap owned charts; single-document move, trash, restore and purge cascade; backup, operator export and import keep the link; the document list, recent, home views, trash and MCP find leave owned charts out; sharing, moving or proposing an owned chart alone is refused.
  - Delivery order: (1) migration, policy and lifecycle cascades; (2) create, Move to library, Make a local copy, API and MCP; (3) interface and walk step. A whiteboard's new-chart entry and owned-chart list are the whiteboard track's UI (DG-537 hook).
- 2026-12-07: Started. Decisions by the repo lead and this track:
  - Readers get no pin-based read permission. An owned chart is published only together with its parent (the DG-315 path), so a reader of the parent's publications, an older one included, reads exactly the chart revisions published with them.
  - The chart's owner is also always its parent's. Who wrote its earlier revisions does not change.
  - Restore and import of charts, with the parent link, move to [DG-572](/Roadmap/completed/DG-572-backup-restore-covers-every/item.md): both tools refuse every chart, story and whiteboard today. This item keeps the link in the backup and the operator export, and proves that the backup holds what is needed to rebuild it.
  - Saving an owned chart in Public publishes its parent again in the same transaction. While someone else edits the parent the whole save is refused, so nobody's work is overwritten ('Refuse until editing ends', owner decision of 2026-10-25).
  - Product call (charts track): an owned chart is not put in the Trash by itself. It is moved to the library first, then to the Trash. The refusal says so in the app and over MCP and names the parent when the person may read it: "This chart belongs to <parent title>. Move it to the library first, then move it to the Trash." If people find the two steps annoying, deleting an unused owned chart directly becomes its own item.
  - Private copies: a copy does not duplicate the charts. It shows the original's published charts until its author makes a local copy of one. The first approved change puts that chart into the original as a new chart; the one it replaces stays with the original, with its history. Later approvals from the same copy change that new chart. When both sides changed it, the approved state becomes current and the other stays in its history. Another person's copy brings a new chart of its own.
  - Rejected: linking a local copy to the original's chart when it is made. The link can be written only once, and two local copies of one chart would then both claim it.
  - Open for the API and interface steps: a reviewer cannot open the changed charts of a private copy today. Whoever may read the proposal should read charts of the submitted document, at exactly the revisions the submitted revision pins. Also open: what a later approval does when the linked chart was moved to the library meanwhile.
  - Publishing into Public, alone or with a folder, carries the charts the text shows and no others. Each becomes a chart of the Public document, linked once, and later publications change that same chart. A chart that cannot be published leaves its document out of the folder publication, because a Public document must not show a placeholder. Open for the API step: Move to library of a chart that is already linked.
  - Backup and operator export name the parent of each owned chart. A database test rebuilds the links from the backup files alone.
  - Known limit of this release (repo lead): bringing a private copy up to date merges the text only. It does not point out a chart that was changed both in the copy and in the original; the state approved last becomes current and the other stays in the chart's history.
  - API: creating a chart in a parent and Make a local copy do not place the chart; the editor adds the normal reference afterwards. Move to library keeps the chart's id, text and history. A parent holds at most 200 charts of its own.
  - Settles the two points left open above: a chart published as the counterpart of a chart in another version of its document stays with its document, and Move to library says so. When the linked chart was moved to the library meanwhile, a later approval that changes it is refused and says what to do, so a library chart never changes through somebody's copy.
  - Interface: the reference picker of a document or story has New chart (it replaces no control; the milestone names it), and Insert / Chart now also makes a chart of the document. The menu of a placed chart in the visual editor offers Make a local copy for a library chart and Move to library for one of the document's own. The chart's own page offers Move to library in place of Move, Trash and Access. A local copy is made only where the chart is placed: one made from the chart's page would be placed nowhere, and nobody could find it.
  - Known limit of the interface: a chart on a story slide has no such menu. A story's author makes a new chart from the source editor's picker and moves one to the library from the chart's page; a local copy into a story goes through the API or MCP (`chart` verb `local-copy`). The whiteboard's picker does not show New chart.
- 2026-12-08: The interface milestone now says what was built. The whiteboard's picker has no New chart entry in this release (agreed with the whiteboard track), and Make a local copy sits where the chart is placed, not on the chart's page, for the reason given above. The API and MCP create and copy charts in all three parents.
