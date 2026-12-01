# Search: ranked query and the search answer Update Log

## 2026-12-01

* **Built and reviewed**: `server/managed/search-query.mjs` answers a search in SQL with the caller's scope: stages `all`, `infix`, `corrected`, `any` and `none`, tiers 0 to 5, evidence parts with links, `counts`, `timeline` and `tagCounts` in one facets statement, and a JSON position cursor. The policy step runs only on page rows (A1 to A6). A new store seam, `tx.bounded`, runs each step under its own statement timeout inside a savepoint, so a timed-out step marks the answer `partial` and leaves the transaction usable. API contract 1.45.0 (planned as 1.33.0, which DG-399 A took) with the rewritten Full-text search section. Reviewer: FIX in rounds 1 to 3 (round 1: date-only `to`, partial, contract, counts leak; round 2: counts missed catalog source pins; round 3: contract text only, verified by the lead).
* **Owner decision 2026-11-30, "Safe now, exact later"**: counts, timeline and tag counts include only rows whose indexed revision pins no part and takes no catalog source and whose document is no copy, so they never count a document the caller cannot open; they may undercount until DG-500 makes them exact.
* **Lead decision 2026-12-01 (supervisor agreed)**: a first page whose rows the policy step all removed answers stage `none` with no facets, as a hidden correction does, so the stage never shows a word that only unreadable documents hold. Its limits are written in the contract and carried to DG-500.
* **Owner decision 2026-12-01, "Land now, speed up later"**: the timing milestone is not met. The search statements alone meet 20 ms (one word median 15.2, p95 18.3 ms); the whole search with the policy page is median 51.8, p95 56.7 ms, because the policy page costs 36.8 ms. The item lands with these numbers (Timing section); DG-503 speeds up the policy step.
* **Red proof**: item 10 counts case (`counts.all 1 !== 0`), the catalog source case with only the old filter restored (`counts.all: the pond alone 2 !== 1`, lead run), the unit tests with the fixes reverted, and the seam test (`one connection 1 vs 2`).
* **Not verified**: the palette in `pnpm dev`, any browser check, a real Azure PostgreSQL, and the whole-request statement count (the cap of 8 covers the search's own statements; the contract names what it leaves out).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).
