---
type: "Roadmap Item"
title: "Workspace command palette"
description: "Workspace search opens as a command palette (Cmd or Ctrl+K): a wide overlay with grouped results on the left (Actions, Diagrams, Documents, Components, Folders, Catalog; five per group plus Show all) and a preview of the selected item on the right, with match highlighting, one row per item, keyboard navigation and a key hint footer."
tags: ["roadmap", "DG-192"]
timestamp: "2026-10-26T07:38:56Z"
status: "done"
---

# Workspace command palette

## Goal

Workspace search opens as a command palette (Cmd or Ctrl+K): a wide overlay with grouped results on the left (Actions, Diagrams, Documents, Components, Folders, Catalog; five per group plus Show all) and a preview of the selected item on the right, with match highlighting, one row per item, keyboard navigation and a key hint footer.

## Why it matters

Sidebar search lists 20 or more flat results with duplicates, no grouping and no highlighting, and pushes Reviews and Trash out of the sidebar [09].

## Problem

Workspace search results are a flat list in the sidebar [09]: duplicates ("Answers Assistant APIs" twice), no type grouping, no count, no match highlighting, catalog rows show a vendor subtitle while folders show nothing, and the list overflows the sidebar. Code: [search-store.ts](../../../../src/shell/search-store.ts), [search-evidence.tsx](../../../../src/shell/search-evidence.tsx), [navigation.tsx](../../../../src/managed/navigation.tsx).

[DG-29](../../DG-29-catalog-panel-palette/item.md) (a palette for catalog insert, postponed to V2 by the owner) can reuse this palette later; this item does not deliver it.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- Cmd+K (Ctrl+K on Windows) opens the palette from Home, a diagram and a document.
- A query that matched one item twice in the sidebar shows it once.
- Results appear grouped under section headers with at most five rows each and a Show all row when there are more.
- The matched part of each title is highlighted.
- Arrow keys move the selection across sections; Enter opens the selected item; Escape closes the palette only.
- Moving the selection updates the preview pane with the selected item's title and location.
- Typing "new d" lists New diagram under Actions; Enter opens the Create dialog.

## Milestones

- [x] Palette overlay on the search store: groups, five per group with Show all, highlight, de-duplication by id, arrow and Enter keys, Cmd+Enter to edit, Escape per the layer contract.
- [x] Preview pane for the selected row: thumbnail or icon, title, location, last edit, Open and Edit buttons.
- [x] Actions group: New diagram, New document, New folder, Settings, Switch theme, each with its shortcut where one exists; actions filter with the query like items.
- [x] Sidebar search field opens the palette; the shortcut documented in the keyboard contract opens it anywhere.
- [x] Hosted browser proof steps: search a term with duplicates, check grouping, de-duplication and the preview, run New diagram from the palette, Enter opens an item.

## Files to touch

- [search-store.ts](../../../../src/shell/search-store.ts)
- [search-evidence.tsx](../../../../src/shell/search-evidence.tsx)
- [navigation.tsx](../../../../src/managed/navigation.tsx)
- [keymap.ts](../../../../src/shell/keymap.ts)
- [keyboard.md](../../../../docs/keyboard.md)

The palette is a new component in `src/shell/`. It uses the existing search reads; no new server route.

## Dependencies

[DG-186](../DG-186-overlay-layers-escape-contract/item.md).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.

## Out of scope

Catalog insert from the palette ([DG-29](../../DG-29-catalog-panel-palette/item.md)); actions that change data without a dialog.

## Decisions needed

- Decided 2026-10-24 by the owner: The palette finds items and runs actions (for example New diagram, New document, Settings, switch theme).
- Decided 2026-10-24 by the owner: Layout: grouped result list on the left, a preview of the selected item on the right (thumbnail, location, last edit, Open and Edit), and a key hint footer.

- Decided 2026-10-26 by the owner: keep the four built assumptions (New document opens the shared Create dialog; the preview shows the kind icon; an empty query lists open tabs and recents; the sidebar field opens the palette, the explorer keeps its own search).

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
