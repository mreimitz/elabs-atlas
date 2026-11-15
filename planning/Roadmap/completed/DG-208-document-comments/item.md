---
type: "Roadmap Item"
title: "Comments on documents: text, block, chart and embed anchors"
description: "Markdown documents take comments on text ranges, blocks, chart parts and embedded figures, shown as marks and gutter pins, re-anchored on every write with an orphaned state and Re-attach, and an on vN pill for threads made on a publication."
tags: ["roadmap", "DG-208"]
timestamp: "2026-11-05T13:18:07Z"
status: "done"
---

# Comments on documents: text, block, chart and embed anchors

## Goal

People comment on documents: on a text selection, a whole block, a chart series or category, or an embedded figure. Highlights and gutter pins mark threads in the page; the shared Comments panel lists them; anchors survive edits by block id and quote, and fall back to the block when the quote is gone.

## Why it matters

Documents are the second asset kind the plan covers (§3, criterion 2 of §8), and the whitepaper workflow relies on review comments on text and figures.

## Problem

Plan §3 (`.review/comments/PLAN-comments.md`) specifies text anchors (`{ blockId, quote, prefix, suffix }`), block anchors, chart anchors (`{ directiveId, series?, category? }`), and embedded-figure anchors with the choice "Comment on the figure" (goes to the figure's own asset) or "Comment on its placement here" (stays on the document). Highlights use the amber token; gutter pins in the right margin; a "+" in the right gutter on hover. Owner decision 6 (§11 row 6): re-anchoring runs on write, so a thread whose quote is gone falls back to its block, and a thread whose block is gone becomes orphaned. Prototype: comments prototype scene 2, "Document: text ranges, blocks and chart parts".

## Design

- Server: `server/managed/comment-anchors-document.mjs` adds the `text`, `block`, `chart` and `embed` strategies to [DG-203](../DG-203-comments-core/item.md)'s anchor registry. On each document revision: find the block by `{#id}`; find the quote in it (prefix and suffix break ties); quote gone means fall back to a block anchor with the old quote kept for display; block gone means orphaned. Chart anchors check the directive id and the series or category name. "Restore as new draft" writes a revision, so it re-anchors automatically.
- Client: `src/document-editor/engine/comment-marks.ts` is a Milkdown plugin passed through the editor's `plugins` prop: decorations for highlights, gutter pins, the hover "+" in the right gutter, and chart part hit-testing through the `data-slot="atlas-chart"` parts. Decorations never change the Markdown.
- `src/comments/document-comments.tsx` connects the plugin to the shared store and panel from [DG-207](../DG-207-diagram-comments/item.md).
- Entry points: Add comment registered in [DG-206](../DG-206-canvas-text-context-menu/item.md)'s registry for text, block, chart part and embedded figure targets; an Add comment button in the bubble toolbar for a text selection; the "+" in the gutter; Shift+C on a selection.
- Embedded figures: the menu offers both choices; threads on the figure's own asset show read-only inside the document, with a link to open the figure.
- The Comments toggle sits in the document view controls.

## Design update 2026-10-24: hand-drawn marks replace pins

The owner replaced numbered comment pins with hand-drawn marks on 2026-10-24. The UI contract is the marker prototype `.review/comments/atlas-marker-concept.html` (kept on the owner's machine and ignored by git, so cited as text; a light-theme board). Where this item says pin, read mark plus chip. Mark generation, chips and states come from [DG-207](../DG-207-diagram-comments/item.md)'s shared `src/comments/` components.

- Document surface: the adapter supplies `getClientRects()` of a text range, the block rectangle, and the chart part rectangle; it does not draw. A text range takes a highlighter stroke that follows every line of a wrapped range; a short passage an underline; a block, section or lead a margin bracket; a chart bar an arrow, a value label a circle, a chart category a bracket under the bars.
- Chips sit in a right margin column, stacked without overlap (collision stacking), with a thin leader from the text block's right edge; chart chips sit above or below the axis, never over data. The margin column replaces the gutter pins and must still not collide with [DG-193](../DG-193-block-handle-block-panel/item.md)'s block handle.
- Added acceptance (browser proof): a text comment renders a highlighter stroke that follows a wrapped range across two lines; twenty threads on one page produce no overlapping chips; marks are identical after a reload.

## Acceptance criteria

Checked in the hosted browser proof unless stated otherwise.

- Selecting a sentence, choosing Add comment and posting highlights exactly that sentence in amber with a gutter pin; reloading keeps it (plan §8 criterion 2).
- A database test: editing another sentence in the same block keeps the anchor; deleting the quoted sentence turns the thread into a block anchor showing the old quote; deleting the block marks it orphaned and the panel lists it under Orphaned (plan §8 criterion 2).
- Right-clicking a chart bar and posting creates a chart anchor that names the series and category in the card; the pin sits on the bar.
- On an embedded diagram, "Comment on the figure" creates a thread on the diagram asset (visible when the diagram is opened alone); "Comment on its placement here" creates a thread on the document.
- The bubble toolbar's Add comment and the gutter "+" open the same composer.
- The saved Markdown is byte-identical before and after adding, replying to and resolving comments (database or unit test).
- Restore as new draft of an older revision re-anchors open threads without manual steps.

## Milestones

- [x] Document anchor strategies on the server with database tests for each fallback.
- [x] Editor plugin: highlights, gutter pins, gutter "+", chart hit-testing.
- [x] Wiring to the shared panel and store; toggle in the document view controls.
- [x] Entry points: context action, bubble toolbar button, Shift+C.
- [x] Embedded figure choice and read-only figure threads.
- [x] Browser proof steps.

## Files to touch

New (owned by this item):

- `server/managed/comment-anchors-document.mjs`
- `src/document-editor/engine/comment-marks.ts`
- `src/comments/document-comments.tsx`
- `scripts/tests/managed-comment-anchors-document.test.mjs`

Changed:

- [document-view-controls.tsx](../../../../src/document-editor/document-view-controls.tsx): the Comments toggle.
- [markdown-visual-pane.tsx](../../../../src/managed/markdown-visual-pane.tsx): pass the plugin.
- [floating-toolbar.tsx](../../../../src/document-editor/toolbar/floating-toolbar.tsx): Add comment button.

Shared (additive): [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `server/managed`, `src/document-editor`, `src/comments`, `src/managed`.

## Dependencies

[DG-203](../DG-203-comments-core/item.md), [DG-206](../DG-206-canvas-text-context-menu/item.md), [DG-207](../DG-207-diagram-comments/item.md) (shared panel, store and composer).

## Parallel work

- [DG-193](../DG-193-block-handle-block-panel/item.md): must rebase. It changes the document layout and block handles around [markdown-visual-pane.tsx](../../../../src/managed/markdown-visual-pane.tsx); the gutter pins must not collide with its block handle.
- [DG-194](../DG-194-bubble-and-node-toolbars/item.md): blocked-by. It rebuilds the bubble toolbar in [floating-toolbar.tsx](../../../../src/document-editor/toolbar/floating-toolbar.tsx); add the button to its new version.
- [DG-195](../DG-195-block-editor-shell-figure/item.md) and [DG-196](../DG-196-chart-editor-stepper/item.md): independent files; chart hit-testing relies on the rendered `data-slot="atlas-chart"` parts, which they must keep.
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The database test suite for the anchor tests.
- The hosted browser proof (CI job `managed-e2e`) with the steps above; affected browser flows for the document view and edit modes, light and dark.

## Out of scope

Suggested changes ([DG-209](../DG-209-comment-suggestions/item.md)); comments in the Markdown source pane. Plan-wide exclusions: no realtime sync; no comments in exports, PDF or the published interactive HTML (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

None beyond the amber token recorded in [DG-207](../DG-207-diagram-comments/item.md).

Decided 2026-10-27 by the owner (asked through the coordinating session at 11:05):

1. Comments work in View mode as well as Edit mode, for readers too, the same as diagram comments: the Comments toggle, chips, panel and Add comment. Permissions follow diagram comments: whoever may comment on a diagram they can read may comment on a document they can read. The server enforces this, on the MCP path too.
2. The shortcut is Cmd/Ctrl+Alt+M on a selection, replacing Shift+C for documents; `docs/keyboard.md` and the keymap say so, and it must clash with nothing in the editor or the browser.
3. The missing marker styles are built before landing: an underline for a short passage, a circle on a chart value label, chart chips near the axis, and a category bracket under the bars.
4. Chips must not overlap the text in the narrow layout (split view with the panel open); fixed before landing.
5. Text above the first heading can be commented on; fixed before landing.
6. A chart anchor names its section, not its chart, so two charts in one section are ambiguous. Not fixed here: follow-up [DG-268](../../DG-268-document-chart-comment-identity/item.md).
7. Commenting on unsaved text saves the document first and then comments; no "invalid input" refusal.
8. After posting on an embedded figure, the panel does what diagram comments do after posting.
9. The right-click comment entries carry an icon when the menu's other entries do.

Decided 2026-10-27 by the owner (second round, after the first build of these decisions):

10. The shortcut stays Cmd/Ctrl+Alt+M, the key Google Docs uses. `docs/keyboard.md` names its three clashes outside Atlas: AltGr+M ("µ") on German and other Windows layouts while text is selected, Firefox's Responsive Design Mode, and macOS's "Minimize all".
11. The split view (editor and result side by side) shows chips in the result too, without changing the existing layouts. Built before landing.
12. The read view offers "Comment" in its right-click menu and shows an embedded figure's own threads. Built before landing.
13. Marks in the paged view, presentation mode, the edit-mode result-only layout and the source editor's split view: follow-up [DG-271](../DG-271-document-comment-marks-every-view/item.md).
14. A comment on a figure's placement marks the whole section, as built.
15. Accepted as built: the label "Opening text", the notice when saving before a comment fails, an underline for one-line passages of up to 48 characters, chart chips 6 px below the bars, and a circle on a printed value label (an arrow otherwise).

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
