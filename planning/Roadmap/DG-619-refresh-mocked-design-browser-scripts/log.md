# Refresh the mocked design browser scripts Update Log

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-12-20

* **Scope addition (relayed by the orchestrator)**: the mocked design-review browser script (`scripts/tests/design-review-browser.mjs`) joins the design-area and theme-editor scripts, since it drives Set as default and New draft as page buttons; from DG-604 they sit in the More menu (`[data-colours-more]` on Colours, `[data-page-more]` on Slides and Documents). If DG-606 lands first, the design-area script's story-design and document-design marks are keyed on the new Slides and Documents pages. Selectors key to data marks, not layout or position.
* **Keyed on DG-606, not yet run**: the design-area and theme-editor scripts now drive the More menus (`[data-colours-more]`, `[data-page-more]`) and the new Slides, Documents and Artwork pages; the design-systems read in the design-area harness names the same members as the area read. The design-review script needed no change: its designs are all unfiled, and the unfiled lists keep the former bar buttons. Built on `wp/DG-606` (stacked, branch `wp/DG-619-on-606`), with no install or run allowed until the night proof finished, so nothing here has run yet.
* **Open question for the lead**: three design-area checks from DG-325 measure the former artwork tiles (art fills its tile, a panel at its own shape on its anchor's side, the contrail mirrored). DG-606's Artwork page draws every piece centred (`object-contain`) in a plate, so those checks will fail there. Either the Artwork page adopts the former tile drawing, or the checks retire with a recorded decision; they are left unchanged until that is decided.
* **Lead decision 2026-12-20: option A** (relayed by the orchestrator): the new Artwork page adopts the DG-325 tile drawing (a panel at its catalog share, flush to its anchor side; the contrail mirrored), because that is shipped behaviour that a centred plate would silently regress. The three DG-325 artwork checks stay unchanged. The page change is routed to DG-606.
* **Rebased on DG-606's Artwork-page change** (`wp/DG-606` c4fd18a8f2, which draws each card through the DG-325 tile drawing): the three DG-325 artwork checks keep every assertion; only their selectors move to the page's cards (`[data-artwork-card="catalog:<slug>"]`), since the system's Artwork page marks catalog pieces that way. The page's default ground is light, as the contrail check expects. Not yet run.
