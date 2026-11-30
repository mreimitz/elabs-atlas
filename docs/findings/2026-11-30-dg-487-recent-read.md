# Recent work read: the draft contract against the services (2026-11-30)

DG-487 step 2 read the RS-39 draft contract section 2 (`planning/Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md`)
against the services that write and read views and revisions, and wrote the confirmed text into
[the platform contract](../managed-platform-contract.md#recent-work-dg-487). This file records where the
server disagreed with the draft and why, and the query plan of the read.

## What was read

- `server/managed/migrations/041-asset-views.sql`, `042-revision-kind-digest.sql`, `001-foundation.sql`
  (the `revisions` table and its indexes) and `053-collaboration-stats.sql` (`revisions_created`).
- `server/managed/view-services.mjs` (`record`, `recordMcp`, `readable`, `changedSinceVisit`),
  the route `POST /documents/{id}/visit` (`routes/reader-marks.mjs`) and `GET /me/activity`
  (`routes/stats.mjs`, `stats-rollup.mjs`).
- `server/managed/repositories/content.mjs` (the revision insert), `content-services.mjs`
  (`saveKind`, `revisionKind`) and the hosted MCP tools that pass `revisionKind: "mcp"`.
- `server/managed/policy.mjs` (`draftAccess`) and `server/managed/read-services.mjs`
  (`authoringExists`, `publishedItem`, `visibleFolderPath`).

## Differences from the draft

1. **How a key's revisions name the person.** The draft said "a revision of kind `mcp` by one of
   the person's keys". A revision has no key column: an MCP save stores the key's person as
   `revisions.actor_id` and `revision_kind = 'mcp'` (`repositories/content.mjs`, DG-212); which key
   made it is in the command audit only. No `/api` route accepts a personal API key for a write, so
   every revision a key makes is an MCP revision of kind `mcp`. The confirmed rule: an edit is a
   revision whose `actor_id` is the person, and `assistant-edited` means its kind is `mcp`. Stop
   condition 2 of the item (a kind `mcp` revision that does not record whose key saved it) does not
   hold: the person is recorded.
2. **What `own` means for the person's own history.** Confirmed as drafted: `own` marks the owner's
   views of their own draft and only keeps them out of counts, so they count here. Added: the
   view's time is `last_seen_at` (the end of the opening, which a re-open within 30 minutes
   extends), not `started_at`; an `mcp` channel view (an assistant's read) is not a view of the
   person.
3. **The cursor.** The draft said "page cursor". Confirmed as the sealed public cursor of every list
   route (purpose `me.recent`, bound to `kind`, `by` and the limit). The position is the last item's
   time to the microsecond and its document id: a JavaScript `Date` keeps milliseconds only, so a
   millisecond position would repeat or skip documents whose times differ below a millisecond.
   A page may hold fewer than `limit` items while `nextCursor` is set (rows left out by
   permission), as `GET /documents/{id}/used-in` already does.
4. **`unseen`.** The draft's rule ("`assistant-edited` and the person has not viewed it since") is
   kept, but because each item is the newer of the person's last view and last revision, a later
   view makes the item `opened`. `unseen` is therefore true exactly for `assistant-edited` items.
   The contract says so, so no client reads more into the flag. `by=assistant` keeps the same items.
5. **`unpublishedChanges`.** "May publish" has no policy action of its own (`publication.approve`
   is a proposal action). The confirmed rule uses the authoring rule (`draftAccess` gives
   `author`), a shared document (a private draft has no publication of its own), and compares the
   head's content hash with that of the revision the current publication shows, rather than
   revision ids: a publication can show a revision of another document (a proposal copy), whose id
   never equals the head's.
6. **`changedSinceVisit`.** The draft called it "the list form of `GET /documents/{id}/changed-since-visit`".
   That route compares sections of two revisions; a list cannot do that per row within its budget.
   The confirmed rule is time based: a current publication made after the person's newest view,
   when they have viewed it before and neither asked for nor approved that publication.
7. **`folderId` and `place`.** The draft gave both without a rule. `folderId` is `null` when the person
   may not read the folder (as a search hit), and `place` is the folder path they may read, the
   display path MCP `find` already returns.
8. **Permission.** The draft named "the listing's policy". It is the document read with
   `draftAccess` (so a reader of a Personal folder's shared drafts keeps them, as the documents
   listing does), else the current publication, as the library listing. The views route's own
   `readable` gives no draft access to such a reader, so the read does not reuse it unchanged.
9. **`limit` and `by`.** Confirmed: default 9, at most 50; `by` takes only `assistant`.

## The index

`asset_views_dedup (viewer_id, document_id, channel, last_seen_at DESC)` serves the views side: a
skip scan of the person's distinct documents, then one probe per document for its newest `user`
row. Nothing served the revisions side: `revisions` has indexes on `(document_id, created_at, id)`
and `(created_at)` only, so the person's revisions could be found only by scanning every
revision. Autosaves make that history large (the editor saves 800 ms after typing stops). Migration
113 adds `revisions_actor_document ON revisions(actor_id, document_id, created_at DESC) INCLUDE
(revision_kind)`, which serves both the skip scan and the newest-per-document probe as index-only
scans.

A newest-first walk over a `(actor_id, created_at)` index was the other option. It reads a bounded
number of rows, but one afternoon of autosaves on one document fills any bound, so Home would show
one document where it should show nine. The skip scan costs one probe per document the person
worked on, not one per save.

## Query plan (2026-11-30)

Measured by the DB suite `managed-recent-work` (last case) on the disposable PostgreSQL of
`scripts/test-managed-db.mjs`: one heavy person with 2,000 documents, 40,000 revisions (25 per
document, one in five by another person, so 50,015 rows in all) and 40,008 asset views (one in
five by another person; of the heavy person's, half embedded or by an assistant), after
`ANALYZE`. `EXPLAIN (ANALYZE, BUFFERS)` of the candidate statement (`RECENT_CANDIDATES_SQL`,
18 candidates, the first page of `limit=9`):

- Views: the skip scan is an index-only scan of `asset_views_dedup` (2,001 probes), then one
  index scan of `asset_views_dedup` per document for its newest `user` row (filter: not `embed:`).
- Revisions: the skip scan and the newest-per-document probe are both index-only scans of
  `revisions_actor_document` (2,000 probes each).
- The merged 2,000 rows join `documents` (a sequential scan of 2,011 rows in this database,
  hash join), sort, and keep 18; head revision, publication, its revision and display title by
  primary key for those 18 only.
- Execution 14.6 ms, planning 0.7 ms, 32,750 shared buffers hit, none read from disk. No
  sequential scan of `revisions` or `asset_views`, no use of `revisions_created`,
  `revisions_history` or `asset_views_document` (the suite asserts all of this).

The first run ordered the skip scan by document only; the planner then walked
`asset_views_document (document_id, started_at)` and filtered out every other person's rows. The
statement now orders the skip scan by document and channel (views) and by document and newest
first (revisions), an order only the two per-person indexes give.

Cost grows with the number of distinct documents a person has worked on or opened (one probe per
document per source, at most 5,000 each), not with their autosaves or reopenings; at 2,000
documents it is about 15 ms. The candidates' permission decisions come after, at most 2 × `limit`
of them with the folder tree and records read once. No pilot data was available to measure
against; the proposed p95 below 1 s (G-CAPACITY, not an accepted guarantee) is not at risk on this
evidence, so the item's first stop condition (no new table needed) does not hold. The
`documents` join is a hash join over the tenant's documents at this size; on a much larger tenant
the planner may choose it again, which reads every document row once per request.
