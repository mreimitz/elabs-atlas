# Comments core: threads, entries, participants and routes Update Log

## 2026-10-24

* **Merged into `wp/collab-1`** (`17393951`, from branch `worktree-agent-a87078700d14269c4` at `933ae41e`, migration `039-comments.sql`, schema 39), after three review rounds (round 3 PASS). Round 3 fixed the reader leaks: a draft-access re-attach never moves the reader copy of a rect, and moves the reader copy of an element or story step only to an anchor the current publication has, with an empty reader label; DB steps cover a reader-author re-attach (refused, orphaned at head, not orphaned). Checks on the merged head: `pnpm gate` green except the known nested-worktree repo-scope hook-test artifact; DB suites managed-store 22/22, managed-db-roles 11/11, managed-backup 2/2, managed-comments 1/1, managed-asset-views 21/21. Not yet run on the merged head: `gate --full`, `gate --db all`, the hosted walk.
* **Non-blocking review note** (round 3): `comment-services.mjs` keeps the reader copy only for `rect` and moves it for every other kind, while the contract says "only to an element or story step". Same behaviour today; recorded for [DG-208](../DG-208-document-comments/item.md), which adds new anchor kinds.
* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 5 milestone(s) ticked. (task board waived)
