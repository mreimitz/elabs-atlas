---
type: "Roadmap Item"
title: "Search: the rest of a search under 20 ms, or a target that fits it"
description: "A one-word search meets a 20 ms p95 once the work outside the ladder and evidence costs less than 20 ms, or the 20 ms target is set again from DG-480's owner intent with the measured costs in hand."
tags: ["roadmap", "DG-624"]
timestamp: "2026-12-20T05:15:45Z"
status: "planned"
milestone: "Now"
depends_on: ["DG-601"]
mcp: "n/a: makes an existing search faster; adds no capability"
---

# Search: the rest of a search under 20 ms, or a target that fits it

## Goal

A one-word search meets a 20 ms p95 once the work outside the ladder and evidence costs less than 20 ms, or the 20 ms target is set again from DG-480's owner intent with the measured costs in hand.

## Why it matters

DG-601 removed the round trips it could, and its night run (2026-12-20, 20,000 documents, load 3.5 to 3.9, not quiet) still gave a one-word search 34.7 ms median and 38.2 ms p95. The ladder and evidence took 14.5 ms. The rest of the search alone took 20.0 ms median, the whole target. The service's search without its ladder and evidence was 20.4 ms median, 33.9 ms p95. Neither folding statements (DG-601, milestone 2) nor a quieter machine closes that gap. DG-480 set the targets at 20, 80 and 120 ms p95 (its step 8), and the owner landed it with the timing unmet ("Land now, speed up later", 2026-12-01).

Three more cases were over target in the same run:

- A word in every document: 102.8 ms median, 107.2 ms p95, against 80 ms (ladder and evidence 71.7 ms).
- A two-letter prefix: 108.5 ms median, 113.5 ms p95, against 80 ms (ladder and evidence 77.2 ms).
- A question: 122.6 ms median, 127.7 ms p95, against 120 ms (ladder and evidence 91.5 ms).

For these three, most of the time is in the ladder and evidence, not in the rest of the search.

## Boundaries

- No change to who may open or find what: the same rows are allowed and denied before and after, and a test that shows a denial is never weakened.
- No new index or migration without a measurement that shows it is needed.
- Timings record the machine's load. The quiet limit is set where this machine can reach it: DG-601's limit of 3 sits at its idle load (2.87 to 3.0 seen on 2026-12-20).
- A changed target is the owner's decision, recorded with the measured costs. It is never lowered quietly to pass.

## Milestones

- [ ] Where the 20 ms of the rest of a one-word search goes is measured per statement and per step of program work, on the 20,000-document fixture
- [ ] The rest of a one-word search costs well under 20 ms median, so that with the ladder and evidence the whole search meets 20 ms p95; or the owner sets a new one-word target from these measurements, recorded in this item
- [ ] The word in every document, the two-letter prefix and the question each meet their target (80, 80 and 120 ms p95), or the owner sets a new target for each, recorded in this item
- [ ] scripts/search-timing.mjs judges the targets at a load limit this machine reaches when idle, and a run under it is recorded here
- [ ] The same documents are allowed and denied as before, proven by the existing policy and search tests

## Linked research

No linked research yet.
