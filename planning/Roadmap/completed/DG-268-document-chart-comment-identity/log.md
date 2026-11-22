# Document chart comments name their chart Update Log

## 2026-11-22

* **Verified on main** (1b10d26c, c9ceda76, 937101a2; the code was already on main): unit tests comments-model, document-comments, document-editor-brand-blocks, managed-comment-anchors-document, managed-comments-services, preview-comments 92/92; DB suites managed-document-comments and managed-document-references exit 0 after 236 s, the integration test covering two charts in one section by chartId; walk documentChartIdentityWalk passed; documentCommentsWalk 65/65 on 937101a2 (exit 0, 91 s), after one figure-thread check failed under load (load average above 20) and passed in light theme in the same run.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-11-02

* **Owner decision (hidden name)**: each chart gets a hidden name, its `id` attribute. The visual editor adds one to every new chart and to an older chart the next time someone edits it; a comment names its chart by that id, so it stays on the right chart through reorders, retitles and inserts. Older charts without a name are matched by their place in the section (`chartIndex`).
* **Started**: built on `wp/dg-268` from main `8a29b511`; landing waits for the release (supervisor).
* **Built, waiting to land**: charts carry a hidden `id` (grammar, schema, MCP guide); the visual editor writes one on insert, paste, duplicate and the first edit of an older chart; chart anchors take `chartId` (or `chartIndex` for a chart without one), re-anchor by id across reorders, retitles, inserts and section moves, and the mark lookup looks only inside the anchor's own section, so a reader learns no chart id from a section they cannot see. Checks: `pnpm gate` green; DB suites `managed-document-comments`, `managed-comment-anchors-document`, `managed-document-references` pass; every new unit test fails without the fix (`revert-proof`), and the DB scenario fails without it (refused `invalid-input` on a `chartId` anchor); walk steps `documentChartIdentityWalk`, `documentCommentsWalk`, `documentCommentsReaderWalk`, `brandBlocksWalk`, `chartEditorTabsWalk`, `toolbarsWalk` pass. The new walk step waits for a chart's entry animation before its right-click: a click on a bar still rising lands on the empty plot.

## 2026-10-27

* **Initialization**: Created roadmap item [item.md](item.md).
