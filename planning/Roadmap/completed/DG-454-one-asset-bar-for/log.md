# One asset bar for every asset view Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 0 milestone(s) ticked. (task board waived)

## 2026-11-24

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-11-24 (delivery)

* **Shipped**: one asset bar (`src/shell/asset-bar.tsx`) that the document, diagram and story views all draw through `TopBar`. Edit, comments, Export and the diagram's Relayout and Source are bare icons with the name and key in the tooltip; no key chip anywhere in the bar. Done stays the one accent; View options and Use this template are gray plates; the Template mark is a filled badge. The story bar shows the same folder breadcrumb as the other kinds, followed by its state slot. Controls rule line and `docs/managed-server.md` paragraph added.
* **Not met**: milestone 4 asks for a clickable breadcrumb. Folder crumbs are plain text for every kind because the hosted app has no folder page to link to; making them clickable is a new action the design target does not show, so it was not built.
* **Ran**: touched unit tests 456/456 (31 files), `scripts/tests/asset-bar.test.mjs` 19/19; fail-without-fix: source reverted 52 tests, 32 pass, 20 fail; restored 52/52. `tsc --noEmit`, ESLint and Prettier on changed files clean. Walk: 8 steps (workspaceCompositionWalk, storyEditorWalk, editWalk, readerOpenWalk, historyWalk, documentExportWalk, diagramDownloadWalk, craftProofWalk) exit 0, 421 checks, 0 failed. No story-player baseline draws a changed file; none refreshed.

## 2026-11-24 (owner decision)

* **Decided**: the owner was asked what the story view's missing breadcrumb meant. Answer: "Folder path is enough". So the path is not clickable and does not end with the asset's name, and milestone 4 is met as landed (feb93200). The item retires after the supervisor's combined proof.
