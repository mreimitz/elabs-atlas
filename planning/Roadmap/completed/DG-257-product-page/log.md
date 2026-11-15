# Product page: defaults, people, attributes, assets, sub-products Update Log

## 2026-11-01

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04, DC-08. 9 milestone(s) ticked. (task board waived)

## 2026-10-31

* **Owner checkpoint answered**: The reading page lands; editing is built next. The missing-default hints ("No … yet · Set default") are hidden for everyone until editing brings real pickers, so a bare product shows its header alone. On a product page the top bar keeps its buttons and drops its folder path; the page's own trail stays. Copy reference copies DG-258's `::product{ref="ws/<id>"}` directive. The date reads "Updated 31 October 2026"; a link attribute shows its site's name. The other recommendations stand: presentation header with Open until DG-223, Edit shows the file beside the page, the asset title as the illustration caption, names and avatars without a role line, sentence-case fact names, a broken icon falls back to the product glyph. Used in stays hidden until the usage read lands. The walk's new single-trail check found that a phone, opened on a direct link, showed no trail at all (its closed navigation never loaded the Public folders); the page now loads them itself, as Move to… does.
* **Walk step**: `productPageWalk` proves the reading page in organization Light, organization Dark and at 390 px, the gallery lightbox, Show all, the phone jump to the facts and a bare product's missing lines. It found that the figure lightbox left focus on the page when it closed (the dialog has no trigger); the lightbox now returns focus to what opened it. Its screenshots showed that a sequence followed the order in which the pictures were read, not page order; the lightbox now sorts it into page order. The fixtures learned three server rules: a product icon must be an SVG image, a diagram illustration must be of kind illustration, and documents and images cannot be proposed for publication from Public › Products.
* **Reading page built (checkpoint)**: The product file opens on its reading page (header, illustration, documentation, presentation header with Open, gallery with the lightbox, people, facts, catalog link, sub-products, the maintainer's missing lines); Edit shows the file beside the page (no Form yet). Used in stays hidden until DG-258's usage read lands (client seam `src/managed/product/product-uses.ts`); the inline slide and Present wait for DG-223. The RS-22 design sources are now linked. Waits for the owner's review before editing starts.
* **Reconciled**: The tabbed page and the default-asset card grid are superseded by the owner's editorial one-page concept of 2026-10-31; the reading page is built first, editing is re-planned on the same composition. Depends also on DG-223 (presentation rendering) and DG-258 (the usage read for Used in). Status active.

## 2026-10-26

* **Initialization**: Created roadmap item [item.md](item.md).
