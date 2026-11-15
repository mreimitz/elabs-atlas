---
type: "Roadmap Item"
title: "Shared with me as each person's own tree"
description: "Each person keeps private folders in Shared with me and places every item shared with them exactly once (new shares loose at the top, Everyone-signed-in shares in one Shared with everyone group); items can be moved but never removed; access ending removes the item (slice D of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md)."
tags: ["roadmap", "DG-300"]
timestamp: "2026-11-02T05:02:21Z"
status: "done"
---

# Shared with me as each person's own tree

## Goal

Each person keeps private folders in Shared with me and places every item shared with them exactly once (new shares loose at the top, Everyone-signed-in shares in one Shared with everyone group); items can be moved but never removed; access ending removes the item (slice D of planning/Roadmap/plans/2026-11-01-free-folder-structure-plan.md).

## Why it matters

Owner 2026-11-01: people must be able to sort what colleagues share with them into their own structure.

## Milestones

- [x] Private arrangement storage, API and policy (nobody else can read it)
- [x] Tree, Explorer, Move and drag in Shared with me; no remove anywhere
- [x] MCP tools for the arrangement
- [x] Gate full, DB suites and walk green

## Status after the proof (2026-11-02)

Proof on main `ef5033a3` (night of 2026-11-01): `gate --full` green in 522 s; `--db all` red on seven suites of this batch (`hosted-catalog-routes`, `managed-catalog-references`, `managed-asset-grants`, `managed-free-personal`, `managed-public-assets-migration`, `managed-public-assets`, `managed-catalog-area-migration`), every other suite green; the walk passed 152 of 157 steps, failing `beaWalk`, `accessDialogWalk`, `ownerTransferWalk`, `instantTabSwitchWalk` and `singleAssetShareWalk`. The follow-up fix `da101eac` (branch head `e74014f5`) corrected those fixtures and steps and the DG-301 save path; on `e74014f5` the seven suites and the four batch steps (all but `instantTabSwitchWalk`, which is not this batch's) each ran once, green.

For this item everything ran green on `ef5033a3` itself: `managed-shared-arrangement` in `--db all` (each shared item exactly once, own folders, moves with no remove, nobody else including administrators reads or changes it, folder delete returns items to the top, access ending and returning, no trail), `managed-mcp-shared-arrangement` in `gate --full`, and `sharedWithMeTreeWalk` (top placement, New folder, drag into it, Move in Shared with me, another person's folder 404, delete returns the item to the top).

Second proof on merged main (`465b2ac8`, 2026-11-02): `gate --full` green, compatibility corpus 22/22, `--db all` green apart from `managed-copy-routes` (it still expected the pre-decision 404 for a copy whose pinned part was revoked; corrected to the owner decision in `ed32e7ba` and green in a focused run) and `managed-listing-cost` (a setup flake on random id order, not this batch, fixed separately). The whole walk had six red steps, none of this batch: five were Docker-wedge failures green on rerun, and `feedbackCaptureWalk` belongs to DG-308/DG-309. The live checks on real data moved to DG-123 (pilot acceptance).

## Steps and checks

Design and owner decisions: [the plan](../../plans/2026-11-01-free-folder-structure-plan.md) (slice D, planner's calls "One place per shared item" and "My Shared folders"). Owner decisions there are settled; do not re-ask.

1. Each person can create, rename, move and delete their own folders in Shared with me. These folders and the placement of items in them are private: no other person, administrators included, can read them through API, MCP, search, an operator export or events (negative-security tests). The nightly backup does include each person's arrangement, readable only by the backup role (owner decision 2026-11-01).
2. Every item shared with the person (today: a folder; DG-301 adds single assets, so the placement model must take an asset id as well as a folder id) appears exactly once in Shared with me. A newly shared item appears loose at the top. Items reached through a shared folder the person can already see are folded into that folder and get no separate placement.
3. Items shared with Everyone signed in collect in one "Shared with everyone" group at the top; single items can be moved out of it into the person's own folders.
4. Items can be moved between the top, the Shared with everyone group and the person's folders. There is no remove action in UI, API or MCP.
5. Deleting one of the person's Shared folders moves every shared item in it (and in its subfolders) back to the top.
6. When access ends, the item disappears from the arrangement; if access returns, it reappears loose at the top.
7. Opening an item opens the original; the original's owner sees no change.
8. UI: the existing sidebar tree, Explorer, Move dialog and drag handle Shared with me in their current style (no new design). MCP: tools to read the arrangement and move items, with the tool contract version bumped and `docs/managed-mcp.md` updated. Contract (`schema/managed-api.v1.json`, `docs/managed-platform-contract.md`) and `docs/managed-policy.md` updated.
9. `pnpm gate` and `pnpm gate --db` green on the branch; hosted walk steps for Shared with me added or updated.

## Linked research

No linked research yet.
