# Story render: first call answers, image links last their lifetime Update Log

## 2026-11-29

* **Initialization**: Created roadmap item [item.md](item.md).
* **Progress**: Link-lifetime milestone met on branch wp/deck-fixes (c65d99fb): unit tests for per-call 5-minute links and repeated loads. The cold-first-call milestone is fixed in code (longCall budget of 45 s for story verb render) and unit-tested with a slow renderer, but not checked against the real render service or the production proxy's answer timeout; left open for a live check. Links are served by the replica that minted them.
* **Moved to DG-456**: The cold-first-call check against the real render service and the production proxy needs the live server, so it moves to DG-456 (pilot acceptance) under Production readings (owner decision 2026-10-11).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
