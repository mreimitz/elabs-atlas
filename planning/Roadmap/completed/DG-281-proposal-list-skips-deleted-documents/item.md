---
type: "Roadmap Item"
title: "Proposal lists survive a deleted document"
description: "Deleting a document that has proposals no longer breaks proposal lists: every list that held one of its proposals still answers 200 and simply leaves those proposals out, so Reviews keeps working."
tags: ["roadmap", "DG-281"]
timestamp: "2026-10-31T02:29:40Z"
status: "done"
---

# Proposal lists survive a deleted document

## Goal

Deleting a document that has proposals no longer breaks proposal lists: every list that held one of its proposals still answers 200 and simply leaves those proposals out, so Reviews keeps working.

## Why it matters

Today one deleted document with proposals makes every proposal list that holds one of its proposals answer 404, so Reviews shows "Try again" for every reviewer and author involved, and nothing they can do in the app clears it.

## Milestones

- [x] Server: a proposal list whose page holds a proposal for a deleted document answers 200 without it; a regression test deletes such a document and fails without the fix
- [x] The browser walk step reviewsModalWalk passes in the full sequential walk (it fails there today after surfaceMenusWalk)

## Evidence

Found by DG-277 (2026-10-29), which left `reviewsModalWalk` unchanged for this reason.

- `surfaceMenusWalk` deletes its published probe document, which has proposals, in its cleanup.
- `reviewsModalWalk` alone makes 73 proposal-list calls (GET `/api/v1/proposals`) and none is refused; after `surfaceMenusWalk`, 21 of them answer 404 and Reviews shows "Try again".
- Suspected, not yet proven: the proposal scan (`policyScan` / `scanPage` in `server/managed/read-services.mjs`, about lines 600-700) rethrows a failed load of one candidate unless its denial code is in `SCAN_SKIPPED_DENIALS`, so one missing document fails the whole page; `reviewProposalModel` in `server/managed/projections.mjs` reads the target document's publication.

## Progress

2026-10-29: cause proven and fixed on the server. The proposal scan's facts load of a candidate reads the documents the proposal names; for a document in the Trash the store answers `not-found`, which `scanPage` in `server/managed/read-services.mjs` rethrew, so the whole page became 404. Proposal scans now skip a candidate whose load finds a record gone (a store `not-found` only), counted as examined like a denied one; policy refusals and every other failure still fail the page. The proposals are left unchanged and are listed again when the document is restored. The regression test is the last subtest of `scripts/integration/managed-proposal-routes.test.mjs` (fails with 404 without the fix, passes with it); the contract is in `docs/managed-server.md` (Proposals and publication).

The walk pair `--only surfaceMenusWalk,reviewsModalWalk` (the order that reproduces the bug) failed without the fix (11 of 46 proposal lists answered 404, `reviewsModalWalk` failed) and passed with it (68/68 checks, all 75 proposal lists 200). The second milestone stays open until the full sequential walk on merged main confirms it.

2026-10-31: the full sequential walk on merged main (`dc3022e6`) passed `surfaceMenusWalk` and `reviewsModalWalk`, which meets the second milestone. The batch's full DB run (`pnpm gate --db all`) on the same commit was green.

## Linked research

No linked research yet.
