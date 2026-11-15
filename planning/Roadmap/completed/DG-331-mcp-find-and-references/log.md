# MCP finding and reference resolution Update Log

## 2026-11-12

* **find tool met; evidence moved; retired**: the hosted browser walk's two MCP steps (`keysWalk`, `catalogScopeWalk`) ran on main `0de2f0870` against a real server with a real key: exit 0, 57 checks, none failed, among them `tools/list offers exactly the documented tools` and `find catalog read his own catalog file`. With the DB statement test (find 25, cap 34) the find tool milestone is met. The 14-day telemetry check needs a release and moved to DG-123. The follow-ups below stay open as non-blocking notes.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-11-11

* **Item branch `wp/DG-331` (lead: find plus errors, merged with main after DG-332 landed)**: The contract is 2.0.0; the history in docs/managed-mcp.md keeps DG-332's 1.38.0 entry below it. The capabilities fixture took main's product_list schema hash. An errors commit replayed onto find had put back the dialect hint "check it with catalog_search" (a removed tool); restored to "check it with find (verb catalog)". The call-cost test measures `find` in place of reference_search and catalog_search, in one read transaction (find searches no comments): search 25 statements, verb catalog 13, body-only words 27 (cap 34 and 17). Four docs lines that still offered reference_search and catalog_search now name `find` and `kind`. A fresh opus reviewer passed the merge resolution. Gate exit 0 in 381 s (unit 685 of 907); DB facts-reads 26/26, call-cost 1/1, managed-mcp 28/28, mcp-documents 12/12, search-index 2/2, products 20/20. The find milestone's statement check is met; its browser proof waits for the supervisor's walk on merged main, so the box stays open. Errors milestone met (fail-without-fix tests, review PASS).
* **Follow-ups (not built)**: (1) the find facade's `errors` lists still name `capacity-exceeded`, which no tool answers since 1.38.0 (other tools alike); list `read-budget` and `limit-reached`. (2) A second-pass reuse in find could save about 13 statements. (3) Old three-part search cursors answer `invalid-cursor` (release note).

* **find, review fix round 1 (branch `wp/DG-331-find`)**: the shared-arrangement unit test pins
  contract 2.0.0 (it still said 1.37.0, which turned the gate red). The ranking unit tests read
  `EXCLUDE_IDS_MAX` tolerantly, so on the base they fail on their own assertions instead of at
  link time (revert-proof: all five proven). The call-cost suite now also measures find for words
  that are only in document bodies, the path where the title pass finds nothing and the whole
  search fills the same page: 49 statements with three such documents and with ten, under the
  unchanged cap of 59. Each pass reads its candidates as one set, so the second pass adds a fixed
  13 statements, not a cost per candidate; no code change was needed. A find cursor that names a
  document the caller cannot read answers exactly as one naming a random UUID (DB test). The
  guides say "find (verb search) with kind ...", since the facade requires the verb.

* **Errors built on `wp/DG-331-errors` (not landed, milestone not ticked)**: reference
  refusals name the directive index, the reference as written and `find` with its kind; a trashed
  target says it is in the Trash only when the saver could read its last publication (unknown and
  unreadable stay identical); a `::catalog` line naming no entry of the saver's catalog is a
  `ref-missing` warning at save. Unit fail-without-fix shown; DB tests written but not yet run.

* **find statement cap, branch `wp/DG-331-find` (lead decision, three steps, measured after
  each)**: find (verb search, "Azure landing") in
  `scripts/integration/managed-mcp-call-cost.test.mjs` went from 161 statements to 92 after
  step 1 and to 39 after step 3, under the cap of 59 (the cap is unchanged). Step 1: a page whose
  title pass returned hits ends there and carries a cursor into the body pass, so the body pass
  no longer runs in the same call; a page with title hits may now be shorter than `limit`, and
  the last page may be empty (with a null cursor). Step 2 (not measured on its own; the measured
  call no longer reaches the body pass): the cursor (now four parts, `limit~docs~catalog~hits`)
  carries the ids of up to 20 title hits returned, and the body pass's candidate query leaves
  them out by id (`excludeIds`, SQL `id<>ALL`); past 20 it carries `*` and falls back to the
  title predicate. Leaving out by id keeps a document whose readable published title differs
  from its head title. Step 3: the search's candidate prefetch reads the revision closure as a
  set (DG-337 `prefetchSet`), which removed about 50 one-by-one reads of catalog documents pinned
  by the matching diagrams. Cursors issued before this change are refused (release note).
  Ranking unit tests that expected title and body hits on one page now walk the cursor.
  Fail-without-fix: the new ranking unit tests fail with steps 1 and 2 reverted; with step 3
  reverted the call-cost suite fails at 92 statements, and with the `id<>ALL` clause reverted
  the search-index suite fails on the `excludeIds` assertion.

* **find milestone, branch `wp/DG-331-find` (not yet landed; criterion not met)**: the hosted
  MCP endpoint offers one `find` facade (group `core`, weight 1; verbs `search`, `parts`,
  `catalog`) and no longer offers `reference_search` or `catalog_search` (owner decision
  2026-11-11: beta, no aliases); tool contract 2.0.0. Capability changes: the catalog verb's
  `limit` maximum is 50 (was 100) and no query lists every entry; the argument `want` is now
  `kind`; result items carry `id` (was `documentId`); the parts verb keeps `documentId`.
  `search` runs a title-only pass before the body pass, can keep one folder's tree (`folder`),
  and returns each hit's folder path; the server instructions start with `find`. Hosted docs,
  skills, tests and the browser proof name `find`; local-mode texts keep `catalog_search`.
  DB suites managed-mcp-documents, managed-mcp and hosted-catalog-routes pass. The statement
  criterion fails: `scripts/integration/managed-mcp-call-cost.test.mjs` now readies the search
  index as the server does at start and measures find (verb search, "Azure landing", two
  matching diagrams) at 161 statements against the cap of 59 (169 on the full-scan fallback).
  Cause: the second (body) pass runs in the same call and leaves the title hits out only after
  loading and authorizing them again, and each hit costs about 27 statements of per-document
  reads. The milestone stays unticked.

* **Deliverable A landed (Index and Query milestones met)**: reviewed `wp/DG-331-a` (round 1 FIX,
  small fix verified by the lead) squashed onto main. Evidence: `pnpm gate` green on the branch
  rebased on `6afaf6fd2` (188 s); DB suites managed-search-index and managed-mcp-call-cost green;
  fail-without-fix proof for the index test (with `src/spec/search-fields.ts` at the base, the
  suite fails on the Markdown body word). The Query milestone is met within accepted bound (a)
  below: an empty page with a cursor is still possible after three followed scans, and the
  Evidence milestone counts it. The find, Errors and Evidence milestones remain; the item stays
  active.

* **Deliverable A, Index and Query (branch `wp/DG-331-a`, not yet landed)**: Markdown documents
  (kind `doc`) are indexed by body, headings and heading ids through a new Markdown normaliser
  shared by the index and the matcher; migration 085 marks stored Markdown rows for the repair
  pass, which now runs under the backfill advisory lock. The search service takes a `kinds`
  filter in its candidate query and reports `indexed`. `reference_search` with a query ranks each
  page, puts matching catalog entries on page one, follows budget-emptied document pages (at most
  three more) and returns `indexed: false` on the full-scan fallback. Unit tests pass; the DB
  suites (managed-search-index, managed-mcp-call-cost) are written but not run by the builder,
  and the reference_search statement cap (150) is an unmeasured first bound. Milestones stay
  unticked until the DB suites pass.

* **Accepted bounds for later milestones (review of deliverable A)**:
  (a) a page can still be empty with a cursor after `FOLLOW_EMPTY` (3) further budget-stopped
  scans, realistic only in the full-scan fallback or during the 085 rebuild; the Evidence
  milestone's telemetry must count `items: []` with a `nextCursor`. (b) Ranking is per page, not
  global; the find milestone's title-only pass closes it. (c) Query cursors issued before the
  release (`search.` with the old payload) are refused after deploy and the client restarts its
  search; this goes in the release note. (d) A schema-84 replica during a rolling deploy can write
  a title-only Markdown row with `extracted` true, which stays until that document's next save.
  (e) Heading and body matches show the "Box" and "Description" labels until a contract version
  adds heading and text match fields. The reference_search statement cap is 145 (measured 138 on
  2026-11-11).
* **Errors fix round 2 (same branch)**: the dialect-guide hint text is left to the find branch
  (identical text, matching fixture hash); the product-file reference rows quote the reference and
  the find kind; the Public catalog binding refusal quotes its reference and names find with verb
  catalog; a unit case pins the story publish-first refusal to one per accepted use; the contract
  and the catalog-check comment say the check is skipped when the catalog or store refuses the read.

## 2026-11-08

* **Initialization**: Created roadmap item [item.md](item.md).
