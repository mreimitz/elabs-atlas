---
type: "Roadmap Item"
title: "Create product from catalog entry and organization starter products"
description: "A Create product from catalog entry action makes the folder, the bound product file and an Image asset from the entry's icon in one step, and the Public starter content gains the organization offering as groups and products (Analytics with Analytics Cloud and its sub-products Answers Assistant, Analytics and Automation Service; Data Integration with Data Integration Cloud)."
tags: ["roadmap", "DG-259"]
timestamp: "2026-11-01T17:14:47Z"
status: "done"
depends_on: ["DG-256", "DG-258"]
milestone: "V2"
release: "v2"
---

# Create product from catalog entry and organization starter products

## Goal

A Create product from catalog entry action makes the folder, the bound product file and an Image asset from the entry's icon in one step, and the Public starter content gains the organization offering as groups and products (Analytics with Analytics Cloud and its sub-products Answers Assistant, Analytics and Automation Service; Data Integration with Data Integration Cloud).

## Why it matters

RS-22: the Products area is only useful once the existing 66 organization catalog entries can become products quickly and a fresh tenant shows the structure.

## Milestones

- [x] Create product from catalog entry (the catalog entry's action menu, "Create product from this entry", and the Products folder's Create menu, "From catalog entry…", which opens the reference picker scoped to the catalog): everything is checked first, then the folder and product file, the Image asset from the entry's icon and one revision binding the entry, as three steps (owner 2026-10-31, replacing "one transaction"), refusing an entry already bound
- [x] Starter content: groups Analytics (Analytics Cloud with sub-products Answers Assistant, Analytics, Automation Service) and Data Integration (Data Integration Cloud) as Public starter products with icons from the catalog, delivered once per tenant like the other starter groups (DG-109)
- [x] Gates: `pnpm gate --full`, the starter-content integration test, one hosted walk step creating a product from a catalog entry

## Acceptance criteria

Taken from the [contract](../../../Research/RS-22-products-area/outputs/contract.md) (it wins over the [concept](../../../Research/RS-22-products-area/outputs/2026-10-26-products-area-concept.md)); the board `concept-board.html` beside the concept draws the page.

- *Create product from catalog entry* checks the finished product file before any write, then makes the folder and product file, the Image asset from the entry's SVG and one revision naming the entry, the icon and the help link: three steps, each its own transaction (owner 2026-10-31, replacing "one transaction"). A step 2 or 3 failure answers the error with the created product's `documentId`; the product stays valid and editable without an icon, and its file never names an icon a failed step did not finish. A retry for the same entry creates no second product: in Public the slug is taken, and an already bound entry is refused. Works for an entry with its own SVG and for one drawing a `org-generic` icon.
- In Public › Products the action publishes nothing: no publication path publishes a document together with a draft Image it names, and none is added. The new product is a draft naming its draft icon, and the action answers no error. Approving the product first is refused (`product-draft-default`, `defaults.icon`, contract §3). A maintainer publishes both in three steps: (1) propose and approve the icon; (2) save the product again, unchanged, so its revision pins the icon's publication; (3) propose and approve the product. The starter seed publishes the icon between steps 2 and 3 of the create itself, so its products are published at once.
- The icon's bytes pass the Image upload's own check (`validateImageUpload`); a hostile SVG is refused. An icon the check refuses is no failure: the product gets no icon of its own and shows the entry's built-in icon (owner 2026-10-31, "Show catalog icon"; the earlier plan of a separate fixture icon for Automation Service is superseded). One resolver decides a product's icon for the page, Explorer tiles, sidebar and search: its own icon, else its bound entry's icon, else none. The server-held bytes path has no route and no MCP tool.
- "Analytics Cloud" finds the new `analytics-cloud` entry first: `org/cloud` (Analytics Cloud) loses the alias "Analytics Cloud" and keeps its name and other aliases; within one search rank an entry named exactly the query comes first (owner 2026-10-31).
- A fresh tenant shows the seed tree of the [catalog mapping](../../../Research/RS-22-products-area/notes/2026-10-26-catalog-mapping.md): Analytics › Analytics Cloud (Answers Assistant, Analytics, Automation Service) and Data Integration › Data Integration Cloud, each bound and iconed (Automation Service shows its entry's icon); an existing tenant receives it once (`starter_deliveries`, whose item key check migration 061 widens by the group `products`), and a second start delivers nothing.
- The release catalog gains the `analytics-cloud` entry, delivered to existing tenants by a startup correction with its receipt (contract §13). A tenant whose organization catalog file is already converted to a Public document gets the entry from the starter seed instead (supervisor 2026-10-31): the seed reads the published organization vendor file, writes nothing when `analytics-cloud` is there (a custom entry is kept), else appends the entry's release text without rewriting or reordering any other entry and publishes one revision as the seeding administrator (audit `{from: "starter-products", onBehalfOf}`), through an internal method with no route and no MCP tool. A stale base or failed precondition overwrites nothing: the starter group records `skipped` and retries on the next Public read. A disabled or already receipted seed publishes nothing.
- The action is `POST /api/v1/products/from-catalog` (`createProductFromCatalog`, contract 1.20.0): 201 `ProductFromCatalogCreated` with `icon` `own`, `catalog` or `none`, and `incomplete` naming a step 2 or 3 failure.

## Linked research

- [RS-22](/Research/RS-22-products-area/topic.md)
