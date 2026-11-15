---
type: "Roadmap Item"
title: "Product catalog binding, the ::product directive and Used in"
description: "A product file's catalog key binds one Public catalog entry; publishing the product projects its default icon (and empty name and description) into that entry through the DG-129 administrator-write path, bindings are unique both ways, the catalog page and catalog_get link back to the product, and the Product page's Used in tab lists the diagrams and documents pinning the entry or any asset below the product."
tags: ["roadmap", "DG-258"]
timestamp: "2026-11-01T17:13:30Z"
status: "done"
depends_on: ["DG-256", "DG-129", "DG-155"]
milestone: "V2"
release: "v2"
---

# Product catalog binding, the ::product directive and Used in

## Goal

A product file's catalog key binds one Public catalog entry; publishing the product projects its default icon (and empty name and description) into that entry through the DG-129 administrator-write path, bindings are unique both ways, the catalog page and catalog_get link back to the product, and the Product page's Used in tab lists the diagrams and documents pinning the entry or any asset below the product.

## Why it matters

RS-22 owner decision 2026-10-26 (option A): every diagram that references the product's catalog entry draws the product's icon without a dialect change or a second reference form.

## Milestones

- [x] `catalog:` binds one Public catalog entry; a second product binding the same entry, or a second entry on one product, is refused at save with the owning product's name
- [x] Publishing the product file, or republishing its default icon's Image asset, projects the icon bytes (and empty name and description) into the bound entry through the DG-129 administrator-write path in the same transaction, with the catalog file's history naming the product; database tests for first binding, icon change, unbinding (entry untouched) and a trashed product
- [x] Catalog page and `catalog_get` show "Product: <name>" on a bound entry linking to the Product page
- [x] `::product{ref="ws/<product file>" show="card|icon|name"}` as a leaf in `document-references.mjs` with pin kind `product`, pinned like an image (live in the draft, as approved in the publication); drawn as a card (default icon, name, summary, link to the Product page), inline icon or name link in the editor, the preview, the published viewer and the PDF; `::include{part="documentation"}` of a product embeds its documentation default; the directive in the DG-224 presentation embed list; `reference_search want: "product"` returns the ready-to-insert directive and `document_write` accepts it (the DG-224 presentation embed list does not exist yet; [DG-224](../../DG-224-embeds-and-parts-diagram/item.md) adds `::product` to it when it is built)
- [x] Skills: `mcp/skills/atlas/references/documents.md` gains the directive and the documentation include; `.claude/skills/atlas-diagram` follows; examples parser-checked
- [x] Usage read: `GET /api/v1/products/{documentId}/uses` (`listProductUses`) and the MCP tool `product_uses` list the readable diagrams, components and documents that use the product via `::product`, its bound catalog entry or an asset below it, optionally with its sub-products, from the reference index and the catalog reference index (migration 058), with capped first-page counts and a sealed cursor
- [x] Used in block on the Product page (DG-257's facts column): the client method `get(productUsesPath(request), parseProductUsesPage, signal)` in `client.ts` and the block shown with its counts, representative links and View all
- [x] Gates: `pnpm gate --full`, the catalog database suites, one hosted walk step that binds a product and sees a diagram node draw the new icon (`productBindingWalk`)
- [x] Walk step for Used in: a product with a use of each kind shows them on its page, and a source the reader cannot open stays out (`productUsedInWalk`)

## Remaining

The binding (b4388573) and the usage read (542dd5c9) are on main. The Used in block on the Product page, its client method `productUses` and the walk step `productUsedInWalk` are this item's third commit: the server's counts in words, up to three links to different sources, and View all opening a read-only dialog that pages the whole list, with "Include sub-products" when the product has any. No uses, no block; a failed read keeps the heading and Retry. Every milestone is met once that commit is on main with its gates green; the item can then be retired.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-22-products-area/outputs/contract.md) (it wins over the [concept](../../../Research/RS-22-products-area/outputs/2026-10-26-products-area-concept.md)); the board `concept-board.html` beside the concept draws the page.

- Publishing a bound product rewrites the entry's icon through the DG-129 sequence as the system actor with the approver's identity in the audit row; a diagram node referencing the entry draws the new icon in the hosted walk (contract §9).
- A second product binding the same entry, and a second entry on one product, are refused with the names in the contract §3 messages.
- `::product` with `show` card, icon and name renders in the editor, the preview, the viewer and the PDF; the Markdown zip writes the name, summary and icon file (contract §10); `reference_search want: "product"` returns the directive; a restricted product renders the placeholder.
- Used in lists direct uses and, with the toggle, the subtree (contract §6 `listProductUses`).
- The MCP documents reference and `.claude/skills/atlas-diagram` describe the directive; the guide's examples are parser-checked.

## Linked research

- [RS-22](/Research/RS-22-products-area/topic.md)
