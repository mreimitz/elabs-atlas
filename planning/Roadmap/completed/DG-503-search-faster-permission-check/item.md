---
type: "Roadmap Item"
title: "Search: faster permission check for a results page"
description: "The permission check that the ranked search runs on a page of results costs at most about 5 ms, so a one-word search answers in about 20 ms with the check included."
tags: ["roadmap", "DG-503"]
timestamp: "2026-12-19T09:50:52Z"
status: "done"
depends_on: ["DG-480"]
mcp: "n/a: makes an existing search faster; adds no capability"
---

# Search: faster permission check for a results page

## Goal

The permission check that the ranked search runs on a page of results costs at most about 5 ms, so a one-word search answers in about 20 ms with the check included.

## Why it matters

DG-480 landed with its search statements at 15 ms but the whole search at about 52 ms median, because checking permissions for one page costs about 37 ms (owner decision 2026-12-01, Land now, speed up later).

## Milestones

- [x] The closure walk reads documents through an index, with no sequential scan
- [x] The role map and folder facts are reused warm within an epoch without a structured clone
- [x] The page check needs fewer savepoint round trips
- [x] The permission check's database statements (document id page, closure, prefetch, set) cost at most about 15 ms median together, and the policy page at most DG-480's 36.8 ms median, measured with scripts/search-timing.mjs (reworded from "the policy page costs at most about 5 ms and a one-word search meets DG-480's 20 ms median", lead 2026-12-19; the permission step's program work and the 20 ms whole search move to DG-601)
- [x] The same documents are allowed and denied as before, proven by the existing policy and search tests
- [x] The publication-bound slow path of DG-500's scope SQL is timed on a fixture with pinned parts and one document published many times, so its index lookup cannot answer, and bounded if it breaks DG-500's target (each statements median at most DG-500's before p95), still excluding at least what it excludes now (lead 2026-12-01, from the DG-500 review)

## Where the time goes (DG-480, 2026-12-01)

Measured by DG-480's builder with `scripts/search-timing.mjs` (median of 15 runs, one reused fixture; see DG-480's Timing section): the policy page costs 36.8 ms median, 51.2 ms p95. Of that, the closure walk takes about 8 ms with a sequential scan of `documents`, the record prefetch 4.2 ms, the JavaScript policy evaluation 9.6 ms (cached facts are structured-cloned) and the savepoint seam 3.7 ms. The search statements alone take 15.2 ms median.

## Boundaries

- No change to who may open or find what: the same rows are allowed and denied before and after, and a test that shows a denial is never weakened.
- No new index or migration without a measurement that shows it is needed.
- DG-500 (exact counts from stored closure targets) owns the scope SQL; this item owns the page check.

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)
