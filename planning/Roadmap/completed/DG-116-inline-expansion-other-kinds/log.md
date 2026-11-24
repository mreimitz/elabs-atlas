# Inline expansion of other kinds' diagrams Update Log

## 2026-11-24

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-01, DC-02, DC-03, DC-05, DC-06. 4 milestone(s) ticked. (task board waived)

## 2026-11-23

* **Implementation (branch `wp/DG-116`)**: `expand: true` beside a `ws/` ref naming another kind draws that diagram read-only in a frame on an architecture node, a sequence participant, a tree node, an ERD table or view, a marketecture tile or region, and a process subprocess (natural size capped at 640 × 480, zoomed to fit; a 320 × 200 placeholder until laid out). A process lane reports `expand-lane` and stays a drill-in. Frames share the expansion bounds (`ref-cycle`, `ref-depth`, `expand-limit`) and stay collapsed under `layout: manual` (`expand-ignored`). A connection to a framed host attaches to the host; a dotted endpoint into a cross-kind frame is `unknown-endpoint`. View toggles are temporary; Edit writes or removes `expand:`. The published page draws authored frames; image export waits for frames to leave the placeholder (within its 10 s wait). Docs §8.10 and §9.11, the v2 schema, completions and the authoring guidance are updated. The hosts never import the frame renderer (it reaches them again through the compiler; even a lazy import closed a 62-file cycle against the bound of 35): the app and published-viewer entries hand its loader in (`provideFrameView`), as with the link layer.
* **Tests**: new `scripts/tests/kind-frames.test.mjs` (23), `kind-frame-layout.test.mjs` (6), `kind-frame-edit.test.mjs` (5), `kind-frame-story.test.mjs` (3); walk step `crossKindFrameWalk` (editor and published frame the same size). Each has fail-without-fix proof (the fix reverted, the test failed, restored, it passed).
* **Old-behaviour tests changed**: `component-uses.test.mjs` (every host but a lane is `expand`, was `link`/`expand-kind`); `process-subprocess.test.mjs` test 6 (frame, was `expand-kind`) and test 10 (cross-kind expand publishes with `expand: true`, was dropped); `erd-dialect.test.mjs` and `sequence-dialect.test.mjs` completions (now offer `expand`); `src/spec/dialect/__fixtures__/invalid-tree-nodes.yaml` (`expand-not-diagram`, was `unknown-prop`) and its `kind-baseline/compile.json` and `kind-baseline/managed.json` entries (the fixture's text hash only; the engine is unchanged); `tree-dialect.test.mjs` (`expand` on a tree node is a key, was `unknown-prop`); `tree-layout.test.mjs` `estimateCard` (a drill-in card reserves the drill mark and the expand toggle, 56 px, was 28); `tests/process-subprocess.mjs` check (d) and `tests/drill-in-promote.mjs` check (c) (local-mode browser scripts, edited, not run).
* **MCP**: `mcp: n/a` stands (rendering of existing content). `component_list`'s existing `usableIn[].use` now reports `expand` for the hosts that frame. Follow-up for the owner of `server/managed/`: the MCP kind guide (`server/managed/mcp/kind-guide.mjs`, lines 87 and 110) still describes cross-kind `expand` as a drill-in only.
* **MCP guidance (branch `wp/DG-116-mcp`)**: the kind guide's marketecture, process, sequence, ERD and tree rules and the authoring prompt's architecture example now say `expand: true` beside a `ws/` ref draws another kind's diagram read-only in a frame, on every host but a process lane; `docs/managed-mcp.md` records it. Guidance text only: no tool, argument or result changes, so the contract version stays `3.14.0` (as for DG-426 and DG-356); the capabilities snapshot carries the guide's new hash.
* **Status**: stays `active` until the supervisor's `pnpm gate --full` on merged main (criterion 12).

## 2026-10-26

* **Release scope**: owner decision 2026-10-26 (about 15:05): never-started items without a release now hold this release, this item among them; Presentations (DG-223 to DG-230) does not. See [the current plan](/Roadmap/plans/current.md), "Release scope (2026-10-26)".

## 2026-10-10

* **Initialization**: Created roadmap item [item.md](item.md).
