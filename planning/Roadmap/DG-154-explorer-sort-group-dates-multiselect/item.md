---
type: "Roadmap Item"
title: "Explorer grouping, Home times, multi-select and phone menus"
description: "The explorer groups by kind, owner and status including Proposed, sorts over the fully loaded folder listing, Home's table shows created and last-edited times, and the explorer supports multi-select with batch move and batch trash, drops on breadcrumb segments, remembered scroll position and phone long-press menus. Sorting, the times and the server's updatedAt moved into DG-153 (owner rework 2026-10-17)."
tags: ["roadmap", "DG-154"]
timestamp: "2026-11-11T08:56:59Z"
status: "planned"
milestone: "V2"
release: "v2"
depends_on: ["DG-153"]
mcp: "n/a: explorer UI over existing listings"
---

# Explorer grouping, Home times, multi-select and phone menus

## Goal

The explorer groups by kind, owner and status including Proposed, sorts over the fully loaded folder listing, Home's table shows created and last-edited times, and the explorer supports multi-select with batch move and batch trash, drops on breadcrumb segments, remembered scroll position and phone long-press menus. Sorting, the times and the server's updatedAt moved into DG-153 (owner rework 2026-10-17).

## Why it matters

Step 2 of the owner's explorer request of 2026-10-17 (RS-11 D2, D3, D4): sort and group replace manual ordering, last-changed times need one small server contract change with tests, and batch actions and the phone layout complete the explorer as the main place to manage files. Kept separate so step 1 ships and is proved first.

## Milestones

- [ ] Group by none, kind, owner, status (Draft, Proposed, Published) in grid, list and columns, remembered per account beside the sort choice; sorting and grouping over the fully loaded folder listing capped at 20 pages with a visible cap notice (RS-11 concept sections 7 and 15, criterion 13). Sort by name, kind, owner, created, last edited and status, list headers and the per-account sort key shipped in DG-153.
- [ ] Created and last-edited times in Home's table, from the createdAt and updatedAt fields DG-153 added (migration 031); the hosted browser proof checks a visible time after a save and after a rename (criterion 14)
- [ ] Multi-select with Mod-click, Shift-click and Mod+A; batch move through MoveDialog and batch move to trash with one confirm each; the detail panel shows the count and the batch actions; drag moves the whole selection (criterion 15)
- [ ] Breadcrumb segments accept drops; the explorer remembers scroll position per folder
- [ ] Phone: context menus by long-press with a per-row menu button as fallback, on top of the single-column explorer with tree and details as sheets that DG-153 shipped; hosted browser proof covers it (criterion 16)
- [ ] Gates: pnpm check green; new checks in scripts/tests/managed-e2e-browser.mjs for criteria 13 to 16 in both themes

## Linked research

- [RS-11](/Research/RS-11-sidebar-resize-explorer/topic.md)
