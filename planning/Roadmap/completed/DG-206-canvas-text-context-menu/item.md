---
type: "Roadmap Item"
title: "Shared right-click context menu for canvas and text"
description: "One Atlas context menu on right-click in diagrams and documents that resolves the target (element, marked area, text selection, block, chart part, embedded figure) and shows actions from a registry, replacing the no-op right-click on the canvas."
tags: ["roadmap", "DG-206"]
timestamp: "2026-10-27T16:35:21Z"
status: "done"
---

# Shared right-click context menu for canvas and text

## Goal

One Atlas context menu on right-click in diagrams and documents. It resolves the target (element, marked area, text selection, block, chart part, embedded figure, empty sheet), names it in the header, and shows actions from a registry. It replaces the no-op right-click on the canvas and adds Mark an area… and Mark this section….

## Why it matters

Right-click is the primary way to start a comment (plan §2.2) and the home for later actions. Today the diagram canvas swallows right-click with `preventDefault` ([live-view.tsx](../../../../src/panes/live-view.tsx), line 208), which the UI review recorded as a dead end.

## Problem

Plan §2.2 and §7 (`.review/comments/PLAN-comments.md`) ask for a `ContextMenu` from brand-ui whose header names the target and whose first item is Add comment (⇧C). Targets are a node, flow, zone, lane, message or story step (diagram); a text selection, block, chart series or category, or embedded figure (document, with the two choices of owner decision 7, §11 row 7); or the empty sheet. The same menu offers Mark an area… (drag a rectangle that stays as an amber dashed marquee) and Mark this section… (extend the selection to the enclosing block or heading section); dragging on the empty sheet ends in the menu. v1 ships Add comment, Mark an area or section, and Copy link to here; the prototype's disabled placeholders are not shipped. In edit mode, editing actions sit above the comment actions. Prototype: comments prototype scenes 1 and 2 (context menu).

## Design

- `src/interaction/context-menu.tsx` renders the menu, registered as a layer with [DG-186](../DG-186-overlay-layers-escape-contract/item.md)'s layer manager, so Escape closes only the menu.
- `src/interaction/context-targets.ts` resolves the target under the pointer: diagram elements by their rendered element id, chart parts by the `data-slot="atlas-chart"` parts, blocks by `{#id}`, text by the editor selection, embedded figures by their directive.
- `src/interaction/context-actions.ts` is the registry: `register({ id, group: 'edit' | 'comment' | 'link', label, shortcut, when(target), run(target) })`. Groups render in that order, with separators. This item registers only Copy link to here, using the block link format from [DG-193](../DG-193-block-handle-block-panel/item.md)'s Copy anchor link for blocks and `&focus=<elementId>` for diagram elements. The comment items register their actions here ([DG-207](../DG-207-diagram-comments/item.md), [DG-208](../DG-208-document-comments/item.md), [DG-209](../DG-209-comment-suggestions/item.md)).
- `src/interaction/area-marquee.tsx`: Mark an area… draws and keeps the marquee in sheet coordinates; Escape clears it; right-clicking it targets the marquee.
- Mark this section… extends the document selection to the enclosing block, or to the heading section when the target is a heading.
- Keyboard: the Menu key and Shift+F10 open the menu for the focused element or selection.

## Acceptance criteria

Checked in the hosted browser proof.

- Right-clicking a node, a flow and a zone in view mode opens the Atlas menu with the element's label in the header; the browser menu does not appear.
- Dragging a rectangle on the empty sheet ends in the menu with "Area" as the target; the marquee stays until Escape.
- In a document, right-clicking a text selection, a block, a chart bar and an embedded figure each names the right target; Mark this section… selects the enclosing section.
- Escape closes only the menu (the Explorer, panel or edit mode stay as they are).
- Copy link to here on a node puts a link on the clipboard that opens the diagram with that node focused.
- Shift+F10 on a focused node opens the same menu.
- A unit test: the registry orders groups `edit`, `comment`, `link` and hides actions whose `when` is false.

## Milestones

- [x] Menu component as a layer, registry and target resolver with unit tests.
- [x] Diagram targets and the marquee; replace the no-op right-click.
- [x] Document targets: selection, block, chart part, embedded figure; Mark this section….
- [x] Copy link to here; keyboard opening.
- [x] Browser proof steps.

## Files to touch

New (owned by this item):

- `src/interaction/context-menu.tsx`, `src/interaction/context-targets.ts`, `src/interaction/context-actions.ts`, `src/interaction/area-marquee.tsx`
- `scripts/tests/context-actions.test.mjs`

Changed:

- [live-view.tsx](../../../../src/panes/live-view.tsx): replace the no-op handler.
- [visual-editor.tsx](../../../../src/document-editor/visual-editor.tsx): open the menu on the editor root.

Shared (additive): [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `src/interaction`, `src/panes`, `src/document-editor`.

## Dependencies

None among the new items. [DG-207](../DG-207-diagram-comments/item.md), [DG-208](../DG-208-document-comments/item.md) and [DG-209](../DG-209-comment-suggestions/item.md) register their actions here.

## Parallel work

- [DG-186](../DG-186-overlay-layers-escape-contract/item.md): blocked-by. The menu must be a layer in its Escape contract.
- [DG-193](../DG-193-block-handle-block-panel/item.md): blocked-by for the document half. The block handle menu and Copy anchor link live next to these targets, and the block link format must match.
- [DG-187](../DG-187-shared-item-folder-menus/item.md): independent files, related concept. DG-187 builds menus for items and folders (Home, Explorer, title menus); this item builds menus for parts inside an open asset. They must look the same (brand-ui `ContextMenu`), but neither reuses the other's builder.
- [DG-194](../DG-194-bubble-and-node-toolbars/item.md): independent files; its bubble toolbar is a second entry point that DG-208 adds to.
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The hosted browser proof (CI job `managed-e2e`) with the steps above; affected browser flows for both lenses and for the document visual editor, light and dark.

## Out of scope

Comment creation itself (DG-207, DG-208); editing actions in the `edit` group, which the registry supports but this item does not add; the placeholders Explain this part, Suggest a change and Ask Atlas. Plan-wide exclusions: no realtime sync; no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

None. v1 actions follow the task brief: Add comment, Mark an area / Mark this section, Copy link to here.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
