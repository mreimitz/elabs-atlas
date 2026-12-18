# A document design decorates the closing band Update Log

## 2026-12-18

* **Plan**: Base `e6995f1b5` (DG-570 on top of `13ad1afaa`). Working contract numbers API 1.94.0 / MCP 4.73.0 (renumbered at the landing rebase if other items land first); no migration.
* **Design call (mine, inside the item's goal): the rule is `on: closing`** (option 1). Option 2, `on: last`, is rejected for the reason the item gives: on a last page full of text it puts a picture behind that text, and it needs a second painting step after layout.
* **Design call: what counts as the closing band.** The last `:::band` of the document body (whole-page bands included) when nothing printed follows it: a page break, an empty element or a decoration marker after it does not count, any text, figure, card, list or table does. A document without one draws no closing art. The design's markers are appended to the end of that band before layout, as `insertChapterArt` does for chapter openers, so a band split over two pages gets its art in its last part, on the document's last page.
* **Design call: logos.** A `logo` zone on `closing` resolves its theme logo role as an `every` zone does, so a dark band can carry the `inverse` logo.
* **Design call: placement.** Inside the band the zone is drawn as a band marker is today: anchors place it in the band, a `rect` by its page-share centre, under the band's text and over its fill.
* **Design call: story designs.** The zone schema is shared, so it accepts `closing`; the story design check refuses it naming the zone ("a closing band is a document rule").
* **Versions**: a zone that keeps its name and moves from page bounds to `closing` is a change in place, a patch, by the existing rule; B4 proves it, no rule changes.
* **Pass/fail**:
  * B1: in the page view and the PDF, a three-page and a six-page document with the same design and a closing band show the closing logo and artwork in the band on the last page only. Fails if either is missing or drawn on another page.
  * B2: a document whose last block is text draws no closing art. Fails if any closing marker is inserted.
  * B3 (unit): a closing band that holds the author's own picture marker draws both pictures, under the band's text.
  * B4 (DB): moving a page-3 zone under the same name to `closing` publishes as a patch; a following approved document resolves the new rule, a document pinned to the older version keeps the old one.
  * B5 (unit): `closing` with `start-page` or `end-page`, and `closing` in a story design, are refused naming the zone.
  * B6: the document design editor offers a "Closing band" page that shows a sample closing band and places the design's `closing` zones there.
  * MCP: the design tools accept, return and preview `on: closing`; rows in `docs/managed-mcp.md`, `docs/document-basic.md`; skill reference regenerated; `mcp:reference --check` 0.
* **Build**: on base `0e753862a`, uncommitted for the squash. The zone schema takes `on: closing`; the document check refuses page bounds on it and the story check refuses it, each naming the zone (B5). `insertClosingArt` (`designs/page-art.ts`) appends the closing markers to the end of the body's last outermost band after `insertChapterArt`, only when nothing printed follows it, so a split band keeps them in its last part; a closing logo resolves its theme role as an `every` zone does. The document design editor and its preview gain a "Closing band" page with a sample band (B6). Contracts API 1.94.0, MCP 4.73.0; no migration. Proof: `document-closing-band.test.mjs` 9/9 (B1 conversion, B2, last band only, include, split band, B3, B5), 9/9 failing with the non-test change reverted; DB `hosted-design-review` 23/23 including the B4 test (a patch, a follower moves, a pin keeps page 3; no rule changed, so it has no revert proof), `managed-mcp-design-area` 17/17; 88 reached unit files 1197/1198 then the one stale message pin (`design-schemas`) updated, 12/12. Not run: the walk (B1 page view and PDF, B6 editor page).
* **Walk checks**: `documentClosingBandWalk` (new step, after `documentPrintRolesWalk`) covers B1 (a three- and a six-page document, Pages and the PDF print surface, the closing art and logo on the last page only, in the band), B2 (text after the band, no closing art) and B6 (the editor's "Closing band" page, its canvas zones, a dragged `closing-art` and its autosave).
* **Landing rebase**: onto `098a29dc4` (DG-542 slice A and DG-570 landed first, DG-542 took 1.94.0 / 4.73.0). Contract renumbered to API 1.95.0 / MCP 4.74.0; the reference regenerated.
* **Proof after the landing rebase** (on `2f2728362`): `documentClosingBandWalk` 43/43 in 79 s (B1 page view and PDF, three and six pages; B2; B6 with the drag and autosave); `document-closing-band.test.mjs` 9/9 (B3, B5); DB `hosted-design-review` 24/24 (B4) and `managed-mcp-design-area` 17/17; the 16 version-pin files with `managed-authoring-capabilities` and `managed-mcp-guide-size` 430/430; `mcp:reference --check` 0; ESLint, Prettier, `words:check`, `audit-ui` and `planning:check` 0.
* **Design gap (open, read in the code, not measured in a browser)**: a dragged (`rect`) closing zone keeps its centre as a share of the page box (`paintPageArt`), and band art is not clipped to the band. The editor's sample band sits about 60% down the sample page, so in a document whose closing band sits elsewhere a dragged closing picture can fall outside the band, over text above it. Anchored zones (the default) stay in the band. Follow-up: place a dragged closing zone by its share of the band, not of the page.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-06, DC-05. 4 milestone(s) ticked. (task board waived)

## 2026-12-09

* **Initialization**: Created roadmap item [item.md](item.md).
