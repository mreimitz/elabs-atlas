---
type: "Roadmap Item"
title: "Catalog as its own top-level area"
description: "Catalog becomes a top-level area beside Public (same folder id, new root), read by everyone signed in; entries anywhere in its tree count; owners and co-owners of each Catalog folder approve requests and edit entries, page text and icons there (slice C of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md)."
tags: ["roadmap", "DG-299"]
timestamp: "2026-11-02T05:01:55Z"
status: "done"
---

# Catalog as its own top-level area

## Goal

Catalog becomes a top-level area beside Public (same folder id, new root), read by everyone signed in; entries anywhere in its tree count; owners and co-owners of each Catalog folder approve requests and edit entries, page text and icons there (slice C of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md).

## Why it matters

Owner 2026-11-01: the catalog is reference material for everyone and gets its own place, curated like Public down to subfolders.

## Milestones

- [x] Catalog root migration; every entry keeps its id and resolves (compatibility corpus green)
- [x] Registration and editing rights per Catalog folder owners
- [x] Sidebar, Home, Explorer, Move dialog and MCP show the Catalog area
- [x] Gate full, DB suites and walk green

## Status after the proof (2026-11-02)

Proof on main `ef5033a3` (night of 2026-11-01): `gate --full` green in 522 s; `--db all` red on seven suites of this batch (`hosted-catalog-routes`, `managed-catalog-references`, `managed-asset-grants`, `managed-free-personal`, `managed-public-assets-migration`, `managed-public-assets`, `managed-catalog-area-migration`), every other suite green; the walk passed 152 of 157 steps, failing `beaWalk`, `accessDialogWalk`, `ownerTransferWalk`, `instantTabSwitchWalk` and `singleAssetShareWalk`. The follow-up fix `da101eac` (branch head `e74014f5`) corrected those fixtures and steps and the DG-301 save path; on `e74014f5` the seven suites and the four batch steps (all but `instantTabSwitchWalk`, which is not this batch's) each ran once, green.

For this item: `managed-catalog-area-migration` passed two of three rows in `--db all` (no Catalog section; only an own owner grant curates) and all three on `e74014f5`; `hosted-catalog-routes` (a Public catalog entry is not editable) and `managed-catalog-references` are green on `e74014f5`. Walk on `ef5033a3`: `catalogScopeWalk`, `catalogUploadWalk` and `productFromCatalogWalk` passed; the sidebar's Catalog area and Home's "Explore the catalog" open the Catalog page, the Explorer lists its vendors with entry counts, MCP `workspace_tree` places the Catalog root. The Move dialog rule (a Catalog item stays in the Catalog) is a unit test in `gate --full`.

Second proof on merged main (`465b2ac8`, 2026-11-02): `gate --full` green, compatibility corpus 22/22, `--db all` green apart from `managed-copy-routes` (it still expected the pre-decision 404 for a copy whose pinned part was revoked; corrected to the owner decision in `ed32e7ba` and green in a focused run) and `managed-listing-cost` (a setup flake on random id order, not this batch, fixed separately). The whole walk had six red steps, none of this batch: five were Docker-wedge failures green on rerun, and `feedbackCaptureWalk` belongs to DG-308/DG-309. The live checks on real data moved to DG-123 (pilot acceptance).

## Linked research

No linked research yet.
