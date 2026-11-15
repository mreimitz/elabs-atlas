---
type: "Roadmap Item"
title: "Inline expansion of other kinds' diagrams"
description: "Any element that references a workspace diagram can expand and collapse it inline, whatever its kind: the element grows into a framed box that draws the referenced diagram read-only in its own layout, with working cards and chips inside, and connections attaching to the frame."
tags: ["roadmap", "DG-116"]
timestamp: "2026-11-11T08:56:59Z"
status: "planned"
mcp: "n/a: rendering of existing content"
---

# Inline expansion of other kinds' diagrams

## Goal

Any element that references a workspace diagram can expand and collapse it inline, whatever its kind: the element grows into a framed box that draws the referenced diagram read-only in its own layout, with working cards and chips inside, and connections attaching to the frame.

## Why it matters

Owner decision 2026-10-10: a component referenced as a node automatically gets expand and collapse. Today only same-kind references expand (architecture in architecture, process subprocesses); dialect v2 section 8.10 says another kind never expands inline, so this item changes a recorded contract.

## Owner decisions (2026-10-10)

- Any kind may expand inline inside any other kind, and every element that references a workspace diagram can host the expansion.
- Look: the element grows into a framed box that draws the referenced diagram read-only in its own layout, with working cards and chips inside.
- Starts after DG-114 and DG-115.

## Owner decisions (2026-10-27)

The eight open questions and the delivery order, answered through the supervising session; questions 1, 2, 5 and 6 by the owner (each the recommended option, the hosts seen in the preview), questions 3, 4, 7, 8 and 9 by the supervisor under existing rules.

1. Hosts. A sequence participant's header grows into the frame, its column widens to the frame's width and its lifeline continues from the frame's bottom; messages attach to the lifeline as before. A tree node's box becomes the frame and the tree spacing lays out around its size. An ERD table keeps its header and columns as drawn; the frame hangs below the last column inside the table's outline, and relations keep attaching to column rows. A marketecture tile or region becomes the frame and takes the space it needs in its row. A process subprocess naming another kind expands like a same-kind subprocess. A process lane does not host a frame: it stays a drill-in.
2. Size: the referenced diagram's natural layout size, capped at about 640 × 480 and zoomed to fit inside the frame; not resizable in this item.
3. Cycles and depth: cross-kind expansion follows the existing bounded rules. Depth 8, a loop made only of expansions is `ref-cycle`, the 1,000-element import budget counts across kinds, and `expand-limit` falls back to a drill-in. Drill-ins stay outside these rules.
4. Manual layout: a diagram with hand-placed positions keeps references collapsed and reports `expand-ignored`, as today.
5. Stories: a story shows the diagram's authored expansions, and the camera fits a frame like any element when a step targets its host. A per-step expand or collapse is not part of this item (recorded as a gap at delivery).
6. Export: image export shows what is on the canvas. A published page draws authored `expand: true` frames exactly as the canvas does and lets a reader expand or collapse the others without saving.
7. Connections attach to the frame only, never to an element inside another kind's frame; a dotted endpoint into a cross-kind frame is reported, not drawn.
8. Dialect v2 sections 8.10 and 9.11 are rewritten with this decision; `expand-kind` goes away for the hosts that now expand. Visible change, recorded in the delivery: a file whose `expand: true` names another kind, which warned and drilled in before, now draws a frame (no file in `workspace/` or `catalog/` writes one today).
9. Delivery: one item, one squash commit, landed when every host and the published page are done. How the frame draws (a nested read-only canvas) is an implementation choice.

## Acceptance criteria

1. `expand: true` with a `ws/` ref naming any kind compiles with no issue on an architecture node, a sequence participant, a tree node, an ERD table, a marketecture tile or region, and a process subprocess; none of them reports `expand-kind`. `expand` on a process lane is reported and the lane stays a drill-in. `expand` without a `ws/` ref reports as today.
2. An expanded host draws a framed box with the referenced diagram read-only in its own kind's layout, at its natural size capped at about 640 × 480 and zoomed to fit; nothing inside can be selected for editing, dragged or deleted, and cards and chips inside open on hover and `?`.
3. Each host keeps its own layout as decided: the participant's column widens and its lifeline starts below the frame with messages on the lifeline; the tree re-spaces around the frame; the ERD table's header, columns and relation anchors are unchanged with the frame below the last column inside the outline; a tile or region takes the frame's space in its row; a cross-kind subprocess expands like a same-kind one.
4. Same-kind expansion (architecture in architecture, process in process) draws exactly as before.
5. The bounded rules hold across kinds: a loop made only of expansions is `ref-cycle`, deeper than 8 levels is `ref-depth`, more than 1,000 imported elements stays collapsed with `expand-limit` and opens as a drill-in; a drill-in takes no part in these rules.
6. Under manual layout every reference stays collapsed and `expand: true` reports `expand-ignored`.
7. Connections to an expanded host attach to the frame; a dotted endpoint into a cross-kind frame is reported and not drawn.
8. Every host with a cross-kind `ws/` ref offers expand and collapse: in View it is temporary (no YAML change, no unsaved state), in Edit it writes or removes `expand:` and keeps the rest of the text.
9. A published page draws authored frames exactly as the canvas does, and a reader can expand or collapse the others without saving; the offline page makes no external request. Image export shows what the canvas shows.
10. A story shows authored expansions, and a step that targets an expanded host fits the frame in the camera.
11. Dialect v2 sections 8.10 and 9.11, the schema, editor completion for `expand` on the new hosts, and the authoring guidance are updated.
12. `pnpm gate --full` passes; every test that asserted the old behaviour is listed with its change; the hosted browser proof covers one cross-kind expanded frame in the editor and on a published page.

## Milestones

- [ ] Design: resolve the open questions and record the dialect contract change
- [ ] Embedded framed diagram for architecture nodes
- [ ] Embedded frames for every other element kind
- [ ] Published-page parity and real-browser acceptance

## Linked research

- [RS-08](/Research/RS-08-diagram-kinds-and-layout-families/topic.md)
