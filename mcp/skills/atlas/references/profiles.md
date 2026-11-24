# Product and project profiles

Both kinds are hosted-only profile files with their own tools. The tools live in the
`projects` and `products` groups: enable them first with one `tools_enable` call, and have
the person reconnect the Atlas connection so the list shows them. Read `guide` with verb
`write` and kind `project` or `product` before writing. The diagram tools and
`document_write` refuse both kinds. Every change takes the `etag` of your latest `project_get`
or `product_get`; on `precondition-failed` read again.

## Projects

A project (kind `project`) is one YAML profile in its own folder: name, slug, type, stage,
summary, owner, logo, about and releases documents, gallery, products, related items, links,
tags and attributes. Logo, about, releases and gallery must be files inside the project folder.

- Read: `project_list`, `project_get`. Create: `project_create` (a folder in the person's
  Personal area, or Public › Projects for an administrator).
- `project_set` changes keys except `contributors` and `stage`.
- `project_stage_set` moves the stage (planning, building, testing, released, archived).
  Only the owner, a folder co-owner or a Public administrator may; a published Public project is
  republished at once, so confirm with the person first.
- `project_apply` applies to contribute; `project_application_decide` approves, declines or
  withdraws an application. `project_follow` follows or unfollows.
- `project_release_add` adds a draft release to the releases document. Publishing it is a
  proposal a person approves.
- The `project` tool (same group) covers the rest, one `verb` per operation: `uses` (what
  uses the project, follow `nextCursor`), `applications` (every application for its owner and
  the folder's co-owners, otherwise only the person's own; optional `status`),
  `set-contributors` (the complete new list of `subjects`; an empty list removes everyone) and
  `set-owner` (`subject`). The people changes are for the owner or a co-owner of the project
  folder (a hand-over: its owner, to a co-owner, or an administrator), take the project's `etag`
  and only run after the person confirmed the names. In Public they need `editLive: true`.

## Products

A product (kind `product`) is one YAML profile in its own product folder, in Public › Products or
anywhere in the person's Personal area (Personal has no fixed folders): name, slug, summary, the catalog
entry it names, default icon, illustration, documentation and presentation, a gallery,
sub-products, people and attributes. A product folder directly inside another is its
sub-product; a folder without a product file is a group.

- Read: `product_list` (the tree), `product_get` (one product with defaults resolved),
  `product_uses` (what uses it). Create: `product_create`.
- Set one thing at a time: `product_set_default` (icon, illustration, documentation or
  presentation), `product_people_set`, `product_children_set` (order only; moving a folder
  makes a sub-product), `product_gallery_set`, `product_attributes_set`, `product_catalog_set`.
  Each accepts `dryRun` where its description says so.
- The `product` tool (same group), verb `from-catalog`, makes a product from a Public catalog
  vendor entry (`catalog`, `catalog/<vendor>/<key>`, from `find` with verb `catalog`) in
  `parentFolderId`: name, slug, summary, help link and icon come from the entry. An answer with
  `incomplete` still names the product it made; report what is missing rather than retrying (not
  idempotent). In Public it needs `editLive: true`.
