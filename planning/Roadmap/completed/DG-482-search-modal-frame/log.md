# Search modal: frame, results and preview Update Log

## 2026-12-01

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 5 milestone(s) ticked. (task board waived)

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-11-30 (cover milestone)

* **Milestone added**: the preview shows the result's cover through `AssetCover`, the cover component DG-490 shipped for Home, the Explorer and tab previews. DG-490 retired without it because the search modal did not exist yet (owner decision: close DG-490 now, hand the search preview to this item).

## 2026-12-01 (built on wp/DG-482)

* **Built**: Cmd/Ctrl+K opens the new search surface (`src/shell/search-modal/`): question row, kind tabs with counts, ranked rows with evidence and owner avatar, preview with cover, outline and actions, all stages and states. Sidebar and Home callers open it. The old palette, its title search and four tests were deleted with the code they tested.
* **Measured** at 1440 by 900 against `measurements.json`, light and dark: within 2 px.
* **Gaps**: the outline shows the answer's parts (at most 3) plus "+n more" because no route lists a document's full parts; "Used in N" omitted; folder rows leave the surface; `objective` is not sent.
* **Not verified**: the walk steps (written, not run), the typo notice, the slide sentence and content-hit Enter landing. Item stays active.

## 2026-12-01 (fix round 1)

* **Fixed**: the input wrapper keeps the package focus ring (walk checks it); walk steps fill `>new d` and `>New document`; the preview shows a part sheet for tier 2 hits and a slide figure for slide hits; `objective: "find"` is sent; marks use one `HighlightedText` ink; the Open shortcut moved into its tooltip; "Copy failed" on clipboard failure; short date form; zero-count tabs are hidden in `tabsOf` and the UI, pinned by a test. New tests cover the comment hash, the "someone" fallback, the folder trail and the search failure then retry.
* **Gaps (not built)**: Home library listing and sidebar filter still use `useHostedSearch`; folder rows and catalog-entry search through Cmd+K are gone; "Used in N" and the full outline need contract-3 server fields; the overlay blur comes from the ui package.
* **Not verified**: the browser walk did not run (gate lock held by other sessions' DB suites); the new walk steps are written but unexecuted. Slide-hit preview not screenshotted (no story in the seed).

## 2026-12-01 (fix round 2)

* **Fixed**: the walk file declared `frame` twice (the ring-and-size block was pasted twice); the first copy is gone and both walk files parse with esbuild. The slide figure now goes through `AssetCoverById` with a new optional `sceneKey` (so the story card's own path and fallback), the sheet heading is no longer outlined (state image 03 draws it plain), the tab test pins the exact tab list, and the `mark` ink doc comment quotes the build spec's fill-only mark row.
* **Not verified**: the walk (the lead runs it); the slide figure in a browser.

## 2026-12-01 (fix round 3)

* **Fixed after the lead's walk on a5813b5e**: a part matched only by its id shows that id as the row's evidence (the server returns no range for ids); the status line says "Searching…" while the next answer is slow even when an older answer is drawn; the story preview draws the slide picture for slides only, scenes get the sheet; the walk's Escape steps follow contract 4 (first Escape clears the field, the second closes).
* **Not changed**: the story thumbnail route answers 503 in the walk (the preview falls back to the story card's sketch); the toolbars Escape check is the editor's own handler, which the search modal does not touch.

## 2026-12-01 (fix round 4)

* **Toolbars Escape check not reproduced**: `toolbarsWalk` ran twice on 47b5ecf6, alone and after the full-text, story-slide and workspace search walks. Both runs were green in light and dark, including "Escape gives the text the focus back, the selection kept". The closed search modal has no Escape path into the editor (the editor's own handler is `onToolbarKeys`), so no product change was made and no red proof exists. A load-sensitive timing failure on a shared machine is the open suspicion.
* **Fixed**: the walk waits for the dialog's open animation (`getAnimations`, then `finished`) before measuring 1040 by 664, tolerance kept at 1; the Escape-order comments cite contract 4 sections 9 and 13; `idEvidence` cites the answer contract correctly, returns null when the id is the shown label (new test, fails without the change), and is computed once per row and per sheet; the `isSearching` import is sorted.
* **Not verified**: the walk after these edits (the lead runs it).

## 2026-12-01 (filter in place)

* **Built (owner decision 2026-12-01, "Filter in place")**: the Home library filter and the explorer's tree filter still narrow their list in place, but take their matches and their order from the search window's own answer (`useFilterHits` over `useFindAnswer`, objective find). Home lists the answer's hits in the answer's order, catalog items after them; the tree lists them in order, then local folders, then catalog entries, at most 50 rows. Home follows up to four pages of 50, the tree one. While the answer is pending or failed, the loaded titles stand in, as before; an older query's answer is no longer shown for a newer one. `useHostedSearch`, its shared cache and the tests of that cache are gone.
* **Measured** at 1440 by 900 against `measurements.json`, light and dark, on an ephemeral `pnpm dev`: dialog, question, kind, body, key rows, list, preview, section heading and one-line rows all at 0 px. A row with evidence is 58 high: the build spec's value (row section), while contract 4 says 54; the two documents disagree, the CSS follows the build spec. In the browser, both filters sent `objective=find&typing=true&limit=50`; the explorer listed the hits in the window's order, then a folder and a catalog entry; the Diagrams collection listed its hits in the answer's order.
* **Not verified**: the walk (no step types into the Home library filter; the lead runs the steps that reach the search code).

## 2026-12-01 (landed, debounce coverage)

* **Landed**: the search window as f02c1d19, the filters in place as f562140b (full gate green, 842 s; `searchModalWalk`, `fullTextSearchWalk` and `commentSearchWalk` green on f562140b).
* **Debounce coverage**: the deleted `scripts/tests/workspace-search-requests.test.mjs` asserted the old 150 ms wait of `useHostedSearch`. The filters now wait `FIND_DEBOUNCE_MS` (60 ms), owned by the search window's answer (`useFindAnswer`) and asserted in `scripts/tests/search-modal-find.test.mjs` ("one request per question, 60 ms after the last key, objective find"). The stale-answer half is covered by `scripts/tests/search-filter-answer.test.mjs` ("pending or failed: no hits, and an older query's answer never stands for a newer one") and by `search-modal-find.test.mjs` ("a newer question stops the older request and its late answer is never drawn").
* **Row height**: a row with evidence is 58 px, the build spec's value; contract 4 said 54 and carries a dated amendment (supervisor ruling 2026-12-01).
