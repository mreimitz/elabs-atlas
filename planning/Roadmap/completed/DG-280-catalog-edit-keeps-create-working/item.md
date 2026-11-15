---
type: "Roadmap Item"
title: "Catalog edits keep diagram creation working"
description: "A diagram whose catalog parts were resolved before and after a catalog change can still be created, saved and published; uploading or removing a catalog icon no longer makes Create answer HTTP 400 \"Invalid request.\"."
tags: ["roadmap", "DG-280"]
timestamp: "2026-10-31T02:37:29Z"
status: "done"
---

# Catalog edits keep diagram creation working

## Goal

A diagram whose catalog parts were resolved before and after a catalog change can still be created, saved and published; uploading or removing a catalog icon no longer makes Create answer HTTP 400 "Invalid request.".

## Why it matters

Any administrator's icon upload republishes the catalog's folder file. From then on, creating from a template that mixes parts resolved before and after that change fails with an unexplained 400, so an ordinary catalog edit can stop people creating from a template, with no hint why.

## Milestones

- [x] Server: two catalog snapshots that pin different publications of the same catalog folder file no longer refuse the create; a regression test reproduces the mixed pins and fails without the fix
- [x] The browser walk step createTemplateWalk passes in the full sequential walk (it fails there today with HTTP 400)

## Evidence

Found by DG-277 (2026-10-29), which left `createTemplateWalk` unchanged for this reason.

- `createEntry` in `server/managed/catalog-services.mjs` publishes the catalog's `hierarchy` source (the folder file) again when an icon is added; `catalogUploadWalk` adds and removes one.
- Catalog parts resolved before that publish keep the earlier pin, parts resolved after it get the later one ("Each immutable entry retains the registry used when it was resolved", `server/managed/content-compatibility.mjs`).
- `dependencySources` in `server/managed/content-compatibility.mjs` (about line 219) then throws `TypeError("Catalog snapshots disagree on an immutable source pin.")`; `inspect` in `server/managed/source-selection.mjs` (about line 1908) turns any `TypeError` into `invalid-input`, so POST `/api/v1/documents` answers 400 "Invalid request.".
- Instrumented walk runs (2 of 2): the hierarchy document `5507c3bc…` was pinned to publication `c51e67c2…` for one part and `2b546477…` for `catalog/azure/identity/active-directory`.
- `createTemplateWalk` passes alone and after `catalogUploadWalk` alone; it fails after the 44 steps before it in the second half of the walk, and it failed the same way in the full walk of 2026-10-29 (commit `0c82f84c`).
- Open design question: whether the fix lets one create carry several folder-file publications, or re-resolves older parts to the newest one.
- Decided 2026-10-29: one create carries several publications of the same catalog source file. Source pins are per entry; snapshots must still agree on which slot a document fills and which target a slot is registered to, and an entry and the icon entry that supplies its icon must pin the same source. Nothing already saved is re-resolved, so no drawing changes and no migration is needed. Two linked diagrams that pin one entry differently are still refused, now as 422 `validation-failed` with a `catalog` diagnostic naming the reference instead of a bare 400.
- The same per-entry rule (`catalogPinsProblem` in `server/managed/catalog-snapshot.mjs`) governs the stored manifest (`addManifest` in `server/managed/repositories/catalog.mjs`) and the policy's closure traversal (`server/managed/policy.mjs`); every pin is still authorized on its own. Without it a diagram saved before an icon upload that adds a part after it failed its save with the same 400 (review of the first fix, 2026-10-29).
- Regression tests: `scripts/integration/managed-catalog-mixed-pins.test.mjs` (DB suite: mixed create, refused disagreement, and save, publish and a reader's read of a diagram edited across the catalog change), the DG-280 cases in `scripts/tests/managed-catalog.test.mjs` and `scripts/tests/managed-catalog-policy.test.mjs`; all fail without the fix.
- Shortest walk order that reproduces: `--only catalogScopeWalk,documentTemplateWalk,catalogUploadWalk,createTemplateWalk` (the catalog is converted, the starter content seeded, then an icon uploaded). Without the fix `createTemplateWalk` fails with POST `/api/v1/documents` 400; with it all four steps pass. Without `catalogScopeWalk` the starter content is seeded before the folder file is converted and the failure does not appear.

## Progress

2026-10-31: the full sequential walk on merged main (`dc3022e6`) passed `createTemplateWalk`, which meets the second milestone. The batch's full DB run (`pnpm gate --db all`) on the same commit was green, including `managed-catalog-mixed-pins`.

## Linked research

No linked research yet.
