# Atlas catalog

What each icon is: its product name, one plain sentence, the vendor's docs page, the node
type it usually is, and tags. Atlas shows it on the catalog pages (`#catalog`), in the
details card and in the editor's suggestions. Atlas calls no model: the text is written by
an LLM session connected to Atlas's MCP server, then checked by you.

## Files

- `<vendor>.yaml` — one per vendor. A key can be an icon's file stem
  (`lambda` for `aws/lambda`) or a new product slug:

  ```yaml
  lambda:
    name: AWS Lambda
    description: Serverless compute that runs your code in response to events.
    docs: https://docs.aws.amazon.com/lambda/
    kind: service # service | actor | datastore | queue | external | note
    tags: [compute, serverless]
    curated: false # true once you have checked it; the fill loop never overwrites true
  ```

  `docs_unverified: true` means Atlas could not open the docs page when it was written.

- `parts/<vendor>.yaml` — preset nodes you write by hand: a known icon plus the fields a node
  copies (`subtitle`, `badges`), for things that have no icon of their own. The key must not
  be an icon's stem.

  ```yaml
  data-gateway-direct:
    name: Data gateway – Direct Access
    icon: lucide/cloud-cog
    kind: service
    subtitle: Direct Access
    badges: [customer-hosted]
    description: Lets a cloud service query on-premises and private-cloud sources through an outbound-only connection.
    curated: true # once you have read it; until then the page says "Not checked yet"
  ```

  The fill loop never writes parts. The parts shipped here were drafted by an agent and carry
  no `curated` yet: read each one, then set `curated: true` on it.

- `design.yaml` — the Design family (DG-168): brand artwork for documents (streaks, data
  lines, swooshes, backgrounds), never a diagram node and not a vendor, so no vendor may be
  called `design`. Each key is a piece's slug; its file is `public/icons/design/<slug>.svg`
  (`.png` or `.jpg` for a piece with `format: png` or `format: jpeg`, DG-222-C) and a document
  places it with `::decoration{ref="design/<slug>"}`, optionally with `at`,
  `size` and `bleed`, which otherwise come from the entry:

  ```yaml
  streak-light:
    name: Streak
    description: Gradient streaks that run off the right page edge.
    family: streak # streak | data-lines | swoosh | background | logo
    anchor: right-middle # top-left | top-right | bottom-left | bottom-right | left-middle | right-middle | top | bottom | behind-next
    bleed: true # runs off the page edge it is anchored to
    size: 0.75 # width as a share of the page width, 0.05 to 1
    tone: light # light | dark (for dark pages)
    # format: svg # svg (default) | png | jpeg
    source: "Atlas, drawn for RS-14 (2026-10-18)"
    curated: true
  ```

  The pieces are release content: no pinning, revisions or permissions beyond the
  catalog's. A new hand-drawn piece needs its entry, its SVG (vector only, with a `viewBox` and
  a `preserveAspectRatio`) and its slug and extension in `DESIGN_FILES`
  (`server/managed/design-files.mjs`); `scripts/tests/design-catalog.test.mjs` checks that the
  three agree. The `slide-*` pieces are a slide master's own artwork, taken from the master by
  `scripts/import-presentation-artwork.mjs` (the presentation importer, DG-222-C): vector where
  the master holds SVG (cropped as the master shows it), PNG where it holds raster, and only the
  pieces the corporate presentation template refers to.

- `illustration-primitives.yaml` — the Illustration Primitives folder (DG-171): the ready-made
  drawings of the atlas-illustration kit (slab, disc stack, screen card, cube, hexagon hub, ring,
  document, layer pile). It is an ordinary root folder, shown on the catalog pages, in the
  explorer, in the sidebar tree and in MCP `find` (verb `catalog`); each key is a file stem in
  `public/icons/illustration-primitives/`, a byte-identical copy of the kit's
  `.claude/skills/atlas-illustration/fixtures/<stem>.svg`. Each file is a contract SVG (parts and
  colour tokens with fallbacks), so a marketecture tile, an architecture node or an illustration
  element draws it inline with `art: catalog/illustration-primitives/<slug>` (hover and story
  parts work); `icon: illustration-primitives/<slug>` draws it as a plain picture. This is the
  only catalog folder `art:` accepts. A new drawing needs its SVG (rendered and audited with the
  kit), its entry here and `node scripts/build-icon-index.mjs`;
  `scripts/tests/illustration-primitives.test.mjs` checks that they agree. Custom illustrations
  are uploaded as Image assets instead.

## Filling a vendor

1. Start Atlas (`pnpm --filter @elabs-ai/diagram dev`) and connect Claude Code to it (see
   `mcp/README.md`).
2. In that session, run the `fill-catalog` prompt with the vendor, for example `azure`.
3. It writes batches of 25 until every product icon has a name, description and docs link,
   then reports what it left out: icons it could not identify, and generic glyphs (a gear, a
   globe, a folder) that have no product page of their own.
4. Check a sample on the catalog page (`#catalog/<vendor>`). To correct an entry, or to mark
   it checked, use **Edit entry** on its page (or edit `<vendor>.yaml` here and set
   `curated: true` on it). The fill loop never overwrites a curated entry.

A broken file never hides the rest of the catalog: the dev server skips it and lists it
under `problems` in `/api/catalog/all`.

## Images

- **Change an entry's image** with **Edit entry** → **Change image…** on its page: pick any
  image in the library, or upload one. A product's own logo can be replaced too; the vendor
  file then says which image replaces it, and every diagram that shows the product draws the
  replacement (in the app, in exports and in published HTML). **Use original logo** removes
  the replacement.

  ```yaml
  lambda:
    name: AWS Lambda
    icon: custom/lambda-logo # replaces aws/lambda's own logo
  ```

  A replacement must be an image (a shipped icon or an upload), never a `lucide/*` glyph. A
  part or a product without its own icon may use a glyph.

- **Uploaded images** live in `images/` here: `images/<name>.svg` or `images/<name>.png` is
  the icon `custom/<name>`, usable as `icon: custom/<name>` in any diagram and listed in the
  catalog under "Uploaded images". An upload is at most 512 KB; an SVG with scripts, event
  handlers, `javascript:` links, links to other files or sites, embedded documents or entity
  declarations is refused. An upload never replaces an existing image: choose a new name.
  To remove one, delete its file here.

## Products without an icon

Use `catalog_update` with a new slug and a valid `kind` to add a product the icon pack does
not cover. For a vendor with neither a pack nor a catalog file, also pass
`create_vendor: true`; without it, a typo cannot create a vendor. Vendor names and slugs
use lowercase letters, digits and hyphens. Invalid entries are rejected before any file
is created. Curated entries and hand-written parts remain protected.

```json
{
  "vendor": "example-vendor",
  "create_vendor": true,
  "entries": [
    {
      "slug": "analytics-cloud",
      "name": "Analytics Cloud",
      "description": "Managed analytics for the team's data.",
      "docs": "https://example.com/docs/analytics",
      "kind": "service"
    }
  ]
}
```

These entries are stored with `generic: true` and `curated: false`. The catalog shows
**No product icon**. Optional `icon` must name an existing icon (for example `lucide/brain`);
otherwise the kind supplies a glyph: service → box, actor → user, datastore → database,
queue → layers, external → globe, note → file. Do not choose an unrelated product logo.
The read API's `icon` is the resolved drawable name; the YAML need not contain `icon`.
A hand-edited unknown icon is reported and falls back to the kind glyph.

Use `ref: catalog/example-vendor/analytics-cloud` in new diagrams. Existing
`icon: example-vendor/analytics-cloud` aliases still draw the fallback without rewriting
the YAML. If a matching product icon is later shipped in the icon index, it takes
precedence immediately; the next non-curated update removes the stale `generic` marker.
`catalog_missing` includes incomplete generic entries with `generic: true` in each row.
New and changed vendor files update running tabs through the catalog event stream.

## How the catalog is organized

The catalog browser shows these top-level folders:

1. **Generic** (`generic`) — vendor-neutral building blocks for data and analytics
   landscapes: people, clients, business applications, databases and files, integration,
   messaging, analytics and AI, compute, networking, security, operations and locations.
   `generic/protocols` holds connection protocols (HTTPS, TLS, ODBC, SFTP, SAML, …) as
   `kind: note` parts; on an edge, the edge's own `protocol:` badge is still the usual choice.
2. **Connectivity** (`connectivity`) — the kinds of source a platform reads from and the
   kinds of target it delivers to, for the connectivity strip of a platform overview.
3. **Vendors** — a group folder holding every third-party vendor (AWS, Microsoft Azure,
   Databricks, Snowflake, …) with its own subfolders.

An organization pack may add roots of its own (its products first, for example) through its
catalog layout (`docs/organization-pack.md`, section Catalog).

**Illustration Primitives** (`illustration-primitives`) is a root of its own, listed before
Vendors: the kit's ready-made line-art drawings, which diagrams draw with `art:`.

The layout is display only. `roots` and `labels` in `.folders.yaml` order the top level and
name the vendors; a root with `group: true` names no vendor and holds every vendor that is
not itself a root, so a new vendor file appears under **Vendors** automatically. References
keep the vendor as their first segment (`catalog/aws/compute/lambda`, not
`catalog/vendors/aws/…`).

```yaml
roots:
  - { id: generic, label: Generic }
  - { id: vendors, label: Vendors, group: true }
labels:
  aws: AWS
```

## Shared folders and full references

Each vendor is a reference root. `.folders.yaml` (version 1) stores named subfolders and the
placement of each product or part. For example:

```yaml
version: 1
folders:
  aws/compute: Compute
  aws/ai: AI & machine learning
entries:
  aws/sagemaker: aws/ai
```

The canonical node reference is **`catalog/aws/ai/sagemaker`**. Copied references,
YAML snippets, editor suggestions, MCP search results and detail links use the full path.
Icon IDs such as `aws/sagemaker` remain unchanged. Vendor metadata and parts remain in their
existing YAML files; the manifest supplies their reference location. Previous vendor/slug
references are accepted as compatibility aliases but are not duplicate browser entries.

In the sidebar, open a vendor or folder's **… → New folder** menu. Empty folders persist in
the manifest and are available across tabs. Folder creation is available on the local server;
static builds can browse the bundled hierarchy. No move or drag-and-drop actions are provided.
Folders allow up to seven levels beneath a vendor; names become lowercase path slugs.

`POST /api/catalog/folders` accepts `{parent, name, revision}`; the revision is returned by
`GET /api/catalog/all` alongside `{entries, problems, folders}`. It returns `201 {path, label}`,
`400 {error}` for invalid input or `409 {error}` for a duplicate/stale revision. Requests use
the same localhost Host/Origin guard and bounded JSON body as workspace writes, and are
serialized and atomically saved. A stale save refreshes the catalog and keeps the dialog open
so the user can retry. See `schema/catalog-folders.v1.schema.json` for the data contracts.

After editing placements by hand, run `node scripts/migrate-catalog-paths.mjs` to preview
owned workspace reference changes, then add `--write` to apply them. It rewrites legacy
`vendor/slug` aliases and paths left stale by moving an entry to another folder (same vendor
and slug). The migration checks
references and compiled drawing equivalence before changing files, preserves surrounding
YAML formatting and is idempotent. New metadata entries without a placement appear at their
vendor root until assigned to a folder.

## Technical layout defaults

Optional `layoutRole` is one of `auto`, `source`, `process`, `consumer`, or `support`.
It describes the product's usual architectural function, separately from node `kind`,
visual `capability`, vendor, and deployment ownership. Reference instances inherit it unless
an explicit role overrides it; `layoutRole: auto` opts out. The server, bundled catalog, and
`catalog_update` carry the same metadata. Curated entries retain their existing write protection.

Start with unambiguous defaults (people as sources, gateways as processes). Leave general
purpose databases unclassified: a diagram may use one as a source, output, or shared support.
Use diagram-level `supports: [site-a, site-b]` to describe actual consumers; catalog entries
never contain diagram IDs. See [semantic layout](../docs/layout-composition.md#semantic-technical-layout).
