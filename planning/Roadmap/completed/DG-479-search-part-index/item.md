---
type: "Roadmap Item"
title: "Search: part index and word lexicon"
description: "Every searchable asset has a weighted search row and one row per part (section, element, flow, step, slide), kept current in the revision transaction, plus a lexicon of the corpus words, as contract 1 of RS-38 defines."
tags: ["roadmap", "DG-479"]
timestamp: "2026-11-30T21:03:22Z"
status: "done"
depends_on: ["DG-478"]
mcp: "n/a: storage and write path only; no reader and no tool changes in this item"
release: "unscheduled"
---

# Search: part index and word lexicon

## Goal

Every searchable asset has a weighted search row and one row per part (section, element, flow, step, slide), kept current in the revision transaction, plus a lexicon of the corpus words, as contract 1 of RS-38 defines.

## Why it matters

Ranking, evidence that names the place of a match, opening at the match and spelling correction all read this index; nothing else in the track can start without it.

## Milestones

- [x] Migration adds the vectors, the parts table and the lexicon with runtime grants
- [x] Writer runs in the revision and publication transactions and passes contract 1 acceptance
- [x] Resumable rebuild fills existing documents and reports progress

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run.

1. **Read first.** [Contract 1](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-part-index.md) whole; the reference implementation `scripts/spikes/rs38/search-reference.mjs` (`SCHEMA`, `fold`, `indexSource`, `lexiconWords`, `WEIGHTS`); `server/managed/migrations/044-*.sql` (today's `document_search_text`); `server/managed/search-text.mjs` and `server/managed/repositories/search-text.mjs` (where rows are written: revision save, `indexPublication`, `refreshHeadTitle`, `backfillSearchText`). Run `node scripts/spikes/rs38/ranking-proof.mjs` once: 25 of 25 must pass before any change (it uses PGlite, no server).
2. **Migration** (next free number). Columns on the document search row and the tables `document_search_parts` and `search_lexicon` exactly as contract 1 sections 3 to 5 name them; indexes as `SCHEMA` in the spike creates them (GIN on both vectors, GIN trigram on the lexicon word, the parts lookup index). Grants for the runtime role in `infra/azure/sql/20-runtime-grants.sql`; add the new tables to `scripts/tests/managed-db-roles.test.mjs`. Check: the migration applies on an empty database and on a copy with data (`pnpm dev` starts); the roles test passes.
3. **Parts of a source.** New `src/spec/search-parts.ts`: `export function searchPartsOfText(text: string, kind: string | undefined): SearchPart[]` with `SearchPart = { type, id, ordinal, label, body }` and the part types of contract 1 section 2 (`element`, `flow`, `step`, `root`, `section`, `lead`, `slide`, `scene`, `route`, `card`). Reuse the field functions of DG-478; rules R1 to R5 of the contract decide ids and labels. Export it through `server/managed/content-engine-entry.ts`. Check: unit test over `tests/fixtures/search/corpus.json`: for every fixture document the parts equal what `indexSource` of the spike produces (type, id, label, folded body).
4. **Writer.** In `server/managed/search-text.mjs`, beside `searchTextOf`: build the two vectors and the part rows and write them in the same transaction as the text row (rules W1 to W4 of the contract: head and publication rows, delete then insert of parts, title change, lexicon upsert). The writer never throws into the save: on failure it logs through the existing degraded logger and leaves `extracted = false`.
5. **Rebuild.** Extend the startup backfill to fill rows whose new columns are empty, in batches, under the existing advisory lock, resumable, logging progress every batch (contract 1 section 7).
6. **End checks.** New DB suite `scripts/integration/managed-search-part-index.test.mjs` (contract 1 acceptance: every rule W1 to W4, a rename, a publication, a delete, the rebuild after wiping the columns). Run it with `node scripts/test-managed-db.mjs --suite managed-search-part-index`. `pnpm gate`. Each test has fail-without-fix proof.

## Inputs

- [Contract 1: part index](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-part-index.md) (binding).
- `scripts/spikes/rs38/search-reference.mjs` (reference; copy SQL and constants from it, do not import a spike from production code).
- `tests/fixtures/search/corpus.json`.

## Decisions already taken

- PostgreSQL stays the search engine. Atlas calls no model and stores no model key, so there is no embedding or vector leg (concept D9; open point O2, default taken, not yet confirmed by the owner).
- Word forms: `simple` tokens plus `english` stems; a pack may add `german` (O1, default taken, not yet confirmed).
- A stage ranks the newest 1,000 matches (O6), fragments are a fallback only (O7), and the kinds `catalog-entry`, `theme`, `document-design` and `story-template` stay out of content results unless asked for by kind (O8). Defaults taken, not yet confirmed.
- Owner, 2026-11-30: kind tabs with counts, catalog entries after assets, the "Your copy" label, the timeline with the Updated/Created switch, owner avatars on rows, the tags chip and tags on the preview, Open and Open tab.

## Boundaries

- No reader: `GET /api/v1/search`, the palette and MCP `find` still use the old path after this item. That is DG-480.
- `server/managed/` never imports the local modules of `server/`.
- No new extension beyond `pg_trgm`, which migration 044 already requires.

## Stop conditions

1. The hosted PostgreSQL lacks a text search configuration the contract names.
2. Writing parts makes a save measurably slower than rule W4 allows (15 ms on the median save of a 20-part document): stop with timings.
3. A kind's source has no stable part id as rule R1 needs.

## Delivery track

[Search: order and how one orchestrator runs it](../../plans/2026-11-30-search-plan.md).
