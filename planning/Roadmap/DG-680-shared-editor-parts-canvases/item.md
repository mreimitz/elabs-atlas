---
type: "Roadmap Item"
title: "Shared editor parts on canvases"
description: "Slides, the whiteboard, the chart editor and the story studio select, act and report with the shared parts, and keep their docked panel and tool tray."
tags: ["roadmap", "DG-680"]
timestamp: "2027-01-01T00:34:21Z"
status: "planned"
milestone: "R1-B"
depends_on: ["DG-676", "DG-677"]
mcp: "n/a: display components and on-screen words; no hosted capability is added or changed"
---

# Shared editor parts on canvases

## Goal

Slides, the whiteboard, the chart editor and the story studio select, act and report with the shared parts, and keep their docked panel and tool tray.

## Why it matters

The owner decided that editors which draw on a canvas keep their docked panel, because the drawing must stay visible while a value changes (D79). Everything else on a canvas, selection, commands, state and feedback, should look and mean the same as in a document.

## Milestones

Each part's checks are the contract's; a part is done when they pass.

- [ ] **3.2 View switch** (keep; today `src/shell/asset-bar.tsx`, `src/chart/chart-view-switch.tsx`). The open view carries the tick and no filled pill. Document, chart and diagram use the same component. Keys: Left and Right move between views. Arrives: --t-base --ease-standard: the tick slides to the open view. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **4.5 Tool tray** (keep; today `src/whiteboard/`). The tool in hand carries the tick. A tool's letter is in its tooltip, not beside it. Keys: One letter picks each tool. Arrives: --t-base --ease-standard: the tick slides between tools. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **5.4 Size, snap and rulers** (keep; today `src/story-editor/snap-lines.tsx`, `src/story-editor/box-layer.tsx`, `src/spec/whiteboard-snap.d.mts`). Nothing eases while a thing is dragged. A snap says what met. Keys: Arrow keys nudge by one step. Arrives: at once. Leaves: --t-fast --ease-standard: a snap line leaves. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **5.5 Position and size** (keep; today `src/story-editor/geometry-fields.tsx`). Four fields: letter, number, unit. Keys: Arrow keys step by one, with Shift by ten. Arrives: none. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **5.6 Zoom** (keep; today `src/whiteboard/zoom-control.tsx`). Fit, minus, the number, plus, at the bottom right of every canvas. Mod+0 fits on every canvas, as on the whiteboard today. Keys: Mod+0 fits. Arrives: --t-slow --ease-standard: the view glides to fit. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **7.2 Docked panel** (keep; today `src/panes/panel-chrome.ts`, `src/chart/`, `src/story-studio/`). Chart, slides and whiteboard keep a docked panel (D79). It uses the same field controls as the dialog. Arrives: --t-fast --ease-standard: its content cross-fades. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **10.3 Strip and outline** (keep; today `src/story-editor/filmstrip.tsx`, `src/managed/document-web/web-outline-rail.tsx`, `src/story-studio/studio-outline.tsx`). The current part carries corners or the tick. Adding between two parts is the add point of 4.1. Keys: Up and Down move between parts. Arrives: --t-base --ease-standard: the tick slides. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **10.6 Crop** (keep; today `src/whiteboard/board-crop-picture.tsx`, `src/whiteboard/picture-crop.ts`, `src/document-editor/views/image-view.tsx`). What is cut away is hatched, not darkened. The size stands under the frame. Keys: Enter applies; Esc gives the old crop back. Arrives: --t-slow --ease-standard: the frame eases to a chosen ratio. Leaves: none. Proof: one unit test per check; a walk screenshot in both themes where it first shows
- [ ] **Each canvas takes the ground's parts:** selection as four corners with the thing's name on slides, the whiteboard, the chart and the story map; four tools and all commands above the selection; stamps and toasts from the ground. Proof: one walk screenshot per editor in both themes
- [ ] **The docked panels stay (D79)** and use the field controls of DG-677 where a field is of a kind that control knows. Proof: unit tests per panel
- [ ] **Mod+0 fits** on every canvas, as on the whiteboard today. Proof: unit test per canvas
- [ ] **The diagram page** is not given a second toolbar here: its tool set is [DG-164](/Roadmap/DG-164-diagram-tool-set-for/item.md), which should take the four tools and the command menu from the ground when it is built

## Mockups

The [mockups of the shared editor parts](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md): Sheets 3, 4, 5, 7 and 10. Plain copies are in [editor-parts](/Research/RS-52-atlas-sites/outputs/editor-parts/). Until the parts exist, the mockups are the target.

## Scope

In: the eight parts and the move of four canvas editors to the ground's parts.

Out: the whiteboard's foundation decision ([DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md)); the diagram tool set (DG-164); new tools.

**Size:** L: two to three weeks. A rough estimate, not a commitment.

**Needs:** [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md) and [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md), for the field control.

**Needed by:** nothing in this track.

## MCP

None: display components and on-screen words; no hosted capability is added or changed.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first.

## For the coding agent

- Build from this item and the [contract draft](/Research/RS-52-atlas-sites/outputs/2027-01-01-shared-editor-parts-contract-draft.md); its section 7 has each part's states, keys and motion, and `parts.json` beside it has the same for a program. The [mockups](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md) show behaviour and look, never code to copy. Their colours are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per surface, three kinds of button (accent, gray plate, bare icon), one border per thing, a state shown once. The first mockups broke it in four places and were corrected; do not take an outline button or a bordered badge from an older picture.
- The fourteen words of the contract's section 4 have one meaning each. Say "assistant", never "agent" or "bot", on screen.
- A person is drawn by `PersonFace`, several by `FaceStack` (DG-664). Draw no person another way.
- Motion uses `--t-fast`, `--t-base`, `--t-slow` and `--ease-standard`; `--ease-land` only for what lands. Every part stands still under the system's reduced-motion setting and under `data-motion-pref`.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.

## Linked research

- [RS-52](/Research/RS-52-atlas-sites/topic.md): [contract for the shared editor parts, draft 1](/Research/RS-52-atlas-sites/outputs/2027-01-01-shared-editor-parts-contract-draft.md), [mockups](/Research/RS-52-atlas-sites/outputs/2027-01-01-editor-parts-mockups.md), [inventory of editor parts in the code](/Research/RS-52-atlas-sites/notes/2027-01-01-editor-parts-inventory.md), [decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md), D70 to D72, D77, D79 to D88
- [RS-46](/Research/RS-46-shared-editor-shell/topic.md)
- [RS-47](/Research/RS-47-ui-states-feedback-undo/topic.md)
- [RS-49](/Research/RS-49-navigation-shared-surfaces/topic.md)
- [Delivery plan](/Roadmap/plans/2027-01-01-shared-editor-parts-plan.md)
