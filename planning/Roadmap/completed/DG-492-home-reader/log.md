# Home for a reader: featured lead, continue reading, products Update Log

## 2026-12-01

* **Completion**: Reader's Home: New in Public, Continue reading with the change mark, Products.

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-12-01 — dispatched

Dependencies retired on main (DG-489 retired at 9f383e7f). Dispatched by the lead as a next-wp batch-3 item on main `9f383e7f`, item branch `wp/DG-492`. Search stays on today's palette (DG-482 not retired).

Lead rulings 2026-12-01, RS-39:

- Products row: the first five in tree order, the same order as the sidebar, with "All products" for the rest.
- The readers' wide featured lead card moves into DG-494, which owns the featured data and lands first; this item's lead-card criterion is delivered there.
- Figures read "views in the last 30 days", the statistics rules' count.

## 2026-12-01 — ready to land

One deliverable (492-A), reviewed (sonnet, round 1 FIX on the product tile's icon placement; fix rounds 1–2 small and lead-verified: icon inline with the name, Continue reading capped at four rows). Rebased on main `55d821fe`.

Lead checks on the item branch:

- `pnpm gate` on `460415c3`: green after 453 s.
- `pnpm gate --db`: one suite reached (managed-subject-key-migration), ok.
- Walk: homeReaderNoContinueWalk passed; homeReaderUpdatedSinceWalk failed because the step left the page before the page's visit was recorded. Lead fix `46df2a20` (walk only, stricter): each open waits for the page's visit request and checks it answered ok. Rerun of that step: green in 49 s. Both steps passed again while seeding the dev check (44 of 44 checks).
- Dev check (`pnpm dev --ephemeral`, 1440x900, Dana Reviewer, light and dark) against state image 03: Continue reading rows with owner and "Read …", "All recent"; Products tiles with hairline corners, icon inline, "Product" or "In <parent>" sub-line, "All products"; no page errors, no sideways scroll.

Differences from state image 03, by design: no announcement row and no wide featured card (both DG-494); the "Updated since you read it" mark is proven by the walk, not shown in the screenshot (the seeded reader had already re-read it); "All …" links are text-foreground (shared slot link, lead ruling).

## 2026-12-01 — landed and retired

Landed by the supervisor as 784d558f in land/stack33, re-stacked onto DG-508 and DG-503 after DG-507's first landing gate failed (DG-507 landed with it). The supervisor ran DG-492's gate, its DB suite and both reader walk steps (homeReaderUpdatedSinceWalk, homeReaderNoContinueWalk) on the landing tree, all green. Retired into DC-04 with `complete-roadmap --no-task-board`. The readers' wide featured card is delivered by DG-494; the whole walk on merged main stays the supervisor's proof run.
