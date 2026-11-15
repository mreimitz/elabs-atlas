# Document comments: right-click on a word, one panel, button by Edit Update Log

## 2026-10-27

* **Initialization**: Created roadmap item [item.md](item.md).
* **Progress**: Built on `wp/doc-comments-owner-fixes`. Right-click selects the word (or keeps the selection the click is inside) in View and Edit mode; six unit tests fail without the fix. Contents and Comments are tabs of one Inspector panel; the Comments button sits right of Edit. Walk: `documentCommentsReaderWalk` checks the tabs, title, X, corner button, phone overlay and the panel settling beside the page again, in light and dark; `documentExportWalk` hides the panel with its X. Two existing checks changed with the layout: the inspector-panel count counts open panels only (closed ones stay mounted), and the chart's chips, now full width beside one panel instead of compact, are checked as a stack hanging under the axis.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
