---
type: "Research Output"
title: "Hosted read path concept, validated against best practice"
description: "The concept behind every hosted read today, its validation against established practice for multi-user document workspaces, and a target concept with options for the owner."
tags: ["research", "output", "RS-28", "performance", "authorization", "hosted"]
timestamp: "2026-12-20T04:59:11Z"
status: "draft"
---

# Hosted read path concept, validated against best practice

Date: 2026-11-08 · Trigger: the owner's request to rethink the whole concept behind the slow hosted reads and validate it against best practice, after the root-cause report of the same day. Evidence is in the [measurement note](../notes/2026-11-08-measurements-and-code-map.md); external references are in the [source reference](../sources/2026-11-08-external-references.md).

## 1. Summary for the owner

Atlas checks access the careful way: for every item it shows, it reads that item's folder chain, owners, grants and people from the database, one small statement at a time, and measures every row before reading it. Nothing is remembered between requests. The browser then asks for the open document again every second and loads pages in chains, one request after another.

Each of these choices was made for a good reason (correctness, fail-closed security, bounded memory). Together they are not how mature systems of this kind work. Established practice is the opposite on four points: decide access for a whole set at once, read in sets instead of row by row, tell the browser cheaply that nothing changed instead of re-reading, and push changes to open pages instead of polling. The security model itself (who may see what, the policy epoch, fail-closed reads) is sound and stays exactly as it is.

The target concept keeps the policy and changes how facts reach it. The expected effect at today's production size is pages that cost a handful of database statements instead of 50 to 300, and a product page that appears in well under a second instead of about three. Section 6 gives three sizes of this change for the owner to choose from; section 7 gives the order.

## 2. The concept as built

Seven design decisions shape every hosted read. File references point at the code that embodies each one.

1. **One access check per item, each loading its own facts.** `createFactsLoader(...).load(tx, {actor, action, resource})` builds a fresh "facts closure" for one resource: the actor, the folder chain up to the root (a recursive query or the transaction's memo), each folder's row, owners, grants and the grantee subjects ([facts.mjs](../../../../server/managed/facts.mjs), [read-services.mjs](../../../../server/managed/read-services.mjs) `factsFor`). A listing authorizes candidates one by one in id order and skips denied ones ([read-services.mjs](../../../../server/managed/read-services.mjs) `scanPage`). There is no set-valued facts API. The project list and the project page do the same per card and per referenced asset ([project-services.mjs](../../../../server/managed/project-services.mjs)).
2. **A pure policy evaluator.** `evaluatePolicy` and `effectiveFolderAccess` do no I/O; every decision is a function of a facts snapshot ([policy.mjs](../../../../server/managed/policy.mjs), [docs/managed-policy.md](../../../../docs/managed-policy.md)). This is the part to keep.
3. **Read budgets measured per row.** Before most rows are read, a separate statement re-serializes the row with a recursive PL/pgSQL function to learn its canonical size, and the request's byte ledger charges it ([read-models.mjs](../../../../server/managed/repositories/read-models.mjs) `size`, `readFolder`; [003-catalog-manifests.sql](../../../../server/managed/migrations/003-catalog-manifests.sql) `canonical_catalog_json`). A folder therefore costs about six statements, more with grants.
4. **One transaction per request, strictly sequential statements, nothing shared across requests.** Every read runs under `policy_state FOR SHARE`, statements go out one at a time in extended query mode without prepared names or pipelining ([postgres.mjs](../../../../server/managed/postgres.mjs)), and memoization lives inside one read transaction only; a write transaction (which the lock read uses) shares nothing between its two facts loads ([lock-services.mjs](../../../../server/managed/lock-services.mjs)). The only cross-request cache parses catalog text.
5. **Version-based ETags that never save work.** Every single-resource read returns an ETag made from the row version, but no API read answers `304 Not Modified` before doing the full read, and the browser never sends `If-None-Match` on API reads ([routes/domain.mjs](../../../../server/managed/routes/domain.mjs), [client.ts](../../../../src/managed/client.ts) `send` with `cache: "no-store"`). The two conditional answers that exist (design state, catalog images) are computed after the read.
6. **Polling instead of push.** Five independent pollers keep a page fresh: the open document every second for the first minute, then every ten ([document-refresh.ts](../../../../src/managed/document-refresh.ts)); the inbox every 15 s; comments every 20 s; the design state every 4 s; the catalog revision every 15 s; the lock every 20 s. The hosted server has no event stream, although the transactional outbox and its per-reader filter exist in code and are not mounted ([event-services.mjs](../../../../server/managed/event-services.mjs)).
7. **Pages load in chains.** A product page reads the document, then its revision, then the resolved product, and only then does each section start its own two-step read (document, then revision or snapshot); inline documents are sequential inside; the project page waits 400 ms before its first resolve ([product-page.tsx](../../../../src/managed/product/product-page.tsx), [project-page.tsx](../../../../src/managed/project/project-page.tsx), [inline-document.tsx](../../../../src/managed/project/inline-document.tsx)). The browser has no request cache; the navigation store is the only shared memory, and every route change re-reads the expanded folders ([navigation.tsx](../../../../src/managed/navigation.tsx), [store.ts](../../../../src/managed/store.ts)).

Measured consequence (production, 2026-11-08, 2.2 ms per statement): a navigation area costs 34 to 76 statements, a document list 145, a project list 114, a document read 50 to 87, a lock read 102 to 175, a project page 284; the product page is a chain of about 2.7 s before its pictures, and the document re-read repeats every 1.3 to 1.5 s. The database executes each request in under 40 ms; the time is the round trips.

## 3. Validation against established practice

| # | Principle | What established systems do | Atlas today | Verdict |
|---|-----------|-----------------------------|-------------|---------|
| V1 | Authorize sets, not items | Google's Zanzibar answers list questions by expanding relations over a consistent snapshot token, not by checking documents one at a time (Pang et al., USENIX ATC 2019). Oso's "list filtering" turns the policy into a filter the database applies in one query because a per-item yes/no "only enables filtering a collection already in the application". GitLab materializes `project_authorizations` per user and refreshes it on membership change because recomputing group inheritance per request was too slow. | One facts load per candidate; a page of 25 examines up to 100 candidates and loads each (`SCAN_EXAMINE_FACTOR`). The narrowing helper `folderRoles` already computes a role per folder but by one facts load per folder of the tenant. | **Change.** The policy epoch is Atlas's snapshot token; use it. |
| V2 | Batch and memoize per request | DataLoader: coalesce the keys one request needs into one batched read and cache them for the request; "never one query per row" (graphql-js docs). | Memo only inside a read transaction; a write transaction's two loads share nothing; set reads exist only for document rows (DG-160) and the whole tree (`prefetchTree`). | **Change.** Every repository read takes a set of ids; memo in every transaction kind, cleared by that transaction's own writes. |
| V3 | Bound by shape at write time | Immutable content gets its size at insert; reads are bounded by row-count limits, `LIMIT`, and statement timeouts. Re-measuring rows at read time is not a known pattern. | A separate size statement per folder, grant, subject and document row, each re-serializing the row in PL/pgSQL. | **Change.** Keep the byte ledger for revision content, catalog metadata and assets; replace it with count caps for fixed-shape rows. |
| V4 | Minimize round trips | Latency equals statements × round trip; use joins, `ANY($1)`, prepared statements; keep a statement budget per endpoint and assert it in tests (Django `assertNumQueries`, pytest-django `django_assert_max_num_queries`). | Strictly sequential single-row statements; no statement counts in logs or tests. | **Change.** Budgets per route (section 5.4) in tests and in the access log. |
| V5 | Cheap "unchanged" answers | RFC 9110 conditional requests: the client sends `If-None-Match`, the server compares a version and answers 304 without the body. | ETags exist; no API read compares before reading; the client disables caching. | **Change.** Version-first 304 for document, revision, published document, design, inbox count. |
| V6 | Push changes; poll as fallback | Collaborative apps deliver changes over SSE or WebSocket, fed by Postgres `LISTEN/NOTIFY` or an outbox tail, with a cursor for catch-up; polling only as a long-interval fallback. | Five pollers, the busiest a full document read every second. The outbox and its per-reader filter exist and are not mounted. | **Change.** One stream per tab over the existing outbox filter. |
| V7 | No request waterfalls; compose per page | TanStack Query's guidance: fetch independent data in parallel, and fix dependent requests by changing the API so one request returns what the page needs; cache answers and revalidate in the background (stale-while-revalidate). | Three-hop chains before any section renders; a 400 ms wait on the project page; no client cache; `cache: "no-store"`. | **Change.** Page-composed resolve answers, no first-load delay, a client query cache. |
| V8 | Consistent snapshot per request, fail closed | Zanzibar's zookies; snapshot reads; deny on missing facts. | `policy_state FOR SHARE` per transaction, epoch-bound cursors, pure evaluator, fail-closed facts. | **Keep.** This is the strongest part of the design. |
| V9 | Bounded reads | Page sizes, depth limits, member caps, timeouts. | Candidate, member, depth, node and byte caps; 5 s statement timeout. | **Keep** the caps; change only how bytes are measured (V3). |
| V10 | Size the machine after the statements | Round trips, not CPU, dominate at 5 to 10 concurrent sessions. | 1 vCPU, one replica, pool of 10, database executing in under 40 ms. | **Keep.** No infrastructure change before the statement counts drop. |

## 4. What stays unchanged

- The policy semantics and `evaluatePolicy`/`effectiveFolderAccess` as the single source of truth. The target feeds them differently; it does not rewrite a rule.
- The policy epoch, `policy_state FOR SHARE` per read transaction, epoch-bound cursors, and the contract rules "reauthorize each page" and "hidden items are never counted" ([docs/managed-platform-contract.md](../../../../docs/managed-platform-contract.md)).
- Fail-closed behaviour: missing or unavailable facts deny; an unauthorized actor is never told "unchanged".
- The bounded-read caps (candidates, members, depth, nodes) and the byte ledger for revision content, catalog metadata and assets.
- The write path, the migrations discipline and the one-transaction-per-request model.

## 5. Target concept

### 5.1 Facts as a set per request

The folder dimension of every decision (owners, grants, inherited or restricted boundaries) depends only on the folder tree and the actor. The target loads the tenant's tree once (folders, owners, grants, grantee subjects: the four set statements `prefetchTree` already issues) and evaluates `effectiveFolderAccess` in memory for every folder, giving the actor's role per folder. Because the epoch cannot advance while a read transaction holds `policy_state FOR SHARE`, a tree loaded under epoch *E* is valid for every transaction that observes *E*; the process keeps a small cache keyed by (tenant, epoch) for the tree and by (tenant, epoch, subject, identity version) for the role map, bounded (for example 64 trees, 512 role maps) and cleared on an epoch change. A tenant with more folders than `ROLE_MAP_FOLDERS` (5000) falls back to today's per-item ancestry walk.

The document dimension (owner, visibility, deletion, publication, copy lineage, asset grants) comes from the candidate rows themselves, read in one set statement per page, plus one set statement for asset grants where a collection needs them. With the role map and those rows in memory, `evaluatePolicy` runs per item with no I/O. Listings query candidates with the readability predicate pushed into SQL (`folder_id = ANY($readableFolders)` plus the row-level columns) so denied items never reach the page, then still evaluate every returned item in memory: the SQL filter decides what to read, the evaluator stays the authority. This keeps "hidden items are never counted" (they are filtered before paging) and makes the examine budget a safety net rather than the common path.

Single-item reads (document, revision, lock, publication) use the same cache: a document read becomes the session recheck, the document row, the head revision row and an in-memory decision.

Equivalence is proven, not assumed: a differential test runs every policy fixture through both paths (old per-item loads, new set path) and fails on any difference in the items a page returns or in a single decision.

### 5.2 Repository reads by set, memoized in every transaction kind

Every repository read that today takes one id takes a set (`WHERE id = ANY($1)`), and the budgeted facade memoizes within the request regardless of transaction kind. In a write transaction the memo is cleared by the transaction's own writes, so a recheck after a grant change sees the change. The lock read's two decisions (read and write) share one facts load.

### 5.3 Bounds by shape, measured once

Fixed-shape rows (folders, owners, grants, subjects, projections) are bounded by their count caps and schema limits; the per-row size statement goes away for them. Variable-size content keeps its exact byte accounting, taken from stored lengths or from the same statement that reads the row (an `octet_length` column), never from a second statement.

### 5.4 Round-trip budgets per route

Proposed budgets, to be fixed after the first measurement on the new path (the same stance DG-62 takes for its own thresholds):

| Route | Today (statements) | Target | Notes |
|-------|--------------------|--------|-------|
| navigation area (personal, public, catalog, shared) | 34–76 | ≤ 8 | session 2, epoch 1, tree from cache, children and tags in sets |
| documents list, 25 items | 145 | ≤ 10 | candidates filtered in SQL |
| projects list | 114 | ≤ 10 | cards from set reads |
| document read | 50–87 | ≤ 8 | re-read only on a change event |
| revision read | 97–171 | ≤ 12 | dependencies, assets and pins in sets; 304 path ≤ 4 |
| lock read | 102–175 | ≤ 10 | one facts load, two decisions |
| project page resolve | 284 | ≤ 20 | references resolved in sets |
| view counts, 100 ids | 188 | ≤ 6 | |
| catalog all | 231 | ≤ 10 | |

A regression test asserts each budget on the DB integration suite; the access log records statements and database milliseconds per request so production can be read the same way.

### 5.5 Freshness: cheap "unchanged", one change stream, polling as fallback

- **Conditional reads, for what one version describes.** Reads of a revision, a published document, a snapshot and the design state accept `If-None-Match`: the server rechecks the session, reads the version column in one statement, authorizes in memory from the cached role map, and answers 304 without loading content when the ETag matches. An unauthorized actor gets the same refusal as today, never 304. The client sends the last ETag and keeps the body on 304. The document read itself stays unconditional: its answer carries the caller's role, the owner's name, tags and placements that no single version column covers, and its ETag is also the `If-Match` token of every write, which stays exactly as it is. The stream below makes that unnecessary: a document is re-read only when a change event names it, so an idle page costs no document reads at all.
- **One change stream.** Mount the outbox stream (`GET /api/v1/events`, server-sent events, cursor = last delivered sequence) over the existing per-reader filter `listVisible`, woken by an outbox tail in the process (one small statement per second for the whole process; `LISTEN/NOTIFY` is the scale-up option). In stage 2 the stream carries `document.changed`, the one event type whose visibility rule exists today, and replaces the document poller: an event naming the open document (or a document the page shows inline) triggers one re-read. The lock heartbeat stays as it is (it is a lease, not a freshness poll). While the stream is down the document poll returns at a 30 s interval. The owner's adaptive-refresh decision of 2026-10-22 (changes visible within about a second) is kept and improved: a change arrives when it happens.
- **The other pollers.** Inbox, comments, design state and catalog revision have no event type today (inbox entries derive from publications and emit nothing by design). Stage 2 consolidates them to one 30 s cadence when the page is visible and stops them when it is hidden; stage 3 gives each its event type and visibility rule and moves it onto the stream.
- **Withheld event types.** `folder.policy.changed`, `publication.created`, `access.revoked` and `release.available` stay withheld by the filter (fail closed) until each has its own reader rule in [docs/managed-policy.md](../../../../docs/managed-policy.md); writing those rules is stage 3 work, and each is put to the owner with what the signal would reveal (for instance, that a policy changed somewhere) before it is delivered.

### 5.6 Page loading: compose per page, no waterfalls, remember answers

- The product and project resolve answers (`GET /api/v1/products/{id}`, `/projects/{id}`) carry, for every referenced asset, what its section needs to render in one request (head revision id, publication id, snapshot reference). A section therefore makes at most one request to show content, and sections load in parallel. The builder chooses between enriching the resolve answer and adding a page endpoint; the requirement is one hop per section.
- The project page's 400 ms wait applies only to later resolves (as the product page already does), never to the first.
- A document open fetches document, revision and snapshot in one hop where the server can answer them together (an `include` parameter is the builder's call).
- The browser keeps a query cache with stale-while-revalidate: returning to a page paints from the cache and revalidates with a conditional read. My recommendation is TanStack Query for page reads (the established library for exactly the dedup, staleness, focus-refetch and invalidation behaviours the client re-implements per feature today), leaving the navigation store as it is. This is my call (section 8); an in-house cache keyed by URL and ETag is the alternative.
- Navigation re-reads expanded folders on route change only while the change stream is down.

### 5.7 Cost visibility

Each access log line gets `dbStatements` and `dbMs`. The DB integration suite gains a statement-budget harness; a route over budget fails the gate. DG-62's load test uses the same counters.

## 6. Options for the owner

| Option | What changes | What the owner would notice | Risk and size |
|--------|--------------|-----------------------------|---------------|
| **A. Make today's design cheaper** | Sections 5.2, 5.3 and 5.7 only: set reads, memo everywhere, no per-row measuring, statement budgets. The per-item concept stays. | Navigation and lists about three to five times faster; the one-second document re-read and the product page chain remain. | Low; smallest (one delivery). Matches what DG-62 already names as "the remaining fix". |
| **B. Decide access once per request, read in sets** | A plus 5.1 and 5.4: the tree once per epoch, roles in memory, candidates filtered in SQL, budgets per route. | Every page a handful of statements; document and product loads about five times faster; polling and chains remain. | Medium; one or two deliveries; needs the differential proof. |
| **C. B plus modern freshness and page loading** | B plus 5.5 and 5.6: cheap unchanged answers, one change stream, pages composed in one hop, pages remembered between navigations. | The shape mature products have: pages appear at once, changes arrive when they happen, no visible re-loading. | Largest; three staged deliveries; the stream is new surface to review. |

Recommendation: **C, delivered in the order of section 7**, because A alone leaves the two symptoms the owner sees most (the re-loading document, the chained product page), and B's server part is also C's first stage.

## 7. Delivery order and acceptance

0. **Measure first.** Statement and millisecond counters per request in the log and the budget harness in tests, with today's numbers recorded as the baseline. Acceptance: every budgeted route has a failing test at today's count.
1. **Server reads (B).** Tree and role-map cache, set repository reads, memo in every transaction kind, count caps replacing per-row size statements, SQL-filtered candidates, the differential proof. Acceptance: every route within its 5.4 budget on the DB suite; the differential test green on all policy fixtures; the hosted browser proof green; production p95 of the measured routes under 150 ms.
2. **Freshness and pages (client and routes).** Conditional reads for revisions, published documents, snapshots and design state; the change stream mounted and reviewed for `document.changed`; the document poller replaced and the other pollers consolidated; resolve answers composed; the 400 ms first wait removed; the client query cache. Acceptance: at most one request per section after the resolve; the open document is re-read only when a change event names it; one stream per tab; production shows no document reads from an idle page.
3. **Events for the rest, and retire the safety nets.** Event types and reader rules for comments, design state, catalog revision, inbox and the withheld types; examine budget and navigation revalidation become fallbacks; DG-62 load test on the new path; budgets fixed as contract.

Ordering against neighbouring items: stages 0 and 1 depend on nothing else. [DG-332](../../../Roadmap/completed/DG-332-mcp-call-cost-and-refusals/item.md) (MCP call cost) edits the same facts loader; it and stage 1 never run in the same batch, and whichever lands second rebases, with stage 1's budget harness covering the MCP call-cost caps as well. Stage 2's navigation changes land after [DG-113](../../../Roadmap/completed/DG-113-retire-local-file-mode/item.md) step 2 has folded the sidebar, or DG-113 rebases if stage 2 lands first.

Each stage is one roadmap item, allocated on 2026-11-08 after the owner's approval: stage 0 [DG-336](../../../Roadmap/completed/DG-336-hosted-read-cost-counters/item.md), stage 1 [DG-337](../../../Roadmap/completed/DG-337-hosted-reads-access-once-per-request/item.md), stage 2 [DG-338](../../../Roadmap/completed/DG-338-hosted-freshness-and-page-loading/item.md), stage 3 [DG-339](../../../Roadmap/completed/DG-339-hosted-events-and-safety-nets/item.md); each depends on the one before. DG-62's "batching the facts loader" moves into DG-337.

## 8. Decisions

**Owner's decision (2026-11-08):** option C, the full rethink delivered in the stages of section 7. Options A and B are not pursued on their own; B's server work is stage 1 of C.

**Builder check (2026-11-08):** a fresh reviewer asked three questions before planning: which pollers the stream replaces and who writes the missing event types; what makes a document read "unchanged" given its ETag doubles as the write precondition; and the order against DG-332 and DG-113. All three are settled above as my calls.

**My calls, open to override:**

- Role maps live in process memory keyed by epoch, not in a materialized table. A table (GitLab's pattern) is the scale-up path if tenants ever exceed `ROLE_MAP_FOLDERS`.
- The stream is woken by an outbox tail, not `LISTEN/NOTIFY`, because one process tails once for everyone and needs no trigger or dedicated connection.
- The stream carries only `document.changed` in stage 2; every other event type stays withheld until its rule is written and the owner has accepted what it reveals (stage 3).
- 304 answers cover revisions, published documents, snapshots and design state only; the document read and its write-precondition ETag stay as they are.
- DG-332 and stage 1 never share a batch; stage 2's navigation work follows DG-113 step 2.
- TanStack Query for the client page cache rather than an in-house cache.
- Budgets in section 5.4 are proposals until the first measurement on the new path.

## 9. Left to the builder

- The exact SQL of the readability predicate per collection, and the shape of set reads in the repositories.
- Whether the resolve answers are enriched or a page endpoint is added (one hop per section is the requirement).
- The `include` shape for a document open.
- Cache sizes and eviction for trees and role maps.
- The stream's reconnection and cursor handling in the client, heartbeats under the server's 15 s socket timeout, and the fallback poll wiring.

# Citations

- Pang, R. et al., "Zanzibar: Google's Consistent, Global Authorization System", USENIX ATC 2019: https://www.usenix.org/conference/atc19/presentation/pang
- Oso, "List filtering": https://www.osohq.com/docs/develop/enforce/list-filtering and "Generate Django QuerySet filters using Oso's authorization policies": https://www.osohq.com/post/django-list-view
- GitLab, `project_authorization.rb` ("Smarter refreshing of authorized projects"): https://gitlab.com/gitlab-org/gitlab-ce/blob/333e39d4923b285dce21c65f2923f132c36f5bf7/app/models/project_authorization.rb and merge request 234950: https://gitlab.com/gitlab-org/gitlab/-/merge_requests/234950
- graphql-js, "Batching and caching with DataLoader" (N+1): https://graphql.org/learn/best-practices/#batching-and-caching
- Django, `assertNumQueries`: https://docs.djangoproject.com/en/stable/topics/testing/tools/#django.test.TransactionTestCase.assertNumQueries ; pytest-django `django_assert_max_num_queries`: https://pytest-django.readthedocs.io/en/latest/helpers.html#django-assert-max-num-queries
- RFC 9110, HTTP Semantics, section 13 (conditional requests): https://www.rfc-editor.org/rfc/rfc9110#name-conditional-requests
- TanStack Query, "Request Waterfalls": https://tanstack.com/query/latest/docs/framework/react/guides/request-waterfalls
- PostgreSQL, `LISTEN`/`NOTIFY`: https://www.postgresql.org/docs/current/sql-notify.html
- Project inputs: [DG-62](../../../Roadmap/DG-62-performance-harness/item.md) (measured 27 queries per decision, "batching the facts loader ... is the remaining fix"), [docs/managed-policy.md](../../../../docs/managed-policy.md), [docs/managed-storage.md](../../../../docs/managed-storage.md), [docs/managed-platform-contract.md](../../../../docs/managed-platform-contract.md), and the [measurement note](../notes/2026-11-08-measurements-and-code-map.md) of this topic.
