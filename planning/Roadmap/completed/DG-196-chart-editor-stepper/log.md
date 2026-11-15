# Chart editor as stepper and tabs Update Log

## 2026-10-26

* **Build**: The chart editor runs on the block editor's dialog with the tabs Type, Data, Refine, Annotate and Layout, one module per tab under `src/document-editor/views/chart-editor/`. Insert / Chart opens it on Type with Insert chart in the footer; Apply writes and keeps it open; Escape, Cancel and the close button ask first when a change is not applied. Paste mode reads a spreadsheet's copy or comma-separated lines and guesses whether the first row names the columns (years are names); a switch overrides the guess. Proof: `scripts/tests/chart-editor-probe.mjs`, the fixture test `chart-editor-round-trip.test.mjs`, the new walk step `chartEditorTabsWalk` and the updated `brandBlocksWalk`.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 5 milestone(s) ticked. (task board waived)

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
