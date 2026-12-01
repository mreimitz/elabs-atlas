---
type: "Roadmap Item"
title: "Search: timeline and tag facets counted before the date range and per kind"
description: "The search answer's timeline and tag counts describe what the question finds before any date range, whichever stage of the ladder finds the rows, and per kind, so the search window's bars stay put while the range moves and sum to the open kind tab's count, as contract 3 of RS-38 defines."
tags: ["roadmap", "DG-514"]
timestamp: "2026-12-01T19:50:51Z"
status: "planned"
depends_on: ["DG-483"]
mcp: "in-item"
---

# Search: timeline and tag facets counted before the date range and per kind

## Goal

The search answer's timeline and tag counts describe what the question finds before any date range, whichever stage of the ladder finds the rows, and per kind, so the search window's bars stay put while the range moves and sum to the open kind tab's count, as contract 3 of RS-38 defines.

## Why it matters

The DG-483 review found that the server computes facets only after a stage finds rows (read-services.mjs ~3063, search-query.mjs ~1190-1250): a range that keeps nothing returns no timeline, a range can move the ladder to another stage with a different timeline, and the timeline spans all kinds. DG-480 shipped this defect; DG-483 lands with a temporary client cache that this item removes.

## Milestones

- [ ] Facets are counted before the date range and independent of which stage finds rows (defects a and b), with a DB test each and fail-without-fix proof
- [ ] Facets are counted per kind, so the timeline bars sum to the open kind tab's count (defect c), with a DB test and fail-without-fix proof
- [ ] find returns the same facet values to agents: a documented row in docs/managed-mcp.md and a contract version bump if its shape changes
- [ ] The DG-483 client timeline stopgap is removed, and a test fails if the client cache returns

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Defect evidence

- Found by the DG-483 review on 2026-12-01 (DG-483 log). DG-480 built the facets ([DG-480](../completed/DG-480-search-ranked-query/item.md)).
- Contract 3 of RS-38: the timeline is counted before the date range. The server computes facets after a stage finds rows, so (a) a range that keeps nothing returns no timeline, (b) a range can move the ladder to another stage with a different timeline, (c) the timeline spans all kinds while a kind tab shows one kind.
- Supervisor decision 2026-12-01: DG-483 lands with a marked temporary client cache; this item removes it. Built by a platform engineer after DG-483 lands.
