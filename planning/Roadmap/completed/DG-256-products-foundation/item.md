---
type: "Roadmap Item"
title: "Products area foundation: slot, product kind, hierarchy rules, MCP read"
description: "Public gains the fixed Products slot; a folder below it holding one product file (new kind product, bounded YAML descriptor with name, slug, summary, catalog, defaults, people and attributes) is a Product, products nest as sub-products to any depth with the same rules at every level, and the sidebar, Explorer, API and the MCP tools product_list and product_get show the whole tree."
tags: ["roadmap", "DG-256"]
timestamp: "2026-11-01T17:14:15Z"
status: "done"
depends_on: ["DG-260", "DG-129"]
milestone: "V2"
release: "v2"
---

# Products area foundation: slot, product kind, hierarchy rules, MCP read

## Goal

Public gains the fixed Products slot; a folder below it holding one product file (new kind product, bounded YAML descriptor with name, slug, summary, catalog, defaults, people and attributes) is a Product, products nest as sub-products to any depth with the same rules at every level, and the sidebar, Explorer, API and the MCP tools product_list and product_get show the whole tree.

## Why it matters

RS-22 (owner request 2026-10-26): presales needs one governed home per product whose defaults every diagram, document and deck reuses; this slice lays the storage and contract the Product page, catalog binding and seeding build on.

## Scheduling and the shared foundation

Owner decisions 2026-10-26 (10:03 and 10:55): Presentations v1 in production → Projects (RS-23) → Products. [DG-260](../DG-260-profile-kind-foundation-projects/item.md) builds the shared profile-kind foundation (registries and inspector, folder rules, page shell with source view, organizer, People, pickers, Home grid, search, pins, MCP read pattern and refusals) for the project kind; this item adds only what is product-specific and depends on DG-260 (which carries the DG-230 dependency).

## Reuse and spikes

[Kind-registry walk](../../../Research/RS-22-products-area/notes/2026-10-26-kind-registry-walk.md): one registry entry plus the `product-descriptor` format at four switch sites; the client registry is a compile error until described. Build the inspector on `image-descriptor.mjs`, the migrations on 030 and 036, the refusal on `refuseImageKind`, the page shell on the Image asset page.

## Milestones (re-based on DG-260, 2026-10-26)

Milestones the foundation already delivers are struck and kept for the record; the remaining ones are this item's scope.

- [x] Migration adds the fixed Public slot `public-products` (named Products) as migration 036 did for Documents, with `PUBLIC_AREA_CHILDREN`, the slot enum in `schema/managed-api.v1.json` and `docs/managed-platform-contract.md` extended; upgrade suite from the previous schema
- [x] (via DG-260, only the product key table and its fixtures remain) Asset kind `product` in `asset-kinds.mjs` (`format: product-descriptor`, `references: follow`, `personalRootSlot: personal-documents`, `proposalSlots: [public-products]`, refused in every other fixed slot) and `product-descriptor.mjs`: bounded, alias-free inspection of name, slug, summary, catalog, defaults, gallery (ordered Image assets below the folder, title and caption from the asset), children (the sub-products' product files in authored order; unlisted children append by name), people and attributes per RS-22 §2, with unit tests for every diagnostic
- [x] Server rules with database tests: at most one product file per folder (409 `product-file-taken`), product folders may contain product folders recursively (sub-products of sub-products; the same rules at every level), a default must name a readable document of the matching kind below the product folder, people subjects must be known active persons, slug unique across Public/Products at approval; a product folder's name follows the product file's `name` on save and the folder's own rename is refused; a folder move of a sub-product updates both parents' `children` in the same transaction
- [x] API: product tree read (`GET /api/v1/products`, or the folder routes extended with `product` metadata) and the product file resolved (defaults with titles and kinds, people with display names), both authorized by the folder's policy; contract versioned additively
- [x] Browser: Products section in the sidebar and Home with the `Package` icon; a product folder draws the product's default icon and opens its product file; Create menu offers Product (folder plus product file) inside Products. Owner decision 2026-10-31 ("land the base, page later"): until the redesigned product page exists a product folder opens as an ordinary folder in the explorer, and its product file opens as its YAML alone. 2026-11-01 (closure): met. Products in the sidebar and Home (d4eb920e, walk step `productsWalk`); New product… (`scripts/tests/product-create.test.mjs`); a product folder's name in the sidebar, a double-click in the Explorer and Enter or a double-click in its columns open the product page (`profilePageOf`, `scripts/tests/managed-asset-kinds-client.test.mjs`, `productsWalk`, `productTreeWalk`). Not met: the sidebar draws the `Package` glyph for a product folder, not the product's default icon (the product page and `::product` embeds draw it)
- [x] **Superseded by [DG-257](../DG-257-product-page/item.md) (the product reading page, 8188b416); not delivered here.** **Not met; moved to the product page redesign (owner decision 2026-10-31).** The owner rejected the cards-and-tabs page below: the redesign is one page with the icon only in the header, the documentation rendered as text on the page and the illustration and presentation shown inline, no tabs and no slot cards, and a mockup comes first. The page built for this milestone was removed from the branch before landing; the text below is kept for the record. (via DG-260; product-specific parts only) Product page, read view, as drawn in RS-22 `concept-board.html` chapters 01, 02 and 04: a product folder and `#m/doc/<product file id>` open the page (one more kind in the document view's switch); header with default icon, name, summary, breadcrumb through groups and parent products, status chip and the asset actions; Overview with the four default cards (preview, title, kind), the Pictures strip (gallery thumbnails with title and caption; the large carousel view arrives with DG-251, until then the thumbnail opens the Image asset), Sub-products, People by category with display names, Attributes table and the bound catalog reference; Edit opens the source view: the YAML editor with the descriptor's diagnostics inline and the read view re-rendering beside it; phone layout per chapter 05
- [x] (via DG-260; product-specific parts only) Search: `searchIndexText` folds a product file (name as title; slug, summary, attribute keys and values, people categories as body), `document_search_text` rows written as for every kind, hits with `kind: "product"` and the `Package` glyph in the sidebar search, Home and the Explorer (kind filter gains Product); `reference_search` `want: "product"` and `want: "any"` list the products the person may read. 2026-11-01 (closure): `searchIndexText` (`scripts/integration/managed-product-search.test.mjs`); `reference_search` (b4388573, `scripts/integration/managed-mcp-documents.test.mjs`); hits as kind `product` with the product glyph in Home, the Explorer and the command palette (`scripts/tests/managed-asset-kinds-client.test.mjs`, `scripts/tests/command-palette-model.test.mjs`, the database test in `scripts/integration/managed-products.test.mjs`). The Explorer has no kind filter for any kind; Product was added to the existing kind filters (the reference picker, Home's recents)
- [x] (via DG-260; product-specific parts only) References, outward: `references: follow` derives one pin per `ws/` reference in `defaults`, `gallery` and `children`; pin kind `product` in the dependency-kind checks and in `reference_edges_of()` (migration modelled on 030); Used in on the pinned assets names the product; a Public product whose default is an unpublished asset is refused at publication with the asset named. 2026-11-01 (closure): pins (migration 057, `scripts/integration/managed-products-migration.test.mjs`); Used in on a pinned asset lists the product as kind `product` (`server/managed/used-in-services.mjs`, `scripts/tests/managed-used-in.test.mjs`, `scripts/integration/managed-products.test.mjs`); the unpublished-default refusal (d4eb920e) now names the asset by `ws/<id>` and, for an approver who may read it, its title (`scripts/tests/managed-approval-refusal.test.mjs`, `scripts/integration/managed-products.test.mjs`)
- [x] MCP: `product_list` and `product_get` acting as the person; the kind-neutral tools (`diagram_rename`, `diagram_move`, `diagram_trash`, `deleted_restore`, `history_*`, `proposal_submit`, `published_read`) take a product file as any document; `diagram_read`, `diagram_write`, `compose_*`, `spec_compile` and `layout_report` refuse it before any read ("This is a product file, not a diagram: use product_get and product_set_default."); contract fixtures as DG-227 requires; `workspace_tree` shows Products with `proposalKinds`; `spec_guide kind product` returns the contract; documented in `docs/managed-mcp.md`
- [x] Skills: the maintained MCP skill `mcp/skills/atlas/SKILL.md` puts products into the mandatory reuse order (components → product → catalog → custom, with `product_list` / `reference_search want product` and the bound entry as the node reference); `.claude/skills/atlas-diagram` points at it and `.claude/skills/atlas-change` lists the product kind among the asset kinds a cross-cutting change must carry; the guide's examples parser-checked
- [x] Gates: `pnpm gate --full`, the database suites the change reaches, one hosted walk step that creates a product with a sub-product and a sub-sub-product and reads the tree back. 2026-11-01 (closure): walk step `productTreeWalk` (21p5b) reads the tree back through the API, the sidebar's chevrons, the product page's trail and the Explorer's columns in both themes and at phone width; `pnpm gate --full` and the merged run wait for the merge. 2026-11-01 (retirement): everything landed on main (last landing 94d23ce3); the proof recorded in DC-04 and DC-08 under DG-256 is what was observed, and `gate --full` on 94d23ce3 and the full browser walk on 47633d0f were still running, so their results are not claimed

## Status (2026-10-31)

Branch `wp/DG-256-products` delivers migrations 056 and 057 with their upgrade suite, the product key table, the §3 and §5 server rules with one database test per row (`scripts/integration/managed-products.test.mjs`), `GET` and `POST /api/v1/products` and `GET /api/v1/products/{id}`, the MCP tools, the skills, and the browser base: Public › Products in the sidebar, Home's Products tile, the Explorer's product tiles with their summary, and New folder… and New product… in the New menus. Walk step `productsWalk` (21p5) creates product, sub-product and sub-sub-product, checks Home's tile, the Explorer tile and the New menu in both themes and at phone width, and reads the tree back through `product_list`.

Owner decision 2026-10-31 ("land the base, page later"): the cards-and-tabs product page was rejected and removed before landing. Until the one-page redesign is built (a mockup first), a product folder opens as an ordinary folder in the explorer and a product file shows its YAML alone. Still open, so the item stays active: the product page (redesign), the breadcrumb through sub-product folders the sidebar has not loaded, the Explorer kind filter for Product, Used in on pinned assets (with DG-258), and the walk's source edit with an inline diagnostic (edit mode is DG-257).

Closure (2026-11-01): the product page is DG-257's (8188b416) and a product folder now opens it; search, Used in and the named refusal are met (see the milestones). Gaps left: the trail falls back to the parent product alone while the folder index has not loaded (one step only; `productTreeWalk` checks the full trail of a sub-sub-product once it has), and the sidebar draws the `Package` glyph rather than the default icon.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-22-products-area/outputs/contract.md) (it wins over the [concept](../../../Research/RS-22-products-area/outputs/2026-10-26-products-area-concept.md)); the board `concept-board.html` beside the concept draws the page.

- Every fixture in `scripts/tests/fixtures/profile-descriptor/product/` passes through `inspectProductDescriptor` byte-exact (contract §2, §14).
- Every row of the contract §3 table has a database test; the one-per-folder refusal is proven at create, copy, move, import, restore and approval.
- The two product migrations (contract §13) have upgrade suites from the previous schema; a tenant upgraded from schema 44 shows Public › Products on the next administrator visit.
- `GET /api/v1/products` returns a three-level tree in authored order; `getProduct` resolves defaults, gallery, children, parent and people (contract §6).
- A product's name change renames its folder; the folder's own rename is refused (contract §5).
- Search finds a product by slug and by an attribute value, never by a subject id (contract §7).
- A document that embeds the product's default icon lists the product under Used in; moving that icon out of the product folder shows the DG-132 warning (contract §8).
- The hosted walk creates product → sub-product → sub-sub-product, opens each page in both themes and on the phone, edits the source with one diagnostic shown inline, and reads the tree back through `product_list`. (2026-10-31: the page checks wait for the redesigned page; the walk checks create, the tree read back, Home's tile, the Explorer tile and the New menu.)
- `diagram_read` on a product file is refused with the contract §11 sentence before any read; the MCP skill's reuse order names products.

## Linked research

- [RS-22](/Research/RS-22-products-area/topic.md)
