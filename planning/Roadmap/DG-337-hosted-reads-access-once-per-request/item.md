---
type: "Roadmap Item"
title: "Hosted reads decide access once per request and read in sets"
description: "A hosted read loads the actor's effective folder roles once per request from a tree cached per policy epoch, evaluates the unchanged policy in memory for every item, reads candidate rows in sets with readability pushed into the candidate query, memoizes repository reads in every transaction kind, and replaces per-row size statements with count caps for fixed-shape rows; every measured route meets its RS-28 target budget and a differential test proves the new path answers exactly like the per-item path."
tags: ["roadmap", "DG-337"]
timestamp: "2026-11-24T08:31:51Z"
status: "active"
depends_on: ["DG-336"]
effort: "L (5 days)"
priority: "P0"
mcp: "n/a: server read performance, no new capability"
---

# Hosted reads decide access once per request and read in sets

## Goal

A hosted read loads the actor's effective folder roles once per request from a tree cached per policy epoch, evaluates the unchanged policy in memory for every item, reads candidate rows in sets with readability pushed into the candidate query, memoizes repository reads in every transaction kind, and replaces per-row size statements with count caps for fixed-shape rows; every measured route meets its RS-28 target budget and a differential test proves the new path answers exactly like the per-item path.

## Why it matters

Per-item facts loads (about six statements per folder, repeated per candidate) are the root cause of the slow production navigation, lists, document and project pages (RS-28, measured 2026-11-08). Established practice decides access for a set at once over a consistent snapshot, and Atlas already has that snapshot: the policy epoch under policy_state FOR SHARE. Stage 1 of the concept the owner approved on 2026-11-08; it absorbs DG-62's 'batching the facts loader' and the folder-roles cache milestone of DG-332. DG-332 edits the same loader, so the two never run in the same batch and whichever lands second rebases. Owner decision 2026-11-09: this stage and the two after it start only once the story track (wp/story) has landed on main, because that branch changes the same read files (facts, read services, folder repository, navigation, product page); DG-336 runs before that landing.

## Milestones

- [x] Tree and role map: the tenant's folders, owners, grants and grantee subjects are loaded with the four set statements prefetchTree already issues and cached in process memory keyed by (tenant, epoch), bounded and cleared on an epoch change; effectiveFolderAccess runs in memory per folder, cached per (tenant, epoch, subject, identity version); a tenant above ROLE_MAP_FOLDERS falls back to today's ancestry walk. Check: unit tests for key, bound, eviction and the epoch change; a negative test that a revoked grant is honoured by the next transaction.
- [x] Set reads and memo: every repository read takes a set of ids (ANY($1)); the budgeted facade memoizes within the request in read and write transactions alike and clears the memo on the transaction's own writes; the lock read's two decisions share one facts load. Check: the lock read costs at most 15 statements (owner decision 2026-11-24; RS-28 proposed 10); a write-transaction test shows a grant change made inside it is seen by a following recheck.
- [x] Bounds by shape: fixed-shape rows (folders, owners, grants, subjects, projections) are bounded by count caps and schema limits with no per-row size statement; revision content, catalog metadata and assets keep exact byte accounting from stored lengths or from the reading statement itself. Check: no canonical_catalog_json size statement in any measured read route; the read-budget tests still refuse oversized content.
- [x] Candidates filtered in SQL: listings query candidates with folder_id = ANY(readable folders) plus the row-level visibility columns, then evaluate every returned item in memory; hidden items are never counted; the examine budget becomes a safety net; the project list and the project resolve read their referenced assets in sets. Check: every route meets its RS-28 target in the stage-0 harness (area 8, list 10, document 8, revision 12, lock 15 by owner decision 2026-11-24 (RS-28 proposed 10), project page 20, views 9 by owner decision 2026-11-12 ("Accept 9"; RS-28 proposed 6), catalog all 10) and the ceilings are lowered to the targets.
- [x] Differential proof: a test runs every policy fixture through both paths, the per-item loads and the new set path, and fails on any difference in the items a page returns or in a single decision; the per-item path is removed once the proof is green. Check: the differential suite green; fail-without-fix proof by seeding one divergence.
- [ ] Evidence: the hosted browser proof (scripts/tests/managed-e2e-browser.mjs) green; after release, production p95 of the navigation areas, the document list, the document read and the project page under 150 ms over one day, recorded in the item's log (a live step; it moves to DG-456 if it cannot be observed in the session).

## Linked research

- [RS-28](/Research/RS-28-hosted-read-path-concept/topic.md)
