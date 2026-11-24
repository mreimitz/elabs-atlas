# Explorer sort, grouping, last-changed times, multi-select and phone layout Update Log

## 2026-11-24

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 1 milestone(s) ticked. (task board waived)

## 2026-11-23

* **Milestones 1 to 5 built** on branch `wp/DG-154`: Group by in the Sort menu (grid, list, columns; per account in the browser), the 20-page full load with its cap notice, Created and Last edited in Home's table, multi-select (Mod-click, Shift-click, Mod+A) with batch Move and batch Trash from the detail panel and the Delete key, a dragged selection opening batch Move, drops on breadcrumb segments, scroll memory per folder, and a long-press proof for the phone's menus. Unit tests: `explorer-group`, `explorer-batch`, `explorer-phone`, `hosted-home-collections`. Walk checks: `explorerBatchChecks` (Light and Dark) and two phone checks in `explorerWalk`. Control placements recorded as defaults in the owner's open decisions. The gate milestone (`pnpm check`) is the supervisor's proof run.

## 2026-10-17

* **Scope moved to DG-153** (owner rework, 2026-10-17): sorting in every layout, list headers, the per-account sort choice, created and last-edited times in the explorer, and the server's `createdAt`, `updatedAt` and `owner` fields (migration 031) shipped with DG-153. The phone's single column with sheets shipped in DG-153 too. This item keeps grouping, the 20-page full load for sorting, the times in Home's table, multi-select, breadcrumb drops, scroll memory and long-press menus on the phone. Title and milestones changed to match (RS-11 concept section 15).
* **Initialization**: Created roadmap item [item.md](item.md).
