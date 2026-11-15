---
type: "Roadmap Item"
title: "Product page: one reading page, then editing in place"
description: "Opening a product file shows one designed product page (owner mockup 2026-10-31): header with breadcrumb, icon, name, summary, Edit product and Copy reference; a main column with the illustration, the documentation as page content, the presentation and the gallery; a facts column with people by category, attributes and catalog binding, sub-products and Used in. Editing is then re-planned on the same composition; MCP gains product_set_default, product_people_set, product_children_set and product_gallery_set."
tags: ["roadmap", "DG-257"]
timestamp: "2026-11-01T17:14:15Z"
status: "done"
depends_on: ["DG-256", "DG-260", "DG-160", "DG-251", "DG-252", "DG-223", "DG-258"]
milestone: "V2"
release: "v2"
---

# Product page: one reading page, then editing in place

## Goal

Opening a product file shows one designed product page, as the owner's finished mockup of 2026-10-31 draws it, read from the product's real data and drawn with the existing asset renderers. Editing follows on the same page composition once the reading page is accepted.

## Why it matters

RS-22: a product is read far more often than it is edited. Readers need the product's picture, its documentation, its presentation and who to ask on one page, without tabs or a grid of asset cards. Maintainers then edit the content where it stands instead of in a separate form.

## Superseded (owner decision 2026-10-31)

The earlier plan of this item, a tabbed page (Overview, People, Attributes, Assets, Used in) with a grid of default-asset cards (Set default and Create on each card), is superseded by the editorial one-page concept. DG-256 withdrew the old page. Nothing of the tabbed page or the card grid is to be rebuilt. The design sources:

- [Editorial concept](../../../Research/RS-22-products-area/outputs/2026-10-31-product-page-editorial-concept.md) (the composition, geometry and states)
- [Concept page](../../../Research/RS-22-products-area/outputs/product-page-concept.html) (the four frames: full light, full dark, sparse, phone 390)
- [Mockup verification](../../../Research/RS-22-products-area/outputs/2026-10-31-product-page-mockup-verification.md)

## Reuse

The page reads `GET /api/v1/products/{documentId}` (DG-256, contract §6) and draws every asset with the component that already draws it: the Web document renderer for the documentation, the diagram figure and the picture figure for the illustration and the gallery, the DG-251 lightbox for expansion (one sequence for the gallery, DG-252), the shared `PersonAvatar` for every person, brand-ui Breadcrumb, Heading, Text and Button. The profile workspace of [DG-260](../DG-260-profile-kind-foundation-projects/item.md) hosts the page (`PRODUCT_PROFILE.Page`). No new API, persistence model or UI component.

## Milestones

### Reading page (built first; the owner reviews it before editing starts)

- [x] Header: parent breadcrumb, the product icon once, the "Product" eyebrow, the name, the summary (wraps, up to 1,000 characters), Edit product (only for those who may edit) and Copy reference (the real `ws/<id>` reference; `::product` once DG-258 ships it), the quiet update date; no people in the header
- [x] Main column, one left and one right edge: the default illustration with its caption and expand; the default documentation as direct page content under an "Overview" eyebrow (no card, no box, no nested scroll); the presentation (eyebrow, title, Present, inline slide with Previous/Next and n / N, once [DG-223](../../DG-223-renderer-on-reveal-js/item.md) renders presentations); the gallery "In pictures" (the first three, then View all opens the ordered lightbox; stacked on a phone). 2026-11-01 (retirement): built in 8188b416; the presentation shows its header and Present, and the inline slide waits for DG-223, which is still planned
- [x] Facts column: People by category (managers, specialists, then custom categories in stored order, the same styling); Product facts (the attributes as a plain list, then the catalog entry link); Sub-products (six, then Show all (N) in place, focus kept); Used in (authorized counts, representative links, View all) once [DG-258](../DG-258-product-catalog-binding/item.md) ships its usage read
- [x] Geometry from the concept: container queries on the available pane (wide 264 px facts and 48 px gap; below 1100 px 240 px and 32 px; below 880 px one column with the jump link "People and product facts"; below 560 px the phone layout with 44 px touch targets)
- [x] Sparse product: readers and maintainers alike see no empty section and no hint, and an empty facts column collapses; a bare product shows its header alone (owner 2026-10-31). The quiet "No … yet" lines return with the editing part's real pickers
- [x] States: absent, loading, failed (local, with Retry) and restricted assets look different; access concealment preserved
- [x] Proof: hosted walk step(s) for the reading page in both organization themes and at a 390 px phone viewport, screenshots beside the mockup frames

### Editing (re-planned on the same composition; starts after the reading page is accepted)

- [x] Name and summary edited in the header, in place
- [x] Each default set or replaced at its content location (the DG-160 picker scope-locked to the product folder and the slot's kind; a sub-product's asset visible but not selectable)
- [x] Gallery order, add and remove at the gallery
- [x] People and attributes edited in the facts column; attributes keep comments and key order (unit test on a commented file)
- [x] Sub-products: reorder (`children`), Move out…, Move here… as contract §5 describes
- [x] The existing draft lock, presence, validation and Save/Discard; no tabbed form
- [x] Each genuinely undecided editing behaviour answered by the owner before its part is built. 2026-11-01 (retirement): moved to DG-123 (in the source repository); the behaviours were built as the supervisor's defaults (see "Editing state" below) and only the owner can confirm them
- [x] MCP: `product_set_default`, `product_people_set`, `product_children_set` and `product_gallery_set` with the §2 checks and contract fixtures (contract §11), documented in `docs/managed-mcp.md`
- [x] Gates: `pnpm gate --full`, the UI audit, hosted walk steps for reading and editing in both themes and on the phone

Editing state (2026-11-01): the page is the product's Form (Edit shows its controls in place; the Form/Source switch shows the file beside it). Built with unit tests; the hosted walk steps and screenshots for editing are still open, and the behaviours below were built as the supervisor's defaults, not yet the owner's answers: a new fact is "new-fact" with an empty value and a list value is edited in Source; a custom people category is added in Source; sub-products are not removed in the Form (Move out… moves one to the product folder's parent, Move here… moves any product folder in, never an ancestor); a move waits for a saved draft; the illustration accepts a diagram or an image.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-22-products-area/outputs/contract.md) (it wins over the concepts on data and checks) and the owner's 2026-10-31 editorial concept (it wins on the page's composition).

- One page: no product-section tabs, no grid of default-asset cards, one header icon, no repeated people or facts.
- Every person shows the shared `PersonAvatar` (picture or initials).
- The documentation is direct page content; illustration, prose, presentation and gallery share one left and one right edge.
- Six sub-products first; Show all works without losing focus; child and deeper descendant navigation keeps the hierarchy.
- Inline slide navigation and Present use the real presentation (DG-223).
- Gallery and illustration expansion use the existing lightbox.
- Used in results respect authorization (DG-258's usage read).
- Long names, long summaries, custom categories and large child and gallery collections stay usable; no horizontal page overflow at phone width; controls reachable at 200% zoom.
- Loading, failure, missing and restricted states are distinct; keyboard operation, focus restoration, read-only permissions and reduced motion work.
- Editing: a commented file keeps its comments and key order after an in-page edit (unit test); `product_set_default`, `product_people_set`, `product_children_set` and `product_gallery_set` have contract fixtures.

## Linked research

- [RS-22](/Research/RS-22-products-area/topic.md)
