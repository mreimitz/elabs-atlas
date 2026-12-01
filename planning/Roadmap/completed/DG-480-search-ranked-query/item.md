---
type: "Roadmap Item"
title: "Search: ranked query and the search answer"
description: "GET /api/v1/search answers from the part index with tiers, the stage ladder, evidence parts, counts, the timeline and tag counts, with scope enforced in SQL, as contracts 2 and 3 of RS-38 define."
tags: ["roadmap", "DG-480"]
timestamp: "2026-12-01T09:28:51Z"
status: "done"
depends_on: ["DG-479"]
mcp: "follow-up DG-481"
release: "unscheduled"
---

# Search: ranked query and the search answer

## Goal

GET /api/v1/search answers from the part index with tiers, the stage ladder, evidence parts, counts, the timeline and tag counts, with scope enforced in SQL, as contracts 2 and 3 of RS-38 define.

## Why it matters

This is the step that makes search fast, ordered by relevance and honest about why a result is there; the modal and MCP find are thin readers of this answer.

## Milestones

- [x] All 25 fixture cases pass through the HTTP route
- [x] Authorization rules A1 to A6 hold in the managed DB suite
- [ ] Timing: p95 within contract 2 numbers at 20,000 documents
- [x] Old answer fields stay for one contract version

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run.

1. **Read first.** [Contract 2](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-ranking-and-query.md) whole and sections 1 to 4 and 6 of [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md); the [ranking proof](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-ranking-proof.md) (what was measured and the cost drivers found); `scripts/spikes/rs38/search-reference.mjs` (`queryWords`, `search`, `searchParts`, the constants); today's reader: `server/managed/read-services.mjs` (`search(input)`), `server/managed/repositories/read-models.mjs` (`searchScope`), the route `GET /api/v1/search` in `server/managed/routes/proposals.mjs`, `schema/managed-api.v1.json` (`SearchHit`), `src/managed/client.ts` (`searchDocuments`), `src/managed/guards.ts` (`SearchHit`, `parseSearchHit`, `PLANNED_OPTIONAL.SearchHit`).
2. **Port the fixture runner first.** New DB suite `scripts/integration/managed-search-ranked.test.mjs`: load `tests/fixtures/search/corpus.json` as real documents through the services, then for each case of `tests/fixtures/search/cases.json` call the service and compare first hit, `stage`, `corrected` and first part. All 25 fail now. This suite is the item's main check.
3. **Query module.** New `server/managed/search-query.mjs` holding the SQL of the spike's `search` and `searchParts`, with the constants exported from one place. Keep the shape that made it fast (contract 2 "Cost"): the tsquery as a direct parameter, the materialized candidate CTE, the newest-1,000 bound per stage, the infix stage only when no lexical hit, at most 8 statements, a 250 ms statement timeout.
4. **Scope in SQL, policy on the page.** The candidate statement joins the caller's scope (as `searchScope` builds it today) so no row outside it is ranked; the policy check then runs only for the hits of the returned page (rules A1 to A6). Never load policy for candidates.
5. **Ladder and evidence.** Stages `all`, `infix`, `corrected`, `any`, `none`; tiers 0 to 3; up to 3 evidence parts per hit with label ranges and snippet ranges; `missing` words in the any stage.
6. **Filters and facets.** `kinds`, `area`, `tags` (all given tags, case-insensitive), `dateField` with `from` and `to`, `titleOnly`, `sort`; `counts` per kind, `timeline` (at most 36 buckets, both arrays), `tagCounts` (at most 50), each computed over the matches before paging, by the counting rules of contract 2. Kinds `catalog-entry`, `theme`, `document-design`, `story-template` are left out unless asked for by kind.
7. **The answer.** The route answers the shape of contract 3 section 3; the old fields and the arguments `withoutTitleHits`, `excludeIds`, `withoutComments` stay for one contract version. Update `schema/managed-api.v1.json`, the client and the guards together; the palette keeps working unchanged on the old fields until DG-482.
8. **Timing.** A script (not a gate) that loads 20,000 synthetic documents as the spike's `--time` mode does and prints p50 and p95 for a title word, a common body word and a three-word question. Record the numbers in the item. Targets: 20, 80 and 120 ms p95.
9. **End checks.** `node scripts/test-managed-db.mjs --suite managed-search-ranked` plus the existing search suites `--list` names; `pnpm gate`; in `pnpm dev` the palette still finds documents. Each test has fail-without-fix proof (the proof document lists which rule each fixture case guards).

## Timing (2026-12-01, fix round 1, re-timed)

`node scripts/search-timing.mjs <URL of a throwaway PostgreSQL 16 on 127.0.0.1>`: 20,000 generated documents and 200,000 parts as the proof generates them, a caller who reads half of the folders, a page of 20, 3 warm-up runs then 15 timed runs per case. With 15 runs the p95 is the slowest run. One run is the ladder and the evidence statement in one read transaction, each leg bounded in a savepoint (`tx.bounded`), plus the policy page: the service's own search for a page of 20 over 25 real published documents the caller reads (role map, scope, ladder, policy step, evidence, hit tags, facets in their own transaction). The script prints the ladder and evidence alone too, which is what the first measurement timed. One kept database, re-timed with the script fixed (below), Docker Desktop on the development Mac, load average 5 to 6.

| Case | Query | Stage | Median | p95 | Ladder and evidence alone (median, p95) | Target p95 |
| --- | --- | --- | --- | --- | --- | --- |
| one word | a title word (24 titles, 2,944 documents) | all, capped | 51.8 ms | 56.7 ms | 15.2, 18.3 ms | 20 ms |
| two words | the first two words of a title | all | 47.6 ms | 51.7 ms | 12.9, 14.9 ms | 20 ms |
| three words | its first three words (10 matches) | all | 45.3 ms | 49.5 ms | 10.6, 12.5 ms | 20 ms |
| a word in every document | 20,026 documents | all, capped | 103.8 ms | 110.7 ms | 58.3, 60.8 ms | 80 ms |
| a two-letter prefix | `fo` while typing | all, capped | 109.7 ms | 116.2 ms | 63.4, 66.2 ms | 80 ms |
| a typo | one letter changed | corrected | 58.2 ms | 66.5 ms | 23.4, 26.8 ms | 120 ms |
| a question | eight words, three of them in the corpus | any, capped | 139.5 ms | 145.4 ms | 90.1, 91.8 ms | 120 ms |

The policy page alone: 36.8 ms median, 51.2 ms p95 over 105 runs. The same database timed with the script of the first measurement (commit 71e14a7f, ladder and evidence only, each leg its own transaction): a title word 14.1 and 15.1 ms, a common body word 44.3 and 46.4 ms (the new code: 15.2 and 18.3, and 45.6 and 47.6 for the same word), a three-word query 11.7 and 12.8 ms.

The first table of this round (one word 118.7 ms median, 529.7 ms p95) was not a 4x regression of the code. It summed the policy page into each case where the first measurement had timed the ladder alone; its p95 of 15 runs was one run under a load burst (load average 12 to 15, at times 40 to 60); and the timing script built a new policy fixture (a folder and 25 documents) on every run, so a reused database grew a folder per run and the policy page rose from 38 to 53 ms over 11 folders (fixed: one fixture per database, reused; the two- and three-word title and the common word are now picked the same way on every load). Measured per statement, the ranked ladder for one word costs 1 to 2 ms more than at 71e14a7f: the facets statement's safe-row checks (two index probes per candidate up to the 1,000-row bound, about 1.5 ms, owner decision 2026-11-30) and the savepoint seam (4 round trips per leg against the old transaction's 5). Sequential scans stay off inside the savepoint; no leg waits on a lock.

What the policy page costs: about 36 ms for 25 hits, the same policy step as the legacy search plus the ranked ladder and its seam (on one small database, the same 25 hits: legacy 26.1 ms, ranked 33.9 ms median). Per set, not per hit: the role map (two statements per folder unless another request of the epoch already read the tree), the dependency closure walk (8 to 10 ms, a sequential scan of `documents` because the planner expects 1,000 pairs), prefetch (4 ms), and about 10 ms of JavaScript (facts copied with `structuredClone`, model validation, projection). A 20 ms p95 for one to three words would need that page under about 5 ms: an indexed closure walk, a warm role map, no per-search copies of cached facts, and the seam's round trips merged. None of it is in this item. Deviation (owner, 2026-12-01, "Land now, speed up later"): the timing milestone is not met; the p95 of one, two and three words stays above twice the target (stop condition 2), the measured numbers above stand, and [DG-503](../../DG-503-search-faster-permission-check/item.md) speeds up the policy page.

The first measurement (2026-11-30, 40 and 100 rounds, before the cost rules) gave a title word 26.4 ms median, 40.7 ms p95; a common body word 89.3 and 107.7 ms; a three-word question 25.0 and 34.9 ms. Two cost rules came out of it (title word 246 ms, common word 319 ms p95 before them):

- The planner chose a sequential scan for a word in most documents, which reads every `tsv` out of line; the facets statement spent 140 ms there, the body statement up to 640 ms. Every search leg now runs with sequential scans off, inside its savepoint (`tx.bounded`); the index finds the same rows in 5 ms.
- The candidate CTE keeps the columns the scope, filters and bound read, so no match is read twice (about 10 ms less per statement).

## Inputs

- [Contract 2](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-ranking-and-query.md) and [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md) (binding).
- [Ranking proof](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-ranking-proof.md); `scripts/spikes/rs38/search-reference.mjs`, `scripts/spikes/rs38/ranking-proof.mjs`.
- `tests/fixtures/search/corpus.json`, `tests/fixtures/search/cases.json`.

## Decisions already taken

- PostgreSQL stays the search engine. Atlas calls no model and stores no model key, so there is no embedding or vector leg (concept D9; open point O2, default taken, not yet confirmed by the owner).
- Word forms: `simple` tokens plus `english` stems; a pack may add `german` (O1, default taken, not yet confirmed).
- A stage ranks the newest 1,000 matches (O6), fragments are a fallback only (O7), and the kinds `catalog-entry`, `theme`, `document-design` and `story-template` stay out of content results unless asked for by kind (O8). Defaults taken, not yet confirmed.
- Owner, 2026-11-30: kind tabs with counts, catalog entries after assets, the "Your copy" label, the timeline with the Updated/Created switch, owner avatars on rows, the tags chip and tags on the preview, Open and Open tab.
- Owner, 2026-11-30, "Safe now, exact later": counts, the timeline and tag counts take only the rows the scope alone decides, those without pinned parts, catalog sources or a copy origin (the policy's own closure checks of the indexed revision), so they never count a document the caller cannot open; they may undercount until DG-500 makes them exact.
- Owner, 2026-12-01, "Land now, speed up later": the item lands with the timing measured below; the timing milestone is not met and stays unticked (a recorded deviation), and [DG-503](../../DG-503-search-faster-permission-check/item.md) speeds up the policy page.

## Boundaries

- No UI change and no MCP change (DG-482 and DG-481).
- Comment hits keep today's path and shape (`comments` on the first page); DG-486 changes them.
- No snippet or match computed in the browser from here on: the answer carries the ranges.

## Stop conditions

1. A fixture case cannot pass without changing its expected value: stop, do not edit `cases.json`.
2. p95 at 20,000 documents is above twice a target after the cost rules of step 3 are in place.
3. An authorization rule (A1 to A6) would need policy for more rows than the page.

## Delivery track

[Search: order and how one orchestrator runs it](../../plans/2026-11-30-search-plan.md).
