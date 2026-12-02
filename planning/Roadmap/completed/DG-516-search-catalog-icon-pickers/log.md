# Search modal: catalog and icon pickers search through the modal Update Log

## 2026-12-02

* **Milestone 2 reworded (lead 0c, at retirement)**: was "The catalog and icon pickers open the modal and the picker's own search field and result list are removed". Decision Q3 kept the insert pickers' own views, so it now names the four choosers that moved and records the insert pickers as kept by decision.
* **Built (builder, on `e2a4ad5d`)**: the catalog entry and icon choosers open the search window on a local catalog source (`CatalogChooser`, `src/managed/reference-picker/catalog-chooser.tsx`; the source in `src/shell/search-modal/catalog-source.ts`). Moved: New product from a catalog entry, a product's Choose icon, an element's Choose icon, and an element's identity when it can name catalog entries only. The reference picker's choose-icon variant, its catalog entry search for these callers (`matchingEntryPicks`, `ChooseRule.catalog`) and its own Choose icon footer are removed. Contracts 3 (section 5) and 4 (section 7) of RS-38 amended. Walk: new step `catalogChooserWalk`; `productFromCatalogWalk`, `productEditWalk` and `elementModalLayersWalk` updated.
* **Decision Q1 (supervisor 2026-12-02)**: design B, a client source. The window reads the whole catalog in the browser (`/api/catalog/all` through `pickerReads().catalog`) and ranks it as the completion does; no server, index, API or MCP change. MCP: n/a, `find` verb `catalog` already serves agents.
* **Decision Q2 (supervisor 2026-12-02)**: the icons view is a picture grid (the catalog's `IconGrid`) with the vendor select, keyboard (Down from the field into the grid, arrows, Enter) and each tile named by its label.
* **Decision Q3 (supervisor 2026-12-02), known gap**: the insert pickers (`authoring-aids.tsx`, `visual-editor-inserts.tsx`) keep their own Catalog and Icons views and search. No item allocated.
* **Note from DG-524 (lead 0c)**: `searchPicks` is deleted. A reference picker's Catalog view now searches the catalog in the browser through `catalogPicks` (`src/managed/reference-picker/model.ts`, `catalogCandidates` ranked), the same results as before, never the server. The identity picker's typed search (`searchIdentity`) also lists catalog entries through `catalogPicks`. Moving the catalog and icon pickers to the search window starts from there.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03, DC-04. 0 milestone(s) ticked. (task board waived)

## 2026-12-01

* **Night stop (owner wind-down)**: not started; no branch, no parked SHA, no version change. Left: every milestone. It waits for DG-485, which waits for DG-515 (READY at `824ee2c0` on `wp/DG-515`; placeholder versions API 1.60.0 and MCP 4.28.0 renumber at its rebase after DG-493). Next step: after DG-485 is retired, read which server read the catalog and icon search needs (contract 3 names neither), and record its MCP disposition before dispatch.

## 2026-12-01

* **Initialization**: Created roadmap item [item.md](item.md).
