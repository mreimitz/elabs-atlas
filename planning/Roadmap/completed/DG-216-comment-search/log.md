# Comment search Update Log

## 2026-10-26

* **Built** on `wp/dg-216-comment-search` (base `a88aee1f`, rebased onto DG-210's `4ce4aa26`): the first page of `GET /api/v1/search` with words also returns `comments`, the newest readable threads whose text contains every word (migration 046, a trigram index on the lower-cased text of entries not deleted; schema version 46). The palette shows them as Comment results that open the thread. Owner decision 2026-10-26 (option A, relayed by the supervisor): the comment side runs on its own read connection in parallel with the document search, so a first-page search with words holds **2 of 10 pool connections** (default `ATLAS_DATABASE_POOL_MAX`) while it runs. The comment read is bounded by a 2 s statement timeout and a 1 s lock timeout. The page waits at most 250 ms past the document results, then answers without comment hits and logs `comment-search-degraded` (reason and code only, no user text); the connection is released on every path. Timing (median of 20, load 15.4, 300 extra comments): documents only 21.9 ms (p95 24.9), with comments 31.1 ms (+42%, p95 35.3), 0 of 20 pages degraded; the comment side alone 23.7 ms. The 10% criterion is not met; the numbers went to the owner through the supervisor, and the 250 ms wait stays until the owner answers.
* **Decided** (owner, relayed by the supervisor): option (a). Documents and comments stay in one result list; owner decision 2026-10-26: +~9 ms / ~40% accepted on first pages with words; 250 ms cap; pool cost 2 of 10. Numbers at load average 15.4, median of 20: documents only 21.9 ms (p95 24.9 ms), waiting for every comment hit 31.2 ms (p95 35.6 ms), with the 250 ms cap 31.1 ms (p95 35.3 ms, 0 of 20 pages degraded), the comment side alone 23.7 ms (p95 28.1 ms). Gap: no idle numbers; the machine did not drop below a load of about 15 during the session. The criterion text is unchanged; the decision sits beside it.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 4 milestone(s) ticked. (task board waived)

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
