# Home page: hero, slots and hairline seams Update Log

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
