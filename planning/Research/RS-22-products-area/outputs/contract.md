---
type: "Research Output"
title: "Products area: implementation contract"
description: "The binding contract for DG-256 to DG-259: the product-descriptor grammar and its diagnostics, the server checks, the kind-registry entry, the folder rules, the DTOs and routes, search fields, pins, the catalog projection, the ::product directive, the MCP tools and refusals, notifications, migrations and the fixtures in scripts/tests/fixtures/product-descriptor/. It wins over the concept where the two differ."
tags: ["research", "RS-22", "contract"]
timestamp: "2026-10-26T12:40:00Z"
status: "final"
---

# Products area: implementation contract

Binding for DG-256…DG-259; the [concept](2026-10-26-products-area-concept.md) explains, this file decides. Fixtures: `scripts/tests/fixtures/profile-descriptor/product/NN-*.yaml` with `NN-*.expected.json` (§14). Diagnostic codes and stages are the existing `Diagnostic` enums of `schema/managed-api.v1.json`; no new code is added.

## 1. Descriptor grammar (the exact source text of a document of kind `product`)

UTF-8, at most 16,000 bytes, read with `safe-yaml.mjs` (bounded, aliases denied); one top-level mapping. Key order is the page's form order; unknown top-level keys are errors.

| Key | Required | Type and limit |
| --- | --- | --- |
| `name` | yes | text, 1–200 code points, not blank |
| `slug` | yes | `^[a-z0-9][a-z0-9-]{0,63}$` |
| `summary` | no | text, ≤ 1,000 code points |
| `catalog` | no | `catalog/<pack>/<entry>`, 2–9 segments `[a-z0-9][a-z0-9-]*` (the document-references rule); never `catalog/lucide/…`, never `design/…` |
| `defaults` | no | mapping with only `icon`, `illustration`, `documentation`, `presentation`, each a `ws/<uuid>` (lower-case canonical UUID, nothing after it) |
| `gallery` | no | list of ≤ 64 `ws/<uuid>`, no duplicates |
| `children` | no | list of ≤ 256 `ws/<uuid>`, no duplicates |
| `people` | no | mapping of category → list; category key `^[a-z][a-z0-9-]{0,31}$`, ≤ 16 categories; each list ≤ 64 items of `{subject: <text 1–256>}` and nothing else; no subject twice in one category |
| `attributes` | no | mapping, ≤ 64 keys `^[a-z][a-z0-9-]{0,63}$`; a value is text ≤ 2,000 code points, a number, `true`/`false`, or a list of ≤ 64 such scalars; no nested mappings |

`product-manager` and `specialist` are the shipped category keys; any other key is a custom category labelled from the key (`partner-manager` → "Partner manager").

## 2. Pure inspection: `inspectProductDescriptor(text)`

the shared `server/managed/profile-descriptor.mjs` (DG-260) with the product key table of `profile-kinds.mjs`; `inspectProductDescriptor(text)` is `inspectProfileDescriptor("product", text)`. Returns `{ valid, diagnostics, product, references }`:

- `product`: the well-formed fields (`null` when the text is not a mapping); malformed fields are left out of it, never guessed.
- `references`: the distinct `ws/` ids in `defaults`, `gallery` and `children`, in that order, each tagged with its role (`{id, role: "icon"|"illustration"|"documentation"|"presentation"|"gallery"|"child", path}`), well-formed ones only; a list over its limit (`out-of-range` on `gallery` or `children`) contributes none. This is what `references: "follow"` pins.
- `diagnostics`: stage `dialect`, severity `error` unless stated, `path` the YAML path (`defaults.icon`, `gallery[2]`, `people.specialist[0].subject`, `attributes.lifecycle`), one per problem:

| Code | When | Message |
| --- | --- | --- |
| `yaml-syntax`, `yaml-duplicate-key`, `content-unreadable` | as the YAML reader reports (unreadable: not a mapping, beyond bounds) | the reader's |
| `missing-field` | `name` or `slug` absent, null or blank; `people.<c>[i].subject` absent | "`name` is required." / "A person is `{subject: <id>}`." |
| `wrong-field-type` | a value of the wrong type (a `defaults` that is a list, a number as `name`, a nested mapping in `attributes`, a person that is not a mapping) | "`<path>` must be <type>." |
| `unknown-prop` | an unknown top-level key, an unknown `defaults` key, a second key in a person | "Unknown key `<key>`; the keys are …" |
| `not-in-enum` | `slug`, a category key or an attribute key that does not match its pattern | "`<path>` may hold lower-case letters, digits and hyphens." |
| `out-of-range` | a text over its limit, more than 64 gallery / 256 children / 16 categories / 64 people / 64 attributes / 64 list items, over 16,000 bytes | "`<path>` holds at most <n> …" |
| `bad-ref` | a `defaults`, `gallery` or `children` value that is not `ws/<uuid>`; a `catalog` that is not `catalog/<pack>/<entry>`, or is `catalog/lucide/…` | the document-references wording ("A ws/ reference is ws/ followed by one document id and nothing else.") |
| `duplicate-id` | the same id twice in `gallery` or `children`; the same subject twice in a category | "`<path>` repeats <id>." |

`valid` is false when any error exists. The inspector never reads the database: kinds, folders, people and uniqueness are the server's (§3).

## 3. Server checks (create, save, restore, approval)

Stage `references`, reported like any save diagnostic, each naming the path. A refused save is 400 `invalid-request` with the diagnostics; a refused approval 409 `conflict` with the first message.

| Check | Code | Rule |
| --- | --- | --- |
| Default kind | `ref-invalid` | `icon`: a document of kind `image` whose linked object is `image/svg+xml`; `illustration`: a diagram of kind `illustration` or an `image`; `documentation`: kind `doc`; `presentation`: kind `presentation`; a `gallery` item: kind `image`; a `children` item: kind `product` |
| Below the product | `ref-invalid` | a default or gallery item must be in the product folder or any folder below it that is not another product's folder; a child must be the product file of a **direct** child folder. Message: "`<path>`: <title> is not below this product." / "…is below the sub-product <name>; a parent cannot use a child's asset." / "…is not a direct sub-product." |
| Readable | `ref-missing` | an id the caller cannot read, unknown, or in the trash: the message names nothing of it ("`<path>` names a document you cannot read, or none.") |
| Draft default on publication | `ref-invalid` (approval only) | a Public product's defaults and gallery items must have a current publication; approval refuses with "`<path>`: <title> is not published yet." A Personal product may pin drafts. |
| People | `ref-invalid` | a subject that is not a known, active person (the comments' mention rule); the message gives the path only |
| One product file per folder | HTTP 409 `conflict`, `product-file-taken` | at create, copy, move, import, restore and approval into a folder that already holds a product file: "This folder already holds the product <name>." |
| Placement | HTTP 400 `invalid-request` | a product file may be created, copied, moved, imported, proposed or restored only into a folder below Public/Products, or into a folder below Personal/Documents (decision 7); never into a fixed folder itself |
| Slug | HTTP 409 `conflict` | at approval into Public, and at creation directly in Public: another Public product has the slug: "The slug <slug> belongs to the product <name>." |
| Catalog binding | HTTP 409 `conflict` | another product binds the entry: "<entry> is bound to the product <name>."; the entry does not exist in the Public catalog: 400 with `ref-missing` at `catalog` |

Side effects of a successful save: the document title is set to `name` (decision 16); if `name` changed and the folder is a product folder, the folder is renamed in the same transaction (`folder.rename` audit row with `details.from: "product"`); `children` entries that are not product files of direct children are dropped and reported as `severity: "warning"` `ref-invalid` on the saved revision.

## 4. Kind-registry entry

```js
{ id: "product", mediaType: "application/yaml", maxBytes: 16_000,
  format: "product-descriptor", catalog: false, dependencies: true,
  references: "follow", dependencySource: "product", schemaVersion: 1,
  compare: "yaml", exportRoot: "products", exportExtension: ".yaml",
  personalRootSlot: "personal-documents",
  proposalSlots: ["public-products"],
  refusedSlots: ["public-diagrams", "public-components", "public-templates", "public-examples", "public-catalog", "personal-diagrams", "personal-components", "personal-catalog"],
  fragments: null, flatten: null }
```

Client registry (`src/managed/asset-kinds.ts`): label "Product", plural "Products", `icon` and `listIcon` `Package`, `catalog: false`, `opensInDiagramEditor: false`.

## 5. Folder rules

- Slot `public-products`, name "Products", the seventh fixed child of the Public root (after Catalog in `PUBLIC_AREA_CHILDREN`); provisioned, permanent, administrator-only like the other fixed folders; no Personal counterpart.
- A **product folder** is a folder whose direct documents include one of kind `product`. The API marks it: `Folder.product` (optional) `{documentId, name, slug, iconDocumentId|null, summary|null}`; absent on every other folder. A folder under Personal/Documents holding a product file is a product folder too.
- A **group** is any other folder below Public/Products.
- Nesting: product folders may contain product folders to any depth; `children` orders direct ones.
- Creation (decision 10): below Public/Products a folder or product is created by an administrator or by a co-owner of the parent folder or any ancestor below the slot; the creator becomes a co-owner (`folder-owner` user grant) of the new folder. The ordinary Public rules (DG-126, DG-134) already yield exactly this; no new policy, only the Create menu's *Group* and *Product* actions. *Product* creates the folder and the product file (`name`, `slug` from the dialog, summary empty) in one transaction (`POST /api/v1/products`, §6).
- Rename: `PUT /api/v1/folders/{id}` rename of a product folder is 409 `conflict` "Rename the product instead."; the product's `name` renames the folder (§3).
- Move (`diagram_move`, the Move dialog, Explorer drag): a product folder moves with everything below it (decision 8); `move-preview` keeps its warnings; when the source parent and the destination are product folders, the old parent's `children` drops the moved product file and the new parent's appends it, as new revisions by the mover with summary "Sub-product moved"; the move's transaction. A product file itself cannot be moved out of its folder while the folder holds other documents (409 "Move the product folder instead.").
- Trash: the folder's trash as today, sub-products included; a trashed product file alone turns its folder into a group until restored; `children` of the parent keeps the id (it is dropped at the parent's next save, §3).
- Folder publication (DG-181) of a product folder: unchanged; its `ws/` rewrite covers `defaults`, `gallery` and `children`; the copy's slug must be free in Public (plan blocker "slug taken" otherwise).

## 6. DTOs and routes (additive, `x-work-item: DG-256`)

```ts
ProductNode = { folderId, documentId, name, slug, summary: string|null,
                iconDocumentId: string|null, catalog: string|null,
                childCount: number, children: ProductNode[] }   // children in authored order, then unlisted by name
ProductTreeNode = ProductNode | { folderId, name, group: true, children: ProductTreeNode[] }
ProductResolved = { document: Document, etag, revisionId, publicationId: string|null,
  product: { name, slug, summary, catalog: {reference, bound: boolean, iconInSync: boolean}|null,
    defaults: { icon|illustration|documentation|presentation: ProductAsset|null },
    gallery: ProductPicture[], children: ProductNode[], parent: ProductNode|null,
    people: { [category]: SubjectDisplay[] }, attributes: { [key]: scalar|scalar[] } },
  diagnostics: Diagnostic[] }
ProductAsset   = { documentId, kind, title, status: "published"|"draft"|"restricted", publicationId: string|null }
ProductPicture = ProductAsset & { title: string|null, caption: string|null, alt: string|null }
```

| Route | Operation | Rule |
| --- | --- | --- |
| `GET /api/v1/products?root=<folderId>&depth=<1..16>` | `listProducts` | the tree below Public/Products (default) or below `root`, readable nodes only, no cursor (a tree is bounded by the folder depth; `depth` defaults to the whole tree) |
| `GET /api/v1/products/{documentId}` | `getProduct` | `ProductResolved` of a product file the caller may read (head for a reader of the head, else the current publication); `ETag` of the document |
| `POST /api/v1/products` | `createProduct` | `{parentFolderId, name, slug, summary?}` → 201 `{folder: Folder, document: Document}`; the §3 and §5 rules |
| `PUT /api/v1/products/{documentId}/defaults` | `setProductDefault` | `{kind, documentId|null}` with `If-Match`; writes one revision through the preserving YAML path; answers `ProductResolved` |
| `PUT /api/v1/products/{documentId}/people` | `setProductPeople` | `{category, subjects: string[]}` with `If-Match`; same |
| `PUT /api/v1/products/{documentId}/children` | `setProductChildren` | `{documentIds: string[]}` with `If-Match`; same |
| `PUT /api/v1/products/{documentId}/gallery` | `setProductGallery` | `{documentIds: string[]}` with `If-Match`; same |
| `GET /api/v1/products/{documentId}/uses?subproducts=true|false` | `listProductUses` | the Used in list from the reference index: documents pinning the product (`::product`), diagrams pinning the bound entry, documents pinning any asset below the product; with `subproducts=true` the subtree; cursor and limit as `GET /api/v1/documents/{id}/references` |
| `POST /api/v1/products/from-catalog` | `createProductFromCatalog` (DG-259) | `{parentFolderId, reference}` → the folder, the product file bound to the entry with its name, description and docs, and an Image asset from the entry's SVG as `defaults.icon` |

The product file stays an ordinary document for every other route (`GET/PUT /api/v1/documents/{id}`, revisions, proposals, comments, history, trash). A `PUT` of the text through the document route runs the same §2 and §3 checks.

## 7. Search fields

`src/spec/search-fields.ts` `searchIndexText` for kind `product`: `title_text` = `name`; `body_text` = `slug`, `summary`, every `attributes` key and value (lists joined by spaces), every `people` category key. Never subjects, never ids. The Explorer kind filter and `reference_search want: "product"` list hits with `kind: "product"`.

## 8. Pins and the reference index

Pin kind `product`: names an exact revision of a document of kind `product`, hash meaning `yaml-bytes`. Added to `revision_dependencies` and `publication_dependencies` kind checks, `check_dependency_source()`, `reference_edges_of()` and the two pin triggers (`WHEN NEW.kind IN ('diagram','doc','image','product')`), and to the `export_parts` name check. A product file's own pins (its `references`, §2) use the referenced kinds (`image`, `diagram`, `doc`, `presentation` — the last needs `dependencySource: "presentation"` in the registry, today `null`; DG-256 sets it and widens the checks in the same migration) and are derived on every create and save (`references: "follow"`): a create or save that names `dependencySelections` or linked assets is `invalid-input`.

## 9. Catalog projection (DG-258)

On approval of a product file's revision into a publication, and on approval of a new publication of the Image asset that is its `defaults.icon`, when `catalog` names a Public entry: in the same transaction the server appends a revision of the owning Public/Catalog document that sets the entry's `icon` to the product's icon (stored through the existing per-tenant catalog image path under the key `product/<product slug>`), fills `name` and `description` only when empty, proposes and approves it as the system actor with the approver's identity in `audit.details.onBehalfOf`, and refreshes the hosted catalog projection — the DG-129 administrator-write sequence (`catalog-publisher.mjs`) run by the server (decision 6). The catalog file's revision summary is "Icon from product <name>". Unbinding or trashing the product leaves the entry as it is. `GET /api/catalog/all` entries carry `product: {documentId, name}|null`; `ProductResolved.product.catalog.iconInSync` is true when the entry's current icon bytes equal the default icon's object.

## 10. The `::product` directive (DG-258)

`document-references.mjs` SPECS entry: `product: { keys: ["ref", "show", "internal"], required: ["ref"], enums: { show: ["card", "icon", "name"] } }`, a leaf; `ref` a `ws/` reference to a document of kind `product` (else `bad-ref` / `ref-invalid`); pinned with pin kind `product`, live in the draft and as approved in the publication (the DG-137 rules, like `image`). Rendering: `card` (default) = default icon, name, summary, link to the Product page; `icon` = the icon inline at text height with the name as tooltip; `name` = the name as a link. A `restricted` product renders the restricted placeholder. PDF draws the card; the Markdown zip writes `**<name>** — <summary>` with the icon file beside it and a relative link (DG-155 rules). Presentations: the same directive in the DG-224 embed list. `::include{ref="ws/<product>" part="documentation"}` resolves to the product's documentation default (an include of that document). `reference_search` item: `{kind: "product", documentId, title, directive: '::product{ref="ws/<id>"}'}`.

## 11. MCP (contract bump, fixtures as DG-227)

| Tool | Input | Output | Service |
| --- | --- | --- | --- |
| `product_list` | `{rootFolderId?, depth?}` | `{tree: ProductTreeNode[]}` | `listProducts` |
| `product_get` | `{documentId}` | `ProductResolved` (+ `viewUrl` with `appOrigin`) | `getProduct` |
| `product_create` | `{parentFolderId, name, slug, summary?}` | `{folder, document, etag}` | `createProduct` |
| `product_set_default` | `{documentId, etag, kind, targetDocumentId|null}` | `ProductResolved` | `setProductDefault` |
| `product_people_set` | `{documentId, etag, category, subjects}` | `ProductResolved` | `setProductPeople` |
| `product_children_set` | `{documentId, etag, documentIds}` | `ProductResolved` | `setProductChildren` |
| `product_gallery_set` | `{documentId, etag, documentIds}` | `ProductResolved` | `setProductGallery` |
| `product_uses` | `{documentId, subproducts?, cursor?, limit?}` | `{items, nextCursor}` | `listProductUses` |

Kind-neutral tools take a product file as any document. `diagram_read`, `diagram_write`, `document_read_flattened`, `document_write`, `template_fields`, `document_validate`, `compose_*`, `spec_compile`, `layout_report`, `diagram_render` with `documentId` and the `component_*` tools refuse it before any read: `invalid-request`, one issue "This is a product file, not a diagram or a Markdown document: use product_get and the product_* tools." (`refuseProductKind`, beside `refuseImageKind`). `document_read` of a product file answers `{source, document, etag, publicationId, viewUrl?}` only, as for an Image asset. `workspace_tree` lists `product` in the `proposalKinds` of Public/Products and marks product folders with `product: {documentId, name, slug}`. `spec_guide kind: "product"` returns §1–§3 as the guide with one full example. Server instructions: one sentence added ("Products (kind product) are YAML product files in Public › Products: read them with product_get, change them with the product_* tools; a diagram references a product through its bound catalog entry.").

## 12. Notifications (DG-257)

The `product-manager` subjects of a product receive, like its folder owners, the DG-150/DG-210 inbox entry for: a publication of the product file, a publication of any document named in `defaults`, a proposal into the product folder. Email per the person's DG-150 opt-in. Access is checked at delivery (the mention rule); a listed person who cannot read the product gets nothing. Other categories receive nothing.

## 13. Migrations

- (numbers shift by two behind RS-23's 045/046) `047-products-slot.sql`: `public-products` in `folders_slot_check`, `folders_slot_name` (name Products) and `area_slot_guard`; creates the folder for the Public root when missing as `ensureFixedChildren` would (owners of Public/Diagrams, audit `folder.area.create` with `details.from: "migration-045"`); upgrade suite from the previous schema.
- `048-product-kind.sql`: stored kind `product` in the three kind checks; pin kind `product` in the two dependency checks, `check_dependency_source()`, `reference_edges_of()`, the two pin triggers and the `export_parts` name check; no backfill (no such row exists before). Upgrade suite from the previous schema.
- `STARTER_GROUP_SLOTS.products = "public-products"` and the seed (DG-259) use `starter_deliveries` (schema 34); the `analytics-cloud` catalog entry is a release-catalog addition delivered by a startup correction (`docs/managed-catalog.md`), receipt column `org_cloud_entry_v1_at` in the same migration as the seed or a `047`.

## 14. Fixtures

`scripts/tests/fixtures/profile-descriptor/product/` (moved under the shared profile-descriptor fixtures when RS-23 took over the foundation): each `NN-<name>.yaml` is a descriptor text, `NN-<name>.expected.json` the exact result of the shared inspector with the product key table restricted to `{valid, diagnostics: [{code, path}], references: [{id, role}]}`. `scripts/tests/managed-profile-descriptor.test.mjs` runs them all (every kind's folder) and fails on any difference.

| Fixture | Proves |
| --- | --- |
| `01-full-valid` | every key, two categories, attributes with a list; `references` in order and deduplicated |
| `02-minimal-valid` | only `name` and `slug` |
| `03-missing-name-slug` | `missing-field` ×2 |
| `04-bad-slug-and-keys` | `not-in-enum` on `slug`, a category key and an attribute key |
| `05-unknown-keys` | `unknown-prop` top-level, under `defaults`, in a person |
| `06-bad-refs` | `bad-ref` on a non-ws default, a gallery item, `catalog/lucide/x`, a malformed catalog |
| `07-duplicates` | `duplicate-id` in gallery, children and a category |
| `08-limits` | `out-of-range` on a 1,001-point summary and 65 gallery items (which then contribute no references), a nested attribute mapping (`wrong-field-type`) |
| `09a-yaml-duplicate-key`, `09b-not-a-mapping` | `yaml-duplicate-key` at `name`; a sequence at the top (`content-unreadable`, empty path) |

The server checks of §3 are database tests (`scripts/integration/managed-products.test.mjs`): one case per row of the §3 table, plus the rename-follows-name, the move updating both `children` lists, the one-per-folder refusal at every entry point, the draft-default refusal at approval, and the Used-in query with and without sub-products.

# Citations

- [Concept](2026-10-26-products-area-concept.md), [kind-registry walk](../notes/2026-10-26-kind-registry-walk.md), [catalog mapping](../notes/2026-10-26-catalog-mapping.md)
- `server/managed/image-descriptor.mjs`, `server/managed/document-references.mjs`, `server/managed/asset-kinds.mjs`, `server/managed/mcp/documents.mjs`, `server/managed/catalog-publisher.mjs`
- `docs/managed-platform-contract.md` (DG-126, DG-128, DG-129, DG-134, DG-137, DG-145, DG-155, DG-181, DG-204, DG-210), `docs/managed-mcp.md`, `docs/managed-storage.md`
- `schema/managed-api.v1.json` (`Diagnostic` enums)
