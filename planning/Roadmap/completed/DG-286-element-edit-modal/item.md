---
type: "Roadmap Item"
title: "Edit diagram elements in a modal"
description: "In edit mode, right-click Edit opens one designed modal with tabs and a live preview for any node, zone, connection or the diagram itself, in every diagram kind; an element's identity and any number of links are chosen through the shared reference picker, with one icon per asset kind across Atlas."
tags: ["roadmap", "DG-286"]
timestamp: "2026-11-01T17:15:13Z"
status: "done"
---

# Edit diagram elements in a modal

## Goal

In edit mode, right-click Edit opens one designed modal with tabs and a live preview for any node, zone, connection or the diagram itself, in every diagram kind; an element's identity and any number of links are chosen through the shared reference picker, with one icon per asset kind across Atlas.

## Why it matters

Editing a diagram element today means typing YAML or a generated form with raw keys; the owner asked for a well-designed edit UI and a proper chooser for references, as the next priority.

## Milestones

Kinds are built in order; links work waits for DG-283 on main (concept §11, sequencing). M1 to M5, M6a (the links file format, the modal's links list and the picker's link mode) and M6b (one kind-icon registry, kind icons in lists, node badge, card links, story links, locked links) are delivered (2026-11-01). M7's unit tests, walk steps and design review screenshots are written (2026-11-01); the walk steps have not run yet, and the screenshots wait for review.

- [x] M1 Modal frame on architecture: right-click Edit and Delete, tabs, live preview, Save as one exact edit and one undo step, discard and conflict checks, stable ids, works in every lens, read-only component elements, Edit diagram
- [x] M2 Connection ends stay as drawn (owner 2026-11-01): the modal edits a connection's other fields only; From and To change by redrawing or in source. Self-loop and duplicate connections warn but stay allowed; a reply arrow is not a duplicate
- [x] M3 Other kinds, each with element lookup, property, endpoint and delete writes: sequence, process, tree, marketecture, data model
- [x] M4 Identity: picker identity mode, comparison step, pinning through the existing component-link path
- [x] M5 Add node here: chooser first, then modal, placed at the click or in the zone
- [x] M6 Links (after DG-283 on main): `links` in file format, validator, schema, completions, MCP; picker link mode; one kind-icon registry used everywhere; node badge; node card links; story opens present mode; locked links
- [x] M7 Proof: unit tests, hosted walk steps, design review screenshots light and dark (written; the walk run, `pnpm gate --full`, `pnpm gate --db` and the design review remain). 2026-11-01 (retirement): design review PASS by the supervisor; `elementEditModalWalk` passed 28/0 and `elementEditCraftWalk` 50/0; `gate --full` on 94d23ce3 and the full browser walk on 47633d0f were still running, so their results are not claimed (see DC-02 and DC-03 under DG-286)

## Owner decisions (2026-10-31)

Recorded in the [owner interview](../../../Research/RS-25-diagram-element-edit-modal/notes/2026-10-31-owner-interview.md); the [concept](../../../Research/RS-25-diagram-element-edit-modal/outputs/2026-10-31-element-edit-modal-concept.md) is binding for everything below and marks its own calls.

- A modal, not a side panel: form plus live preview of the element alone, fields in tabs. The docked inspector stays for now.
- Opened by right-click › Edit in edit mode; Delete in the menu and the modal footer.
- Nodes, zones, connections and the diagram itself, in every diagram kind. A connection's From and To are not edited in the modal for now (owner, 2026-11-01; see below).
- Nothing changes until Save; Cancel drops everything; one undo step per save. Internal name shown read-only. No multi-edit in this item.
- One identity (catalog entry, reusable component or diagram) plus any number of links (document, diagram, story, image, illustration, project, product later, web address), chosen through the existing reference picker. Changing the identity shows the differences and lets the person keep their own values.
- One icon per kind in the picker, the modal, a badge on the node, the reader's node card, the Catalog, the Explorer and the sidebar tree.
- A story link opens present mode; a link the reader may not open shows locked.
- A locked link shows a lock icon (owner, 2026-11-01: "use a lock icon"): its authored title, or "Atlas item" without one, and "Not available to you", the same for a missing and a forbidden target.
- A node inside an expanded component offers to open the component.
- Add node here… from right-click on empty canvas: the chooser first, then the modal.
- Priority: next, before the rest. One item with milestones.

M1 design review (2026-10-31, owner: "Looks right, continue"):

- The modal stays 1024 px wide.
- The diagram's preview shows its title block and legend only, never a small copy of the diagram. The legend sits 8 px under the title block (owner, 2026-11-01). At phone width the preview keeps its size and scrolls inside, so the legend's last row is always reachable (owner, 2026-11-01).
- A save conflict blocks Save until the person reloads the current text.
- Delete… is an outline button at the bottom left of the modal.
- "Not set" shows only for a field that has no default.
- In the visual lens, grouped boxes and merged connections offer no Edit….

Connection ends (2026-11-01, owner):

- No From or To pickers for now. The edit window edits a connection's other fields only; its ends keep changing by redrawing on the canvas or in source, as today.
- Reason, from the M2 probe: a flow's id is made from its ends (`from->to`, plus `#2`, `#3` for repeats), and story steps, focus links and comments point at that id. Changing `api -> db` to `api -> cache` in a diagram that already has `api -> cache` made the story step that named `api -> db` fail (`unknown-story-target`), and the untouched existing flow was renamed to `api->cache#2`, so anything pointing at it would silently move to the edited one.
- Self-loops and duplicate connections: warn, still allow. Each warning says what happens. `self-flow` says the flow connects an element to itself. `duplicate-flow` fires only for a second flow with the same from, to and direction, and names the `#n` id it is drawn with. A reply (`a -> b` beside `a <- b`) is not a duplicate (owner, 2026-11-01), so the two `# expect: none` dialect fixtures and the kind baseline stay unchanged. Both codes are shown by the editor's own check only, like the other kind codes: the hosted server and MCP do not return them yet, so MCP authors do not see these warnings yet (supervisor, 2026-11-01).
- Options rejected or deferred, for a later item: (1) on Save, rewrite the story targets and comment anchors that name the old id; (2) refuse an end change on a flow that a story step, focus link or comment names; (3) block, rather than warn about, duplicates and self-loops; (4) explicit, stable flow ids in the file format, so an id no longer follows the ends.

## Dependencies

- DG-283 (Atlas links open in Atlas tabs, active on its own branches): link opening, hover card and asset-type link icons. The links milestone (M6) starts after DG-283 reaches main and reuses its access lookup and asset-type icons as the one kind-icon registry.
- Builds on DG-14 (exact write-back), DG-160 and DG-202 (reference picker, Icons view), DG-206 (right-click menu registry), DG-186 (overlay layers).
- RS-24 proposes a docked Properties inspector; editing moves to this modal instead, reusing RS-24's field grouping and copy rules.

## Acceptance criteria

The concept's section 12 is the full list; each is a unit test or a hosted walk step unless noted.

- Right-click on a node, zone and connection in each diagram kind shows Edit… first and Delete… in edit mode, neither in view mode.
- Save writes one edit: only the changed keys' text differs, one undo restores the original bytes, comments and key order survive; Cancel and Escape ask before discarding; a save after an outside change reports the conflict and does not overwrite.
- A connection's ends are shown, not edited; the modal's Save never changes a flow's `from` or `to` (owner, 2026-11-01).
- A flow whose ends are the same element, and a second flow between the same two elements, each give a warning that says what happens; Save still works.
- `links` is accepted by validator, schema, completions, `spec_guide` and the MCP `compose_*` tools; existing `docs` and `href` show as links and stay untouched unless removed; a file without `links` is byte-identical after opening and closing the modal; the compatibility corpus keeps its meaning.
- Identity change with typed values shows the comparison; ticked values survive, unticked ones fall back to the reference.
- The node badge and reader's card show links with the registry's icons; a story link opens present mode; a locked link looks the same for missing and forbidden targets (server test).
- Add node here… on the sheet and inside a zone places the node at the click or in the zone; Cancel adds nothing.
- The same kind shows the same icon everywhere listed above; a unit test fails if a second icon map appears.
- Keyboard and screen reader: Shift+F10 menu, focus trap, arrow-key tabs; phone width shows the modal full screen.
- Design review with screenshots of each tab, the comparison, both picker modes, the badge and the card, light and dark, before landing.
- `pnpm gate --full`, the new walk steps, and `pnpm gate --db` for the locked-link lookup.

## Linked research

- [RS-25](/Research/RS-25-diagram-element-edit-modal/topic.md)
