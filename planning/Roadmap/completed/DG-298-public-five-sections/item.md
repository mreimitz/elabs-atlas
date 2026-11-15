---
type: "Roadmap Item"
title: "Public's five sections: Products, Assets, Projects, Templates, Examples"
description: "Public shows exactly five curated sections; the former Diagrams, Documents and Components sections live on as ordinary folders under Assets; products are allowed only under Products and projects only under Projects; Library, publish destinations, Home and the assistant's reuse order read kinds and sections, not old slots (slice B of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md)."
tags: ["roadmap", "DG-298"]
timestamp: "2026-11-02T05:01:34Z"
status: "done"
---

# Public's five sections: Products, Assets, Projects, Templates, Examples

## Goal

Public shows exactly five curated sections; the former Diagrams, Documents and Components sections live on as ordinary folders under Assets; products are allowed only under Products and projects only under Projects; Library, publish destinations, Home and the assistant's reuse order read kinds and sections, not old slots (slice B of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md).

## Why it matters

Owner 2026-11-01: Public needs a few clear curated sections instead of kind folders.

## Milestones

- [x] Assets section created; three old sections re-parented under it, ids unchanged
- [x] Light placement rules for Products and Projects
- [x] Library, publish chooser, Home, starter seed and MCP follow
- [x] Gate full, DB suites and walk green

## Status after the proof (2026-11-02)

Proof on main `ef5033a3` (night of 2026-11-01): `gate --full` green in 522 s; `--db all` red on seven suites of this batch (`hosted-catalog-routes`, `managed-catalog-references`, `managed-asset-grants`, `managed-free-personal`, `managed-public-assets-migration`, `managed-public-assets`, `managed-catalog-area-migration`), every other suite green; the walk passed 152 of 157 steps, failing `beaWalk`, `accessDialogWalk`, `ownerTransferWalk`, `instantTabSwitchWalk` and `singleAssetShareWalk`. The follow-up fix `da101eac` (branch head `e74014f5`) corrected those fixtures and steps and the DG-301 save path; on `e74014f5` the seven suites and the four batch steps (all but `instantTabSwitchWalk`, which is not this batch's) each ran once, green.

For this item: `managed-public-assets-migration` (the former sections move below a new Assets section) and `managed-public-assets` (placement by kind and section, components found anywhere) are green on `e74014f5` after fixture fixes. Walk on `ef5033a3`: `GET /api/v1/public` and MCP `public_get` answer the five fixed sections and none of the former ones; the sidebar lists them in order; Assets refuses rename and delete and takes ordinary folders; Publish to Public starts on Public / Assets / Diagrams and offers no Products, Projects or Catalog; the starter folders and Home's newest Public diagrams read through Assets (`publicReaderWalk`, `publicCreateWalk`, `publicCoOwnerWalk`, `publishToPublicWalk`, `areasWalk`).

Second proof on merged main (`465b2ac8`, 2026-11-02): `gate --full` green, compatibility corpus 22/22, `--db all` green apart from `managed-copy-routes` (it still expected the pre-decision 404 for a copy whose pinned part was revoked; corrected to the owner decision in `ed32e7ba` and green in a focused run) and `managed-listing-cost` (a setup flake on random id order, not this batch, fixed separately). The whole walk had six red steps, none of this batch: five were Docker-wedge failures green on rerun, and `feedbackCaptureWalk` belongs to DG-308/DG-309. The live checks on real data moved to DG-123 (pilot acceptance).

## Linked research

No linked research yet.
