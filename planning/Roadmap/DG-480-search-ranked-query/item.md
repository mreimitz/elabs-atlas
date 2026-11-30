---
type: "Roadmap Item"
title: "Search: ranked query and the search answer"
description: "GET /api/v1/search answers from the part index with tiers, the stage ladder, evidence parts, counts, the timeline and tag counts, with scope enforced in SQL, as contracts 2 and 3 of RS-38 define."
tags: ["roadmap", "DG-480"]
timestamp: "2026-11-30T12:42:45Z"
status: "planned"
depends_on: ["DG-479"]
release: "unscheduled"
mcp: "follow-up DG-481"
---

# Search: ranked query and the search answer

## Goal

GET /api/v1/search answers from the part index with tiers, the stage ladder, evidence parts, counts, the timeline and tag counts, with scope enforced in SQL, as contracts 2 and 3 of RS-38 define.

## Why it matters

This is the step that makes search fast, ordered by relevance and honest about why a result is there; the modal and MCP find are thin readers of this answer.

## Milestones

- [ ] All 25 fixture cases pass through the HTTP route
- [ ] Authorization rules A1 to A6 hold in the managed DB suite
- [ ] Timing: p95 within contract 2 numbers at 20,000 documents
- [ ] Old answer fields stay for one contract version

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run.

1. **Read first.** [Contract 2](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-ranking-and-query.md) whole and sections 1 to 4 and 6 of [contract 3](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md); the [ranking proof](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-ranking-proof.md) (what was measured and the cost drivers found); `scripts/spikes/rs38/search-reference.mjs` (`queryWords`, `search`, `searchParts`, the constants); today's reader: `server/managed/read-services.mjs` (`search(input)`), `server/managed/repositories/read-models.mjs` (`searchScope`), the route `GET /api/v1/search` in `server/managed/routes/proposals.mjs`, `schema/managed-api.v1.json` (`SearchHit`), `src/managed/client.ts` (`searchDocuments`), `src/managed/guards.ts` (`SearchHit`, `parseSearchHit`, `PLANNED_OPTIONAL.SearchHit`).
2. **Port the fixture runner first.** New DB suite `scripts/integration/managed-search-ranked.test.mjs`: load `tests/fixtures/search/corpus.json` as real documents through the services, then for each case of `tests/fixtures/search/cases.json` call the service and compare first hit, `stage`, `corrected` and first part. All 25 fail now. This suite is the item's main check.
3. **Query module.** New `server/managed/search-query.mjs` holding the SQL of the spike's `search` and `searchParts`, with the constants exported from one place. Keep the shape that made it fast (contract 2 "Cost"): the tsquery as a direct parameter, the materialized candidate CTE, the newest-1,000 bound per stage, the infix stage only when no lexical hit, at most 8 statements, a 250 ms statement timeout.
4. **Scope in SQL, policy on the page.** The candidate statement joins the caller's scope (as `searchScope` builds it today) so no row outside it is ranked; the policy check then runs only for the hits of the returned page (rules A1 to A6). Never load policy for candidates.
5. **Ladder and evidence.** Stages `all`, `infix`, `corrected`, `any`, `none`; tiers 0 to 3; up to 3 evidence parts per hit with label ranges and snippet ranges; `missing` words in the any stage.
6. **Filters and facets.** `kinds`, `area`, `tags` (all given tags, case-insensitive), `dateField` with `from` and `to`, `titleOnly`, `sort`; `counts` per kind, `timeline` (at most 36 buckets, both arrays), `tagCounts` (at most 50), each computed over the matches before paging, by the counting rules of contract 2. Kinds `catalog-entry`, `theme`, `document-design`, `story-template` are left out unless asked for by kind.
7. **The answer.** The route answers the shape of contract 3 section 3; the old fields and the arguments `withoutTitleHits`, `excludeIds`, `withoutComments` stay for one contract version. Update `schema/managed-api.v1.json`, the client and the guards together; the palette keeps working unchanged on the old fields until DG-482.
8. **Timing.** A script (not a gate) that loads 20,000 synthetic documents as the spike's `--time` mode does and prints p50 and p95 for a title word, a common body word and a three-word question. Record the numbers in the item. Targets: 20, 80 and 120 ms p95.
9. **End checks.** `node scripts/test-managed-db.mjs --suite managed-search-ranked` plus the existing search suites `--list` names; `pnpm gate`; in `pnpm dev` the palette still finds documents. Each test has fail-without-fix proof (the proof document lists which rule each fixture case guards).

## Inputs

- [Contract 2](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-ranking-and-query.md) and [contract 3](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md) (binding).
- [Ranking proof](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-ranking-proof.md); `scripts/spikes/rs38/search-reference.mjs`, `scripts/spikes/rs38/ranking-proof.mjs`.
- `tests/fixtures/search/corpus.json`, `tests/fixtures/search/cases.json`.

## Decisions already taken

- PostgreSQL stays the search engine. Atlas calls no model and stores no model key, so there is no embedding or vector leg (concept D9; open point O2, default taken, not yet confirmed by the owner).
- Word forms: `simple` tokens plus `english` stems; a pack may add `german` (O1, default taken, not yet confirmed).
- A stage ranks the newest 1,000 matches (O6), fragments are a fallback only (O7), and the kinds `catalog-entry`, `theme`, `document-design` and `story-template` stay out of content results unless asked for by kind (O8). Defaults taken, not yet confirmed.
- Owner, 2026-11-30: kind tabs with counts, catalog entries after assets, the "Your copy" label, the timeline with the Updated/Created switch, owner avatars on rows, the tags chip and tags on the preview, Open and Open tab.

## Boundaries

- No UI change and no MCP change (DG-482 and DG-481).
- Comment hits keep today's path and shape (`comments` on the first page); DG-486 changes them.
- No snippet or match computed in the browser from here on: the answer carries the ranges.

## Stop conditions

1. A fixture case cannot pass without changing its expected value: stop, do not edit `cases.json`.
2. p95 at 20,000 documents is above twice a target after the cost rules of step 3 are in place.
3. An authorization rule (A1 to A6) would need policy for more rows than the page.

## Delivery track

[Search: order and how one orchestrator runs it](../plans/2026-11-30-search-plan.md).
