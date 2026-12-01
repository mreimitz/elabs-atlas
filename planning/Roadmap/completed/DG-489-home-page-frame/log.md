# Home page: hero, slots and hairline seams Update Log

## 2026-12-01

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 5 milestone(s) ticked. (task board waived)

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-12-01 — lead decisions before dispatch

Questions raised while writing the dispatch brief, answered by the supervisor (lead decision 2026-12-01):

- "All recent" opens the Personal root in the Explorer sorted by modified; the Explorer's sorts stay unchanged (it has no recent sort).
- Home's Inbox link opens the existing inbox button's popover (an exported opener or a dispatched event); no second popover.
- Row wording is built from the data the DG-488 reads carry; rows with no state image use a plain "<who> <did what> <title>" line. DG-488 is not extended. The missing pieces (minor version, the folder sharer, the move to Released, the product update's second line) go to a follow-up item allocated at dispatch.
- The "Finish adding" row may make a minimal change to `src/managed/starter-content.tsx`, noted in this log when it lands.
- The orphaned-folders row opens Settings plainly; DG-491 adds a settings tab address and points this row at it.

## 2026-12-01 — dispatched

Dependencies DG-487 and DG-488 are retired. Dispatched by the lead on main `a22e9950`, branch `wp/DG-489`. The builder ports the earlier work-in-progress commits (bf4f1d6b, 2635457c, 563e71c8). DG-482 is not retired yet, so Home's search opens today's palette. Row facts the reads lack go to DG-502.

## 2026-12-01 — built and reviewed

Two builders, one fix round, and lead fixes; review round 1 FIX (missing break proofs), round 2 PASS. Decisions and changes recorded here:

- `src/managed/starter-content.tsx`: `AddStarterContent` is now only the Needs you row's text link. It takes a `label` ("Finish adding") and keeps the run's progress and outcome text; the hero button and its `appearance` branch are gone. The platform contract and `docs/managed-server.md` describe the row instead of a button.
- Home's folder tiles and their menu (`src/managed/folder-tile-menu.tsx`) are deleted. Their entries came from the same `folderMenuItems` the sidebar and Explorer menus use, whose tests take over; the action host's `exit: "unmount"` option, used only by the tile menu, went with it.
- Home's fingerprint covers (`src/home/fingerprint-cover.tsx`, `fingerprint-layout.ts`) are deleted; cards draw the real diagram through the existing card preview.
- Place line: a colleague's Personal root, which the server's path names "Personal", reads as the sidebar names it ("Alice Example’s Personal") when the row has an owner and its folder is not one of the reader's own loaded Personal folders. The row names the document's owner, not the folder's; the folder's owner is a DG-502 row detail.
- Open follow-up (carry-over from DG-490's review): loading the story cover lazily cannot be done from Home, because `asset-cover.tsx` is also imported statically by the tab preview and the Explorer item parts.
- Observed, not changed: the starter-content Needs row (DG-488 data) reads "Starter content is unfinished" also when no starter content exists yet, because the server sends one row whenever the administrator may add it.

## 2026-12-01 — walk and browser fixes

The lead's walk on the built branch (1131 of 1135 checks) failed four steps; review round 3 passed the fixes:

- Focus after a folder's menu dialog closes follows the menu button, and after the Explorer closes the sidebar row it was opened from, when a sharing change draws that row again (`src/managed/folder-actions.ts`, `src/explorer/explorer.tsx`, the `data-folder-menu` mark in `src/managed/navigation.tsx`).
- The Products walk step opened Products from Home's deleted library band; it now opens the folder from the sidebar.
- All four steps pass when rerun alone; the other steps are cited from the first run.

The settings browser flows for Home then found a product bug: on a phone the inbox bell lives in the sidebar sheet, which draws nothing while closed, so Home's "Inbox" and "1 more in your inbox" did nothing. Home's links now open the sheet, and the bell opens its popover as it mounts (`InboxSidebarBridge` in `src/shell/doc-tabs.tsx`, `registerInboxRevealer` in `src/managed/inbox-button.tsx`). Escape closes the popover, then the sheet. Test-side fixes in the same flows: the hero drawing shows from the two-column width only, the seen mark is read after the mock logs it, and each cover is counted while its card is on screen (covers draw only near the viewport). Home's settings flow passes 66 of 66.

## 2026-12-01 — landed and retired

Landed by the supervisor as 709c379d in stack29 (main d0a8d931), the same change as the reviewed squash. Proof on the landing tree, run by the supervisor: the fast gate (1248 unit tests), eight DB suites and the walk steps beaWalk, keysWalk, parityWalk, readerOpenWalk and the five home walk steps, all green. Retired into DC-04 with `complete-roadmap --no-task-board`; the whole walk on merged main stays the supervisor's proof run.
