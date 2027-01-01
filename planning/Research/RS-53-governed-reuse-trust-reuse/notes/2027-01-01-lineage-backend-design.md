---
type: "Research Note"
title: "Asset lineage: backend design (data model, services, HTTP API, MCP)"
description: "Specialist design pass for asset lineage from the backend perspective: what the reference index already records and what it does not, the lineage model, a schema proposal (version on the edge, holds, confirmations and review rules, replacements, a change record with a reach snapshot, counters), five read routes, a read facade and a write facade for assistants, write paths, permissions, how it relates to DG-632, and thirteen owner questions and five spikes. Read-only study; nothing was run."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T13:40:00Z"
status: "review"
---

# Asset lineage: backend design (data model, services, HTTP API, MCP)

Design pass for RS-53, 1 January 2027. Read-only study of the repository at `842c9619f` (main merged into batch 17). Nothing was run and nothing in the repository was changed. Every statement is marked **FACT** (with a file reference) or **JUDGMENT**. Numbers for new migrations, items and contract versions are not allocated here.

Reading guide: sections 1 to 8 answer the nine deliverables in order; section 9 holds risks, owner questions and spikes. Section 0 is the short version.

---

## 0. Short version

1. **The graph is four fifths built, the time axis is not.** `reference_edges` already holds who uses what, for the latest version and for the current publication, with part-level targets for whiteboards. Copy origins, the author of every revision (person or assistant), view counts and a change queue exist. (FACT, section 1.)
2. **Five things are recorded nowhere:** which publication of a part a using asset was built against (it is in the pins, not in the index), a hold, a confirmation, a replacement, and what a change reached. (FACT, section 1.3.)
3. **One finding needs a check before anything else.** The edge index names the document the pinned revision belongs to, not the published asset the pin went through. When a publication's revision lives in another document (a copy proposed back), the edge points at the copy. Used in and the change notices both read that column. (FACT for the code, JUDGMENT for the consequence; spike S1.)
4. **Under "follow the latest", arrival is not an event.** A followed reference shows the new version the moment it is read. So "has my change arrived?" has only three real answers per using asset: follows (arrived at publication time), held (someone chose), behind for a reason the server can name (a kind that still pins, a part the new version no longer has, a draft-only pin, a fixed table copy). The journey is mostly derived; only holds and a snapshot of reach at publication time need storing. (JUDGMENT, section 2.4.)
5. **Proposal in one line:** keep `reference_edges` as the one graph; add four small authored tables (holds, trust, replacements, folder review rules), one change record with a reach snapshot filled by a drain, and one counter table filled by a queue; serve it through one read-only facade `lineage` and one write facade `trust`, with one new payload-free event `lineage.changed`.
6. **The hard parts are not the graph.** They are (a) making diagrams and components follow instead of pin, (b) what the stored search and policy closures mean once edges are no longer immutable, (c) counting for a reader without naming, over several levels, at 50 requests a second. Sections 7 and 9.

---

## 1. What exists that lineage can stand on

### 1.1 Tables and what a row means

| # | Thing | What it is | Reference | Mark |
| --- | --- | --- | --- | --- |
| 1 | `revision_dependencies`, `publication_dependencies` | The pins. One row per `reference` text of a revision (or publication): `kind`, `document_id`, the exact pinned revision, `content_hash`. Immutable and sealed with their revision | `server/managed/migrations/001-foundation.sql` L21-22 | FACT |
| 2 | `source_publication_id`, `source_target_document_id` on both pin tables | A pin taken through a publication records that publication and the published asset. A direct pin (a draft) has both null | `migrations/003-catalog-manifests.sql` L5-7; written in `server/managed/repositories/content.mjs` L1299-1310; the authority is built in `server/managed/source-selection.mjs` L558-564 | FACT |
| 3 | `reference_edges` | The reverse index. One row per `(source_document_id, role, target_document_id, source_object_id)`. `role='head'`: the source's latest version pins the target. `role='publication'`: its current publication does. It keeps the source's own `revision_id` or `publication_id`, never the target's version | `migrations/027-reference-edges.sql` L30-41; `docs/managed-storage.md` L925-929 | FACT |
| 4 | `reference_edges_of()` + `refresh_reference_edges()` | One SQL definition of a source's rows; a deferred constraint trigger recomputes one source at COMMIT. The runtime has SELECT only. No foreign key on the target, on purpose: a key check at commit would lock a document another transaction holds | `migrations/027-reference-edges.sql` L17-29, L43-90; latest definition `migrations/144-whiteboard-pins.sql` L36-46 | FACT |
| 5 | Part-level targets | `target_scope` + `target_scope_ref`: `board`, `frame`, `object`, `layout`, `step`, `area`, `rect` (a part of a whiteboard), `scene` (a story scene placed on a board), `part` (a part of any other kind placed on a board). `source_object_id` is the placement's object id, or `scope:<md5>` for a document's board excerpt, `''` for a pin | `migrations/130-whiteboard-kind.sql` L33-38; `migrations/135-whiteboard-placements.sql` L27-46; `docs/managed-storage.md` L931-933 | FACT |
| 6 | `catalog_reference_edges` | Sibling index for catalog entries, which are text references and not documents: `(source_document_id, role, reference)` | `docs/managed-storage.md` L1015-1021 | FACT |
| 7 | `copy_origins` | One immutable row per private copy: the origin document, the exact publication and revision it was copied from | `migrations/001-foundation.sql` L20; contract `docs/managed-platform-contract.md` L75; schema `Lineage` in `schema/managed-api.v1.json` | FACT |
| 8 | `documents.published_as` | Links a draft to the Public document it was published as (indexed) | `migrations/021-folder-proposals.sql` L48-50 | FACT |
| 9 | `design_copy_sources` | The publication a copied design draft was taken from | `migrations/169-design-copy-sources.sql` L27-31 | FACT |
| 10 | `documents.parent_document_id` | A chart or table that belongs to a document, story, whiteboard, workbook or chart. Such an asset is hidden from lists and search | `docs/managed-storage.md` L1440-1442; `migrations/173-workbooks.sql` L47 | FACT |
| 11 | `documents.owner_id`; `publications.author_id`, `approver_id`, `number` | Owner of an asset; who wrote and who approved each publication; the version number | `migrations/001-foundation.sql` L12, L16 | FACT |
| 12 | `revisions.actor_id`, `revisions.revision_kind` (`edit`, `autosave`, `restore`, `import`, `mcp`) | Who made each version and how. `mcp` means an assistant acting as that person | `migrations/001-foundation.sql` L13; `migrations/042-revision-kind-digest.sql` L19-22 | FACT |
| 13 | `part_change_notices` | A queue: the approval or the trash writes one row in its own transaction; a drain after commit (or the daily job) writes the inbox entries and deletes the row | `migrations/158-part-change-notices.sql` L22-33; `server/managed/notification-services.mjs` L528-543, L615; contract L906 | FACT |
| 14 | `notification_entries`, `reader_marks` | Owner inbox rows (`part-republished`, `part-withdrawn`, `override-source-changed`); per reader and using document, the identity of each part last seen | `migrations/027-reference-edges.sql` (second half); contract L904-911 | FACT |
| 15 | `stats_asset_daily`, `asset_views` | Views per asset per day, by people and by assistants (`channel`) | `docs/managed-storage.md` L1221-1229; `migrations/041-asset-views.sql` L10-22 | FACT |
| 16 | `document_search_text.closure_*` | The stored closure of each search row: parts reached, depth, nodes, bytes. "Only immutable edges are stored", so the closure is a function of the row's revision | `docs/managed-storage.md` L1113-1122 | FACT |
| 17 | `folder_design_systems` | A per-folder setting that everything below inherits (nearest folder wins), with audit rows as its history | `migrations/168-folder-design-systems.sql` L27-37 | FACT |
| 18 | `event_outbox` + the change stream | Payload-free events (`id`, `type`, `resourceId`, `occurredAt`), filtered per reader at delivery by a rule per type; one stream per browser tab, at most 8 per person and 500 per process | `migrations/001-foundation.sql` L30; `server/managed/event-services.mjs` L44-73; `server/managed/event-stream.mjs` L32-45 | FACT |
| 19 | `audit`, `idempotency_results` | Audit row per command; stored answers per `(actor, operation, key)` | `migrations/001-foundation.sql` L27-28 | FACT |

### 1.2 Services and rules that exist

| # | Service | What lineage reuses | Reference | Mark |
| --- | --- | --- | --- | --- |
| 1 | Used in: `GET /documents/{id}/used-in` | Candidate query by target in title order; folder reach from metadata first; then one policy decision per source (`latest` if the caller may author the head, `published` if they may read the publication). At most 200 candidates a page. No totals; unreadable sources are not counted, except for a whiteboard (`unreadableCount`, a bare number) | `server/managed/used-in-services.mjs` L14-61, L338-376, L379-417; contract L892-902 | FACT |
| 2 | Story "Used by" | Consumers of a story's shared sections for a person who may author the source: readable ones named, "the others are counted, never named", scan cap 500. The approval of a story refuses a change that breaks a consumer's instance | `server/managed/story-consumers.mjs` L8-46, L412-420 | FACT |
| 3 | Design impact report | Per kind of follower: `count` (takes the version), `stays`, `pinned`; samples only from what the caller may read. "The counts are of the whole tenant, private documents included, and name nothing." Cap 500 per kind, then `complete: false` | `server/managed/design-impact.mjs` L20-33, L84-93; contract L879 | FACT |
| 4 | The gate before approving a design | Only in the browser: "Approve is disabled until the impact tab has loaded". No server check, no acknowledgement field | `planning/Roadmap/completed/DG-326-design-review-impact/item.md` L61; no match for an impact acknowledgement in `server/managed` or `src` | FACT |
| 5 | Lockout acknowledgement | A server-held rule with a boolean: the move or access change needs `acknowledgeLockout: true` while it would lock users out, else 409 | contract L96 | FACT |
| 6 | Folder scope for set-based reads | `folderRoles()` decides once per request which folders are `readable`, which show `drafts`, which are `unsettled`; search and listings pass these arrays into SQL and still authorize each returned item | `server/managed/read-services.mjs` L1014-1090; `server/managed/search-query.mjs` L223-240 | FACT |
| 7 | A used-in count in the caller's scope | `usedInStatement(ids, scope)`: per target, distinct sources in the caller's folder scope. One statement for a page of hits | `server/managed/search-query.mjs` L927-941 | FACT |
| 8 | Home "your publications" | `usedIn` per item, current publications only, capped at 50 sources examined | `server/managed/home-published-services.mjs` L57; contract L1163 | FACT |
| 9 | Live and approved views | A document's references read answers `live` or `approved`/`pinned`, marks `changedSinceApproval`, nests at most 3 levels and 60 embeds. A story manifest has four views; default `publication-live` | contract L843, L880 | FACT |
| 10 | Notices to owners of users | `usingDocuments()` selects only sources of kind `doc` and `story`; at most 200 people per change, 500 entries kept per person | `server/managed/notification-services.mjs` L302-324; contract L906, L908-909 | FACT |
| 11 | Ranking | text rank, up to +20% for recency of the last update over 180 days, +10% for a publication. No use count, no confirmation | `server/managed/search-query.mjs` L25-28 | FACT |
| 12 | MCP | `activity` verb `used-in`; `story` verb `used-by` (`{items, unreadable, capped}`); `product_uses`; `document_copy` answers `copiedFrom`; the facade convention (one word, required `verb`, per-verb hint, output schema per verb) | `docs/managed-mcp.md` L251, L257, L284, L298, L323, L521-533, L600 | FACT |

### 1.3 What is NOT recorded today

| # | Missing | Evidence | Consequence for lineage | Mark |
| --- | --- | --- | --- | --- |
| N1 | **Which version of the target an edge was built against.** The edge keeps the source's revision or publication id. The target's pinned revision and publication are only in the pin rows | `migrations/027-reference-edges.sql` L30-41 against `001-foundation.sql` L21-22 and `003` L5-7 | "Shows version 3, latest is 5" needs a join to the pin tables per edge, or two new columns | FACT |
| N2 | **The published asset an edge points at, when the publication's revision lives in another document.** `reference_edges_of()` takes `p.document_id`, the document of the pinned revision. An approval can publish the submitted revision of the submitted document (`revisionDocumentId: published.documentId`), so publication and revision can belong to two documents. The index ignores `source_target_document_id` | `migrations/144-whiteboard-pins.sql` L36-46; `server/managed/review-services.mjs` L4784-4791; no use of `source_target_document_id` in `used-in-services.mjs` or `notification-services.mjs` | Used in, the change notices and the search count may miss (or misplace) such uses. To verify on real data before designing on top (spike S1) | FACT (code), JUDGMENT (effect) |
| N3 | **Since when an edge exists.** The refresh deletes every row whose `revision_id` no longer matches and inserts it again, so each save of a source rewrites all its `head` rows. No timestamp column | `migrations/146-document-board-scopes.sql` L69, L77 (`IS NOT DISTINCT FROM e.revision_id`) | "Used since" cannot be answered; a timestamp added naively would reset on every save | FACT |
| N4 | **Part-level edges for pins.** Several pins of one source to one target are one row. A story's shared section, scene or route, a document's `::include section=`, a `::diagram step=`, an `::element node=` keep their fragment only in the source text. Part targets exist for whiteboards only | `docs/managed-storage.md` L927, L931-933; `server/managed/story-consumers.mjs` L10-14 ("the instances ... are read from those revisions' own envelopes") | "Which assets use this one scene" needs a parse of every consumer, as story Used by does today (cap 500) | FACT |
| N5 | **Copies from the origin's side.** `copy_origins` is keyed by the copy; no index leads with `source_document_id`. Nothing lists or counts an origin's copies | `migrations/001-foundation.sql` L20; no `CREATE INDEX` on `copy_origins` in any migration | "Copied 7 times" is a sequential scan today | FACT |
| N6 | **Holds.** No table, no column, no term | no match for a hold on a reference in `server/managed` or `src` | New | FACT |
| N7 | **Confirmation, review interval, standing.** None stored, none derived | no match for a review interval, a confirmation or a needs-review state in `server/managed` or `src` | New | FACT |
| N8 | **Replaced by.** Only components can be replaced in their users, in batches | `docs/managed-mcp.md` L223-224 | New | FACT |
| N9 | **What a change reached.** The queue row is deleted once drained; inbox entries are per person, capped at 200 people, trimmed to 500 | `migrations/158-part-change-notices.sql`; contract L908-909 | No durable journey of a publication | FACT |
| N10 | **Which version a reader actually saw inside a using asset.** `asset_views` records the viewed asset's own publication or revision, not its parts' | `migrations/041-asset-views.sql` L10-22 | "Shown" can only be what the resolver would answer now | FACT |
| N11 | **Notices for every kind of user.** Owners of diagrams, components, whiteboards and products that use a part get none | `server/managed/notification-services.mjs` L312 (`d.kind IN ('doc','story')`) | Gap G8 of the concept | FACT |
| N12 | **A server-side "impact was read".** | row 4 of 1.2 | New | FACT |
| N13 | **Redis.** Not in the server today; planned as a cache that may be lost ("Atlas stores nothing in Redis that may not be lost") | `planning/Roadmap/DG-654-redis-and-shared-limits/item.md` L20-32; no import in `server/managed` | Every lineage fact lives in PostgreSQL; Redis only caches | FACT |

One inconsistency met on the way: `docs/managed-storage.md` L931 says a whiteboard's placement rows "feed no Used in list", while `USED_IN_SOURCE_KINDS` lists `whiteboard` (`used-in-services.mjs` L69-74) and the contract lists it since DG-541 (L898). The code and the contract agree; the storage paragraph looks older. (FACT for both texts; JUDGMENT that the paragraph is stale.)

---

## 2. The lineage model

### 2.1 Nodes

| Node | Identity | Notes | Mark |
| --- | --- | --- | --- |
| Asset | `documents.id` | Every stored kind. An asset that belongs to another (`parent_document_id`) is folded into its parent in the graph, as lists already hide it | JUDGMENT on FACT 1.1 #10 |
| Part of an asset | `(documents.id, scope, scope_ref)` | Not a node of its own. It is a facet of an edge's target and a filter (`part=`) on a read, as Used in does for boards | JUDGMENT |
| Catalog entry | reference text `catalog/<name>` | A leaf upstream of diagrams. Own index, own node type, never downstream of anything | JUDGMENT on FACT 1.1 #6 |
| Restricted | none | Never a node. A number per parent and level (section 7) | JUDGMENT |

A maker (person or assistant) is a fact on a node, not a node.

### 2.2 Edges

| Edge | Direction | Source of truth | Stored today | Mark |
| --- | --- | --- | --- | --- |
| `uses` | user asset → part asset | pins (`head`, `publication` roles) | `reference_edges` | FACT |
| `uses-part` | user asset → part asset + scope | placements and board scopes today; fragments of pins after 3.2 | partly (`target_scope`) | FACT + JUDGMENT |
| `uses-catalog` | diagram → catalog entry | catalog snapshots | `catalog_reference_edges` | FACT |
| `copy-of` (dashed) | copy → origin, at a publication | `copy_origins`; also `design_copy_sources` | yes, no reverse index | FACT |
| `published-as` (dashed) | draft → its Public asset | `documents.published_as` | yes | FACT |
| `replaced-by` | old asset → new asset | new table | no | JUDGMENT |
| `belongs-to` | owned chart or table → parent | `parent_document_id` | yes; folded, not drawn | JUDGMENT |
| `follows-design` | asset → design or theme | resolved at read from text and folder settings (`design-impact.mjs`, `design-resolution.mjs`) | not as an edge | FACT |

**JUDGMENT: leave `follows-design` out of the lineage graph in the first version.** It answers "how does it look", not "is it true". It is resolved by parsing text (batched, cap 500 per kind), it already has its own report, and drawing it would connect almost every asset to one theme node. The design impact report stays as it is. Owner question Q9.

**JUDGMENT: two graphs, one default.** The *published graph* uses `role='publication'` edges whose publication is the source's current one. It is what readers see and what a publication reaches. The *draft graph* adds `role='head'` edges and is shown only to people who may author the source, as Used in's `latest` flag does today. Every route takes `view=published|draft`, default `published`.

### 2.3 Facts per node

| Fact | Where it comes from | Stored / derived / materialized | Why | Mark |
| --- | --- | --- | --- | --- |
| kind, title, folder | `documents`, or the publication's recorded display title for a publication reader | stored | as Used in does (contract L898) | FACT |
| owner | `documents.owner_id` | stored | Decision 2 makes it the author; approval must stop moving it (6.5) | FACT + decision |
| made by | root revision: `actor_id`, `revision_kind='mcp'` → assistant acting as that person | derived at read | already recorded; no new storage | JUDGMENT on FACT 1.1 #12 |
| last changed by | head revision, same fields | derived at read | same | JUDGMENT |
| version | `publications.number` of `documents.publication_id` | stored | | FACT |
| confirmed at, by, for which version | new `asset_trust` | stored | authored fact | JUDGMENT |
| review due | `confirmed_at` + the folder's inherited interval | derived in SQL by one join to a small per-folder table | an interval change must not rewrite a row per asset | JUDGMENT |
| replaced by | new `asset_replacements` | stored | authored fact | JUDGMENT |
| **standing** | a pure function of: in the Trash, replaced, has a publication, confirmed at, review due, now | **derived, never stored** | the owner's rule ("derived, never typed"); "Needs review" flips by time alone, so a stored value would be wrong every midnight | JUDGMENT |
| used in (published), using owners, made of, copies | counts over the edge tables | **materialized** in `asset_lineage_stats` by a queue and a drain | search ranking and 50 hits per page cannot count edges per row inside a 250 ms statement (`STATEMENT_MS`, `search-query.mjs` L48) | JUDGMENT |
| used in, readable by me | count in the caller's folder scope | derived at read, cached in Redis | depends on the caller | JUDGMENT |
| reads | `stats_asset_daily`, 30 days, people and assistants | stored (rollup) | exists | FACT |

Standing, one definition in SQL and one in JS, tested against each other:

```text
Withdrawn     in the Trash and it had a publication
Replaced      a replacement row exists
Draft         no current publication
Needs review  a review interval applies and now > review due
Confirmed     the owner confirmed the current publication and it is not due
Published     otherwise
```

First match wins. What counts as a confirmation when a new version is published is owner question Q3.

### 2.4 Facts per edge

| Fact | Where it comes from | Stored / derived | Mark |
| --- | --- | --- | --- |
| pinned version of the target (`target_publication_id`, number) | the pin rows (`source_publication_id`) | **add to `reference_edges`** (two columns), filled by the same function | JUDGMENT; answers N1 without a join per edge |
| latest version of the target | `documents.publication_id` of the target | derived (one join) | FACT |
| follows or pins | the source's kind: documents, stories, boards follow; diagrams and components pin today (concept L9) | derived from kind until decision 1 is built for every kind | FACT + JUDGMENT |
| held, at which version, by whom, since when, why | new `reference_holds` | stored | JUDGMENT |
| **shown version** | `held ? held version : follows ? latest the reader may read : pinned version` | **derived at read by one resolver function** | JUDGMENT |
| behind, and why | `shown ≠ latest`, reason from the table below | derived | JUDGMENT |
| since when the source uses the target | `first_at` on the edge, once the refresh updates rows in place instead of deleting them (N3) | stored after 3.1 | JUDGMENT |
| the parts used | `target_scope`, `target_scope_ref` | stored after 3.2 | JUDGMENT |

Why an edge is behind. The order is the order of the check:

| State | Reason code | Meaning | Who can act |
| --- | --- | --- | --- |
| `held` | `held` | an editor of the using asset holds an earlier version | that editor: release |
| `behind` | `pins` | the using asset's kind does not follow yet (a diagram's component) | its editor: update pins |
| `behind` | `draft-pin` | pinned to a draft revision, not to a publication | its editor |
| `behind` | `part-missing` | the new version no longer has the scene, section, step or frame this asset uses | the publisher (before publishing) or the editor |
| `behind` | `fixed-copy` | a table shown as a fixed copy taken at publication (`migrations/177-table-fixed-copies.sql`) | its editor: publish again |
| `behind` | `withdrawn` / `replaced` | the part is in the Trash, or replaced | its editor: switch |
| `arrived` | none | follows and shows the latest | nobody |

**JUDGMENT: "arrived" has no timestamp of its own.** For a following asset it is the publication time. For a pinning asset it is the time of the revision that first pinned the new version. For a held asset it is the release time. Storing an "arrived" row per user per publication would record a non-event for most of them. What is worth storing is the snapshot at publication time (who used it then, and whether held) and every later hold and release. Section 3.6.

### 2.5 Facts derived over the graph

| Fact | Definition | Computed | Bound | Mark |
| --- | --- | --- | --- | --- |
| Weakest upstream part | the lowest standing among the asset and every part the caller may read, over all levels | at read, one recursive statement upstream; cached in Redis for a minute | depth 8, 200 nodes; beyond that `complete: false`. (Policy limits today: depth 32, 1,000 nodes, `server/managed/facts.mjs` L14-16; documents nest 3 levels, contract L843) | JUDGMENT |
| Reach | distinct using assets per level, and their owners | at read, recursive statement downstream over published edges | depth 5, 2,000 nodes, then `complete: false` | JUDGMENT |
| Journey of a change | per using asset: arrived, held, behind + reason | the stored snapshot joined with the live edge and hold | paged | JUDGMENT |

Standing order for "weakest": Withdrawn < Replaced < Draft < Needs review < Published < Confirmed. A part the caller may not read adds to a `restricted` number and never to the weakest value (section 7).

---

## 3. Schema proposal

All additive (`-- rollback: add-only` as `.claude/rules/managed-server.md` requires). Names are proposals. Each new table needs a line in `server/managed/content-coverage.mjs` (the coverage test fails without one) and each new foreign key a line in `PURGE_FOREIGN_KEYS` (`server/managed/trash-purge.mjs` L106). (FACT for both rules.)

**Which tables are authored and which are derived matters for backup.** Derived indexes are left out of the backup and rebuilt (FACT, `docs/managed-storage.md` L929, L1122). Holds, confirmations, replacements and review rules are *authored facts*: they must be carried by the backup, the operator export and the import. (JUDGMENT.)

### 3.1 `reference_edges`: the version on the edge, the right target, a start time

```sql
-- rollback: add-only
ALTER TABLE public.reference_edges
  ADD COLUMN target_publication_id uuid,        -- the publication the pin went through; null for a draft pin and a placement
  ADD COLUMN target_revision_id    uuid,        -- the exact pinned revision; null for a placement
  ADD COLUMN first_at timestamptz;              -- when this source first used this target in this role; null for rows from before

-- For "what did the source pin" lookups by target and version (journey, behind lists).
CREATE INDEX reference_edges_target_version
  ON public.reference_edges(target_document_id, role, target_publication_id);
```

- `reference_edges_of()` gains the two version columns from the pin rows (`source_publication_id`, `dependency_revision_id` / `revision_id`). All pins of one source to one target come from one derivation, so one value per row. (JUDGMENT; check in S1.)
- **Target identity (N2).** After S1: `target_document_id = COALESCE(p.source_target_document_id, p.document_id)`, so an edge names the published asset. This changes what Used in answers for the affected rows, as a correction. A backfill recomputes every source once, in batches. (JUDGMENT.)
- **In place, not delete and insert (N3).** `refresh_reference_edges()` is replaced in place, as migrations 062 and 135 did (FACT): a row whose key still matches gets its `revision_id`, `publication_id` and version columns updated and keeps `first_at`; only rows whose key is gone are deleted. An update of unindexed columns is also cheaper than a delete and an insert per edge on every autosave. (JUDGMENT.)
- Kept correct: the existing deferred trigger at COMMIT. No new lock: the function reads only the source's own immutable rows. (FACT for the mechanism.)

### 3.2 Part-level edges for pins

The pattern of migration 146 (`revisions.board_scopes` + `board_scope_edges_of()`), generalized:

```sql
ALTER TABLE public.revisions
  ADD COLUMN part_scopes jsonb,   -- [{asset, scope, ref}], written by the runtime with the revision; null before
  ADD CONSTRAINT revisions_part_scopes_check
    CHECK (part_scopes IS NULL OR jsonb_typeof(part_scopes) = 'array');

-- target_scope gains: 'section' (a story's shared section or a document heading),
-- 'route', 'node' (a diagram element), and reuses 'scene' and 'step'.
```

- The runtime already parses these fragments at save to check them (`server/managed/document-pins.mjs` `stepProblem`, `sectionProblem`, `nodeProblem`; `server/managed/story-references.mjs`). It writes what it found. (FACT for the parsing.)
- One row per distinct `(target, scope, ref)`, `source_object_id = 'scope:' || md5(scope || ref)`, at most 2,000 per revision, as for board scopes. The whole-asset row stays. (JUDGMENT.)
- "A document saved before the migration gets its part rows with its next save" is the existing rule (FACT, `docs/managed-storage.md` L933). For lineage that is too slow to converge; a one-time backfill job re-derives heads and current publications in batches (JUDGMENT; cost measured in S4).

### 3.3 Copies and variants

```sql
CREATE INDEX copy_origins_source ON public.copy_origins(source_document_id, document_id);
```

No new table. A read unions `copy_origins`, `design_copy_sources` and `published_as` into one `copy-of` / `published-as` edge list. Drift ("how far has the copy moved") is the existing comparison of the copy's review base with the origin's current publication (contract L75; `src/managed/source-update-model.ts`). (FACT for the sources; JUDGMENT for the union.)

### 3.4 Holds

```sql
CREATE TABLE public.reference_holds (
  source_document_id   uuid NOT NULL,             -- the asset that uses the part
  target_document_id   uuid NOT NULL,             -- the part
  held_publication_id  uuid NOT NULL,             -- the earlier version it stays on
  held_by              uuid NOT NULL REFERENCES public.subjects(id),
  held_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason               text NOT NULL DEFAULT '' CHECK (length(reason) <= 280),
  reminded_publication_id uuid,                   -- the newest version its editors were told about
  version              bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (source_document_id, target_document_id),
  CHECK (source_document_id <> target_document_id),
  FOREIGN KEY (target_document_id, held_publication_id)
    REFERENCES public.publications(document_id, id)   -- immutable row; goes with the part in a purge
);
CREATE INDEX reference_holds_target ON public.reference_holds(target_document_id, source_document_id);
```

- **JUDGMENT: a side table is the authority, not a line in the source text.** The Sites draft writes `hold: <publication number>` on the block and also says the hold "applies to the publication and the draft in one step and needs no publication of its own" (`planning/Research/RS-52-atlas-sites/outputs/2026-12-31-rights-and-record-contract-draft.md`, section 6.3). A line in the text needs a new revision, and in Public a new revision needs a proposal or a live edit. A row applies at once to every version of the using asset, works for the kinds that have no place to write it (a board placement, a story's front matter), and can be queried from the part's side. The text spelling can remain as what an export and a read show. Owner question Q1.
- **JUDGMENT: one hold per (using asset, part).** All uses of one part in one asset move together. A hold per block is possible later by adding `source_object_id` to the key. Owner question Q2.
- No foreign key on the using document, for the reason the edge table gives (FACT, 027 L24-29). Readers filter `deleted_at`.
- Kept correct: written by the runtime in the hold command's transaction. A hold whose edge is gone (the asset no longer uses the part) is ignored by the resolver and removed by the next save of the source or by the daily sweep.
- A hold whose version can no longer be read ends (Sites draft 6.3): the purge cascade deletes the row; the editors get a notice.

### 3.5 Confirmation and review intervals

```sql
-- The rule a folder sets for everything below it. Nearest folder wins.
CREATE TABLE public.folder_review_rules (
  folder_id     uuid PRIMARY KEY REFERENCES public.folders(id),
  interval_days integer CHECK (interval_days IS NULL OR interval_days BETWEEN 7 AND 1095), -- null: confirming is off below here
  grace_days    integer NOT NULL DEFAULT 14 CHECK (grace_days BETWEEN 0 AND 90),
  set_by        uuid NOT NULL REFERENCES public.subjects(id),
  set_at        timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Inheritance worked out once per folder, so a read is one join and no tree walk.
CREATE TABLE public.folder_review_effective (
  folder_id       uuid PRIMARY KEY,
  rule_folder_id  uuid NOT NULL,
  interval_days   integer,
  grace_days      integer NOT NULL
);

-- Every confirmation, append-only.
CREATE TABLE public.asset_confirmations (
  id              uuid PRIMARY KEY,
  document_id     uuid NOT NULL,
  publication_id  uuid NOT NULL,
  confirmed_by    uuid NOT NULL REFERENCES public.subjects(id),
  via             text NOT NULL CHECK (via IN ('confirm','publication')),
  channel         text NOT NULL CHECK (channel IN ('user','mcp')),
  note            text NOT NULL DEFAULT '' CHECK (length(note) <= 280),
  confirmed_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (document_id, publication_id) REFERENCES public.publications(document_id, id)
);
CREATE INDEX asset_confirmations_document ON public.asset_confirmations(document_id, confirmed_at DESC);

-- The current state per asset: one row, rewritten by a confirmation.
CREATE TABLE public.asset_trust (
  document_id     uuid PRIMARY KEY,
  confirmation_id uuid NOT NULL REFERENCES public.asset_confirmations(id),
  publication_id  uuid NOT NULL,
  confirmed_by    uuid NOT NULL,
  confirmed_at    timestamptz NOT NULL,
  due_told_at     timestamptz                     -- when the owner was told it ran out; null until then
);
CREATE INDEX asset_trust_confirmed ON public.asset_trust(confirmed_at);
```

- `folder_review_rules` follows `folder_design_systems` (FACT, 1.1 #17): one row per folder that sets one, audit rows as its history.
- `folder_review_effective` is rewritten, for the subtree concerned, in the transaction that sets or clears a rule or moves a folder. Folders are few; the tree is already read and cached per policy epoch (`read-services.mjs` L1042-1050, FACT). (JUDGMENT.)
- `review_due = confirmed_at + interval_days`, computed in SQL by `documents ⋈ asset_trust ⋈ folder_review_effective`. Nothing is rewritten when an interval changes. (JUDGMENT.)
- "Ran out" is found by a daily job per rule folder (`asset_trust.confirmed_at < now() - interval`, `due_told_at IS NULL`, batches with `FOR UPDATE SKIP LOCKED` as the search backfill does, FACT `docs/managed-storage.md` L1120). It writes the owner's inbox entry and "What needs you" row, sets `due_told_at`, and emits one `lineage.changed` per asset. After the grace period the folder's owners get the row (concept C7). (JUDGMENT.)
- An asset published before this exists has no row: its standing is Published, and its review clock starts at its current publication's `created_at`. (JUDGMENT; Q3.)

### 3.6 Replacement

```sql
CREATE TABLE public.asset_replacements (
  document_id              uuid PRIMARY KEY REFERENCES public.documents(id),
  replaced_by_document_id  uuid NOT NULL REFERENCES public.documents(id),
  replaced_by              uuid NOT NULL REFERENCES public.subjects(id),
  replaced_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  note                     text NOT NULL DEFAULT '' CHECK (length(note) <= 280),
  CHECK (document_id <> replaced_by_document_id)
);
CREATE INDEX asset_replacements_by ON public.asset_replacements(replaced_by_document_id);
```

A chain (A → B → C) is allowed and resolved to its end at read, at most 8 steps; a cycle is refused at write by walking the same 8 steps. The old asset stays readable. (JUDGMENT.)

### 3.7 The change record

```sql
-- One row per change that can reach other assets.
CREATE TABLE public.asset_changes (
  id                       uuid PRIMARY KEY,
  document_id              uuid NOT NULL,
  kind                     text NOT NULL CHECK (kind IN ('published','withdrawn','restored','replaced','replacement-removed')),
  publication_id           uuid,                 -- the new current publication, or the one withdrawn
  previous_publication_id  uuid,
  change_class             text CHECK (change_class IN ('correction','meaning')),   -- concept C2; null until decided
  note                     text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  actor_id                 uuid NOT NULL REFERENCES public.subjects(id),
  channel                  text NOT NULL CHECK (channel IN ('user','mcp','system')),
  api_key_id               uuid,                 -- the assistant's key, when channel = 'mcp'
  request_id               text NOT NULL,
  created_at               timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- the reach as it was acknowledged, counts only
  reach_assets             integer NOT NULL DEFAULT 0,
  reach_owners             integer NOT NULL DEFAULT 0,
  reach_levels             smallint NOT NULL DEFAULT 0,
  reach_complete           boolean NOT NULL DEFAULT true,
  -- the drain
  reach_state              text NOT NULL DEFAULT 'pending' CHECK (reach_state IN ('pending','done')),
  reach_after              uuid,                 -- the last using asset written, to resume
  excluded_ids             uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(excluded_ids) <= 2),
  FOREIGN KEY (document_id, publication_id) REFERENCES public.publications(document_id, id) ON DELETE CASCADE
);
CREATE INDEX asset_changes_document ON public.asset_changes(document_id, created_at DESC, id);
CREATE INDEX asset_changes_pending  ON public.asset_changes(created_at, id) WHERE reach_state = 'pending';

-- The direct users at the time of the change, and what each did since.
CREATE TABLE public.asset_change_reach (
  change_id            uuid NOT NULL REFERENCES public.asset_changes(id) ON DELETE CASCADE,
  source_document_id   uuid NOT NULL,
  source_owner_id      uuid NOT NULL,            -- the owner at that time
  state_at_change      text NOT NULL CHECK (state_at_change IN ('follows','held','pins','draft-pin','part-missing','fixed-copy')),
  held_at              timestamptz,
  held_by              uuid,
  released_at          timestamptz,
  repinned_at          timestamptz,              -- a pinning asset took the new version
  PRIMARY KEY (change_id, source_document_id)
);
CREATE INDEX asset_change_reach_source ON public.asset_change_reach(source_document_id, change_id);
```

How it is kept correct:

| Step | Where | Rule | Mark |
| --- | --- | --- | --- |
| 1 | the approval, folder publication, trash, restore or replace transaction | insert one `asset_changes` row with the acknowledged counts. No row per user, no lock on any using document | JUDGMENT, the `part_change_notices` pattern (FACT 1.1 #13) |
| 2 | right after commit, and the daily job for rows left behind | the drain reads direct users from `reference_edges` (published role, current publication) in batches of 500 by source id, inserts `asset_change_reach` with `ON CONFLICT DO NOTHING`, moves `reach_after`, then writes the notices, then sets `done`. Two replicas: `FOR UPDATE SKIP LOCKED` on the change row | JUDGMENT |
| 3 | hold and release commands | update the reach row of the newest change of that part for that source | JUDGMENT |
| 4 | a save of a pinning asset that takes the new version | the runtime knows the new pins; it sets `repinned_at` for the changes it catches up with | JUDGMENT |

- Only **direct** users get a row. Deeper levels are reached through them and are derived by the walk when the journey is read. A hot part with 5,000 users published 50 times a year is 250,000 narrow rows a year. (JUDGMENT.)
- **JUDGMENT: a table of its own, not only audit rows.** The Sites draft writes the record "on the audit table" (section 6.1). The audit row is still written in the same transaction, with the change id in its details. But a journey is read by part, paged, joined with live edges and updated by holds; the audit table is append-only and keyed for export. If the owner wants one record for the whole installation, the audit list stays that record and `asset_changes` is its index for lineage.
- This replaces `part_change_notices` over two releases: first both are written and the old drain keeps serving notices; then the new drain serves notices for every kind of user (N11) and the old table is dropped by a later migration. (JUDGMENT.)
- Retention follows the audit table, which is an open decision in Atlas (Sites draft 6.4, "G-RETENTION"). (FACT that it is open.)

### 3.8 Counters

```sql
CREATE TABLE public.asset_lineage_stats (
  document_id         uuid PRIMARY KEY,
  used_in_published   integer NOT NULL DEFAULT 0,   -- distinct live assets whose current publication uses it
  used_in_draft       integer NOT NULL DEFAULT 0,   -- distinct live assets whose latest version alone uses it
  using_owners        integer NOT NULL DEFAULT 0,   -- distinct owners of the published users, other than its own owner
  made_of             integer NOT NULL DEFAULT 0,   -- distinct parts of its current publication (else of its head)
  copies              integer NOT NULL DEFAULT 0,
  held_by             integer NOT NULL DEFAULT 0,   -- users that hold an earlier version
  stamp               bigint  NOT NULL DEFAULT 0,   -- rises with every recount; feeds ETags and cache keys
  counted_at          timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Insert-only queue of parts whose users changed. A surrogate key: two commits never wait on one key.
CREATE TABLE public.lineage_dirty (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id  uuid NOT NULL
);
```

- **JUDGMENT: never count in the commit trigger.** A counter row per part, updated by every using asset's commit, puts all saves that touch a popular chart on one row lock at COMMIT, and two saves that reference A and B in different order can deadlock there. The existing design avoids every lock at that point on purpose (FACT, 027 L24-29).
- Instead the refresh function inserts one `lineage_dirty` row per target whose edges changed (an insert into a table with a surrogate key waits on nothing). A drain on a timer (every second while rows exist, one replica at a time by advisory lock, as the statistics rollup does, FACT `docs/managed-storage.md` L1227) recounts the distinct dirty parts and deletes the rows. Counts are a second or two behind. The lineage view itself always reads edges live.
- Whole-tenant counts, nameless, as the design impact report's (FACT 1.2 #3). Who may see which number is section 7.
- Search ranking (concept B1) and the `find` answer read this table by key. (JUDGMENT.)

### 3.9 Events

`event_outbox.type` and the `Event` schema gain one type: **`lineage.changed`**, `resourceId` the asset, rule `published` (the reader may read its head, or else its current publication), the rule `design.changed` has (FACT, `event-services.mjs` L56-58). Section 4.7 says when it is written.

### 3.10 What is stored, derived, materialized: one table

| Fact | Kind | Kept correct by |
| --- | --- | --- |
| uses, uses-part, pinned version, first used | stored index | deferred trigger at COMMIT (`reference_edges`) |
| copy-of, published-as | stored | written once with the copy (exists) |
| hold | stored, authored | the hold command |
| confirmation, review rule | stored, authored | their commands |
| replaced-by | stored, authored | its command |
| change + reach snapshot | stored | change transaction + drain |
| counts | materialized | dirty queue + drain |
| standing, review due, shown version, behind + reason, weakest part, reach over levels | derived at read | nothing to keep correct |
| readable counts per caller, the strip, a hot neighbourhood | cached in Redis (may be lost) | key holds the stats stamp, the policy epoch and the caller's scope hash; one minute |

---

## 4. Read API

Common rules, all taken from existing routes (FACT unless marked):

- Reads only: no CSRF, no audit (Used in, contract L896).
- Target check: the caller may read the asset's head under the authoring rule, or its current publication. Unknown, trashed and unreadable are the same 404 `not-found` (contract L897).
- Cursors are sealed and bound to the caller, the root, the parameters and the policy epoch; a stale one is 400 `invalid-cursor` (contract L900).
- A page may hold fewer items than `limit` while `nextCursor` is set; the read budget can stop a page; before any candidate that is 429 `capacity-exceeded` (contract L900-901).
- New here (JUDGMENT): every answer carries `asOf` (the event clock sequence it was read at) and a weak `ETag`; `If-None-Match` answers 304. Conditional reads exist for the project and product pages since contract 1.3.0 (FACT, contract L126).

Shared shapes:

```jsonc
// Node: only for an asset the caller may read.
{
  "documentId": "…", "kind": "chart", "title": "Revenue by region",
  "folder": { "id": "…", "name": "Finance" },
  "owner": { "id": "…", "name": "Dana K." },
  "madeBy": { "id": "…", "name": "Dana K.", "via": "assistant" },      // "person" | "assistant" | "import"
  "version": 5,
  "standing": "confirmed",                                               // draft|published|confirmed|needs-review|replaced|withdrawn
  "confirmedAt": "2026-12-20T09:00:00Z", "reviewDueAt": "2027-06-18T09:00:00Z",
  "replacedBy": null,
  "counts": { "madeOf": 3, "usedIn": 14, "owners": 6 },
  "reads30d": { "people": 210, "assistants": 44 },
  "readable": "published"                                                // "latest" | "published": which of the two the caller reads
}

// Edge: both ends are nodes of this answer.
{
  "from": "<user asset>", "to": "<part asset>", "type": "uses",          // uses|uses-part|uses-catalog|copy-of|published-as|replaced-by
  "role": "published",                                                   // published|draft
  "parts": [ { "scope": "scene", "ref": "pricing/overview" } ],          // empty: the whole asset
  "pinned": 3, "latest": 5, "shown": 3,
  "state": "held",                                                       // arrived|held|behind
  "reason": "held",                                                      // held|pins|draft-pin|part-missing|fixed-copy|withdrawn|replaced
  "hold": { "version": 3, "by": { "id": "…", "name": "…" }, "at": "…", "reason": "Launch deck is frozen until 15 Jan" },
  "since": "2026-09-02T10:11:00Z"
}
```

### 4.1 The strip

`GET /api/v1/documents/{documentId}/lineage/summary` and, for lists and search hits, `GET /api/v1/lineage/summaries?ids=<1 to 100 ids>` (as the `views` verb takes 1 to 100 documents, FACT `docs/managed-mcp.md` L600).

```jsonc
{
  "documentId": "…", "asOf": "184467",
  "standing": "published", "owner": { "id": "…", "name": "…" },
  "confirmedAt": null, "reviewDueAt": "2027-03-01T00:00:00Z",
  "madeOf":  { "total": 3, "readable": 3, "weakest": "needs-review", "complete": true },
  "usedIn":  { "total": 14, "owners": 6, "readable": 9, "held": 2 },
  "copies":  { "total": 2 },
  "copyOf":  { "documentId": "…", "title": "…", "version": 4 },          // only when the caller may read the origin
  "replacedBy": null,
  "newer":   { "parts": 1, "held": 1 }                                    // parts of this asset with a newer version it does not show
}
```

Cost (JUDGMENT): one read by key of `asset_lineage_stats` and `asset_trust`; one statement upstream for `weakest` (an asset has at most 99 parts, contract L841); `readable` counts from the caller's folder scope (`usedInStatement`'s form). The batch form is one statement for all ids. Redis caches the answer per asset, stats stamp, policy epoch and scope hash for a minute. An unreadable id in the batch is left out exactly like an unknown one.

`ETag`: `W/"<stats stamp>.<policy epoch>.<scope hash>.<UTC day>"`. The day is in it because "Needs review" starts by time alone.

### 4.2 The neighbourhood graph

`GET /api/v1/documents/{documentId}/lineage?direction=up|down|both&depth=1..5&view=published|draft&part=<scope>:<ref>&limit=1..100&cursor=`

```jsonc
{
  "root": { /* Node */ },
  "nodes": [ /* Node */ ],
  "edges": [ /* Edge */ ],
  "levels": [
    { "direction": "down", "level": 1, "total": 14, "named": 9, "restricted": 5, "more": false },
    { "direction": "down", "level": 2, "total": 31, "named": 20, "restricted": 6, "more": true },
    { "direction": "up",   "level": 1, "total": 3,  "named": 3,  "restricted": 0, "more": false }
  ],
  "restrictedUnder": [ { "node": "<named node>", "direction": "down", "count": 2 } ],
  "weakest": { "standing": "needs-review", "documentId": "…" },
  "complete": false,                         // a cap, the read budget or a restricted node stopped the walk somewhere
  "nextCursor": "…", "asOf": "184467"
}
```

Rules (JUDGMENT):

| Rule | Value | Reason |
| --- | --- | --- |
| Default | `direction=both`, `depth=1`, `limit=50` | the first paint is one level each way |
| Depth | up to 5 down, up to 8 up | documents nest 3 levels; the policy walks 32 |
| Named nodes per answer | at most 100 | a drawing with more is unreadable; each costs one policy decision |
| Walk | one recursive statement per direction over the edge index, cycle-safe by `UNION` on the id, narrowed by the caller's folder arrays; then each node to be named is decided by the policy, as Used in decides each source | set-based first, item check after: the search and listing pattern (FACT 1.2 #6) |
| Order | by level, then title, then id | stable cursors; Used in's order within a level |
| Expanding one node | the same route on that node with `depth=1`; the client merges | no session state on the server |
| Paging | the cursor continues one `(direction, level)` after the last named node | |
| `part=` | keeps the users of that one part | as Used in's `part` for boards (contract L899) |

The candidate statement, in outline:

```sql
WITH RECURSIVE down(id, level, via) AS (
  SELECT e.source_document_id, 1, e.target_document_id
    FROM reference_edges e JOIN documents d ON d.id = e.source_document_id
   WHERE e.target_document_id = $root AND e.role = 'publication'
     AND e.publication_id = d.publication_id AND d.deleted_at IS NULL
  UNION
  SELECT e.source_document_id, down.level + 1, e.target_document_id
    FROM down
    JOIN documents via ON via.id = down.id
    JOIN reference_edges e ON e.target_document_id = down.id AND e.role = 'publication'
    JOIN documents d ON d.id = e.source_document_id
   WHERE down.level < $depth AND d.deleted_at IS NULL AND e.publication_id = d.publication_id
     AND via.folder_id = ANY($readable)          -- never walk through what the caller cannot reach
)
SELECT level, count(*) …                           -- totals per level
```

### 4.3 Impact before publishing

`GET /api/v1/documents/{documentId}/publish-impact?revisionId=` for a direct publication, and `GET /api/v1/proposals/{proposalId}/impact` beside the existing `design-impact` route. Readable by whoever may publish or review (`proposal.read` for the second, as the design report, FACT contract L879).

```jsonc
{
  "target": { "documentId": "…", "title": "…", "from": 5, "to": "draft" },
  "levels": [ { "level": 1, "assets": 14, "owners": 6 }, { "level": 2, "assets": 31, "owners": 9 } ],
  "outcomes": { "follows": 10, "held": 2, "pins": 2, "partMissing": 1 },      // level 1, whole installation, counts only
  "byOwner": [
    { "owner": { "id": "…", "name": "Dana K." }, "assets": 4, "held": 1,
      "samples": [ /* up to 3 Nodes the caller may read */ ] }
  ],
  "otherOwners": { "owners": 2, "assets": 5 },                                 // owners of assets the caller may not open: numbers only
  "breaks": [ { "asset": { /* Node, or null when not readable */ }, "reason": "part-missing",
                "part": { "scope": "scene", "ref": "pricing/overview" } } ],
  "notices": { "people": 8, "capped": false },
  "complete": true,
  "impactToken": "…", "expiresAt": "…"
}
```

- `breaks` compares the parts the users name (3.2) with the parts the revision to be published still has. Stories already do this for shared sections and refuse the approval (FACT 1.2 #2). Here it warns; whether it should refuse is owner question Q6.
- `byOwner` names an owner only for assets the caller may read. The rest are two numbers. Stories answer the same way when an approval is refused: titles the approver may read, a count of the others (FACT, `story-consumers.mjs` L22-25). Owner question Q5.
- `impactToken` is sealed like a cursor and binds the caller, the asset, the base publication, the revision and a digest of the reach (level-1 count and stats stamp). It lives 15 minutes. Section 6.1 says how it is used.

### 4.4 A change's journey

`GET /api/v1/documents/{documentId}/changes?cursor=&limit=` lists the asset's changes, newest first. `GET /api/v1/changes/{changeId}/journey?state=arrived|held|behind&cursor=&limit=` answers one.

```jsonc
{
  "change": { "id": "…", "kind": "published", "from": 4, "to": 5, "class": "correction", "note": "New price list",
              "by": { "id": "…", "name": "…" }, "via": "assistant", "at": "2026-12-30T14:02:00Z",
              "acknowledged": { "assets": 14, "owners": 6, "levels": 2 },
              "wayBack": { "action": "restore-previous", "allowed": true } },
  "totals": { "arrived": 10, "held": 2, "behind": { "pins": 1, "partMissing": 1 }, "restricted": 5 },
  "items": [
    { "asset": { /* Node */ }, "state": "held", "reason": "held", "shown": 4,
      "since": "2026-12-30T15:10:00Z", "by": { "id": "…", "name": "…" },
      "actions": [ { "verb": "release", "allowed": false }, { "verb": "ask-owner", "allowed": true } ] }
  ],
  "deeper": { "level2": 31, "complete": true },
  "nextCursor": null, "asOf": "184467"
}
```

The state of each item is computed now, from the reach snapshot joined with the live edge and hold: an asset that stopped using the part since is left out of the states and counted under `totals.noLonger` (JUDGMENT). `actions` is a display hint; every command decides again, as the design report's `viewer` (FACT contract L879).

The way back for the publisher is the existing restore of the previous publication as a new one; for a user it is the hold (D66, `planning/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md` L287). (FACT for the decision.)

### 4.5 The approved closure for assistants

`GET /api/v1/documents/{documentId}/approved-closure?publicationId=` (default: the current publication).

```jsonc
{
  "root": { "documentId": "…", "kind": "doc", "title": "…", "publicationId": "…", "version": 7,
            "revisionId": "…", "contentHash": "sha256:…", "standing": "confirmed", "owner": { "id": "…", "name": "…" } },
  "parts": [
    { "path": ["ws/…"], "depth": 1, "reference": "ws/…#pricing", "documentId": "…", "kind": "chart", "title": "…",
      "status": "approved",                    // approved|newer-exists|held|withdrawn|replaced|restricted|missing
      "publicationId": "…", "version": 3, "revisionId": "…", "contentHash": "sha256:…",
      "latest": 5, "standing": "needs-review", "owner": { "id": "…", "name": "…" } },
    { "path": ["ws/…"], "depth": 1, "reference": "ws/…", "status": "restricted" }       // nothing else about it
  ],
  "weakest": { "standing": "needs-review", "documentId": "…" },
  "usable": true, "blockedBy": [],             // false only for a part that is missing, withdrawn or unreadable (DG-632, milestone 4)
  "totals": { "parts": 12, "restricted": 1 }, "complete": true, "asOf": "184467"
}
```

It is the `approved` view of the references read (FACT, contract L843), flattened over all levels, for every kind, with version, hash, standing and owner per part. It carries no content; the assistant reads each part with the existing publication reads using the ids given. Whether it may also carry text is owner question Q8.

### 4.6 Restricted nodes, in every answer

| Where | What the caller gets | Mark |
| --- | --- | --- |
| a user or part they may not read | no node, no edge, no kind, no owner, no folder. It adds 1 to `restricted` of its level and, in the graph, to `restrictedUnder` of the named node it hangs on | JUDGMENT, the rule of board Used in and story Used by |
| anything behind a restricted node | not walked. `complete: false` | JUDGMENT |
| the approved closure | an entry with `reference` as written in the root's own text and `status: "restricted"`, as the references read answers today | FACT contract L843 |
| totals of the whole installation | numbers only, and only to the audiences of section 7 | JUDGMENT |

### 4.7 Live over SSE

No new connection: the one stream `GET /api/v1/events` (FACT, `event-stream.mjs`). Events stay payload-free; the client reads the route again with `If-None-Match`.

| Event | Written when | By | Reaches | Mark |
| --- | --- | --- | --- | --- |
| `publication.created` (exists) | a part is published | the approval | readers of that publication. A client showing asset S keeps the ids of S's parts and reads S's strip again when one fires. No fan-out on the server | FACT + JUDGMENT |
| `lineage.changed` on the part | a using asset's save added or removed a pin to it. The runtime derives the pins at save, so it knows the difference (at most 99 parts) | the save | readers of the part | JUDGMENT |
| `lineage.changed` on both ends | a hold is set or released | the command | readers of each | JUDGMENT |
| `lineage.changed` on the asset | a confirmation; a replacement; the daily job finds it due | the command or the job | readers of the asset | JUDGMENT |
| `inbox.changed` (exists) | a notice was written | the drain | that person | FACT |

An ordinary save changes no pin and writes no lineage event. A publication of a part with 5,000 users writes one event, not 5,000. (JUDGMENT.)

---

## 5. MCP surface

Two facades, by the convention of `docs/managed-mcp.md` L521-533 (FACT): one lower-case word, a required `verb`, per-verb hints and error codes, an output branch per verb. Two and not one because the convention text itself warns that one tool of ten verbs is harder to call right (L537), and because a facade whose verbs all read gets `readOnlyHint` (L531).

### 5.1 `lineage` (group `documents`, every verb read-only)

| Verb | Arguments | Answers | Route | Weight |
| --- | --- | --- | --- | --- |
| `summary` | `documentIds` (1 to 100) | `{verb, items}` of 4.1 | 4.1 | 1 |
| `upstream` | `documentId`, `depth` (1 to 8), `view`, `cursor`, `limit` | `{verb, root, nodes, edges, levels, weakest, complete, nextCursor}` | 4.2 `direction=up` | 3 |
| `downstream` | `documentId`, `depth` (1 to 5), `part`, `view`, `cursor`, `limit` | same shape | 4.2 `direction=down` | 3 |
| `copies` | `documentId`, `cursor`, `limit` | `{verb, copyOf, items, restricted, nextCursor}` | copies of an origin, and its own origin | 2 |
| `impact` | `documentId` with `revisionId`, or `proposalId` | `{verb, ...}` of 4.3 with `impactToken` | 4.3 | 4 |
| `changes` | `documentId`, `cursor`, `limit` | `{verb, items, nextCursor}` | 4.4 | 2 |
| `journey` | `changeId`, `state`, `cursor`, `limit` | `{verb, change, totals, items, deeper, nextCursor}` | 4.4 | 3 |
| `closure` | `documentId`, `publicationId` | `{verb, root, parts, weakest, usable, blockedBy, totals, complete}` | 4.5 | 4 |

The three questions as calls:

```jsonc
// Can I trust this?
{ "verb": "upstream", "documentId": "…", "depth": 3 }
// What do I reach or break?
{ "verb": "impact", "documentId": "…", "revisionId": "…" }
// Has my change arrived?
{ "verb": "journey", "changeId": "…", "state": "held" }
// The approved set in one call
{ "verb": "closure", "documentId": "…" }
```

### 5.2 `trust` (group `documents`, writes)

| Verb | Arguments | Answers | Hint | Errors |
| --- | --- | --- | --- | --- |
| `confirm` | `documentId`, `publicationId`, `note` | `{verb, documentId, standing, confirmedAt, reviewDueAt}` | write, idempotent | `not-found`, `forbidden` (not the owner), `conflict` (a newer publication exists) |
| `hold` | `documentId` (the using asset), `partDocumentId`, `version`, `reason`, `etag` | `{verb, documentId, partDocumentId, held: {version, at}, latest}` | write, idempotent | `not-found`, `forbidden`, `conflict` (not used there; version not earlier), `precondition-failed` |
| `release` | `documentId`, `partDocumentId`, `etag` | `{verb, documentId, partDocumentId, released: true, shows}` | write, idempotent | as `hold` |
| `replace` | `documentId`, `replacedBy`, `note`, `etag` | `{verb, documentId, replacedBy, standing: "replaced", users}` | write | `not-found`, `forbidden`, `conflict` (a cycle; the new one is not published) |
| `restore-replaced` | `documentId`, `etag` | `{verb, documentId, standing}` | write | |
| `ask-owner` | `documentId`, `about` (`out-of-date`, `missing`, `wrong`, `question`), `text`, `partDocumentId` | `{verb, threadId, owner}` | write | `not-found`, `invalid-request` |
| `review-rule` | `folderId` | `{verb, folderId, intervalDays, graceDays, from}` | read-only | `not-found` |
| `set-review-rule` | `folderId`, `intervalDays` or `null`, `graceDays`, `etag` | same | write | `forbidden` (not a folder owner) |

`ask-owner` opens a thread on the asset, assigned to its owner, visible to the next person who finds it (concept B5). It builds on the comment services; its shape belongs to that contract. (JUDGMENT.)

### 5.3 Existing tools that change

| Tool | Change | Mark |
| --- | --- | --- |
| `activity` verb `used-in` | stays, unchanged. `lineage` `downstream` with `depth: 1` answers more; folding one into the other is a later major, as the convention handles replaced tools (L615) | JUDGMENT |
| `story` verb `used-by`, `product_uses` | stay | JUDGMENT |
| every publish and approve tool (`proposal_approve`, `folder_publish`, `folder_publication_approve`, `component_publish`) | new optional argument `acknowledgeImpact` (the token). Without it, when the change reaches other owners, the answer is `conflict` with reason `impact-unacknowledged`, the counts, and the call that reads the report | JUDGMENT |
| every answer that names an asset (`find` items first) | a `trust` block: `standing`, `owner`, `confirmedAt`, `reviewDueAt`, `usedIn`, `copyOf`, `replacedBy` (concept A6). Read by key from 3.5 and 3.8 | JUDGMENT |
| `guide` | a `rules` entry for `lineage` and `trust`, and the reuse order for every kind (concept B3) | JUDGMENT |

Every capability reaches MCP in the same item with its row, skill reference and contract version (FACT, `.claude/rules/managed-server.md`). Every verb calls the adapter method its route calls, as the key's person, and maps failures with the route's mapper (FACT, `docs/managed-mcp.md` L542).

---

## 6. Write paths

### 6.1 Publish with impact acknowledged

Applies to every path that moves `documents.publication_id`: a proposal's approval (`review-services.mjs` `publishDocumentProposal`), a folder publication, a component publication.

```text
1  read the report                GET …/impact                       → counts + impactToken (15 min)
2  approve                        POST …/approve { …, acknowledgeImpact: token, changeClass?, note? }
   in the approval's transaction, after its own checks:
   a  count level-1 users owned by others (index only, stop at 1)    → none: no token needed
   b  token missing or expired                                       → 409 conflict, reason impact-unacknowledged, counts
   c  token's reach digest ≠ now, and the reach grew                  → 409 conflict, reason impact-changed, new counts
   d  insert asset_changes (counts from the token, actor, channel, key, request id)
   e  publication inserted, pointer moved (as today); audit row gains the change id
3  commit                         edges refresh at COMMIT (as today); publication.created (as today)
4  drain, right after commit      reach rows in batches; notices to every kind of user; inbox.changed; state done
```

| Concern | Answer | Mark |
| --- | --- | --- |
| Transaction | one, the approval's own. It locks no using document. The count in (a) is one index probe | JUDGMENT |
| Idempotency | the approval's existing `Idempotency-Key` and stored answer cover the new argument; the drain is idempotent by key and resumes from `reach_after` | FACT for the mechanism (`idempotency_results`) |
| Why a token and not `true` | a boolean can be sent without reading. `acknowledgeLockout` is a boolean (FACT, contract L96); for a person a checkbox is honest, for an assistant it is one more argument to set. The token proves the report was fetched by that caller for that revision. The owner's own principle: "the server holds the rule, not the prompt" (concept B2) | JUDGMENT |
| Shrinking reach | a token whose reach became smaller still passes | JUDGMENT |
| Cap | the notices keep the cap of 200 people per change (FACT, contract L909); the reach rows have none. The journey therefore shows users whose owners got no notice; it marks them | JUDGMENT |
| Who is left out of notices | the approver and the proposal's author, for their own assets, as today (`excluded_ids`) | FACT |
| Threshold | a change that reaches only the publisher's own assets needs no token | JUDGMENT; Q4 |

### 6.2 Hold and release

`PUT /api/v1/documents/{documentId}/holds/{partDocumentId}` `{ version, reason }` and `DELETE` of the same. `If-Match` on the hold's own `version` (`*` to create).

```text
authorize   the caller may change the using asset (document.write; in Public, who may edit there)
            AND may read the held publication of the part (publication.read)
lock        the using document row FOR UPDATE, as a save does
check       the asset's head or current publication uses the part (an edge exists);
            the version is a publication of the part, earlier than or equal to its current one
write       upsert reference_holds; audit "reference.hold" / "reference.release" (version, reason, key);
            update the reach row of the part's newest change (held_at, held_by / released_at);
            insert lineage_dirty for the part; lineage.changed for both ends
```

- `PUT` with the same version is a no-op and answers the stored hold: idempotent without a key. (JUDGMENT.)
- A hold changes neither the using asset's text nor its version, so an open editor's save is not refused. (JUDGMENT.)
- A hold never grants access: a reader of the using asset who may not read the part still gets the placeholder. (FACT for the rule, `PRODUCT.md` as cited in the built-today note, row 9.)
- Reminders: when the part is published again, the drain writes one `part-held-behind` entry to the people who may change the holding asset and sets `reminded_publication_id`; "What needs you" shows a row while a newer version exists (D66). (JUDGMENT on the decision.)
- Exports and approved records ignore holds and live versions alike: they show their sealed pins. (Decision 1.)

### 6.3 Confirm

`POST /api/v1/documents/{documentId}/confirmations` `{ publicationId, note }`.

```text
authorize   the caller is the asset's owner (documents.owner_id) and may read its current publication
check       publicationId is the current publication (else 409 conflict: "a newer version exists, look at it first")
write       insert asset_confirmations; upsert asset_trust (due_told_at = null); audit "asset.confirm";
            lineage.changed; the "What needs you" row goes
idempotent  a second confirmation of the same publication by the same person within 24 hours answers the first
```

A publication also confirms when the rule of Q3 says so: the approval writes the same two rows with `via='publication'` in its own transaction. (JUDGMENT.)

### 6.4 Replace

`PUT /api/v1/documents/{documentId}/replacement` `{ replacedBy, note }` under the document's `If-Match`; `DELETE` takes it back.

```text
authorize   owner of the old asset (or who may publish it), and may read the new one's current publication
check       the new one is published, not in the Trash, not the old one; following its own replacements
            for at most 8 steps does not come back to the old one
write       asset_replacements; asset_changes kind "replaced"; audit; lineage.changed on both;
            the drain tells every owner of a user once ("part-replaced") with one action: switch
```

"Switch" is a save of the using asset that rewrites the reference. Components already do this in reviewed batches (`component_replace`, FACT `docs/managed-mcp.md` L223-224); the same batch form for every kind is its own piece of work. (JUDGMENT.)

### 6.5 Ownership at approval (decision 2)

Today "a published diagram's `ownerId` is the person who approved its publication, not its author" (FACT, contract L391). Lineage shows the owner on every node and sends every notice to the owner, so this write path must change before the owner on a node means anything. The approval keeps `owner_id` as the author; `publications.approver_id` already records who approved (FACT, 001 L16). Existing Public assets need a one-time decision (Q7).

### 6.6 Notices

| Event | To | New? |
| --- | --- | --- |
| `part-republished`, `part-withdrawn`, `override-source-changed` | owners of **every** kind of using asset (today only `doc` and `story`) | widened |
| `part-replaced` | the same | new |
| `part-held-behind` | who may change the holding asset | new |
| `review-due` | the owner; after the grace period the folder's owners | new |
| `hold-set` on my part | nobody by default; it is in the journey | Q10 |

All through the existing inbox, its read-time checks and its email choice (off, each, daily). (FACT for the inbox, contract L904-911.)

---

## 7. Permissions

The base rule is Used in's (FACT, contract L897-898): the target must be readable; a user is named only when the caller may read its head under the authoring rule (`latest`) or its current publication (`published`); everything else is silent. Lineage adds numbers for some audiences. Three audiences:

- **Reader**: may read the asset (head or publication).
- **Maintainer**: may author the asset or is its owner.
- **Publisher**: may approve or publish the change in question.

| Read | Who may call | Named | Counted without a name | Never |
| --- | --- | --- | --- | --- |
| Strip (4.1) | Reader | owner; copy origin only if readable | `usedIn.total`, `owners`, `copies`: whole installation, **published uses only**. `readable`: in the caller's scope | draft uses of others; any id, title, kind or owner of what the caller cannot read |
| Strip, draft uses | Maintainer | | `usedIn` also counts uses by latest versions | |
| Graph upstream (4.2) | Reader | parts the caller may read | `restricted` per level; the walk stops there | the standing of a restricted part |
| Graph downstream (4.2) | Reader | users the caller may read, `published`; `latest` too for users they may author | `restricted` per level and per named node | anything behind a restricted node |
| Graph, `view=draft` | Maintainer of the root | as Used in's `latest` | same | |
| Copies | Reader | copies the caller may read | `restricted` | a copy in someone's Personal area |
| Impact (4.3) | Publisher, or Maintainer for a draft | owners and samples of users the caller may read | every level's totals; `otherOwners` as two numbers; `outcomes` | owners of unreadable users |
| Changes list, journey (4.4) | Maintainer of the part. A Reader sees the list of changes (version, when, by whom) and the state of the assets they themselves may change | users the caller may read | `totals`, `restricted` | |
| Approved closure (4.5) | Reader of that publication | parts the caller may read | `totals.restricted`; an entry `restricted` per reference written in the root | |
| Review rule | who may read the folder | | | |

Why published uses only in the total a plain reader sees (JUDGMENT): a count that also moves with private drafts lets a reader watch a number to learn that someone, somewhere, started a draft on their asset. A publication is an act its readers are told about anyway (`publication.created`). Maintainers need the draft count to know who will be affected; they get it, as story authors get `unreadable` today.

Why the walk stops at a restricted node (JUDGMENT): showing a readable asset two levels down, reached through a hidden one, tells the caller that the hidden asset uses the root. A reference never grants access, and it should not grant knowledge of itself either.

Every named node is decided by the policy at read time, in the read's transaction, like each Used in entry (`used-in-services.mjs` L379-417, FACT). The folder arrays only narrow candidates; they "leave out more than the policy where the policy would still allow (an asset grant ...), never less" (FACT, `docs/managed-storage.md` L1119). So a user readable only through a single-asset grant is named when examined and may be missing from a set-based count. The contract must say the readable count is a lower bound. (JUDGMENT.)

Writes:

| Write | Who |
| --- | --- |
| Hold, release | who may change the using asset, and may read the held version |
| Confirm | the owner |
| Replace | the owner of the old asset (Q11: or who may publish it) |
| Set a review rule | the folder's owners |
| Ask the owner | any Reader |

Administrators get the counts of the whole installation through the statistics they already have; being an administrator opens no content (FACT, Sites draft 6.4 restating the existing rule).

---

## 8. Relation to DG-632 and to what exists

### 8.1 DG-632, milestone by milestone

`planning/Roadmap/DG-632-reference-pins/item.md` is `planned`, depends on DG-647, and was written for "pin or follow per reference, with a default by kind". Decision 1 replaces that with one rule. (FACT for the item; the decision is recorded in the concept, section 7.)

| DG-632 milestone | After decision 1 | Here |
| --- | --- | --- |
| Every embed carries pin or follow, default by kind | **Replaced**: every reference follows; the only per-reference fact is a hold | 3.4, 6.2 |
| An "as approved" switch | **Kept**: the `approved` / `pinned` views exist for documents and stories (FACT, contract L843, L880); extend to every kind | 4.5 for assistants |
| A re-approval card when a part under an approved spec changes | **Changed**: the asset follows; the card becomes the notice with before, after and one action to hold (concept C2) | 6.1, 6.6 |
| A spec is blocked for agents only when a part is missing, withdrawn or unreadable | **Kept** | `usable`, `blockedBy` in 4.5 |
| Used in also lists whiteboards and tables; an impact list over several levels | **Kept and widened**: whiteboards are listed already; levels, owners, breaks | 4.2, 4.3 |
| MCP answers the approved closure in one call | **Kept** | 4.5, `lineage` `closure` |

Its open point, "who re-approves a spec when a pinned part changes", has an answer under decision 1: nobody re-approves; the owner of the using asset may hold. (JUDGMENT on the decision.)

### 8.2 What is reused and what is replaced

| Existing | Verdict | Detail |
| --- | --- | --- |
| `reference_edges`, its function and trigger | **Reused, extended** | two version columns, a start time, in-place refresh, part scopes for pins, the target fix after S1 |
| `catalog_reference_edges` | **Reused** | upstream leaves |
| `copy_origins`, `published_as`, `design_copy_sources` | **Reused** | one index added |
| Used in route and `activity` `used-in` | **Kept** | lineage `downstream` depth 1 answers a superset; same access rule |
| Story "Used by" and the section check at approval | **Kept** | its part-level data moves from parsing consumers to the index (3.2) once backfilled; the refusal stays a story rule |
| Product and project uses | **Kept** | |
| Design impact report | **Kept, not merged** | same shape of answer (`count`, `stays`, `pinned`, samples, `complete`), different question. Its browser-only gate could take the token of 6.1 later |
| `part_change_notices` | **Replaced in two steps** by `asset_changes` + drain | same pattern; recipients widened to every kind |
| `notification_entries`, inbox routes, email choice | **Reused** | four new event kinds |
| `reader_marks`, the visit route | **Kept** | per reader; lineage is per asset |
| Lockout warning (DG-132) | **Kept** | the acknowledgement pattern is the model for 6.1 |
| Home "your publications" `usedIn` (cap 50) | **Simplified** | reads `asset_lineage_stats` in the caller's scope |
| Search ranking and the `find` item | **Extended** elsewhere (concept B1, A6) | reads 3.5 and 3.8 |
| Stored search closures | **At risk** | section 9, R2 |

---

## 9. Risks, questions for the owner, spikes

### 9.1 Risks

| # | Risk | Why | Handling |
| --- | --- | --- | --- |
| R1 | The edge index may point at the wrong document for some pins (N2) | see 1.3 | spike S1 first; nothing is built on the index before |
| R2 | **Following breaks an assumption of the policy and of search.** The stored search closures hold "only immutable edges ... so a closure is a function of the row's revision" (FACT). A diagram's publication is readable only with its pinned closure. Once a diagram shows the latest component, what a reader must be able to read is no longer what the row stores | decision 1 for diagrams and components (concept L9) | spike S3 decides: per-part placeholders as documents have, or closures recomputed when a part is published |
| R3 | Diagrams must resolve components live | today a diagram's render, export and search all read its pins | the largest piece of work behind decision 1; lineage can ship for following kinds first and report diagrams as `behind: pins` honestly |
| R4 | Counting without naming over several levels, per caller | each named node costs a policy decision; Used in examines 200 candidates a page | set-based walk with folder arrays, named nodes capped at 100, Redis for a minute; measured in S2 |
| R5 | A hot part | 5,000 users: the drain writes 5,000 rows; the strip counts 5,000 edges | batches of 500 after commit; counters from the queue |
| R6 | Commit latency | the refresh runs at every commit of a source | the in-place update should be cheaper than today's delete and insert; the dirty insert adds one row per changed target. Measured in S2 |
| R7 | A wrong "impact changed" refusal annoys | the reach can move between report and approval | only growth refuses; the answer carries the new counts and a new token |
| R8 | Confirming becomes a reflex | one click, or one assistant call, for 200 assets | confirm names the publication it looked at; batch size and whether an assistant may confirm are Q12 |
| R9 | Tables do not follow | a published document shows a fixed copy of a table taken at publication (FACT, `migrations/177-table-fixed-copies.sql`) | reported as `behind: fixed-copy`; decision 1 for table rows is out of scope of DG-632 (FACT, its Scope) and stays a stated exception |
| R10 | Part-level edges exist only after a re-save or the backfill | 3.2 | the backfill is part of the item, with its cost from S4 |
| R11 | Backup and purge | authored tables must be carried; every key must be in the purge register | the coverage test already forces a line per table (FACT) |
| R12 | More than one replica is not proven yet | DG-654 is planned (FACT) | lineage stores nothing in Redis; drains use row locks and advisory locks, which work across replicas |

### 9.2 Logical issues found

| # | Issue |
| --- | --- |
| I1 | "Has my change arrived?" presumes a journey. Under follow there is none for most users: they show the new version when next read. The honest picture is "10 follow, 2 hold, 2 cannot follow, and why" (2.4) |
| I2 | "The approved set" and "follow the latest" are two answers to "what does this asset consist of". An assistant asking for the approved closure of an asset gets version 3 of a part while the page shows version 5. The answer must always carry both (`version`, `latest`, `status: newer-exists`) |
| I3 | A story is "only as true as its weakest part" only over the parts the reader may see. With a restricted part the server cannot say "trusted"; it can only say "trusted as far as you can see" (`complete: false`) |
| I4 | The owner of a node means little until decision 2 is built: today the owner in Public is the approver (6.5) |
| I5 | A hold is an authored fact that lives outside the asset's text. A copy or an export of the asset does not carry it unless told to (Q1) |
| I6 | "Published" as a standing is nearly empty if every publication also confirms (Q3) |
| I7 | An owned chart (inside a document) is an asset with edges of its own but no page of its own. The graph folds it into its parent; its uses by other assets are then the parent's |

### 9.3 Questions for the owner

| # | Question | Options | For | Against |
| --- | --- | --- | --- | --- |
| Q1 | Where does a hold live? | **a. In a table beside the asset; shown in reads and exports (recommended)** | applies at once to draft and publication; one form for ten kinds; can be listed from the part's side; no proposal needed in Public | not visible in the raw text; a copy does not inherit it |
| | | b. In the asset's text, as the Sites draft spells it | travels with the text, a copy and an export | needs a new version, so in Public a proposal or a live edit; no place for it in some kinds |
| | | c. Both: the table decides, the text is rewritten on the next save | both views agree eventually | two places to keep equal |
| Q2 | What does one hold cover? | **a. Every use of that part in the asset (recommended)** | an asset never shows two versions of one part; simple | cannot freeze one slide and follow on another |
| | | b. One block, scene or placement | finest control (D66 says "one block") | two versions of a part on one asset; more to explain |
| Q3 | Does a new publication count as a confirmation? | **a. Yes, when the owner wrote or approved it (recommended)** | no extra click after the owner's own work; a change approved over the owner's head does not count | "Published" then means "not by the owner" or "no interval here" |
| | | b. Always | simplest | an approver confirms in the owner's name |
| | | c. Never; confirming is always its own act | Confirmed always means a deliberate look | a fresh version looks weaker than an old confirmed one |
| Q4 | When is the impact acknowledgement required? | **a. When the change reaches an asset of another owner (recommended)** | no friction for work inside one's own assets | a person with many assets can still break their own |
| | | b. Whenever anything uses the asset | one rule | a click on every publication of a used asset |
| | | c. Only above a number (for example 10 assets or 3 owners) | least friction | a threshold to argue about |
| Q5 | May a publisher see the names of owners whose assets they cannot open? | **a. No, numbers only, with one action that tells them (recommended)** | a reference reveals nothing; matches stories today | the publisher cannot talk to them directly |
| | | b. Yes, names of people, never of assets | coordination before a big change | reveals that a named person has a private asset using mine |
| Q6 | A change removes a part that others use (a scene, a section). What then? | **a. Warn in the report, list the breaks, require the acknowledgement (recommended)** | the publisher decides knowingly; users keep the old version by a hold | a user can be broken by a careless acknowledgement |
| | | b. Refuse the publication, as stories do for shared sections | nothing ever breaks | one user can block an owner |
| | | c. Refuse only for parts marked as offered for reuse | matches the story rule exactly | needs "offered" for every kind |
| Q7 | Assets already in Public whose owner is the approver: who is the owner after decision 2? | **a. The author of the first publication, where that person is still active; else unchanged (recommended)** | matches the decision for old assets | a bulk change of owners; needs a report first |
| | | b. Unchanged; only new publications follow the new rule | no surprise | old assets keep the wrong owner |
| | | c. A list for administrators to decide case by case | exact | work |
| Q8 | May the approved closure carry the parts' text? | **a. No: ids, versions, hashes, standing; the assistant reads what it needs (recommended)** | small and fast; one access rule per read | several calls for the content |
| | | b. Yes, up to a byte budget | one call, truly | large answers; a second place that serves content |
| Q9 | Designs and themes in the lineage graph? | **a. Not in the first version; the design impact report stays (recommended)** | the graph stays about truth; no node that touches everything | two places for "what follows what" |
| | | b. As a switchable layer | one picture | cost of resolving designs per node |
| Q10 | Is the owner of a part told when someone holds it? | **a. No notice; it shows in the journey and in the strip (`held: 2`) (recommended)** | no noise | an owner may miss that a correction is not showing somewhere |
| | | b. One notice per hold | nothing is missed | noise on popular parts |
| | | c. Only for a change the publisher marked as a correction | tells where it matters | needs the kinds of change (concept C2) first |
| Q11 | Who may mark an asset as replaced? | **a. Its owner (recommended)** | the one who stands behind it | an absent owner blocks a clean-up |
| | | b. Its owner, and the folder's owners | clean-up is possible | others speak for the owner |
| Q12 | May an assistant confirm "still true"? | **a. Yes, as its person, recorded as done by an assistant (recommended; "an assistant can do everything a person can")** | the standing rule of the product | a reflex confirmation by a script; the record shows it |
| | | b. Yes, one asset per call, never in a batch | slows the reflex | more calls |
| | | c. No | a confirmation is a human look | breaks the standing rule |
| Q13 | Does a plain reader see how many assets use this one, over the whole installation? | **a. Yes, published uses and owners, as numbers (recommended)** | the social proof the concept wants (A4) | a number about things the reader cannot open |
| | | b. Only what they themselves can open | reveals nothing | "used in 2" for an asset used in 200 |

### 9.4 Spikes before a contract is written

| # | Spike | Question it answers | How | Done when |
| --- | --- | --- | --- | --- |
| S1 | **Baseline and edge identity** | How large and how deep is the real graph (concept D2)? Do edges point at the published asset (N2)? Are the version columns of 3.1 single-valued? | Read-only SQL on the hosted installations: edges per role and kind, users per part (p50, p95, max), depth of chains, share of edges between different owners, copies per origin; count pins where `source_target_document_id` differs from `document_id`; one database test that proposes a copy back to its origin and reads Used in | a one-page table of figures, and a yes or no on N2 with the failing or passing test |
| S2 | **The walk and the counters at size** | Do the budgets hold with 500 people online? | A disposable PostgreSQL with 50,000 assets, 500,000 edges, one part with 5,000 users, chains of depth 5, 2,000 folders. Measure: strip by key; the recursive walk with folder arrays; impact over 5 levels; commit time of a save with 60 pins before and after the in-place refresh and the dirty insert; the drain's lag under 100 saving sessions | p95 figures against targets (strip 20 ms, graph 150 ms, impact 400 ms, no rise in commit time above 5%), and the decision queue-and-drain or count-at-read |
| S3 | **Follow for diagrams, and the closures** | What does decision 1 cost for the kinds that pin (R2, R3)? | Prototype the live resolution of one component in one diagram's published read; list every reader of pins (render, export, snapshot assembly, search closure, the policy's closure walk) and say for each: follows, stays sealed, or must be recomputed | a table of those readers with a verdict each, and a recommendation on whether lineage ships before diagrams follow |
| S4 | **Part-level edges for pins** | Can fragments be indexed for every kind, and what does the backfill cost? | Derive `part_scopes` for stories (sections, scenes, routes) and documents (sections, steps, elements) from the existing parsers; run the backfill on a copy of a real installation; compare with story "Used by" for the same stories | identical answers to "Used by" on the sample, rows per revision (p95), backfill time |
| S5 | **Hold and token in the real transactions** | Do a hold, a release and an acknowledged approval stay correct under concurrency and on two replicas? | Database suite with two server processes: approve while a user saves; hold while the part is published; two drains; a hold on a version that is purged; an expired token; a grown reach. Check lock order against the approval's existing locks | no deadlock in 1,000 interleavings, each refusal with its code, the journey equal to the facts |

### 9.5 A possible order

| Step | Content | Needs |
| --- | --- | --- |
| 1 | S1, then the edge fixes of 3.1 and the copy index | nothing |
| 2 | Trust: owner at approval, review rules, confirmations, standing in reads and MCP | Q3, Q7, Q12 |
| 3 | Counters and the strip; `lineage` `summary`, `upstream`, `downstream`, `copies`; `lineage.changed` | S2, Q13 |
| 4 | Holds and the resolver for the kinds that follow today; the change record and the journey | S5, Q1, Q2, Q10 |
| 5 | Impact with the token on every publish path; notices for every kind of user | Q4, Q5, Q6 |
| 6 | The approved closure; part-level edges and breaks | S4, Q8 |
| 7 | Replace; diagrams follow | Q11, S3 |

Each step reaches MCP in its own item. None is allocated.

---

# Citations

- `docs/managed-storage.md` (L913-933, L1015-1021, L1063-1066, L1113-1122, L1221-1229, L1440-1442, L1514-1516), `docs/managed-platform-contract.md` (L75, L96, L126, L391, L841, L843, L879, L880, L892-911, L1158-1163), `docs/managed-mcp.md` (L251, L257, L284, L298, L323, L521-542, L596-604, L615), `.claude/rules/managed-server.md`, `schema/managed-api.v1.json` (`Lineage`, `UsedInEntry`, `DocumentUsedIn`, `StoryConsumers`, `Event`; API contract 1.165.0).
- Migrations 001, 003, 021, 027, 041, 042, 058, 130, 135, 136, 144, 146, 158, 168, 169, 173, 175, 177 in `server/managed/migrations/`.
- `server/managed/used-in-services.mjs`, `story-consumers.mjs`, `story-references.mjs`, `document-pins.mjs`, `block-pins.mjs`, `design-impact.mjs`, `design-impact-services.mjs`, `notification-services.mjs`, `event-services.mjs`, `event-stream.mjs`, `home-published-services.mjs`, `search-query.mjs`, `read-services.mjs`, `source-selection.mjs`, `review-services.mjs`, `facts.mjs`, `content-coverage.mjs`, `trash-purge.mjs`, `repositories/content.mjs`, `repositories/platform.mjs`.
- Planning: `planning/Roadmap/DG-632-reference-pins/item.md`, `planning/Roadmap/DG-654-redis-and-shared-limits/item.md`, `planning/Roadmap/completed/DG-326-design-review-impact/item.md`, `planning/Research/RS-53-governed-reuse-trust-reuse/` (concept and both notes), `planning/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md` (D51, D53, D57, D66) and `2026-12-31-rights-and-record-contract-draft.md` (section 6).

Not done: nothing was run; no database was read; the MCP tool contract version on main (5.62.0) is taken from the built-today note, not from the code.
