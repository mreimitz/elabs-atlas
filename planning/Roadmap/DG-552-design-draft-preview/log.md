# Preview real content against a draft design Update Log

## 2026-12-18

* **Finding**: in the full walk, a theme package's page did not show a design just added to it. A page shown again from memory checks once for a newer version, but it set itself up twice and the second time skipped the check that the first had started. The check now stays owed until it finishes. The walk stays on the new design a moment before going back, which failed every time before the fix.
* **Finding**: the walk's read of the author's approved proposals stopped at the first 100; it now reads every page.
* **Version**: rebased after DG-541, so part 1 is API contract 1.87.0 (it was 1.86.0 above). It changes no MCP tool.

## 2026-12-17

* **Plan**: two deliveries. Part 1 is what an approver of a design proposal sees before deciding; the next release waits for it. Part 2 is the design owner's preview of a draft, the sample set, server images and PDF, and MCP.
* **Choice**: A, an overlay on every existing read (`?design-draft=`), is many routes and each a new way to show a draft to the wrong person. B, one answer that says how everything resolves once published, drawn by one component, was built: `GET /api/v1/proposals/{proposalId}/design-preview`. It returns no text of anybody's work; the browser reads each sample through that sample's own route.
* **Pass/fail, part 1**: (1) whoever may read the proposal sees each new or changed design, for a package every design its theme restyles too, light and dark; anyone else gets 404. (2) It is drawn on up to three pieces of work per group that this person may read; what takes the version and what is only an example say so. (3) The published view, the defaults and the counts are the same before and after. (4) Refused, unreadable, busy and failed each say why. (5) The preview does not open Approve: the impact report still does. Proof: database suites, `scripts/tests/design-review-browser.mjs` and the walk steps `designReviewWalk` and `designStartsWalk`.
* **Decisions, part 1**: a diagram or picture inside a slide stays a marked placeholder, as on the story map's cards; standalone diagrams and illustrations are drawn. Documents are always on light paper. The theme's fonts wait for [DG-549](/Roadmap/DG-549-theme-fonts/item.md).
* **Finding**: the walk showed a gap. A theme proposed on its own drew only diagrams and illustrations, although every published story and document design that follows it changes too. The preview now draws those as well ("Same design, new theme"), in a package or not. A design that pins the theme, or is held on an older major, keeps its look and is left out. What the proposal itself holds is never the part that the limit of 60 cuts. API contract 1.86.0.
* **Finding**: there is no server PDF of a document. It is laid out in the person's browser and printed from there; only stories and charts are drawn on the server. The 2027 update's 422 `render-failed` is reproduced in part 2 before a cause is named.
* **Finding**: at 1280 px the label of Approve ("Approve and publish version 1.1.0…") was cut off at the edge of its column. It wraps now.
* **Review**: a proposal decided while its Preview tab loads answers 409 `conflict`, and the tab says that it has been decided. A person who may not read the proposal still gets 404.

## 2026-12-05

* **Initialization**: Created roadmap item [item.md](item.md).
