---
type: "Roadmap Item"
title: "Free-form Personal and kind-free placement"
description: "Every person arranges their Personal area freely: the four fixed Diagrams, Documents, Components and Catalog folders become ordinary folders, new people start empty, and any kind of asset (catalog-entry drafts included) can be created, copied and moved into any Personal folder (slice A of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md)."
tags: ["roadmap", "DG-297"]
timestamp: "2026-11-02T05:00:04Z"
status: "done"
---

# Free-form Personal and kind-free placement

## Goal

Every person arranges their Personal area freely: the four fixed Diagrams, Documents, Components and Catalog folders become ordinary folders, new people start empty, and any kind of asset (catalog-entry drafts included) can be created, copied and moved into any Personal folder (slice A of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md).

## Why it matters

Owner 2026-11-01: the split by kind makes no sense; people organise by customer and topic.

## Milestones

- [x] Personal slots cleared by migration; folders kept, ids unchanged
- [x] Kind refusals and Personal-root sorting removed in server, MCP and UI
- [x] Catalog-entry drafts work in any Personal folder
- [x] Gate full, DB suites and walk steps updated and green

## Status after the proof (2026-11-02)

Proof on main `ef5033a3` (night of 2026-11-01): `gate --full` green in 522 s; `--db all` red on seven suites of this batch (`hosted-catalog-routes`, `managed-catalog-references`, `managed-asset-grants`, `managed-free-personal`, `managed-public-assets-migration`, `managed-public-assets`, `managed-catalog-area-migration`), every other suite green; the walk passed 152 of 157 steps, failing `beaWalk`, `accessDialogWalk`, `ownerTransferWalk`, `instantTabSwitchWalk` and `singleAssetShareWalk`. The follow-up fix `da101eac` (branch head `e74014f5`) corrected those fixtures and steps and the DG-301 save path; on `e74014f5` the seven suites and the four batch steps (all but `instantTabSwitchWalk`, which is not this batch's) each ran once, green.

For this item: `managed-free-personal-migration` ("Personal fixed folders become ordinary folders") passed in `--db all`. `managed-free-personal` ("every kind in a nested ordinary folder", and "a catalog entry in a nested Personal folder is its author's own and can be requested into Public › Catalog") is green on `e74014f5` after a fixture fix (Presentations stored directly). Walk: MCP `workspace_tree` shows no fixed Personal folders, the destination and promote pickers offer the ordinary Personal Components and Catalog folders, and Chris's catalog clone lands at his Personal top and is requested into the Catalog area. New-menu defaults are covered by unit tests in `gate --full`.

Second proof on merged main (`465b2ac8`, 2026-11-02): `gate --full` green, compatibility corpus 22/22, `--db all` green apart from `managed-copy-routes` (it still expected the pre-decision 404 for a copy whose pinned part was revoked; corrected to the owner decision in `ed32e7ba` and green in a focused run) and `managed-listing-cost` (a setup flake on random id order, not this batch, fixed separately). The whole walk had six red steps, none of this batch: five were Docker-wedge failures green on rerun, and `feedbackCaptureWalk` belongs to DG-308/DG-309. The live checks on real data moved to DG-123 (pilot acceptance).

## Steps and checks

Design and owner decisions: [the plan](../../plans/2026-11-01-free-folder-structure-plan.md) (slice A). Owner decisions there are settled; do not re-ask.

1. A migration clears the `personal-diagrams`, `personal-documents`, `personal-components` and `personal-catalog` slots on every existing Personal folder: the folders, their ids, names, contents, grants and history stay; afterwards each can be renamed, moved and deleted like any folder. Counts of folders, documents, revisions, publications and grants are unchanged (DB test).
2. A Personal area provisioned after the migration has no children.
3. Any kind (diagram, document, component, image, catalog entry, product draft, presentation) can be created in, privately copied to and moved into any Personal folder, nested ones included; server tests cover each kind in a nested ordinary folder. No kind refusal remains for Personal folders.
4. An item created at the Personal top stays at the top (no sorting by kind); a private copy lands at the Personal top unless a folder is chosen; UI "New" and MCP create default to the open folder, else the Personal top.
5. Catalog-entry drafts in any Personal folder keep today's catalog behaviour for their author (draft lookup, request into Public › Catalog until DG-299 moves Catalog).
6. Contract, policy and MCP docs (`docs/managed-platform-contract.md`, `docs/managed-policy.md`, `docs/managed-mcp.md`) and the API schema describe the new rules; MCP tool contract version bumped if a tool's behaviour changes.
7. Existing tests that assumed the fixed folders are updated to the new rule without weakening what they prove; the hosted walk steps that use the fixed Personal folders are updated. `pnpm gate` and `pnpm gate --db` green on the branch.

## Linked research

No linked research yet.
