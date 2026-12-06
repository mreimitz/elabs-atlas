# Whiteboard asset kind, source contract and lifecycle Update Log

## 2026-12-06

* **Landed for review**: the five deliverables (dialect, hosted kind, search and scope, create dialog with the read-only board view, MCP slice) joined on `wp/DG-533`. Each passed a read-only reviewer: kind after 2 fix rounds, MCP after 2 (round 2 found the stored-group constraint; round 3 passed). Lead proof on the joined branch: `pnpm gate` exit 0, 896 s, all 1,331 unit files; DB suites managed-whiteboard, managed-mcp, managed-mcp-document-flatten, managed-search, managed-search-ranked, managed-content-idempotency, managed-mcp-tool-groups, managed-better-auth, managed-subject-key-migration, managed-rollback-readiness and managed-backup all exit 0; walk steps `whiteboardCreateWalk` and `keysWalk` exit 0. The full proof runs on merged main by the test supervisor.
* **Deviations** (product owner calls, recorded with their reason):
  * K14's reference-picker leg moves to DG-540, which owns the picker and its scope page; a board placed without a scope page would be half a feature. K14 here covers create, open, reload and search.
  * K10: a stale proposal on a Public whiteboard is refused, as for a story template (owner decision 2026-12-05); combining a stale proposal is later work, allocated when this item retires.
  * The board view is read only until DG-534 ships tools: the Edit button reads "Whiteboards are read only for now.", and an author's empty board says "This whiteboard is empty." (the "Double-click to add a note" hint ships as a constant for DG-534, so the page never promises a tool that does not exist).
  * A whiteboard shows no Web or Pages view switch; it has neither presentation.
* **Product calls** (lead, as product owner):
  * `find` without a kind includes whiteboards, and MCP offers boards the same Public slots as the browser.
  * K13's 2,000-byte headroom is measured by the guide-size test (57,548 bytes, 3,892 left). On the wire the default list is 60,410 bytes (modern) and 60,240 (legacy) against the unchanged 61,440 ceiling, made room for by trimming core tool descriptions without meaning loss; the next default-list addition has about 1 KB of wire room.
  * "All stays all": migration 131 lets an API key store the `whiteboards` group and appends it to every unrevoked key that held all nine earlier groups (migration 086 promised release-time keys every tool); narrower selections keep whiteboards opt-in, and new keys still start with `core`. Revoked keys are left unchanged, because migration 010 forbids any update of a revoked key and a revoked key lists nothing.
  * The customer-omission diagram corpus skips the whiteboard fixtures: whiteboards are not diagrams, and their deliberately broken files belong to the whiteboard format tests.
  * API 1.68.0 and MCP 4.35.0, one bump each for the item.
* **Follow-up candidates** (not this item's scope): a no-query "mine" listing shows only private documents of every kind; area search hits should link with `&area=` (DG-540); backup restore of whiteboards; the storage guide's migration list gains a 131 paragraph and the group-map drift guard compares sorted lists (reviewer notes).
* **Known limits**: three whiteboard behaviours stay out of this item, recorded here so they are not taken for gaps found later.
  * A whiteboard save has no rebase-style save: a stale etag or head revision is refused (precondition-failed or conflict, naming the current revision), and the person or client reads again and repeats the change; nothing merges two saves.
  * Folder-publication inheritance: the first revision of a folder publication does not inherit the Personal original's set of every ID it ever declared. Accepted as low risk: later proposals come from the original, whose chain still blocks reuse.
  * Restore from a backup excludes whiteboards: restoring a backup brings no board back (`restore-services.mjs` `RESTORABLE_KINDS` is diagram, component and doc; a board is reported under `other-kinds`). Trash and restore of a single board are unaffected.
* **MCP slice**: the opt-in `whiteboards` group (the `whiteboard` tool: contract, read, create, validate, write), `find` and `guide` for boards, MCP contract 4.35.0.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-10. 0 milestone(s) ticked. (task board waived)

## 2026-12-05

* **Status**: set to `active`; the Whiteboards orchestrator dispatches the dialect deliverable first (base dd6c6908f).
* **Owner decision**: the proposed defaults (starters, scope link spelling, capacity limits, 32,768-byte `whiteboards` group ceiling) are accepted as written.
* **Hardening**: Corrected the validation seam (`content-compatibility.mjs`, not `asset-validation.mjs`) and the stale-save claim (the server returns no edits), listed every hard-coded kind list, added the model invariants the study must respect (instead of a dependency on DG-532), moved the part-level reference edge here, and wrote the MCP verbs, measured budget and an executable acceptance table.
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
