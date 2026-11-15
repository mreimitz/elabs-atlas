---
type: "Roadmap Item"
title: "Share a single asset"
description: "Anyone who may share can share one diagram or document with Reader, Contributor or Co-owner, through the same dialog and email; the share dialog offers parts the colleague cannot see; a diagram opens with unreadable parts drawn as not available; grants travel with the asset; Public, Catalog and private copies refuse asset grants (slice E of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md)."
tags: ["roadmap", "DG-301"]
timestamp: "2026-11-02T05:02:33Z"
status: "done"
---

# Share a single asset

## Goal

Anyone who may share can share one diagram or document with Reader, Contributor or Co-owner, through the same dialog and email; the share dialog offers parts the colleague cannot see; a diagram opens with unreadable parts drawn as not available; grants travel with the asset; Public, Catalog and private copies refuse asset grants (slice E of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md).

## Why it matters

Owner 2026-11-01: sharing must not force sharing a whole folder.

## Milestones

- [x] Asset grants in storage, policy union and facts
- [x] Access dialog, email and Shared with me placement
- [x] Parts offer in the dialog and degraded diagram open
- [x] MCP tools; gate full, DB suites and walk green

## Status after the proof (2026-11-02)

Proof on main `ef5033a3` (night of 2026-11-01): `gate --full` green in 522 s; `--db all` red on seven suites of this batch (`hosted-catalog-routes`, `managed-catalog-references`, `managed-asset-grants`, `managed-free-personal`, `managed-public-assets-migration`, `managed-public-assets`, `managed-catalog-area-migration`), every other suite green; the walk passed 152 of 157 steps, failing `beaWalk`, `accessDialogWalk`, `ownerTransferWalk`, `instantTabSwitchWalk` and `singleAssetShareWalk`. The follow-up fix `da101eac` (branch head `e74014f5`) corrected those fixtures and steps and the DG-301 save path; on `e74014f5` the seven suites and the four batch steps (all but `instantTabSwitchWalk`, which is not this batch's) each ran once, green.

For this item: `managed-asset-grants` (12/12) and `singleAssetShareWalk`, `beaWalk`, `accessDialogWalk`, `ownerTransferWalk` are green on `e74014f5`. Owner decision 2026-11-01: editors keep saving, renaming, restoring and sharing a diagram with a pinned part they cannot read; the suite proves the part is named nowhere (responses, diagnostics, events, audit), its pin stays byte-identical, and its history and compare stay 404. The sharing email text is a unit test in `gate --full`.

Second proof on merged main (`465b2ac8`, 2026-11-02): `gate --full` green, compatibility corpus 22/22, `--db all` green apart from `managed-copy-routes` (it still expected the pre-decision 404 for a copy whose pinned part was revoked; corrected to the owner decision in `ed32e7ba` and green in a focused run) and `managed-listing-cost` (a setup flake on random id order, not this batch, fixed separately). The whole walk had six red steps, none of this batch: five were Docker-wedge failures green on rerun, and `feedbackCaptureWalk` belongs to DG-308/DG-309. The live checks on real data moved to DG-123 (pilot acceptance).

## Linked research

No linked research yet.
