---
type: "Roadmap Item"
title: "Walk steps own their state"
description: "Every browser walk step that failed only in the full sequential walk passes there too, because each step sets up and cleans up the state it depends on instead of inheriting it from an earlier step."
tags: ["roadmap", "DG-277"]
timestamp: "2026-10-29T19:29:09Z"
status: "done"
---

# Walk steps own their state

## Goal

Every browser walk step that failed only in the full sequential walk passes there too, because each step sets up and cleans up the state it depends on instead of inheriting it from an earlier step.

## Why it matters

The full walk is the release proof. Steps that pass alone but fail in sequence hide real regressions behind order noise and cost a rerun per batch.

## Milestones

- [x] Each listed step classified: order dependence with its cause, load flake with evidence, or already fixed
- [x] Order-dependent steps fixed in the walk only, each proven with a pair run that fails without the fix and passes with it
- [x] One full sequential walk on the final commit reports which steps still fail

## Out of scope

- `designChangesWalk` gets no walk change. Its failure was a product bug, not walk state: a page that was already open kept the Catalog Design it loaded first. Owner decision 2026-10-29: open pages must follow Catalog Design changes as they follow catalog changes. DG-279 fixed that in the product and in this step.
- `reviewsModalWalk` stays as it is. Its failure in the full walk is a product bug: once a document that has proposals is deleted (`surfaceMenusWalk` deletes its published probe document in its cleanup), every proposal list that holds one of those proposals answers 404 instead of skipping it, so Reviews shows "Try again". Evidence 2026-10-29: `reviewsModalWalk` alone makes 73 proposal-list calls, none refused; after `surfaceMenusWalk` 21 of them answer 404. Suspected, not yet proven: the proposal scan (`server/managed/read-services.mjs`, `scanPage`) lets a failed load of one candidate fail the whole page. The fix belongs to a separate item.
- `createTemplateWalk` stays as it is. Its failure in the full walk is a product bug: after an administrator uploads a catalog icon (`catalogUploadWalk` adds and removes one, and each change publishes the catalog's folder file again), a diagram whose catalog parts were resolved before and after that change cannot be created. Create answers 400 "Invalid request." because two of its catalog snapshots pin different publications of the folder file ("Catalog snapshots disagree on an immutable source pin." in `server/managed/content-compatibility.mjs`, turned into `invalid-input` by `server/managed/source-selection.mjs`). Evidence 2026-10-29: the step passes alone and after `catalogUploadWalk` alone; after the 44 steps before it in the second half of the walk it fails every time (two runs), with one entry pinned to the folder file's earlier publication and another to its later one. The fix belongs to a separate item.
- `publishedDrillInWalk` gets no walk change. It failed in two full walks ("?" on the participant does not open the diagram's card in the offline page) but passes alone and after `adminWalk` and `handoverWalk` (2026-10-29), so it does not depend on the state those steps leave. Its cause is not found; the 28 steps between them were not bisected. Treated as intermittent until the end-of-batch walk on main shows otherwise.

## Linked research

No linked research yet.
