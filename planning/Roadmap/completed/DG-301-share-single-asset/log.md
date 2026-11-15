# Share a single asset Update Log

## 2026-11-02

* **Known limit lifted**: `da101eac` (owner decision 2026-11-01) opens a diagram, its versions, authors, references and access summary with a partial read, and lets its editors save, rename, restore and share it while a pinned part stays unreadable to them. The part is named nowhere and its pin stays byte-identical; its history and compare stay refused. `managed-asset-grants` 12/12 and `singleAssetShareWalk`, `beaWalk`, `accessDialogWalk`, `ownerTransferWalk` green on `e74014f5`, before landing.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 1 milestone(s) ticked. (task board waived)

## 2026-11-01

* **Initialization**: Created roadmap item [item.md](item.md).
* **Known limit**: only the partial render reads (`history.read` and `asset.read` with `partial`) draw an unreadable part as not available. `document.read`, `history.read` without `partial`, compare and a Contributor's save still traverse dependencies fully, so the grantee of a diagram with a part they cannot read is refused (`forbidden`) there. Behaviour unchanged by decision of the 2026-11-01 review; recorded here.
* **Landed on main**: a diagram or document can be shared on its own as Reader, Contributor or Co-owner from its Access dialog; the grant travels with it when it moves, the colleague finds it loose under Shared with me, and parts they cannot read show as not available. Migration 065 (schema 65, tool contract 1.26.0, renumbered after DG-298 and DG-299 took 063, 064, 1.24.0 and 1.25.0, and the authoring work took 1.23.0; the branch had also missed the schema-version bump, fixed at landing). Server, UI and fix rounds squashed into one commit. Reviewer verdict FIX (Share for an asset Co-owner who cannot read the folder, team-folder Reader counting for unpublished parts, docs), fixed by the builder and checked by the lead. No gate ran on the branch, by the owner's rule for this batch. Focused unit tests pass except the MCP tool-list order test, which fails on main too. Not run: the asset-grants DB suite and the walk step.
