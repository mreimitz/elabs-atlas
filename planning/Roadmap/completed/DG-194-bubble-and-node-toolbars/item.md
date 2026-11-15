---
type: "Roadmap Item"
title: "Bubble toolbar and node toolbars"
description: "Text selection shows a context-aware bubble toolbar (marks, Turn into, link and highlight popovers, and column or table controls when inside one); the fixed bar keeps only document-level actions and never re-flows; figure, picture and chart blocks get a node toolbar (Align, Width, Caption, Replace, Open, Edit, Delete) with resize handles."
tags: ["roadmap", "DG-194"]
timestamp: "2026-10-27T12:27:04Z"
status: "done"
---

# Bubble toolbar and node toolbars

## Goal

Text selection shows a context-aware bubble toolbar (marks, Turn into, link and highlight popovers, and column or table controls when inside one); the fixed bar keeps only document-level actions and never re-flows; figure, picture and chart blocks get a node toolbar (Align, Width, Caption, Replace, Open, Edit, Delete) with resize handles.

## Why it matters

The fixed bar carries about 30 icons that are mostly disabled, its Style select stays grey with the caret in text, and column controls shift every other button [73]; figure alignment and width need the full Edit figure dialog [102].

## Problem

- The toolbar mode menu exposes Fixed, Floating, and Fixed and floating as a toolbar-level choice [69] (`editor-mode-switch.tsx` (removed by this item)).
- Column controls grow the fixed bar and shift its buttons [73]; the Style select stays disabled with the caret in a paragraph [66]. Code: [fixed-toolbar.tsx](../../../../src/document-editor/toolbar/fixed-toolbar.tsx), [floating-toolbar.tsx](../../../../src/document-editor/toolbar/floating-toolbar.tsx), [tool-controls.tsx](../../../../src/document-editor/toolbar/tool-controls.tsx), [toolbar-slot.ts](../../../../src/document-editor/toolbar/toolbar-slot.ts).
- Alignment and width of a figure go through the two-column Edit figure dialog [102]; the chart block already has resize handles ([image-view.tsx](../../../../src/document-editor/views/image-view.tsx), [media-editor-host.tsx](../../../../src/document-editor/media-editor-host.tsx)).
- Review part 3 patterns P2, P4 and P5.

[DG-158](../DG-158-visual-document-editor-engine/item.md) built the toolbar shell (fixed and floating); [DG-161](../DG-161-media-editor-for-pictures/item.md) owns crop, width and alignment attributes for pictures and figures. This item changes what the toolbars carry and adds the node toolbar.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- Selecting a word shows the bubble toolbar within 200 ms next to the selection; Cmd+B and the bubble's B produce identical Markdown.
- Putting the caret into a column shows column controls in the bubble; the fixed bar's buttons keep their x positions (the hosted proof compares bounding boxes before and after).
- With the caret in a paragraph the Style select is enabled and reads Paragraph.
- Selecting a figure shows its node toolbar; choosing Align centre and Width Half writes the same attributes the Edit figure dialog writes (round-trip test) without opening a dialog.
- The link popover sets, opens, copies and removes a link without a browser prompt.
- The toolbar has no mode menu; switching Settings › Personal to Top bar only hides the bubble toolbar.

## Milestones

- [x] Bubble toolbar content per selection on the existing floating toolbar: bold, italic, strikethrough, code, link popover (URL, Open, Copy, Remove), Turn into, highlight in brand tokens; column and table controls appear here. Evidence: `6e9eda57`; walk step `toolbarsWalk`, light and dark (bubble within 200 ms, link popover Open, Copy and Remove, Highlight `:mark[…]`, grid and table controls in the bubble).
- [x] Fixed bar holds Undo, Redo, the Style select, Lists, Structure, Insert, and Search and replace (with Top bar only, the marks too); a fixed context slot so nothing re-flows; the Style select is enabled whenever the caret is in text. View mode and zoom are not in the bar: the result's view switch stays in the top row's centre and the zoom in the pages' bottom-right corner, in edit mode as outside it. Evidence: `6e9eda57`, `76a6eb34`; `scripts/tests/document-editor-toolbars.test.mjs`; walk step `toolbarsWalk`, light and dark, 390 px and touch (buttons keep their x positions with the caret in a column, Style reads Paragraph, no view or zoom in the bar).
- [x] Node toolbar on figure, picture and chart blocks with Align, Width (Full, Half, Card), Caption on or off, Replace, Open diagram, Edit, Delete; side resize handles where the block supports width. Evidence: `6e9eda57`, `e09b7e3b` (a chart's Caption); walk step `toolbarsWalk`, light and dark (Align centre and Width Half with no dialog, Width › Card, side handle by drag and arrow keys, Replace, Caption on and off for figures and charts).
- [x] Source mode hides the visual toolbar or swaps in a source toolbar ([72]). Evidence: walk step `toolbarsWalk`, light and dark (Source shows the Markdown source toolbar and neither the visual top bar nor the bubble).
- [x] Toolbar mode menu removed from the toolbar; Settings › Personal offers Top bar + bubble (default) or Top bar only. Evidence: walk step `toolbarsWalk`, light and dark (no mode menu; Top bar only chosen in Settings › Personal hides the bubble and is remembered across a reload).
- [x] Hosted browser proof steps: bold through the bubble, align a figure through its node toolbar, column controls appear without moving the fixed bar. Evidence: walk step `toolbarsWalk`, light and dark, 191 of 191 checks on `76a6eb34`.

## Files to touch

- [fixed-toolbar.tsx](../../../../src/document-editor/toolbar/fixed-toolbar.tsx)
- [floating-toolbar.tsx](../../../../src/document-editor/toolbar/floating-toolbar.tsx)
- [tools.ts](../../../../src/document-editor/toolbar/tools.ts)
- [image-view.tsx](../../../../src/document-editor/views/image-view.tsx)
- `editor-mode-switch.tsx` (removed by this item)
- [personal-tab.tsx](../../../../src/settings/personal-tab.tsx)

Source areas: `src/document-editor/toolbar`, `src/document-editor/views`, `src/settings` (if the toolbar mode moves there).

## Dependencies

[DG-186](../DG-186-overlay-layers-escape-contract/item.md); [DG-193](../DG-193-block-handle-block-panel/item.md) (Turn into and the block menu share their item source).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.
- The compatibility corpus and the document round-trip tests.

## Out of scope

The figure dialog itself ([DG-195](../DG-195-block-editor-shell-figure/item.md)); a mobile breakpoint (pattern P6, later); colour beyond brand highlight tokens.

## Decisions needed

- Decided 2026-10-24 by the owner: Default is the slim top bar plus a bubble toolbar for text.
- Decided 2026-10-24 by the owner: The toolbar choice moves out of the toolbar into Settings › Personal (Top bar + bubble, or Top bar only).
- Decided 2026-10-26 by the owner: every milestone part is built before the release (highlight, search and replace, Card width, caption toggle, Replace, view mode and zoom in the bar (dropped by the later 2026-10-27 decision below), side resize handles); none is dropped or deferred.
- Decided 2026-10-26 by the owner: on touch screens a long press on a block shows its handle; mouse behaviour is unchanged.
- Decided 2026-10-26 by the owner: highlight is stored as the text directive `:mark[text]`, the same family as the document's other directives.
- Decided 2026-10-27 by the owner: turning Caption on opens the settings window with focus in the empty caption field; nothing is written until typed.
- Superseded 2026-10-27 by the decision below: the view mode and zoom appear in the editor's top bar and stay above the preview; both change the same setting.
- Decided 2026-10-27 by the owner (replacing the morning's decision above): view mode and zoom are not editing tools, so they leave the editor's top bar. The view switch stays in the top row's centre, where it is outside edit mode, and the zoom buttons stay in the pages' bottom-right corner.
- Decided 2026-10-27 by the owner: Lists and Structure stay in the fixed bar; nothing else offers them.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
