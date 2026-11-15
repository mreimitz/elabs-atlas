---
type: "Roadmap Item"
title: "Block-editor shell and Figure editor"
description: "One block-editor dialog shell (source header with thumbnail, location, Open and Replace; tabs Content, Appearance and Layout; live preview; Cancel and Apply) is built and the Figure editor moves onto it, with crop as a mode on the preview, Replace as a step inside the same dialog, and the Appearance tab hidden for kinds without diagram options."
tags: ["roadmap", "DG-195"]
timestamp: "2026-10-27T11:23:41Z"
status: "done"
---

# Block-editor shell and Figure editor

## Goal

One block-editor dialog shell (source header with thumbnail, location, Open and Replace; tabs Content, Appearance and Layout; live preview; Cancel and Apply) is built and the Figure editor moves onto it, with crop as a mode on the preview, Replace as a step inside the same dialog, and the Appearance tab hidden for kinds without diagram options.

## Why it matters

The Edit figure dialog stacks 14 controls with equal weight, shows the most important fact (what the figure shows) in truncated small text, exposes diagram-only toggles for every kind, and opens the reference picker as a second modal [102], [103].

## Problem

Edit figure today ([102]): left column preview and an always-on crop preview; right column Shows (truncated, "Figure 11. The meter in o…"), Text, Hover card as an orphan, Look, Size; the width slider has no number. Change… opens the reference picker on top, which then never loads ([103]). The same dialog serves diagrams, documents, catalog entries and pictures but shows diagram-only toggles for all.

Code: [media-editor.tsx](../../../../src/document-editor/media-editor.tsx), [media-editor-host.tsx](../../../../src/document-editor/media-editor-host.tsx), [reference-picker-dialog.tsx](../../../../src/managed/reference-picker/reference-picker-dialog.tsx). Review part 2 §2 and §6.

[DG-161](../DG-161-media-editor-for-pictures/item.md) owns the picture and figure attributes (crop, width, alignment) and their drawing; its open milestones (aspect lock, pixel width, hosted proof) stay there. This item changes the dialog's anatomy, not the stored attributes.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- The dialog header shows the source's full title, kind and location; Open and Replace are buttons in the header.
- For an uploaded picture the Appearance tab is absent.
- Choosing Replace swaps the dialog body to the list and preview; choosing an item returns to the tabs with the new source, with no second dialog in the DOM.
- Crop handles appear only after choosing Crop; Show everything resets the crop.
- The width control shows its numeric value; changing it updates the preview within 200 ms.
- Applying writes a directive identical to the one the old dialog writes for the same settings (round-trip test over fixtures).

## Milestones

- [x] Shell component: source header, tab strip, preview column, footer with Cancel, Apply and an optional secondary Apply and keep editing; built on the dialog shell.
- [x] Figure editor on the shell: Content (title, description, caption, alt text, hover card), Appearance (background, dots, title card, legend, on a card; diagrams only), Layout (alignment, width with a numeric value, height, page break).
- [x] Crop as a mode entered from the preview with the existing handles and percent fields, plus Show everything.
- [x] Replace opens the reference list as a step inside the dialog (left column list, right column preview), not a second dialog.
- [x] Uploaded pictures use the same shell with Appearance hidden.
- [x] Hosted browser proof steps: open a figure, change caption, crop, replace the source, apply; the saved directive round-trips.

## Files to touch

- [media-editor.tsx](../../../../src/document-editor/media-editor.tsx)
- [media-editor-host.tsx](../../../../src/document-editor/media-editor-host.tsx)
- [reference-picker-dialog.tsx](../../../../src/managed/reference-picker/reference-picker-dialog.tsx)
- [dialog-sizes.ts](../../../../src/shell/dialog-sizes.ts)

The shell is a new component beside the media editor so the chart editor can reuse it.

## Dependencies

[DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md) (dialog shell); [DG-186](../DG-186-overlay-layers-escape-contract/item.md). The Replace step needs the reference reads to load ([DG-160](../DG-160-reference-picker-dialog-with/item.md) loading milestone).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.
- The compatibility corpus and the document round-trip tests.

## Out of scope

The chart editor ([DG-196](../DG-196-chart-editor-stepper/item.md)); new figure attributes; the node toolbar ([DG-194](../DG-194-bubble-and-node-toolbars/item.md)).

## Decisions needed

None beyond the track-level decisions in the research topic.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
