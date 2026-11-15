---
type: "Roadmap Item"
title: "Editor suggestion menu for slash, mention and Insert"
description: "One suggestion engine in the document editor drives the `/` menu (anywhere at a word start), an `@` menu that inserts a reference to a diagram, document or catalog entry, and the toolbar Insert menu, from one item source with aliases, subtext and groups, rendered in a portal that never clips."
tags: ["roadmap", "DG-191"]
timestamp: "2026-10-27T16:19:54Z"
status: "done"
---

# Editor suggestion menu for slash, mention and Insert

## Goal

One suggestion engine in the document editor drives the `/` menu (anywhere at a word start), an `@` menu that inserts a reference to a diagram, document or catalog entry, and the toolbar Insert menu, from one item source with aliases, subtext and groups, rendered in a portal that never clips.

## Why it matters

The Insert menu (30 items) is taller than the viewport and has no search [67]; the slash menu only opens on an empty line and is clipped by the column box [74]; inserting a reference needs a dialog that never loads [70].

## Problem

- Insert menu: 5 groups and about 30 items, cut off at the bottom of the viewport, no search, no keyboard filtering [67]. Code: [visual-editor-inserts.tsx](../../../../src/managed/visual-editor-inserts.tsx), [document-tools.tsx](../../../../src/document-editor/document-tools.tsx).
- Slash menu: only on an empty line, clipped by the column box, about 8 of 30 items visible with no scrollbar hint [74]. Code: [slash-menu.tsx](../../../../src/document-editor/slash-menu.tsx).
- References are inserted through the reference picker dialog, which stays on "Loading what you have…" on production [70] ([reference-picker-dialog.tsx](../../../../src/managed/reference-picker/reference-picker-dialog.tsx)).
- Review part 3, pattern P3: one engine behind `/`, `@` and `:` with aliases and one floating element.

[DG-160](../DG-160-reference-picker-dialog-with/item.md) owns the reference picker dialog and its loading fault; this item adds the quick `@` path and keeps the dialog for browsing. [DG-158](../DG-158-visual-document-editor-engine/item.md) owns the toolbar shell.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- Typing `/pic` after a word inside a column opens the menu with Picture first; the menu is fully visible and not clipped by the column.
- The Insert menu and the slash menu list the same items in the same groups (Node test over the item source).
- Typing in the Insert palette filters it; with the window 821 px tall every group is reachable by scrolling or filtering.
- Typing `@` and part of a diagram title lists that diagram within 2 seconds; Enter inserts a reference directive identical to one inserted by the picker dialog (round-trip test).
- Escape closes the menu and leaves the typed text in place.

## Milestones

- [x] Engine: trigger character, query filter with aliases, groups, title, subtext and icon per item, arrow, Enter, Tab and Escape keys, positioned in a portal with a maximum height and a visible scrollbar.
- [x] Slash menu on the engine, triggered at any word start; the existing block list becomes the single item source with aliases (for example img, pic, figure).
- [x] Toolbar Insert opens the same list as a searchable palette with sticky group headers.
- [x] `@` lists recent and matching diagrams, documents and catalog entries from the reads the reference picker uses, and inserts the same directive the picker writes.
- [x] Hosted browser proof steps: `/pic` in a column inserts a picture block; `@` inserts a reference; Insert search filters.

## Files to touch

- [slash-menu.tsx](../../../../src/document-editor/slash-menu.tsx)
- [document-tools.tsx](../../../../src/document-editor/document-tools.tsx)
- [visual-editor-inserts.tsx](../../../../src/managed/visual-editor-inserts.tsx)
- [reference-picker-dialog.tsx](../../../../src/managed/reference-picker/reference-picker-dialog.tsx)
- [tools.ts](../../../../src/document-editor/toolbar/tools.ts)

If the engine belongs in brand-ui's editor package, it is built there and pinned here; that is a release in another repository and is a follow-up, not part of this item's diff.

## Dependencies

[DG-186](../DG-186-overlay-layers-escape-contract/item.md). The `@` path needs the reference reads to load, so the DG-160 loading milestone lands first or with it.

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.
- The compatibility corpus (`pnpm check` runs the round-trip tests for directives).

## Out of scope

The workspace command palette ([DG-192](../DG-192-workspace-command-palette/item.md)); the reference picker dialog's own layout; AI or mention-of-people menus. A `:` icon menu (owner decision: icons stay references, see DG-202).

## Decisions needed

- Decided 2026-10-24 by the owner: No Tiptap migration; its patterns are copied into the current Milkdown editor.
- Decided 2026-10-24 by the owner: No separate `:` icon menu. Icons stay references; their browsing improves in [DG-202](../DG-202-icon-browser/item.md).

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
