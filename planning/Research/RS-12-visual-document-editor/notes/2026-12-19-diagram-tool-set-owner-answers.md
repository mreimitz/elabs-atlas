---
type: "Research Note"
title: "Diagram tool set — owner answers of 2026-12-19 and inventory refresh"
description: "The owner's answers to the five questions of the 2026-11-23 diagram tool set proposal, which approve it for DG-164, and a refresh of that proposal's inventory against main after DG-454 moved every asset view onto one shared bar: what is already settled and what DG-164 still has to build."
tags: ["research", "RS-12", "decisions"]
timestamp: "2026-12-19T15:26:18Z"
status: "final"
---

# Diagram tool set — owner answers (2026-12-19) and inventory refresh

## Owner answers

Asked in a dialog on 2026-12-19, each with the proposal's recommendation first. The owner chose
the recommended answer every time, which approves the proposal as the DG-164 tool set.

| Proposal question | Answer |
|---|---|
| 6.1 The on-canvas editing decision of 2026-10-10 | It is the RS-25 decision of 2026-10-31: an element is edited from a right-click Edit dialog, a node is added from right-click on the empty canvas. Nothing else was meant. |
| 6.2 View and Layout menus | Fold them. Detail level, Flow animation and the view options go into one View menu; the layout controls into one Layout menu. |
| 6.3 No add button | No toolbar button for adding a node or a connection. In edit mode an empty canvas shows a short hint that right-click adds a node. |
| 6.4 Copy link twice | The document's link in More and an element's link on right-click stay as two entries. This was put to the owner as the stated assumption inside question 6.1's prompt, and the owner accepted it with that answer. |
| 6.5 Source as a view | Source becomes the third choice of the centre switch (Technical, Visual, Source); on a desktop it opens the canvas and the source side by side, on a phone source alone. |

The empty-canvas hint of 6.3 is new against the proposal, which named it only as an example. It is
text on the canvas, not a control, so it adds nothing to the bar.

## Inventory refresh against main

The proposal's inventory was read on main `ac79a950` (2026-11-23). Since then DG-454 (one asset bar
for document, diagram and story views) moved the diagram page onto the shared bar. Read from the
code on main `25440b30` (not from a running app; the walk measures the counts in DG-164's first
build slice):

Already settled by DG-454, so DG-164 does not repeat it:

- Edit, comments, Export, Re-layout and Source are bare icons with their name and key in the
  tooltip; no key chips.
- Done is the one accent in edit mode; the Template mark is a filled badge.
- The bar is drawn by the shared asset bar, with breadcrumb and state left, view switches in the
  middle and actions right.

Still open, and DG-164's to build:

- Lens and Detail level are two segmented groups side by side in the middle, with Flow animation
  beside them (proposal 4.1: one View menu).
- View options is a labelled gray plate and Use this template a labelled gray plate beside the
  badge (4.1: View menu and More).
- In edit mode Auto/Manual, Re-layout and Visual layout are three separate controls (4.2: one
  Layout menu; Visual layout preview disabled with a reason when it would change nothing).
- Source is a separate toggle beside the canvas (4.2 and answer 6.5: the third centre view).
- Present sits in the top bar and Present story in the story bar (4.3: one entry, the top bar's,
  starting from the current step).
- The problems state shows on the left badge and on Done in edit mode (4.2: on Done only).
- The fixed bar, the right-click menu and the narrow-width Diagram options fold each define their
  own entries (4.5: one registry, one icon, name and shortcut per action).

The proposal's acceptance criteria (section 5) stand, with the empty-canvas hint added to the edit
mode criteria.

# Citations

- [Diagram tool set proposal](../outputs/2026-11-23-diagram-tool-set-proposal.md)
- [DG-164 item](../../../Roadmap/DG-164-diagram-tool-set-for/item.md)
- [DG-454 item](../../../Roadmap/completed/DG-454-one-asset-bar-for/item.md)
- [RS-25 element edit modal concept](../../RS-25-diagram-element-edit-modal/outputs/2026-10-31-element-edit-modal-concept.md)
- [Owner decisions 2026-10-17](2026-10-17-owner-decisions.md)
