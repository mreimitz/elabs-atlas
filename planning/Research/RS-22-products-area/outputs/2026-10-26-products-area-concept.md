---
type: "Research Output"
title: "Products area: concept"
description: "Research output of RS-22 (the concept board beside this file draws the Product page): the Products slot of the Public area, the product folder and its one product file, sub-products, the YAML contract with defaults, gallery, children, people and attributes, organizing the sub-product hierarchy, search, references, MCP and skills, the catalog binding that gives diagrams the product's icon, the Product page, governance, MCP tools, the delivery slices and the owner decisions of 2026-10-26."
tags: ["research", "RS-22"]
timestamp: "2026-11-11T09:00:07Z"
status: "final"
---

# Products area: concept

Status: concept written 2026-10-26 and accepted in direction by the owner the same day; nothing here is implemented. The DG items it names are allocated in the V2 backlog.

## 1. What a Product is

A **Product is an ordinary folder below Public › Products that holds exactly one product file** (a document of the new kind `product`). Nothing new at the storage level: folders already provide hierarchy, permissions, publication (DG-126, DG-134, DG-181) and sidebar rows.

- `Products` is the seventh fixed Public slot, `public-products`, created by a migration that follows migration 036 (Documents): one fixed child of the Public root, owned by the Public owners, permanent, administrator-managed, readable by everyone. The sidebar shows it as its own section with the `Package` icon, and Home gets a Products page beside Components, Templates and Catalog (decision 15): the tree as tiles with icon and summary, breadcrumb drill-down, built on the Explorer grid component.
- A folder below the slot **without** a product file is a **group** (`Data Integration`, `Analytics`): a plain folder for arranging the offering.
- A folder **with** a product file is a **Product**. The Explorer and sidebar draw it with the product's default icon (the `Package` icon until one is set) and open the Product page instead of the folder listing.
- **Sub-products (owner decision 2026-10-26).** A product folder may contain product folders, **recursively**: Analytics Cloud is a Product, Answers Assistant, Analytics and Automation Service are Products inside it, and Analytics may itself hold Analytics Server Mobile and the organization Reporting. The rules are the same at every level: each product orders its own direct children (`children`, §2), its Sub-products card shows those direct children with their own sub-product counts, the breadcrumb runs through every ancestor product, and `product_list` returns the whole tree. Every product file is complete on its own: a sub-product inherits nothing from its parent except its place in the hierarchy (the breadcrumb). The parent's Product page lists its sub-products in a Sub-products card; the parent's assets are the parent's, not the children's. There is no depth limit beyond the folder depth Atlas already allows. **Organizing the hierarchy (owner request 2026-10-26)**: the order of a product's children is authored in its product file (`children`, §2); re-parenting, promoting a sub-product to a group and demoting a product under another are the ordinary folder move (the Move dialog with `move-preview`, Explorer drag and batch move of DG-154, the DG-132 lock-out warning, the co-owner rules), reached from the Sub-products card as *Move here…* and *Move out…*; a new sub-product is the Create menu's Product action inside the folder; a product folder's name follows the product's `name` (saving a changed name renames the folder in the same step, and the folder's own Rename is refused for a product folder with "Rename the product instead").
- Everything else below a product folder is that product's **assets**: diagrams, documents, Image assets, illustrations and presentations, in any sub-folders the maintainer likes (a product may use folders such as `Illustrations/` or `Decks/`; a folder below a product that is not a product is just a folder).
- Server rules, refused with 409 `conflict` like `catalog-slot-taken`: at most one product file per folder (`product-file-taken`); a product file may be created, copied, moved, imported or proposed only into a folder below Public/Products or into the Personal area (`refusedSlots` carries every other fixed slot); a product file cannot be moved out of its folder while assets still name it as their product (the folder moves instead, taking its assets).

```text
Public
└─ Products                         (fixed slot public-products)
   ├─ Analytics                     (group)
   │  └─ Analytics Cloud                 (Product: product file + assets)
   │     ├─ product.yaml
   │     ├─ analytics-cloud-icon         (Image asset, SVG)
   │     ├─ Analytics Cloud overview     (presentation)
   │     ├─ Answers Assistant            (sub-product)
   │     │  ├─ product.yaml
   │     │  └─ ...
   │     ├─ Analytics          (sub-product)
   │     │  ├─ product.yaml
   │     │  ├─ Analytics Server Mobile     (sub-sub-product)
   │     │  └─ the organization Reporting        (sub-sub-product)
   │     └─ Automation Service           (sub-product)
   └─ Data Integration              (group)
      └─ Data Integration Cloud          (Product)
```

## 2. The product file (asset kind `product`)

One more entry in `server/managed/asset-kinds.mjs`: `format: "product-descriptor"`, `mediaType: application/yaml`, `maxBytes` 16,000, `references: "follow"` (the server derives one pin per `ws/` reference, as documents do under DG-137), `dependencySource: null` in the first slice, `compare: "yaml"`, `personalRootSlot: "personal-documents"`, `proposalSlots: ["public-products"]`. A bounded, alias-free inspector (`product-descriptor.mjs`, modelled on `image-descriptor.mjs`) validates the exact text. Fixed keys plus one free map:

```yaml
name: Analytics Cloud                          # required, ≤ 200 characters
slug: analytics-cloud                          # required, [a-z0-9][a-z0-9-]*, unique below Public/Products
summary: One platform for data integration, analytics, automation and AI.   # ≤ 1,000 characters
catalog: catalog/<org>/analytics-cloud          # optional: the catalog entry this product binds (§3)
defaults:                                 # each optional; each a ws/<document id> below this folder
  icon: ws/0d4c…                          # an Image asset holding an SVG
  illustration: ws/7a21…                  # an illustration diagram or an Image asset
  documentation: ws/c9e0…                 # a document (kind doc), normally a product description
  presentation: ws/5b7f…                  # a presentation
gallery:                                  # ordered product pictures: Image assets below this folder
  - ws/3e1a…                              # title, alt, caption and credit live on the Image asset
  - ws/9c02…
children:                                 # the sub-products in authored order: their product files
  - ws/a1b2…                              # Answers Assistant
  - ws/c3d4…                              # Analytics
  - ws/e5f6…                              # Automation Service
people:                                   # categories; the two below ship, any other key is a custom category
  product-manager:
    - subject: 8f3a…                      # Atlas subject id; display name resolved on read
  specialist:
    - subject: 12bc…
    - subject: 77de…
attributes:                               # free map, ≤ 64 keys; values scalars or lists of scalars, ≤ 2,000 characters each
  lifecycle: GA
  pricing-unit: capacity
  help: https://help.example.com/en-US/cloud-services/
```

Rules the inspector and the save enforce:

- A default must name a document **below the product folder** (owner decision 2026-10-26: strict, so a product publishes, moves and is trashed as one unit) and of the matching kind: `icon` an Image asset whose object is SVG; `illustration` a diagram of kind `illustration` or an Image asset; `documentation` a document; `presentation` a presentation. A wrong kind, a document elsewhere, or a trashed document is an error diagnostic at the key's path; the page shows it on the card.
- `gallery` (owner request 2026-10-26) is an ordered list of at most 64 `ws/` references to Image assets below the product folder; the picture's title, alt, caption and credit are the Image asset's own fields (DG-145), so nothing is duplicated and the same asset reads the same in a document. A reference that is not an Image asset, is outside the folder, or appears twice is an error at its index. The Overview shows the pictures as a strip with title and caption; a click opens the RS-20 large view with the caption below, as a carousel over the whole gallery. Edit mode adds a picture (pick below the product, or upload, which creates the Image asset in the product folder and asks for title and caption), reorders by drag and opens the asset's caption fields.
- `children` is the ordered list of the sub-products' product files (`ws/` references, at most 256, each a product file in a direct child folder of this product). Children that exist but are not listed append after the listed ones, by name; a listed reference that is not a product file in a direct child folder is a warning, and the save drops it with a notice (a child moved elsewhere). A folder move of a sub-product updates both parents' lists in the move's transaction: the old parent drops it, the new parent (if a product) appends it. The sidebar, the Explorer, `product_list` and the Sub-products card all show children in this order.
- `people.*[].subject` must be a known, active person (the rule the comments' `/people` route and mentions use); an unknown id is 400 at save, like a mention. The people lists are **informational** (owner decision 2026-10-26): they grant nothing. The People tab offers *Make co-owner* for a listed person who is not yet a co-owner of the product folder. People listed under `product-manager` receive owner-style notifications (decision 11): an inbox entry when the product file or one of its default assets is published, email per the DG-150 opt-in.
- Unknown top-level keys are errors; unknown keys under `attributes` are the point of the map. Comments and key order are preserved: the page edits the text through the same preserving YAML path diagrams and catalog files use.
- The product file's document title follows `name` on save (decision 16).
- `slug` is unique across Public/Products at publication (approval refuses a duplicate with the owning product's name); in Personal it is checked only against Public.

## 3. Diagrams draw the product's icon: catalog binding

Diagram nodes reference `catalog/<org>/<slug>` today, and `catalog/<org>.yaml` already lists 66 the organization products. The Product therefore meets the catalog rather than replacing the node reference. Options compared:

| Option | How | Verdict |
| --- | --- | --- |
| **A. Bind to a catalog entry (chosen, owner decision 2026-10-26)** | `catalog:` names the entry. When the product file is published (or its default icon's Image asset is republished), the server rewrites that Public catalog entry's icon to the product's icon bytes and fills an empty `name`/`description` from the product, through the DG-129 administrator-write path (a new revision of the owning Public/Catalog document, published at once, audited) | No dialect change; published diagrams keep valid pins; products of other vendors that are not modelled as Products keep their catalog entries untouched |
| B. New node reference `product/<slug>` | The compiler resolves the product to icon and name | Two reference forms for one thing; existing diagrams gain nothing; every pin and reference-index rule would need a second form |
| C. Products generate the vendor catalog file | `catalog/org` becomes a projection of the Products tree | The right end state once the whole offering is modelled; premature while Products hold a handful of entries |

Details of A:

- The projection runs in the publication's transaction as the server (system actor, audited with the approver's identity; decision 6, an explicit exception to DG-129's administrator-only catalog writes, limited to the bound entry's icon and its empty name and description) and writes the icon through the catalog image path. The catalog file's history shows the change as "icon from product Analytics Cloud".
- A product may bind at most one entry, and an entry at most one product (second binding refused at save with the owning product's name). Unbinding leaves the catalog entry as it is.
- `catalog_get` and the catalog page show "Product: Analytics Cloud" on a bound entry, linking to the Product page.
- Direction C stays recorded: when every entry of a vendor is bound, the vendor file can become generated; nothing in A prevents it.

## 4. The Product page

Owner decision 2026-10-26: the product gets its **own page, one more asset tab kind** beside diagram, document, image and presentation, not a YAML block in the catalog's context panel. The product is an asset in Public › Products, so `#m/doc/<product file id>` opens it the way the page already chooses an editor by kind, and the draft lock, history, compare, comments, access and trash come with it; Product Managers reach it from the sidebar without opening the catalog; and the context panel is the element RS-16 is thinning out. The catalog only ever shows a back-link on a bound entry (§3).

The design is drawn in `concept-board.html` beside this file (captures: `2026-10-26-product-page-board.png`, `-read-view.png`, `-edit-mode.png`): chapter 01 the sidebar and Explorer, 02 the read view (the DG-256 minimum), 03 edit mode with the Set-default picker and the People and Attributes tabs (DG-257), 04 the source view with inline diagnostics beside the live preview, 05 the phone layout and the catalog back-link.

It grows in two steps. **DG-256** ships the read view (header plus the Overview as cards: defaults, sub-products, people, attributes, the bound entry) and, behind Edit, the **source view**: the YAML editor with the descriptor's diagnostics inline and the read view re-rendering beside it on every keystroke. **DG-257** turns the read view into the editing surface (the tabs and pickers below) and keeps Source as a toggle.

Opens from the sidebar or Explorer (the product folder) and by deep link, the page choosing the Product editor by kind as it does for Image assets and presentations. It follows the UI standard of RS-16: tabs, not one long screen.

- **Header**: default icon (or `Package`), name, breadcrumb through groups and parent products, status chip (published / draft / proposal open), Edit, the usual asset menu (history, comments, access, trash).
- **Overview**: four default cards (Icon · Illustration · Documentation · Presentation), then the Pictures strip (the gallery, §2), each showing the current default with a preview (the SVG, the illustration thumbnail, the document's title and summary, the deck's first slide) and *Set default* (a picker limited to assets below the product folder, grouped by kind) or *Create* (starts the matching asset in the product folder: SVG upload → Image asset; a product-description document from the Public/Templates product description; a presentation from the default brand template). A Sub-products card lists child products with icon and summary in authored order; in edit mode it is the organizer (board chapter 04b): drag to reorder, a row menu with Open, Rename… and Move out… (the Move dialog on the child's folder), and the card actions New sub-product (the Create menu's Product action) and Move here… (the DG-160 picker scoped to Public › Products, kind product, then the ordinary folder move). Re-parenting never happens by drag inside the card. A Parent card names the parent product when there is one.
- **People**: one section per category with avatars and display names, the people picker of the comments' `/people` route, add and remove, *Add category*, *Make co-owner*.
- **Attributes**: a key/value table (add, rename, delete; list values as chips) and the YAML source toggle every asset has; the two views edit the same text.
- **Assets**: the product folder's contents as the Explorer lists them, filtered to this folder and its sub-folders, with the default assets marked.
- **Used in**: diagrams, documents and presentations that pin the product, its bound catalog entry or any of its own assets, from the reference index (schema 27), grouped by kind, newest first; an *Include sub-products* toggle rolls the subtree up (decision 19).

Edit mode uses the draft lock and presence of DG-204. Saving writes one revision of the product file; the cards never write other assets.

### 4.1 Reuse map (owner instruction 2026-10-26: do not reinvent UI)

Every control on the page is an existing or already planned Atlas component with a scope or target changed; the implementer builds nothing from the list below anew.

| Need | Reuse | Status |
| --- | --- | --- |
| Pictures strip and grid, phone stacking | the DG-252 gallery views (`grid`, `strip`) of RS-20, fed with the `gallery` list instead of a directive body | planned |
| Large view with caption below, carousel across the gallery | DG-251 `FigureLightbox` on `ExpandDialog` with brand-ui `Carousel` | planned |
| Pick an existing asset for a default or a picture | the DG-160 reference picker dialog (tree, full-text search, kind filter, preview), opened with its scope locked to the product folder and its kind filter preset (Image asset for icon and pictures; illustration or Image asset; document; presentation); sub-product assets listed but not selectable | active |
| Upload pictures or an icon | DG-157 `media-upload-dialog` (several files, progress, paste) with a target mode "as Image assets into this folder" beside its document-Media mode, creating Image assets through the DG-145 path; the title and caption prompt is the Image asset's own form | done |
| Title, alt, caption, credit of a picture | the Image asset editor (DG-145); "Edit caption" opens it in a dialog | done |
| Crop, resize, align | DG-161 media editor: not needed, it is per embed | — |
| People picker | the comments' `/people` picker (DG-207/DG-208) | done |
| Make co-owner | the Access dialog's grant service (DG-134) | done |
| Folder lists in dialogs | `DestinationList` from the move dialog, as `image-promote-dialog` already does | done |
| Header, tabs, cards, chips, status | brand-ui primitives already used by the document, settings and reviews pages; the asset menu, history, comments and access of every asset | done |
| Explorer tile, sidebar row, search hit | the existing folder and document rows with the product's icon and the `Package` glyph | done |

New, built once: the **organizer**, an ordered list with drag to reorder, remove, and swap (replace one entry through the picker), used for the gallery and, with a row menu instead of remove, for the sub-products. DG-252 plans no authoring UI for the document `:::gallery` directive (it is written in Markdown), so the organizer is one component the document gallery's inspector takes over afterwards (a DG-252 follow-up, not part of RS-22).

## 5. Governance: nothing new

- **Maintainers are the co-owners of the product folder** (DG-134): they create, rename and arrange folders below it, edit the product file and its assets, propose and self-approve (audited). A sub-product folder has its own co-owners, inheriting the parent's by the ordinary grant inheritance.
- Anyone else: clone to Personal, edit, propose into the product folder (DG-128); a whole new product, with its assets, arrives through *Publish folder to Public* (DG-181) with the product folder as the source and a group or product folder as the destination.
- Administrators manage the slot itself; below it, the co-owners of a level create groups and products inside it (decision 10), and the creator is the first co-owner.
- Trash, restore, history, compare, comments and views work as for every asset; trashing the product file turns the folder back into a group until it is restored.

## 6. MCP

Tools of the acting person: `product_list` (the whole tree below Public/Products, or below one folder, to any depth, each node `{folderId, productFileId, name, slug, icon, summary, children}` with `children` in authored order, groups as nodes without a product file), `product_get` (the product file resolved: defaults with titles and kinds, the gallery with each picture's title and caption, people with display names, attributes, bound catalog entry, used-in counts), `product_set_default` (`{kind, documentId}` with the §2 checks, writing a new revision), `product_people_set` (`{category, subjects}`), `product_children_set` (`{documentIds}` in order; re-parenting stays `diagram_move` / the folder move). `workspace_tree` shows Products with `proposalKinds` on product folders; `spec_guide kind product` returns the §2 contract; `catalog_get` names the bound product.

## 7. Delivery slices

| Item | Scope | Depends on |
| --- | --- | --- |
| DG-256 Products foundation | Slot and migration; `product` kind and inspector; one-per-folder and nesting rules; API contract (`schema/managed-api.v1.json`, `docs/managed-platform-contract.md`); sidebar section and Explorer rendering; `product_list` / `product_get`; database tests; a walk step opening a product | DG-126, DG-134, DG-181 (done) |
| DG-257 Product page | Tabs, default cards with pickers and Create actions, People with picker and Make co-owner, Attributes with YAML parity, Assets, Sub-products; `product_set_default`, `product_people_set`; walk steps in both themes and on the phone | DG-256, DG-204 |
| DG-258 Catalog binding and Used in | `catalog:` binding, icon projection into the Public catalog entry at publication, uniqueness both ways, catalog page and `catalog_get` back-link, Used-in tab from the reference index | DG-256, DG-129 |
| DG-259 Product seeding | *Create product from catalog entry* (folder, product file bound to the entry, Image asset from the entry's icon); starter groups for the organization offering (Analytics with Analytics Cloud and its sub-products; Data Integration) as Public starter content | DG-256, DG-258 |

## 8. Search, references, MCP and skills (owner instruction 2026-10-26)

The Image asset (DG-145) already went through all four; the product kind follows its path.

**Search (DG-245 index, schema 44).** A product file gets its `document_search_text` rows like every document: `title_text` is `name`; `body_text` is what `searchIndexText` in `src/spec/search-fields.ts` folds for the kind: `slug`, `summary`, every `attributes` key and value, the people categories (names are resolved at read and never indexed). Hits carry `kind: "product"` and the `Package` glyph in the sidebar search, Home, the Explorer (whose kind filter gains Product) and `reference_search`. Searching a product's name also finds its assets through the ordinary folder path. `catalog_search` and the catalog page show the bound product on an entry (§3).

**References, outward (the product pins its assets).** `defaults.*`, `gallery` and `children` are `ws/` references, so the kind uses `references: follow` (DG-137): the server derives one pin per distinct reference at every create and save, with the pin kind `product` added to the dependency-kind checks and to `reference_edges_of()` of the reference index (migration like 030 for `image`). That gives, with no new code: Used in on every asset ("default icon of Analytics Cloud"), the change notifications and reader marks of DG-150/DG-210 when a default's asset is republished, the DG-132 lock-out warning when an asset is moved where the product's readers cannot follow, and the publication rule that a Public product cannot pin a draft (its defaults must be published assets below it; a draft default is a diagnostic at publication, not at save).

**References, inward (documents and presentations embed a product).** One new directive, `::product{ref="ws/<product file>" show="card|icon|name"}` (default `card`): a card with the default icon, name, summary and a link to the Product page and nothing else (decision 18), drawn in the editor, the preview, the published viewer and the PDF (the Markdown zip writes name, summary and the icon file with a relative link, as DG-155 does for Image assets; decision 20); `icon` draws the icon inline at text height, `name` the name as a link. It is a leaf in `document-references.mjs` with pin kind `product`, pinned like an image (live in the draft, as approved in the publication), and `::include{ref="ws/<product>" part="documentation"}` embeds the product's documentation default as the include it already is. A presentation gets the same directive through the DG-224 embed list. Diagrams never reference a product directly: they keep `catalog/` references and get the icon through the binding (§3, option A).

**MCP (contract versioned additively, fixtures as DG-227 requires).** `product_list`, `product_get`, `product_set_default`, `product_people_set`, `product_children_set` (§6); `reference_search` takes `want: "product"` and returns the products the person may read with the ready-to-insert `::product` directive, and `want: "any"` includes them; `document_create` and `document_write` accept the directive; `workspace_tree` lists Products with `proposalKinds: ["product", …]`; `diagram_rename`, `diagram_move`, `diagram_trash`, `history_*`, `proposal_submit` and `published_read` take a product file as any document; `diagram_read`, `diagram_write`, `compose_*`, `spec_compile` and `layout_report` refuse it with "This is a product file, not a diagram: use product_get and product_set_default." before any read (the `refuseImageKind` pattern); `spec_guide kind: "product"` returns the §2 contract and the page's rules.

**Skills.** The maintained MCP skill (`mcp/skills/atlas/SKILL.md`, a hand-installed package today; serving it from the hosted server is planned in DG-333) changes in two places: the mandatory reuse order becomes components → **product** (find the product with `product_list`/`reference_search want product`; its bound catalog entry is the node reference and carries the product's icon; its defaults name the documentation and deck to reuse) → catalog → custom; and the documents reference (`references/documents.md`) gains the `::product` directive and the documentation include. `.claude/skills/atlas-diagram` points at those sections; `.claude/skills/atlas-change` lists the product kind among the asset kinds a cross-cutting change must carry (search fields, reference index, MCP refusals, exports). The skill texts change in the same DG as the tool they describe, with the guide's examples parser-checked as DG-227 does.

## 8a. Owner decisions of 2026-10-26

Second round (09:45, intake questions):

6. **Catalog projection** runs as the server on publication of the product (system actor, audited with the approver's identity, like the startup icon corrections): an explicit exception to DG-129's administrator-only catalog writes, limited to the bound entry's icon and empty name and description.
7. **Drafting**: a product is drafted as a folder in the Personal area (Personal › Documents may hold product folders; the Explorer and sidebar render them there as products) and reaches Public through *Publish folder to Public* (DG-181, whose in-folder `ws/` rewrite covers `defaults`, `gallery` and `children`); co-owners of a Public product edit it in place.
8. **Trash and move** keep folder semantics: a product's whole folder, sub-products included; restore brings everything back.
9. **Priority** (amended 10:03): the Products track starts after the UI review (RS-16) and collaboration (RS-17) items **and after the first version of Presentations (DG-223…DG-230) is in production** — presentations are half built and not live yet; DG-256 depends on DG-230. DG-257 waits for DG-160, DG-251 and DG-252 in any case. A consequence: `defaults.presentation` and the product's presentation pins land on a presentation kind that is already pinnable (DG-224), so DG-256 widens nothing for presentations.
10. **Creation**: administrators and the co-owners of that level create groups and products below it (a group's co-owner creates products and groups in the group; a product's co-owner creates sub-products); the creator is the first co-owner. Everyone else publishes a product folder from Personal and becomes a co-owner on approval.
11. **Product Managers get owner-style notifications**: an inbox entry on publication of the product file and of its default assets, email per the DG-150 opt-in; the list stays informational for access.
12. **Icon source**: `defaults.icon` is an SVG Image asset below the product, nothing else; *Create product from catalog entry* (DG-259) copies the entry's icon into one.
13. **Attributes** stay a free map in RS-22; a tenant-wide attribute vocabulary is a later item, not allocated.
14. **Seeding**: only the example hierarchy (Analytics › Analytics Cloud with Answers Assistant, Analytics, Automation Service; Data Integration › Data Integration Cloud); every other entry stays a catalog entry until someone uses *Create product from catalog entry*.
15. **Home** gets a Products page beside Components, Templates and Catalog: the tree as tiles with icon and summary and breadcrumb drill-down, the Explorer grid component.
16. **File title** follows the product's `name` on save, so history, search and proposals read "Analytics Cloud".
17. **People categories**: `product-manager` and `specialist` ship; the product's co-owners add any further category as a key.
18. **`::product` card**: icon, name, summary and a link; `show=icon` and `show=name` for inline use; nothing else on the card.
19. **Used in** on a product lists direct uses of the product and its own assets, with an *Include sub-products* toggle that rolls the subtree up.
20. **Exports**: the PDF draws the card; the Markdown zip writes name, summary and the icon file with a relative link, as DG-155 does for Image assets.

First round (08:30):

1. Products meet diagrams through catalog binding (option A); `product/<slug>` references are out; generated vendor files are a later direction.
2. A product's defaults must live below the product folder.
3. No Personal › Products slot: drafts live in Personal › Documents and arrive through proposals or folder publications.
4. People lists are informational; access stays with folder co-owners, with a one-click bridge.
5. Products can contain sub-products; a sub-product is a complete product in its own right inside its parent's folder.

# Citations

- `concept-board.html` and the three captures beside this file (the Product page design)
- `server/managed/asset-kinds.mjs` (the asset-kind registry the `product` kind joins)
- `server/managed/image-descriptor.mjs` (the bounded descriptor inspector the product inspector follows)
- `server/managed/folder-services.mjs` (`PUBLIC_AREA_CHILDREN`, fixed-slot provisioning)
- `docs/managed-platform-contract.md` (Public area DG-126, proposals into Public folders DG-128, folder publications DG-181, catalog as governed documents DG-129, comments' people route)
- `docs/managed-storage.md` (migration 036, Documents sections)
- `docs/managed-catalog.md` (catalog source compatibility and projection)
- `catalog/<org>.yaml` (the organization product entries diagrams reference today)
- [DG-129](../../../Roadmap/completed/DG-129-catalog-as-governed-documents/item.md), [RS-16](../../RS-16-ui-ux-consistency-review/topic.md), [RS-20](../../RS-20-web-document-presentation-role/topic.md)
