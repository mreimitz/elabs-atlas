---
type: "Roadmap Item"
title: "Resizable sidebar and the file explorer"
description: "The hosted sidebar has a drag sash: released below 192px it collapses to the icon rail, released at one third of the window it opens the explorer, and its width survives a reload. The explorer is a large modal below the tab strip with the library tree, a Finder-like grid, list or column view of the current folder sorted by name, kind, owner, created, last edited or status, breadcrumbs, Home's New button, and a detail panel showing the selected folder, document or catalog item with every action hosted Atlas already offers; right-click menus, drag to move, full keyboard operation and the Public Catalog browsed read-only. Folders and documents carry created and last-edited times and an owner from the server. One action host serves the tree, the Home tiles and the explorer."
tags: ["roadmap", "DG-153"]
timestamp: "2026-10-26T15:55:35Z"
status: "done"
depends_on: []
milestone: "V2"
release: "v2"
---

# Resizable sidebar and the file explorer

## Goal

The hosted sidebar has a drag sash: released below 192px it collapses to the icon rail, released at one third of the window it opens the explorer, and its width survives a reload. The explorer is a large modal below the tab strip with the library tree, a Finder-like grid, list or column view of the current folder sorted by name, kind, owner, created, last edited or status, breadcrumbs, Home's New button, and a detail panel showing the selected folder, document or catalog item with every action hosted Atlas already offers; right-click menus, drag to move, full keyboard operation and the Public Catalog browsed read-only. Folders and documents carry created and last-edited times and an owner from the server. One action host serves the tree, the Home tiles and the explorer.

## Why it matters

Hosted Atlas has no folder-contents view: clicking a folder only expands the tree, the sidebar width is fixed, and every folder or document action hides behind a small per-row menu. The owner asked on 2026-10-17 for the explorer as the main place where every person manages files, structures, access and sharing, and decided to start at once (RS-11 D1, D4, D5, D6). Step 1 of two; after the owner's rework of 2026-10-17 it also carries sorting, the column view and the created and last-edited times; step 2 adds grouping, multi-select and the phone long-press menus.

## Milestones

- [x] One action host: the tree, the Home tiles and the explorer open the same dialog instances; a Node test asserts that ManagedNavigation and FolderTileMenu render no dialog of their own; the existing hosted browser proof passes unchanged (RS-11 concept section 6.11, criterion 11)
- [x] Sidebar sash: width between 192px and one third of the window, persisted under atlas.shell.sidebar-width; release below the minimum collapses to the rail and the rail reopens at the last width; release at one third opens the explorer; keyboard on the sash; hidden on the rail and on the phone (sections 5, criterion 1)
- [x] Explorer shell: covers the area below the tab bar, tab bar stays, three resizable columns, opens from the sash, the Explorer button in the sidebar header and on the rail, Mod+Shift+E, a sidebar folder name and a Home folder tile; closes from the button, the shortcut, the toolbar close button, the tree sash dragged to the left edge, opening a document or navigating; the active document tab is unchanged afterwards (sections 6.1 to 6.3, criteria 2 and 3) As reworked by the owner later on 2026-10-17 (see the log), which the code and walk check: the explorer is the design system's full-size dialog, centred; the sidebar row has no Explorer button (the rail keeps its Explorer item) and the tree's menu offers "Show in Explorer"; a click outside closes it, as with every dialog.
- [x] Browser: subfolders then documents of the current folder from the managed store, grid and list with a persisted toggle, breadcrumb, New menu gated like the tree, loading, empty, error and read-only states, single selection, double-click or Enter opens (section 6.4, criterion 4)
- [x] Detail panel: folder card (owners, role, access mode, read-only access list, counts, actions), document card (cover, kind, owner, Draft or Published status, path, read-only history summary, fields, used in, actions) and catalog card; every button performs the same gated action as the tree menu (section 6.5, criterion 5)
- [x] Right-click menus on tiles, rows, tree nodes and the background from folderMenuItems and documentMenuItems with a surface argument; tree and Home tile menus unchanged; Shift+F10 opens them (section 6.6, criteria 5 and 6)
- [x] Drag to move with MANAGED_DRAG_TYPE, useFolderDrop and decideDrop, MoveDialog confirmation where required, self and descendant drops blocked (section 6.7, criterion 7)
- [x] Keyboard: arrows, Home, End, Enter, Backspace, F2, Delete, Shift+F10, Escape as in section 6.8; focus lands on the first item when the explorer opens (criterion 8)
- [x] Public Catalog browsed read-only: vendors, then a vendor's entries, catalog detail card, Enter or double-click opens the Catalog page, no move, rename, delete or drop (section 6.12, criterion 10)
- [x] Phone at 390 by 844: no sash, the Explorer button opens the single-column explorer, tree and details as sheets, nothing overflows (section 6.10, criterion 9) After the owner's rework a phone gets the same dialog.
- [x] Owner rework (RS-11 concept section 15): the explorer is a modal below the tab strip with a 0.5rem margin, tabs clickable, focus kept inside, Escape clears then closes; grid cards are Home's cover cards for folders and documents (big folder glyph and item count); Home's New button and menu; a desktop column view with the details on the right; list columns Name, Kind, Owner, Created, Last edited, Status that never scroll sideways; sort in every layout through list headers and a Sort menu, remembered per account; migration 031 and the contract's createdAt, updatedAt and owner fields with backfill and DB tests; folder counts loaded in the browser Later the same day the grid cards became compact cover cards (a 128 px cover in 12.5rem columns) whose covers preview the item; Home's cards are unchanged.
- [x] Gates: pnpm check green; Node tests for the sash bounds and threshold arithmetic and for the menu-item sourcing per surface; new checks in scripts/tests/managed-e2e-browser.mjs cover criteria 1 to 11 at 1440 and the phone in both themes plus one 1024 sash check; docs/keyboard.md and the Settings shortcut list name the new keys (criterion 12)

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- The explorer's error panel, shown when a folder's listing fails to load (with a Retry button, `explorer-browser.tsx`), has no test; the "Browser" milestone stays open for it. Closed 2026-10-26: `scripts/tests/explorer-error-panel.test.mjs` covers both panels and their Try again.
- Wording: the Explorer shell and Owner rework milestones describe the 2026-10-17 design; the owner's later rework (centred full-size dialog, no Explorer button in the sidebar row, "Show in Explorer", compact cover cards) is what the code and walk check. Closed 2026-10-26: the three milestones now say so.

## Linked research

- [RS-11](/Research/RS-11-sidebar-resize-explorer/topic.md)
