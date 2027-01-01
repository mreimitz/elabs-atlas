---
type: "Research Note"
title: "Asset lineage at enterprise scale: performance and scale design"
description: "Specialist design pass for asset lineage from the performance perspective: a workload model with the query that measures the real graph, statement and latency budgets per path, query strategies (walk upstream at read, counters and a stored reach figure downstream, no closure table), the expensive moments (a hub is published, a confirmation lapses, a bulk import), permissions at scale, caching and replicas, caps with the sentence the interface shows, a proof plan with fourteen tests, eleven ranked risks and five spikes. Read-only study; every figure is a target."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T13:40:00Z"
status: "review"
---

# Asset lineage at enterprise scale: performance and scale design

Design pass for RS-53, 1 January 2027. Read-only study of the repository at `842c9619f`. Nothing was run, nothing was changed.

**How to read this.** Every statement is marked:

- **FACT**: read in the repository, with the file.
- **ASSUMPTION**: a number I chose. It must be checked against a real installation.
- **JUDGMENT**: my design opinion.

Every latency number below is a **target**, not a measurement. No lineage code exists to measure.

---

## 0. The six findings that shape everything

| # | Finding | Mark |
| --- | --- | --- |
| 1 | **Upstream is small and bounded. Downstream is not.** A document pins at most 99 items, an embed tree holds at most 60 embeds and 3 include levels, and the policy refuses a closure past 1,000 nodes or depth 32. So "what is this made of" can always be walked at read time. "What do I reach" has no bound: one hub can reach half the installation. The two directions need different strategies | FACT for the caps (`server/managed/document-pins.mjs` `MAX_DOCUMENT_PINS = 99`; `docs/managed-platform-contract.md` line 843; `server/managed/facts.mjs` `FACTS_LIMITS`). JUDGMENT for the conclusion |
| 2 | **"Follows the latest" is already resolved at read time.** The `live` view of a revision or a publication "shows each part's current publication" and marks `changedSinceApproval`. A pin stores the exact revision; the live view ignores it for display. So a hub publish already writes nothing per follower | FACT (`docs/managed-platform-contract.md` line 843, "Resolving references for a reader (DG-137 D5)") |
| 3 | **The edge index is per document pair, not per version.** `reference_edges` holds one row per (source, role, target). A new publication of the target changes no edge row. Only the source's own save or publish rewrites its rows, at commit | FACT (`docs/managed-storage.md`, "Reference index (schema 27)"; `server/managed/migrations/027-reference-edges.sql`) |
| 4 | **Standing can be a clock comparison, not a write.** If "Needs review" is derived from a stored due date, then a lapse writes nothing, on the asset or downstream. The nightly job only tells people | JUDGMENT |
| 5 | **The contract forbids counts of things the caller cannot read, with exceptions.** "No inaccessible total counts" is a stated rule. Used in has "no totals". But a whiteboard answers a bare `unreadableCount`, and the design impact report counts the whole tenant "with no title, no owner and no id". Whether "used in 14,000" may be a true total decides whether the count is O(1). **This is an owner decision** | FACT (`docs/managed-platform-contract.md` lines 102, 898 and 899; `server/managed/design-impact.mjs` header) |
| 6 | **The platform is not at the target size yet.** One replica by design, pool of 10 connections, product policy N4 says "a handful of concurrent users", the only load proof is ten sessions, the change stream is off on real deployments, and search misses its own time targets | FACT (`docs/managed-deployment.md` line 74; `server/managed/postgres-options.mjs`; `PRODUCT.md` line 203; `planning/Roadmap/DG-62-performance-harness/item.md`; contract line 124; `planning/Roadmap/DG-624-search-rest-under-20ms/item.md`) |

---

## 1. Workload model

### 1.1 What the repository fixes today (FACT)

| Limit | Value | Where |
| --- | --- | --- |
| Distinct items one document pins | 99 | `server/managed/document-pins.mjs` |
| Embed directives per resolved tree | 60 | contract line 843 |
| Include depth | 3 | contract line 843 |
| Policy closure: depth, nodes, bytes | 32, 1,000, 12 MB | `server/managed/facts.mjs` `FACTS_LIMITS` |
| Read budget per request: nodes, edges, candidates | 5,000, 10,000, 100 | `server/managed/facts.mjs` `FACTS_READ_BUDGET` |
| Folders the in-memory role map handles | 5,000, then a slower path | `server/managed/role-map-cache.mjs` `ROLE_MAP_FOLDERS` |
| Used in: candidates examined per page, page size | 200, 1 to 100 | `server/managed/used-in-services.mjs` |
| Home "used in" count | capped at 50 sources | `server/managed/home-published-services.mjs` `USED_IN_COUNTED` |
| Part change notice: people told | 200 | `server/managed/notification-services.mjs` `NOTIFICATION_RECIPIENT_CAP` |
| Design impact: followers counted per kind | 500, then `complete: false` | `server/managed/design-impact.mjs` |
| Change stream: per person, per process | 8, 500 | `server/managed/event-stream.mjs` `EVENT_STREAM_LIMITS` |
| Stream wake-up, fallback rescan | 1 s, 30 s | same |
| Database pool per replica | 10 (1 to 50) | `server/managed/postgres-options.mjs` |
| Statement timeout, bounded search leg | 5 s, 250 ms | `postgres-options.mjs`; `server/managed/search-query.mjs` `STATEMENT_MS` |
| Database round trip in production | about 2.2 ms per statement | contract, "Route statement budgets" |
| Largest search timing fixture | 20,000 documents | `scripts/search-timing.mjs` |

### 1.2 Sizes to design for (ASSUMPTION, all of it)

| Quantity | Typical (M) | Large (L), the design point | Break test (XL) |
| --- | --- | --- | --- |
| Live assets, all kinds | 20,000 | 200,000 | 1,000,000 |
| Folders | 500 | 3,000 | 5,001 (past the role map) |
| Accounts; online; editing | 1,000; 100; 20 | 5,000; 500; 100 | as L |
| Distinct published edges | 80,000 | 1,200,000 | 6,000,000 |
| `reference_edges` rows (head and publication) | 160,000 | 2,400,000 | 12,000,000 |
| Mean parts per asset that has any | 6 | 6 | 6 |
| Most parts on one asset | 99 (fixed) | 99 | 99 |
| In-degree: median, p90, p99 | 0, 3, 40 | 0, 3, 40 | same shape |
| Hubs (over 1,000 direct users) | 5 | 50 | 250 |
| Largest hub, direct users | 5,000 | 50,000 (a theme, a logo, a product icon) | 250,000 |
| Largest hub, everything downstream | 8,000 | 100,000 (half the installation) | 500,000 |
| Upstream depth: typical, deepest real | 3, 6 | 3, 6 | 32 (the policy cap) |
| Publications per day; peak per minute | 200; 2 | 2,000; 10 | 20,000; 100 |
| Hub publications per day | 2 | 20 | 200 |
| Saves per second at peak (100 editors) | 2 | 10 | 10 |
| Asset opens per second: sustained, burst | 5, 15 | 50, 150 (people plus assistants) | 500 |
| Searches per second (people plus `find`) | 1 | 10 | 100 |
| Open streams | 150 | 1,000 (500 people, two tabs) | 2,000 |
| Assets whose confirmation falls due per day (180-day interval) | 110 | 1,100 steady; 200,000 on one day after a bulk import | |

**What this means for sizing (JUDGMENT).** The index for L is about 2.4 million narrow rows, a few hundred megabytes with its two indexes. Storage is not the problem. Fan-out and the event loop are.

**The live probe says the real graph is thin today (FACT).** Three sampled assets had 0, 1 and 1 users and one owner. `planning/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-built-today-and-live-probe.md`, row P7. The model above describes where the feature is meant to take an installation, not where one is.

### 1.3 The one query that measures the real graph

An operator runs it as a read-only role, off-peak. It returns one JSON row with counts only: no id, no title, no name. It is safe to send back.

**JUDGMENT, and untested:** I wrote it from the schema in `027-reference-edges.sql` and the column names used in `server/managed/home-published-services.mjs` and `used-in-services.mjs`. Spike 1 runs it.

```sql
SET LOCAL statement_timeout = '120s';
WITH RECURSIVE
live AS (          -- one row per pair: the source's current publication uses the target
  SELECT e.source_document_id AS s, e.target_document_id AS t
    FROM public.reference_edges e
    JOIN public.documents sd ON sd.id = e.source_document_id AND sd.deleted_at IS NULL
    JOIN public.documents td ON td.id = e.target_document_id AND td.deleted_at IS NULL
   WHERE e.role = 'publication' AND e.publication_id = sd.publication_id
     AND e.source_document_id <> e.target_document_id
   GROUP BY 1, 2),
indeg  AS (SELECT t AS id, count(*)::int AS n FROM live GROUP BY t),
outdeg AS (SELECT s AS id, count(*)::int AS n FROM live GROUP BY s),
lvl(id, depth) AS ( -- height above the leaves; UNION drops repeats, so a lattice cannot explode
  SELECT i.id, 0 FROM indeg i WHERE NOT EXISTS (SELECT 1 FROM live l WHERE l.s = i.id)
  UNION
  SELECT l.s, lvl.depth + 1 FROM lvl JOIN live l ON l.t = lvl.id WHERE lvl.depth < 32)
SELECT json_build_object(
  'assets_live',        (SELECT count(*) FROM public.documents WHERE deleted_at IS NULL),
  'assets_published',   (SELECT count(*) FROM public.documents
                          WHERE deleted_at IS NULL AND publication_id IS NOT NULL),
  'folders',            (SELECT count(*) FROM public.folders),
  'edge_rows',          (SELECT count(*) FROM public.reference_edges),
  'edges_live',         (SELECT count(*) FROM live),
  'edges_across_owners',(SELECT count(*) FROM live l
                           JOIN public.documents a ON a.id = l.s
                           JOIN public.documents b ON b.id = l.t
                          WHERE a.owner_id IS DISTINCT FROM b.owner_id),
  'assets_used',        (SELECT count(*) FROM indeg),
  'in_degree',          (SELECT json_build_object(
                           'p50', percentile_disc(0.5)  WITHIN GROUP (ORDER BY n),
                           'p90', percentile_disc(0.9)  WITHIN GROUP (ORDER BY n),
                           'p99', percentile_disc(0.99) WITHIN GROUP (ORDER BY n),
                           'max', max(n)) FROM indeg),
  'out_degree',         (SELECT json_build_object(
                           'p50', percentile_disc(0.5)  WITHIN GROUP (ORDER BY n),
                           'p99', percentile_disc(0.99) WITHIN GROUP (ORDER BY n),
                           'max', max(n)) FROM outdeg),
  'hubs_over_100',      (SELECT count(*) FROM indeg WHERE n > 100),
  'hubs_over_1000',     (SELECT count(*) FROM indeg WHERE n > 1000),
  'top_20_by_kind',     (SELECT json_agg(x) FROM (
                           SELECT d.kind, i.n FROM indeg i
                             JOIN public.documents d ON d.id = i.id
                            ORDER BY i.n DESC LIMIT 20) x),
  'max_depth',          (SELECT max(depth) FROM lvl),
  'assets_per_depth',   (SELECT json_object_agg(depth, c) FROM (
                           SELECT depth, count(*) AS c FROM (
                             SELECT id, max(depth) AS depth FROM lvl GROUP BY id) m
                            GROUP BY depth) h)
) AS lineage_shape;
```

**JUDGMENT.** Ship the same counts as a line of a daily job, in the manner of the existing `db-telemetry` job (FACT: contract, "Daily jobs and the scheduler port (DG-403)"). Then every installation reports its own shape, and "how much reuse do we have" stops being unanswerable. The probe note calls that gap out itself (FACT: probe note, "Limits").

**What the query does not see (FACT).** `reference_edges` indexes document and diagram pins, whiteboard placements and board parts. Catalog pins live in a second table, `catalog_reference_edges` (`docs/managed-storage.md`, "Catalog pin index (schema 58)"). Themes and designs are followed through a resolver and have no edge rows (`server/managed/design-impact.mjs` scans documents instead). So the three most likely hubs, a catalog part, a theme and a design, are outside the index today. See risk R4.

---

## 2. The hot paths and their budgets

**Conventions used (FACT).** A statement budget counts every round trip of the route, BEGIN, the policy lock and COMMIT or ROLLBACK included. The identity transaction is not in the row; production adds 5 to 6 statements for it. A new budget is a row in `scripts/integration/managed-statement-budget-rows.mjs` and in the contract table, changed in the same commit. Contract, "Route statement budgets".

**Reference points (FACT).** Document read 8. Revision read 12. Views for 100 ids 9, and the owner accepted that 9 is "the access decision itself". Published read 33. Project page 20.

| Path | Statements (fails above) | p50 | p95 | Payload cap | Notes |
| --- | --- | --- | --- | --- | --- |
| **A. Strip** on every asset open | 8 (target), 9 | 40 ms | 100 ms | 2 KB | Its own request, after first paint. Never inside `GET documents/{id}`, whose row stays at 8 |
| **B. Graph**, first answer | 14 | 80 ms | 200 ms | 60 nodes, 120 edges, 64 KB | Focus, all of upstream within caps, downstream level 1 grouped |
| B2. Graph, expand one node or group | 10 | 50 ms | 150 ms | 50 nodes, 32 KB | Cursor-paged like Used in |
| **C. Impact** before publishing | 14 | 100 ms | 300 ms | 32 KB | Counts by level and by owner, first names. A hub answers from a stored figure |
| C2. The publish write itself | the existing write row, plus 0 | unchanged | unchanged | | One more row, written by a trigger, no extra round trip |
| **D. Journey**, the publisher's view | 10 | 50 ms | 150 ms | 16 KB | Following, held, behind, as three numbers and a paged list of the exceptions |
| D2. Publish to another person's open page | 0 new writes per follower | 2 s | 5 s across replicas | event: ids only | The existing `publication.created` event |
| **E. Search**, use count and standing in ranking | plus 0 | plus 3 ms | plus 10 ms | plus 120 bytes per hit | Two indexed columns joined inside the ranking statement |
| E2. Search, "a part needs review" mark on the page | plus 1, bounded at 250 ms | plus 5 ms | plus 15 ms | | On time-out the mark says "not checked", never "fine" |
| **F. MCP** lineage read | as A, B or C, plus the key check | 60 ms | 200 ms | 24 KB default, 64 KB cap | Same fields in every `find` item at no extra statement |

**How the strip fits 8 (JUDGMENT).** BEGIN, policy lock, session, folder tree (warm from the role map), the asset's records as a set, its publications, one lineage statement, ROLLBACK. The lineage statement is one SQL text with CTEs: the upstream walk, the stored counts, the holds.

**Latency arithmetic (JUDGMENT).** 8 route statements plus 5 for identity is 13 round trips, about 29 ms of database time at 2.2 ms each. That leaves about 10 ms of program time inside the 40 ms median.

**Capacity check (JUDGMENT).** At 150 strips a second over 3 replicas, each replica serves 50 a second. Each holds a connection about 20 ms, so the strip uses about one connection of the pool of 10. The strip is not the pool's problem. The graph and impact reads are heavier, but rare: assume 1 graph per 20 opens.

---

## 3. Query strategy per path

### 3.1 The three tools

| Tool | What it is | Cost to read | Cost to keep current | Use for |
| --- | --- | --- | --- | --- |
| **Walk** | A recursive CTE over `reference_edges`, with `UNION` (not `UNION ALL`), a depth cap and a `LIMIT` | Proportional to the nodes reached | None | Upstream always. Downstream of small assets |
| **Closure table** | One row per (ancestor, descendant, depth) | One index range scan | Every new edge multiplies: descendants of the source times ancestors of the target. A delete needs path counts | Rejected, see 3.3 |
| **Counters** | One row per asset with a few numbers | One primary-key lookup | One recount per changed target, off the request | Counts on hot paths and in ranking |

### 3.2 Upstream: "made of", and the weakest part

| | Option 1: walk at read (recommended) | Option 2: store a "weakest upstream" value per asset |
| --- | --- | --- |
| Read cost | 1 statement, typically under 30 nodes, at most 1,000 | 0 extra |
| Write cost | none | A lapse or a withdrawal on a hub rewrites every asset downstream: up to 100,000 rows |
| Correct after a part republishes with different parts | yes, by construction | only after a recompute |
| In SQL ranking | no | yes |
| Verdict | **Use it.** Bounded by caps that exist | Only as a later, eventually consistent extra if "hide results with a weak part" becomes a filter |

The walk: start at the asset's current publication rows (or head rows for an author), follow `source -> target` through each target's own current publication, `UNION` to drop repeats, stop at depth 8 for display (32 is the policy's limit) and at 200 nodes.

**Index needed.** The primary key already leads with the source (FACT: `027-reference-edges.sql`). No new index for upstream.

**A known trap (FACT).** The search's stored closure is "a function of the row's revision": it stores only immutable edges and walks the pinned revisions (`docs/managed-storage.md`, "Search closures (schema 120)"). The lineage walk is different: it follows each part's *current* publication. The two can disagree after a part changes its own parts. **JUDGMENT:** keep them apart and say so in the contract. The stored closure answers "as approved" and access. The walk answers "live".

### 3.3 Downstream: "used in" and "what do I reach"

| | A. Walk at read | B. Closure table | C. Counters plus a stored reach for hubs (recommended) |
| --- | --- | --- | --- |
| Strip on a normal asset | 1 statement, under 5 ms | under 2 ms | 1 lookup |
| Strip on the 50,000-user hub | 50,000 index entries plus a join: 50 to 200 ms. **Too slow for every open** | under 2 ms | 1 lookup |
| All levels from that hub | 100,000 nodes: 200 ms to 1 s | a count over 100,000 rows: 20 to 50 ms | 1 lookup, with "as of" time |
| Rows stored at L | none | about 3 to 20 million (ASSUMPTION: 15 to 100 upstream nodes per asset) | 200,000 small rows |
| Writes when one asset adds one reference | 1 edge row | up to (its downstream) times (the target's upstream) rows | 1 queue row |
| Worst write | none | adding a part *to a hub* inserts a row for everything downstream of the hub: 100,000 rows in one commit | one background recount |
| Concurrency risk | none | high: two saves that extend the same paths | low |
| Verdict | for assets under the hub threshold | **rejected**: it is the cascade the design must avoid | **use it** |

**The recommended shape (JUDGMENT).**

1. `lineage_counts (document_id primary key, direct_published, direct_head, reach, owners, levels jsonb, complete, computed_at)`. Derived. Rebuilt from the edges. Not in the backup, like every other derived index here (FACT pattern: `reference_edges`, search closures).
2. `lineage_dirty (document_id primary key, since)`. The edge trigger adds the *target* with `ON CONFLICT DO NOTHING` when it inserts or deletes an edge row. Insert-only, one row per target however many sources changed. This is the `part_change_notices` pattern: a queue row in the writing transaction, drained right after commit and by a daily job (FACT: `docs/managed-storage.md`, "Part change notices (schema 158)"; contract, "Owner inbox").
3. The drain recounts each dirty target: `direct_*` by an index-only scan of `reference_edges_target`; `reach` by a capped walk. A hub is recounted at most once every 5 minutes.
4. The reader takes small numbers live and large numbers stored: a count with `LIMIT 1000` in the lineage statement is exact up to 999 and always current. Past that, the stored figure answers, with its time.

**Why the counter is not updated in the saving transaction (FACT plus JUDGMENT).** The edge rows are written at commit, after the `event_clock` lock. The target has no foreign key on purpose, because a key check would lock a document "another transaction may hold `FOR UPDATE`" (`docs/managed-storage.md`, "Reference index"). An `UPDATE` of the hub's counter row at commit would take exactly that kind of lock, on the most contended row there is. A queue insert takes none.

**Index needed.** `reference_edges_target (target_document_id, source_document_id, role)` exists (FACT). For the count by owner add one covering index, or carry `source_owner_id` on the edge row. Spike 2 decides from the plan.

### 3.4 Impact before publishing

| | Option 1: walk now, capped | Option 2: stored figure plus a live first level (recommended) |
| --- | --- | --- |
| Normal asset | exact, under 50 ms | same, the stored path is not used |
| Hub | stops at 5,000 nodes or 250 ms and says "at least 5,000" | total and levels from `lineage_counts`; level 1 grouped by owner in one aggregate statement |
| Freshness | now | total as of the last recount, at most 5 minutes old, shown as such |
| Risk | the dialog waits on the slowest query in the product | a stale total |

The publish button never waits for the count. The count arrives into the dialog. The write stays inside its existing write budget.

**Precedent (FACT).** The design impact report already does this for themes: counts for the whole tenant, a cap of 500 per kind, `complete: false` past it, samples only among what the reader may read, and a report that "could not tell everyone" when over budget (`server/managed/design-impact.mjs`).

### 3.5 The journey of a change

State of one use, derived at read, no stored status:

| State | Rule | Cost |
| --- | --- | --- |
| Following (arrived) | no hold row | total minus the other two |
| Held | a row in `reference_holds (source, target, publication)` that names an older publication | index on target; holds are rare |
| Behind | the source's own sealed publication names an older version and is shown "as approved", or an export | a join on the edge's `publication_id`, paged |

"Has my change arrived" is then three numbers from one statement, and a paged list of only the held and the behind. A hub with 50,000 followers and 40 holds reads 40 rows.

**JUDGMENT.** Do not track which *person* has seen the new version. That is one write per reader per publish and it buys nothing the three numbers do not.

### 3.6 Standing

Derived, per asset, from five stored facts:

| Standing | Rule |
| --- | --- |
| Withdrawn | in the trash with a publication |
| Replaced | `replaced_by` is set |
| Draft | no current publication |
| Needs review | published and `now() > review_due_at` |
| Confirmed | published and confirmed and `now() <= review_due_at` |
| Published | published, never confirmed, and the folder sets no interval |

| | Option 1: a stored `review_due_at` (recommended) | Option 2: interval read from the folder tree at every read |
| --- | --- | --- |
| Read | one column | in memory from the role map, but SQL ranking needs the intervals passed in |
| Indexable, usable in ranking | yes | no |
| A lapse | no write | no write |
| The folder's interval changes | a batched background update of that subtree | nothing |
| A move to a folder with another interval | one row, in the move | nothing |
| Verdict | **use it** | simpler writes, but search cannot rank or filter on it |

**Where to store it (JUDGMENT).** In a side table `document_trust (document_id primary key, confirmed_at, confirmed_by, review_due_at, replaced_by)`, not on `documents`. FACT: "Document and proposal aggregate updates advance their versions" (`docs/managed-storage.md`, "Transactions, invariants and events"). A bulk update of `documents` would move every version and break every open editor's `If-Match`.

**Index.** `document_trust (review_due_at)` for the nightly digest.

### 3.7 Search

- **Ranking (JUDGMENT).** Join `lineage_counts` and `document_trust` by primary key inside the existing ranking statement. Add to `scoreSql` a capped, logarithmic gain for use (for example up to 15 % at 1,000 uses) and a factor for standing. Count recency from `greatest(confirmed_at, published_at)`, not from the last write. FACT: today the score is text rank times a recency gain of up to 20 % over 180 days times 10 % for a publication (`server/managed/search-query.mjs`, `RECENCY_GAIN`, `RECENCY_DAYS`, `PUBLISHED_GAIN`). FACT: on the probed installation every asset carried one update time after a bulk operation, so recency said nothing (probe note, P3).
- **Ranking uses the asset's own standing, not the weakest upstream (JUDGMENT).** The weakest upstream is not in SQL (3.2). It is shown as a mark on the page of hits, from one batched walk for the page's 20 roots.
- **The count in a hit.** Today `usedIn` is counted per caller in one statement over the page's ids (FACT: `usedInStatement`, `server/managed/search-query.mjs`). With 20 hubs on a page that statement touches a million index entries. Cap it per target with a `LATERAL ... LIMIT 1000`, as Home already does with 50 (FACT: `USED_IN_SQL`, `server/managed/home-published-services.mjs`).

---

## 4. The expensive moments

### 4.1 A hub is published and thousands follow

**Goal: the publish costs the same for 0 and for 50,000 followers.**

| What could fan out | Today (FACT) | Design (JUDGMENT) | Cost at publish |
| --- | --- | --- | --- |
| Followers' pins | Not touched. The live view resolves the current publication at read | Keep. "Follow" is never a re-seal | 0 |
| Followers' edge rows | Not touched: edges name the pair, not the version | Keep | 0 |
| Followers' search rows and closures | Not touched: written only when the follower itself saves or publishes | Keep. The follower's text index does not change when a part does | 0 |
| The hub's own rows | One search row, its parts, its closure, its edges as a source, in the transaction | Keep | constant |
| Drawn previews | Story thumbnails are drawn on demand as the person who asked, `no-store`. There is no stored preview to invalidate (contract line 330) | If a preview cache is ever added, key it by a **lineage stamp**: a hash of the resolved (part, publication) pairs. A new publication changes the stamp, and the old entry is simply never asked for again | 0 |
| Notices | One queue row. The drain after commit writes inbox entries for at most 200 people, then logs `notification-fanout-truncated` | Keep the cap for pushed entries. Add a **pull**: "parts of my assets that changed since I looked", computed at read from my own assets joined to their targets' current publications. Person 201 is then told too, at no write cost | 1 row |
| Live pages | One `publication.created` outbox row. Each open stream filters it for its own reader at delivery | Keep. An open page knows its upstream ids from the strip and refreshes when an event names one | 1 row |
| Caches | none | One version bump if a cache exists (section 6) | 0 or 1 |
| Counts | none | None: a new publication of the target changes no count | 0 |

**The gap the pull closes (FACT).** Past 200 people "the rest get no entry". Owners of diagram and component sources get none at all (contract, "Owner inbox"; RS-53 concept, gap G8). For a governance feature that is the wrong default at hub size.

**The one real cost that remains (FACT plus JUDGMENT).** Delivery. Every stream checks every event against its reader's access, 4 scans at a time per process, 100 events per page. One hub publish is one event times 1,000 streams: 1,000 policy decisions spread over the replicas, once. That is fine. It is the ordinary save traffic of 100 editors that loads this path, and that belongs to DG-654 and DG-658, not to lineage.

### 4.2 A confirmation lapses on a hub

| Step | Cost |
| --- | --- |
| The hub's standing turns to "Needs review" | 0 writes. The clock passed `review_due_at` |
| Every asset downstream shows "a part needs review" | 0 writes. Each asset's strip walks its own upstream and finds it |
| The hub's owner is told | 1 row in "What needs you", from the nightly job |
| Downstream owners are told | Not pushed. They see it where they work. A daily digest row per owner is the most that is ever written |
| The owner confirms | 1 row updated. Everything downstream is clean at the next read |

No path here is proportional to the number of followers.

### 4.3 A bulk import or migration touches everything

| Risk | Rule (JUDGMENT) |
| --- | --- |
| Every import commit recomputes its own edges | Already so, per source, at its own commit (FACT). Keep |
| The dirty queue floods | It cannot grow past one row per target. Drain in batches of 500 targets, rate-limited, under an advisory lock so one replica works (FACT pattern: the search backfill, batches of 50, `pg_try_advisory_xact_lock`) |
| Reach figures of hubs recomputed thousands of times | Debounce: a hub is recounted at most every 5 minutes, and once at the end |
| Everything becomes "Confirmed today" | **An import never sets `confirmed_at`.** It carries the source's value or leaves it empty. Only a person's or an assistant's confirm action, or a publish, sets it. This is the lesson of probe P3 |
| Everything falls due on the same day six months later | The digest is one row per owner per day, whatever the count. Optionally spread due dates by up to 10 % of the interval, by a hash of the id. Owner decision |
| The new tables on an existing installation | Add-only migration, NULL first, backfilled at start in resumable batches, with a marker row, and the old answers until the marker is set (FACT pattern: `search_index_state.backfilled_at`, `parts_built_at`) |

### 4.4 Nightly review-interval expiry for a folder tree

- **No standing is written at night.** The job `review-due` (a daily job in the existing scheduler: repeat-safe, ledger in the database, FACT) reads `document_trust` where `review_due_at` fell between the last run day and today, groups by owner, and writes at most one row per owner.
- **Bound.** One indexed range scan, paged by 1,000. At L, 1,100 assets on a normal night. After a cliff, 200,000 assets still produce at most one row per owner: 5,000 rows.
- **A folder's interval changes.** The only bulk write in the design: recompute `review_due_at` for the subtree in batches of 1,000, in the background, with progress shown to the administrator. At L and the root folder that is 200 batches, a few minutes. Until it finishes, assets show their old due date. Say so in the dialog.

---

## 5. Permissions at scale

**The rule (FACT).** A reference grants nothing. Every part is authorized separately for the caller in the same read transaction (contract line 843). An unknown and an unreadable item look the same.

### 5.1 What the repository already does, to reuse

| Technique | Where | Reuse for lineage |
| --- | --- | --- |
| The caller's role in every folder, decided once per request, from a tree cached per policy epoch | `server/managed/role-map-cache.mjs`, DG-337 | Every lineage read starts here |
| Readability pushed into the candidate query: `folder_id = ANY(readable)` plus the visibility columns | DG-337 milestone 4; `usedInStatement` | The walk and the counts take the readable folder set as a parameter |
| Records loaded as sets, then the unchanged policy in memory per item | `prefetch` in `home-published-services.mjs`; the views batch: 100 ids in 9 statements | The graph's nodes |
| The policy still decides every row that is shown | DG-480 rule A2; DG-500 | The SQL only leaves out, it never lets in |
| A conformance test runs the policy engine and the SQL over the same data | DG-500 milestone 3; DG-337 differential proof | Required for lineage too |
| Skip a source whose folder is unreachable before loading any content | `reach()` in `used-in-services.mjs` | The expand and list pages |

### 5.2 The plan for one graph answer

1. Decide the role map (0 to 1 statements, warm).
2. One walk statement returns node ids, edges, and for each node its folder, owner, kind and visibility. Nodes outside the readable set are folded **inside the statement** into a bare number per level.
3. Set-load the records of the candidate nodes: documents, publications, grants. 2 to 3 statements.
4. Evaluate the policy in memory for each candidate. A node that fails joins the bare number.
5. Answer names for what passed, a number for the rest.

**Cost (FACT plus ASSUMPTION).** DG-480 measured 9.6 ms of policy evaluation for a page of 25 before DG-503 removed a structured clone: about 0.4 ms per item. ASSUMPTION: 0.1 to 0.4 ms per node now. So 60 nodes cost 6 to 24 ms of event-loop time, and 200 nodes 20 to 80 ms. That is why the first answer is capped at **60 nodes** and the hard cap is **200**. Spike 3 measures the real number.

**Single-asset grants (FACT).** The search scope "leaves out more than the policy where the policy would still allow (an asset grant)" (`docs/managed-storage.md`, "Search closures"). The lineage prefilter must add the caller's own asset grants to the readable set, or a person will not see a part that was shared with them directly.

**Past 5,000 folders (FACT).** The role map gives up and the per-folder path returns. **JUDGMENT:** there the graph names at most 25 nodes per request and answers numbers for the rest, and says why.

### 5.3 When to answer a count instead of names

| Situation | Answer |
| --- | --- |
| The caller cannot read the node | a number per level, never an id, title, kind or owner |
| A level has more than 12 nodes | groups by owner, each with a count, 50 names per page inside a group |
| Deeper than downstream level 2 | a number per level; names on demand |
| A leg ran out of time or hit a cap | "at least N", with the reason |
| The installation is past the role map's bound | numbers, and 25 names |
| The owner of a node the caller cannot read | never named. The design impact counts "carry no title, no owner and no id" (FACT) |

### 5.4 The open decision: may a count include what the caller cannot read?

| | Scoped counts only (today's Used in rule) | True totals as bare numbers (the whiteboard and design-impact precedent) |
| --- | --- | --- |
| "Used in 14" means | 14 that *you* may read | 14, some of which you may not open |
| Cost on the strip | one scoped count, capped at 1,000: up to 1,000 index entries joined to `documents` | one lookup |
| Cost in search ranking | cannot be ranked on; only shown, one statement per page | a join, free |
| Leak | none | that uses exist, and how many. No name |
| Honest for the publisher | no: an owner who reads 3 of 14,000 users sees "3" and publishes | yes |

**JUDGMENT.** The publisher and the owner must see the true total, or the feature fails at its purpose. For other readers either works. The cheapest consistent rule: **everyone who may read the asset sees the total as a bare number; names only for what they may read.** That is exactly the whiteboard rule, "given to everyone who may read the board, so that whoever deletes a frame knows that others show it" (FACT: contract line 899). It needs the owner's yes, because it amends "No inaccessible total counts".

---

## 6. Caching and replicas

### 6.1 Rules already set (FACT)

- Atlas stores nothing in Redis that may not be lost. Redis down: reads and saves go on. Every key has an expiry and holds no personal data beyond ids. One module wraps Redis. (`planning/Roadmap/DG-654-redis-and-shared-limits/item.md`)
- "Nothing about access is cached between reads" on the change stream (contract line 124, owner rule 2026-11-12).
- A 304 runs the same permission check as its 200 (contract, budget table notes).
- Several replicas each run their own tail over the shared outbox (contract line 124). So events already cross replicas through PostgreSQL.

### 6.2 What goes where

| Data | Where | Key | Lifetime | Invalidated by | Why |
| --- | --- | --- | --- | --- | --- |
| Edges | PostgreSQL, `reference_edges` | | | the source's commit | The truth. Exists |
| Counts and reach | PostgreSQL, `lineage_counts` | primary key | until recounted | the dirty queue's drain | One lookup, joined into a statement the route already sends. Redis would save nothing: the cost is the round trip, not the lookup |
| Standing facts | PostgreSQL, `document_trust` | primary key | | confirm, publish, move | Must be exact and indexable |
| Folder roles and tree | per process (exists) | tenant, policy epoch | until the epoch moves | a policy change | FACT: already so; its verdict across replicas belongs to DG-654's inventory |
| Upstream structure of an asset, ids only | **not cached in v1** | | | | The walk is one statement of a few milliseconds. A cache would need a bump on every publication, and it would break "read your own publish". Revisit only if spike 2 shows the walk over 10 ms at p95 |
| Reach of a hub | Redis, optional, later | `lin:1:{tenant}:reach:{asset}` | 10 minutes | overwritten by the recount | Only if the stored row proves too slow, which I do not expect |
| Stream wake-up | Redis publish/subscribe | `evt:1:{tenant}` | none, a ping | every commit that writes an outbox row | Cuts the 1 s tail wait to tens of milliseconds. Lost pings cost latency only: the 1 s tail and the 30 s rescan stay |
| "One recount per hub at a time" | PostgreSQL advisory lock | hash of the asset id | the transaction | | The repository's own pattern. No Redis needed for correctness |
| MCP and stream limits counted once | Redis | DG-654's keys | per limit | | Lineage adds MCP reads to limits that must already be shared |
| Access decisions | **never cached across requests** | | | | Owner rule |

**JUDGMENT.** Lineage v1 needs Redis for nothing but the wake-up ping and the shared limits DG-654 already brings. That is a strength: the feature is correct with Redis down.

### 6.3 What a user will notice

| Moment | What they see | Why |
| --- | --- | --- |
| I publish, then open my asset on another replica | The new version, at once | All replicas read one PostgreSQL. ASSUMPTION: no read replicas. If read replicas are ever added, lineage reads after one's own write must go to the primary |
| I add a reference, then look at the part's "used in" | Correct at once up to 999. On a hub, the total may lag by seconds, and shows "as of 12:04" | Small counts are live; large ones are stored |
| I publish a hub and watch the journey | Numbers at once. Other people's open pages update within 2 to 5 s | The event tail |
| The stream is down or refused (over 500 per process) | Pages catch up within 30 s | FACT: the browser polls every 30 s only while the stream is down |
| A replica dies with 1,000 streams on two replicas | 500 people fall back to polling until a replica returns | FACT: 429 past 500 per process. **JUDGMENT:** run 3 replicas at L, so that the loss of one still leaves room for 1,000 streams |

**A dependency to state plainly (FACT).** The change stream is off on real deployments unless `ATLAS_EVENT_STREAM_ENABLED` is exactly `true`; the Azure template does not set it. The live journey needs it on. Without it the journey is a 30-second poll.

---

## 7. Caps and graceful limits

| Cap | Default | Hard limit | What the UI shows at the cap |
| --- | --- | --- | --- |
| Upstream depth shown | 8 | 32 (the policy's) | "Deeper parts not shown" with a way to open the deepest node |
| Upstream nodes in one answer | 60 | 200 | "+ 140 more parts", grouped by kind |
| Downstream levels with names | 2 | 3 | Level 3 and beyond as numbers: "Level 3: 2,310 assets" |
| Siblings drawn individually | 12 | 50 | "+ 1,240 more, by owner": the top 8 owners with counts, then "others" |
| Names per page inside a group | 50 | 100 | "Show more", cursor-paged like Used in |
| Exact live count | up to 999 | | "1,000+" and the stored total "about 14,200, as of 12:04" |
| Reach walk for the stored figure | 100,000 nodes or 2 s | | "More than 100,000", `complete: false` |
| Time per statement leg | 250 ms | 5 s (the statement timeout) | "Still counting. At least 5,000 so far." Then the number arrives |
| Whole request | 1 s | | "Could not finish. Showing what was found. Try again" |
| Nodes the caller cannot read | | | "3 parts you cannot open", one number per level |
| Payload | 64 KB graph, 2 KB strip | | never reached if the node caps hold |
| MCP answer | 24 KB | 64 KB | `complete: false`, `reason`, and the call that continues |

### 7.1 The rule that no answer may look like "nothing exists"

FACT: on a live installation a two-word search returned no items with `partial: true`, and its hint began "No document matches even one of the words" before saying it ran out of time. An assistant that reads the first sentence builds a duplicate (probe note, P4).

Every lineage answer carries three fields, on every surface and over MCP:

| Field | Values |
| --- | --- |
| `complete` | `true` or `false` |
| `reason` (when false) | `cap`, `time`, `access`, `stale`, `size` |
| each count | a number plus `exact`, `atLeast` or `asOf` |

Rules:

1. An empty list with `complete: false` is never drawn as "no uses". It is drawn as "not counted yet".
2. When `complete` is false, the first sentence of any text, and the first field of any MCP answer, says so.
3. "0" is shown only when the statement finished and found none.
4. A count that could not be made stays a dash, not a zero.
5. A budget stop before anything was found is 429 `capacity-exceeded`, as on Used in (FACT), never an empty 200.

---

## 8. Proof plan

All of it fits the existing conventions (FACT: `docs/testing.md`; contract, "Route statement budgets"; `scripts/search-timing.mjs`; `scripts/load-managed.mjs`). Proof runs are the supervisor's, at night.

### 8.1 Data generator

`scripts/lineage-seed.mjs`, built like `scripts/search-timing.mjs`: a throwaway PostgreSQL on 127.0.0.1, its own database, migrated, rows loaded with triggers off, dropped afterwards. It prints the result of the query in 1.3 for every graph it builds, so a fixture can be compared with a real installation.

| Graph | Shape | Size | Proves |
| --- | --- | --- | --- |
| G1 thin | as the probe: almost no reuse | 2,000 assets, 500 edges | The empty and near-empty states; no regression for small installations |
| G2 typical | power-law in-degree, 5 hubs | 20,000 assets, 80,000 edges | The everyday budgets, on the size search is already timed at |
| G3 large | power-law, 50 hubs of 1,000 to 20,000, one of 50,000 reaching 100,000 | 200,000 assets, 1.2 million edges | The design point |
| G4 deep | one chain of depth 32, and one edge cycle | 1,000 assets | Depth caps; a cycle ends the walk |
| G5 lattice | 10 levels, 10 wide, fully connected: 10 billion paths, 100 nodes | 100 assets | `UNION` removes repeats; the walk does not explode |
| G6 maze | 3,000 folders; the caller reads 10 %; private drafts; single-asset grants | on G2 | Access: nothing named that the policy denies; counts right |
| G7 boundary | 4,999 and 5,001 folders | on G2 | Behaviour either side of the role map's bound |
| G8 break | as G3, five times | 1 million assets | Where it breaks first. Reported, not a pass mark (FACT convention: DG-658) |

### 8.2 Tests and pass criteria

| # | Test | Kind | Pass |
| --- | --- | --- | --- |
| T1 | Statement budgets for strip, graph, expand, impact, journey | rows in `managed-statement-budget-rows.mjs` and the contract table | At or under the numbers in section 2. `GET documents/{id}` still 8 |
| T2 | **Same cost at any size**: the strip for an asset with 3 users and with 50,000 | DB suite, like `managed-navigation-cost` | Equal statement count; database time within 2 times |
| T3 | **Publish is O(1)**: publish an asset with 0 and with 50,000 followers | DB suite with a statement spy and a row count per table | Equal statements; equal rows written; no lock wait over 50 ms |
| T4 | Access equivalence: the SQL prefilter and the policy engine over G6 | DB suite, differential | No node named that the policy denies, for nine people as in DG-245's proof; counts equal the policy's count. Fail-without-fix by seeding one divergence |
| T5 | Standing without writes: move the clock past `review_due_at` on a hub | DB suite | 0 rows written; every downstream strip shows the mark |
| T6 | Counts converge: random saves, publishes, trashes and restores, then drain | DB suite, property style | `lineage_counts` equals a recount from the edges |
| T7 | Caps and honesty: each cap in section 7, each time-out | unit and DB | `complete: false` with a reason; never an empty "none"; 429 before anything was found |
| T8 | Timing | `scripts/lineage-timing.mjs`, a measurement like `search-timing.mjs`: 15 rounds, median and p95, the load limit, "NOT QUIET" refuses to judge | On G3: strip, graph, impact within section 2 |
| T9 | Search is not slower | `scripts/search-timing.mjs`, before and after, on 20,000 and on 200,000 | Each case's median moves by at most 10 %, and no case that met its target stops meeting it. FACT: the one-word case is at 34.7 ms median against a 20 ms target today, so the comparison is against the measured baseline |
| T10 | Load at size | `scripts/load-managed.mjs` with a lineage mix (that script is DG-62's: agree the change first, FACT) on three replicas with Redis, 100 sessions, 1,000 streams, 30 minutes, on G3 | Section 2's p95 per route; no 5xx; no leak; connections at most pool times replicas; event-loop delay p99 at most 50 ms (DG-658's mark); a hub publish every minute reaches every open follower page within 5 s at p95 |
| T11 | Replica loss and Redis loss during T10 | integration | Nothing lost; streams fall back to polling; lineage answers stay correct with Redis stopped |
| T12 | Bulk import of 50,000 assets during T10 | load | Route p95 holds; the dirty queue drains within 10 minutes; no asset becomes "Confirmed" by the import |
| T13 | Backfill on an existing database | `*-migration` DB suite | Resumable; the old answers until the marker is set; identical tables after a wipe and rebuild |
| T14 | The cap states on screen | walk step, `pnpm gate --walk -- --only <step>` | Each state of section 7 renders with its sentence |

**The lineage mix for T10 (ASSUMPTION).** Per session: every asset open reads the strip; 1 open in 20 opens the graph; 1 in 40 expands a group; 1 in 50 opens the publish dialog; 1 in 100 publishes; one scripted hub publish a minute; 10 scripted assistants at 2 lineage reads a second each.

**State the machine.** A number without its machine is not a finding (FACT: DG-658). The local PostgreSQL's round trip is far shorter than production's 2.2 ms (FACT: `docs/testing.md`), so T8 proves shape and statements, and only a run against a deployment proves latency.

---

## 9. Risks, ranked

| # | Risk | Why it is real | What reduces it |
| --- | --- | --- | --- |
| R1 | **Counts policy undecided.** Without true totals, the strip, ranking and impact are all per-caller work, and the publisher sees a wrong number | FACT: "No inaccessible total counts"; Used in has no totals | Owner decision in 5.4, before the contract |
| R2 | **Two closures that disagree.** Access and search use the pinned, immutable closure. Lineage shows the live one. After a part changes its own parts they differ, and a "followed" part may name something the stored closure never authorized | FACT: "a closure is a function of the row's revision" | Every named node is decided by the policy at read, not by the stored closure. Test T4. Say "live" and "as approved" in the contract |
| R3 | **A downstream walk on a hot path.** One unbounded recursive query on a hub is 100,000 nodes, and the 5 s statement timeout is the only thing that stops it | FACT: the reference search already walks upward with no depth or row cap (`reachingTargetSql`, `server/managed/search-query.mjs`) | Counters on hot paths; every walk has a depth cap, a `LIMIT` and a 250 ms leg. Test T2 |
| R4 | **The graph is incomplete, and four numbers disagree.** Catalog parts and designs have no edge rows. Home counts to 50, search counts per caller, Used in has no total, the whiteboard has its own | FACT: section 1.3; `USED_IN_COUNTED`; `usedInStatement` | One edge view over all kinds, and one definition of "used in" used by every surface. Spike 1 |
| R5 | **Search is already over its time targets** and timed out on a live installation | FACT: DG-624; probe P4 | Ranking terms are joined columns only; test T9 against the baseline; rule 7.1 |
| R6 | **The event loop, not the database.** Policy evaluation for hundreds of nodes is processor time on the request thread | FACT: 9.6 ms for 25 before DG-503; DG-658 names "heavy work on the server's request thread" as a bet | Node caps 60 and 200; spike 3; worker threads only if the mark is missed |
| R7 | **The platform underneath.** One replica, pool of 10, stream off in production, role map to 5,000 folders | FACT: finding 6 | Lineage at size depends on DG-654. Say so in its `depends_on` |
| R8 | **Bulk operations stamp everything.** A migration that sets a time on every asset makes every asset "Confirmed" or "due" at once | FACT: probe P3 | An import never confirms; the digest is one row per owner |
| R9 | **Counter drift.** A missed drain leaves a wrong number for good | FACT: the notices queue has the same shape and needed a daily drain | A daily repair job that recounts a sample and all dirty rows; the tables are derived and rebuildable; test T6 |
| R10 | **Lock order at commit.** Any write to the target's row in the saving transaction can deadlock on a hub | FACT: the reason the edge has no foreign key | Queue insert only. Test T3 watches lock waits |
| R11 | **Stream delivery cost grows with streams times events** | FACT: every event is filtered per stream | Not caused by lineage (one event per publish). Raise it in DG-658 |

---

## 10. Spikes before a contract is written

Throwaway code under `scripts/spikes/rs53/`, in the manner DG-658 prescribes (FACT). Each ends in a Research Output with numbers and the machine.

| # | Spike | Question it answers | Size | Decides |
| --- | --- | --- | --- | --- |
| S1 | **Measure and generate.** Run the query of 1.3 on the live installation. Build `lineage-seed` and calibrate G2 and G3. List every kind of reference and where its edge lives | How thin is the graph really? Which edges are missing from the index? | 3 days | The workload numbers; the scope of "one edge view" (R4) |
| S2 | **Walk costs.** Upstream and downstream recursive queries on G3, G4 and G5, with and without caps; the count by owner; the query plans | At what in-degree does a live count stop fitting the strip? Is a stored reach needed, and from which threshold? Which index? | 4 days | The hub threshold (999 is a guess); 3.3 option A or C; whether 6.2's "no cache" holds |
| S3 | **Access for a graph.** Prefilter in SQL, set reads, policy in memory, for 60 and 200 nodes on G6 and G7, against the per-item path | Statements and processor milliseconds per node; does it agree with the policy; what happens past 5,000 folders | 4 days | The node caps; the budgets of B and C; R2, R6 |
| S4 | **Hub publish end to end.** Publish with 0 and 50,000 followers: statements, rows, lock waits, drain time. Then three server processes, 1,000 streams, publish to screen | Is publish O(1) in fact? How long until every open page has it? Does the wake-up ping earn its place? | 5 days | 4.1; the D2 target; Redis ping or not |
| S5 | **Ranking with trust.** Add the two joined columns to the score on the 20,000 and a 200,000 fixture, with the seven timed cases; try the gains on real look-alikes from the probe | Does search get slower? Do standing and use count actually separate the duplicates of probe P1? | 3 days | E and E2; the gain values; R5 |

Order: S1 first, it feeds the others. S2 and S3 in parallel. S4 needs S2's tables. S5 is independent.

---

## 11. Questions for the owner

| # | Question | Options | My lean |
| --- | --- | --- | --- |
| Q1 | May "used in N" be the true total for anyone who may read the asset, as a bare number? | a. Yes, for every reader. b. Only for the owner and editors; readers see their own count. c. Never; scoped counts everywhere | a. It is the whiteboard rule, it is O(1), and it is the only honest number for a publisher. b costs a second code path. c makes the publish dialog understate |
| Q2 | Is "a part needs review" part of search *ranking*, or only a mark on the hit? | a. A mark only. b. A ranking term, eventually consistent, with a background recompute | a for the first release. b is the one place a cascade would come back |
| Q3 | Past 200 people, are the rest told of a changed part? | a. By pull: it appears in "What needs you" when they look. b. Raise the cap. c. Leave as is | a. No write per person |
| Q4 | Should due dates be spread to avoid a cliff after an import? | a. No, one digest row per owner is enough. b. Spread by up to 10 % of the interval | a. Simpler to explain |
| Q5 | Does lineage at size wait for DG-654 (Redis, three replicas, the proof at size)? | a. Yes for the live journey and the load proof; the rest can be built before. b. Everything waits | a |

---

# Citations

- `docs/managed-storage.md`: "Reference index (schema 27)", "Catalog pin index (schema 58)", "Search index (schema 44)", "Search closures (schema 120)", "Part change notices (schema 158)", "Collaboration statistics (schema 53)", "Scheduled job days (schema 102)", "Transactions, invariants and events", "Chart parents (schema 136)".
- `docs/managed-platform-contract.md`: "Errors, pagination, assets and events", "Change stream (DG-338)", "Route statement budgets", "Resolving references for a reader (DG-137 D5)", "Used in (DG-143)", "Owner inbox (DG-143)", "Daily jobs and the scheduler port (DG-403)", thumbnails (lines 327 to 330).
- `docs/managed-server.md`: "Runtime and operations" (request log, `dbStatements`), "Reference index (DG-143)". `docs/managed-deployment.md`, "Scale". `docs/testing.md`: "The gate", "Load test with ten sessions". `PRODUCT.md`, N4.
- `server/managed/`: `used-in-services.mjs`, `home-published-services.mjs`, `search-query.mjs`, `read-services.mjs` (ranked search, `usedIn`), `design-impact.mjs`, `design-impact-services.mjs`, `event-stream.mjs`, `event-services.mjs`, `facts.mjs`, `role-map-cache.mjs`, `postgres-options.mjs`, `notification-services.mjs`, `document-pins.mjs`, `story-references.mjs`, `mcp/rate-limit.mjs`, `migrations/027-reference-edges.sql`, `migrations/120-search-closure.sql`.
- `planning/Roadmap/completed/`: DG-245, DG-337, DG-342, DG-500, DG-503. `planning/Roadmap/`: DG-62, DG-624, DG-632, DG-654, DG-658. `planning/Roadmap/plans/2026-12-31-live-editing-plan.md`.
- `planning/Research/RS-53-governed-reuse-trust-reuse/`: the built-today note with the live probe, and the concept.
- `.claude/rules/managed-server.md`. `scripts/search-timing.mjs` (header). `scripts/integration/` (names of the cost and budget suites).

**Not verified.** Whether image and chart uses are all in `reference_edges` (the story module says its uses reach it; I did not read every migration after 027). The write-budget number of the publish route. The per-node policy cost after DG-503. Every latency target. The SQL in 1.3 was not run.
