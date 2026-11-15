---
type: "Research Note"
title: "Measurements and code map of the hosted read path (2026-11-08)"
description: "Statement counts per route, the production page waterfall, and where in the code each cost arises."
tags: ["research", "note", "RS-28", "performance", "hosted"]
timestamp: "2026-11-08T10:13:54Z"
status: "draft"
---

# Measurements and code map of the hosted read path (2026-11-08)

Evidence behind the [concept output](../outputs/2026-11-08-hosted-read-path-concept.md). Statement counts were taken locally with `pg_stat_statements` on the hosted server (`pnpm dev`) against a workspace of representative size, then reset; the production figures come from the browser's network log against the live image `atlas--v1-261108-12230` and from the database's query statistics. The production database answers over a private endpoint at about 2.2 ms per statement round trip and executes each request in under 40 ms in total, so latency is statements × round trip. Production holds 192 folders and 87 products.

## Statements per request (local hosted server)

| Route | Statements |
|-------|-----------:|
| `GET /api/v1/personal` | 53 |
| `GET /api/v1/public` | 55 |
| `GET /api/v1/shared` | 76 |
| `GET /api/v1/catalog-area` | 34 |
| `GET /api/v1/projects` | 114 |
| `GET /api/v1/documents` (25 items) | 145 |
| `GET /api/catalog/all` | 231 |
| `GET /api/v1/stats/views` (100 ids) | 188 |
| `GET /api/v1/projects/{id}` | 284 |
| `GET /api/v1/documents/{id}` | 50–87 |
| `GET /api/v1/documents/{id}/revisions/{rid}` | 97–171 |
| lock read | 102–175 |

## Production product page waterfall

document read 0.45 s → revision read 0.74 s and references → lock 0.73 s, references again, visit → product resolve at 1.6 s → published picture and "used in" at 1.9–2.7 s. Afterwards the document read repeats every 1.3–1.5 s (the one-second poll plus its own duration) for the first minute.

## Where the statements come from (server)

- **Per-item facts load.** `createFactsLoader` in [facts.mjs](../../../../server/managed/facts.mjs) (`load`, one per actor/action/resource); `factsFor` in [read-services.mjs](../../../../server/managed/read-services.mjs) builds a new loader per call. A folder load reads the ancestry (recursive CTE in `walk`, or the transaction's tree when `prefetchTree` ran), then per folder: a size statement, the folder row, the owners/grants union, a subject read per owner (memoized), and per grant a size statement plus the grant row ([read-models.mjs](../../../../server/managed/repositories/read-models.mjs) `readFolder`, `size`). About six statements per folder, more with grants.
- **Listings.** `scanPage` in read-services.mjs authorizes candidates one by one (`SCAN_EXAMINE_FACTOR` 4 × 100 candidates examined at most). Navigation areas (`personal`, `curatedArea`, `shared`) never build the tree, so each child folder walks its own ancestry. `folderRoles` (DG-245 narrowing) does call `prefetchTree` but then runs one facts load per folder of the tenant.
- **Projects.** [project-services.mjs](../../../../server/managed/project-services.mjs) resolves every referenced asset with its own document read and publication or head facts load; cards do the same per row.
- **Lock reads.** [lock-services.mjs](../../../../server/managed/lock-services.mjs) runs two full loads (`document.read`, then `document.write`) inside a write transaction, where the memo is off (`sharedReads: false` in [service-context.mjs](../../../../server/managed/service-context.mjs)).
- **Size statements.** `size(table, id, max)` issues `SELECT octet_length(canonical_catalog_json(to_jsonb(t)))::bigint ... WHERE id=$1`; `canonical_catalog_json` is the recursive PL/pgSQL function of [003-catalog-manifests.sql](../../../../server/managed/migrations/003-catalog-manifests.sql). The folder row is then read again with the same function in its `WHERE`.
- **Sequential statements.** [postgres.mjs](../../../../server/managed/postgres.mjs) awaits each `client.query` in extended mode with no name (no prepared statements) and no pipelining; a pending counter forbids concurrent statements in one transaction. Pool of 10 per replica ([postgres-options.mjs](../../../../server/managed/postgres-options.mjs)), one replica, 1 vCPU.
- **Caches.** Memo maps live in WeakMaps keyed by transaction (read-models.mjs `transactionReads`, `transactionPrefetch`, `transactionTrees`); only read transactions share. The only cross-request cache is the catalog parse cache ([catalog-cache.mjs](../../../../server/managed/catalog-cache.mjs)). The policy epoch is `policy_state.epoch` ([001-foundation.sql](../../../../server/managed/migrations/001-foundation.sql)), locked `FOR SHARE` by every read and advanced by policy mutations.
- **Conditional reads.** `protectedRead` in [routes/domain.mjs](../../../../server/managed/routes/domain.mjs) sets `ETag` after the read and never checks `If-None-Match`; [routes/catalog.mjs](../../../../server/managed/routes/catalog.mjs) answers 304 for the design state only after running the read.
- **Indexes.** `folders_parent_scan(parent_id,id)`, `folder_grants_principal(tenant_id,principal_type,object_id,folder_id)`, `folder_owners_subject(subject_id,folder_id)`, `documents_folder_scan(folder_id,id)` and the visibility/owner scans exist; there is no closure or path table, so ancestry is a recursive CTE or the in-memory tree.
- **Event outbox.** `event_outbox` with a per-reader filter `listVisible` in [event-services.mjs](../../../../server/managed/event-services.mjs); its route is not mounted ("`subscribeEvents` stays target-only until its stream slice is reviewed"). No `LISTEN`, `NOTIFY`, SSE or WebSocket in the hosted server.

## Where the requests come from (client)

- **Pollers.** Document follower every 1 s for the first minute, then 10 s, `cache: "no-store"`, no `If-None-Match` ([document-refresh.ts](../../../../src/managed/document-refresh.ts)); inbox count every 15 s while visible ([inbox-button.tsx](../../../../src/managed/inbox-button.tsx)); comments every 20 s while shown ([comments/store.ts](../../../../src/comments/store.ts)); design state every 4 s with `If-None-Match` ([design-overrides.ts](../../../../src/catalog/design-overrides.ts)); catalog revision every 15 s ([catalog-service.ts](../../../../src/catalog/catalog-service.ts)); lock view every 20 s, holder beat 10 s, asking poll 5 s ([presence-store.ts](../../../../src/presence/presence-store.ts)).
- **No request cache.** `send` in [client.ts](../../../../src/managed/client.ts) uses `cache: "no-store"` and throws on any non-OK status, so it could not handle a 304; no query library is installed. Ad-hoc memos exist per feature (navigation store, compiled-text LRU, search cache, watch and audience maps, reader marks).
- **Navigation.** Four area loads in parallel on mount, then the Personal root's documents (three parallel requests per folder listing) and the folder index paged up to 20 pages ([navigation.tsx](../../../../src/managed/navigation.tsx), [store.ts](../../../../src/managed/store.ts)); every route change re-reads the first page of each expanded folder; `refreshAll` after most actions reloads the areas, the index and every loaded folder.
- **Product page.** Open (document, then revision and snapshot in parallel) → resolve at once on first read → each section: `useHeadRevision` (document read) → figure (snapshot); documentation and inline documents: document read then revision; "used in" in parallel ([product-page.tsx](../../../../src/managed/product/product-page.tsx), [inline-document.tsx](../../../../src/managed/project/inline-document.tsx)). Every head change seen by the poll re-resolves after 400 ms.
- **Project page.** Same open, then a 400 ms wait even on the first resolve ([project-page.tsx](../../../../src/managed/project/project-page.tsx)), then the About card and releases as sequential inline reads.
- **Push.** The only `EventSource` is the retiring local mode's workspace stream ([workspace-events.ts](../../../../src/state/workspace-events.ts)); hosted code says "Hosted hosts have no change events".

## Recorded reasons for today's choices

- Per-item authorization: [read-services.mjs](../../../../server/managed/read-services.mjs) ("Every item a page returns is still authorized on its own"), [project-services.mjs](../../../../server/managed/project-services.mjs) ("Every read and write is authorized here, per item, for the caller").
- No cross-transaction caches: [facts.mjs](../../../../server/managed/facts.mjs) ("No cross-transaction caches"); read-models.mjs history comments record the production defects of 2026-10-12 (a page of 25 cost about 1,700 statements) and 2026-11-03 (an MCP call re-read the caller's subject dozens of times) that led to the transaction-scoped memo.
- Polling: [document-refresh.ts](../../../../src/managed/document-refresh.ts) ("Owner decision 2026-10-22, adaptive refresh"); inbox, comments and catalog comments all say no event stream exists.
- Sequential page reads: [document-open.ts](../../../../src/managed/document-open.ts) ("Every request costs a database round trip in production, so the page never waits for one read only to learn what the next one needs"): the intent is right, the sections after the resolve do not follow it.
- [DG-62](../../../Roadmap/DG-62-performance-harness/item.md) recorded on 2026-10-20 that one decision costs about 27 queries and 28 ms and that "batching the facts loader for many documents is the remaining fix".

# Citations

- Measurements: this session's local `pg_stat_statements` run on the hosted server and the production network log of 2026-11-08 (recorded in the session, not stored in the repository).
- Code references as linked above; the code map was compiled by two read-only exploration passes over `server/managed/` and `src/managed/` on 2026-11-08 and spot-checked by hand.
