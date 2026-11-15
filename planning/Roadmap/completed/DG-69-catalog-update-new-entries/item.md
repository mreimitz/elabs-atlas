---
type: "Roadmap Item"
title: "catalog_update creates entries that have no icon (and new vendors) — the MCP can extend the catalog, not only fill it"
description: "catalog_update creates entries that have no icon (and new vendors) — the MCP can extend the catalog, not only fill it"
tags: ["roadmap","DG-69","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "S (half a day)"
depends_on: ["DG-24","DG-35"]
source: "maintainer 2026-09-27 22:48 — \"does it also provide to create new catalog entries? — enhance it directly\""
---


## Delivery — 2026-09-28

Merged and pushed to origin/main at `162dcd2f`; independent review and final copy recheck passed. 17 Node checks, nine browser groups and four axe scans across themes and desktop/phone. Evidence: `../.evidence/roadmap-catalog-generic/` and `../.evidence/roadmap-integration/catalog/`.


# DG-69 The catalog grows through the MCP

## Finding

`server/catalog-fs.mjs` builds the catalog from the icon packs: every entry is one icon name (`readAll`, line ~125), a slug in `catalog/<vendor>.yaml` that is not an icon is **ignored** (line ~151, "is not an icon of <vendor>"), and `assertPack` (line ~311) refuses a vendor that is not a pack. So a session can describe icons but cannot add *Data Integration Cloud*, *Answers Assistant* or *Open Lakehouse* when the pack has no icon for them. The maintainer wants the same tool to create such entries — no second tool.

## Rules

- **Slug ≠ icon is allowed.** An entry may carry `icon:` (any existing icon name, e.g. `lucide/box`, `org/analytics-cloud`) or nothing; without `icon` the entry renders the **generic glyph of its `kind`** (service/actor/datastore/queue/external/note — the six node kinds already have one). Such entries are written with `generic: true` and `curated: false`, and `kind` is **required** for them.
- **New vendor is allowed** when the session passes `create_vendor: true` (explicit, so a typo never creates `qlk.yaml`). It creates `catalog/<vendor>.yaml` with a header comment; the vendor has no pack, so every entry is generic until icons arrive in `public/icons/<vendor>/` (then the pack wins and `generic` is dropped on next write).
- **The dialect can use the slug.** `icon: org/data-integration-cloud` resolves through the catalog: icon pack first, then the catalog entry's `icon`, then the kind glyph. Same rule in the compiler's icon resolution and in the canvas.
- **Never overwrite curated** (unchanged), never delete (unchanged — deletion is a file edit).
- `catalog_missing` lists generic entries too (they need description/docs like every other), with `generic: true` in the row so the session knows.

## Steps

1. `catalog-fs.mjs` `readAll`: a slug in a vendor file that is not an icon → an entry `{ slug, vendor, name, kind, icon: fields.icon ?? null, generic: true, … }` **if `kind` is valid**; otherwise the existing problem line. Validate `fields.icon` against `iconNames` when present (problem + ignore the icon, keep the entry, when unknown).
   **Check:** a node one-liner: write a test entry `data-integration-cloud` into `catalog/<org>.yaml`, `readAll` returns it with `generic: true`.
2. `catalog-fs.mjs` write path (`catalog_update`'s `serialized`/patch): accept unknown slugs when the patch carries `kind`; write `generic: true`; when the patch carries `icon`, check it is a known icon name (from any pack) else `patchProblem`. `assertPack` gains `{ createVendor }`: when true and no pack and no file, create the file. Vendor names: `SLUG` regex.
   **Check:** `curl -X POST localhost:5180/mcp` with `catalog_update { vendor: "org", entries: [{ slug: "data-integration-cloud", name: "Data Integration Cloud", kind: "service", description: "…", docs: "https://…" }] }` → written; a second call with an unknown `icon` → the problem string names it.
3. `server/mcp/tools/catalog.mjs`: schema — `entries[].kind` documented as required for new slugs; `entries[].icon` (optional, known icon name); top-level `create_vendor?: boolean`. Description says in one sentence that slugs without an icon are created as generic entries.
4. `missing()`: include generic entries; add `generic` to the row.
5. App: `catalog-service.ts` carries `generic`/`icon`; the catalog page shows a "no icon yet" badge (`Badge` variant `outline`) on generic entries; the icon resolver (`src/icons/…resolveIconName`) falls back to the entry's `icon`, then the kind glyph, for `vendor/slug` names that are not in the pack index. The canvas node draws the kind glyph in the icon slot.
   **Check:** a diagram with `icon: org/data-integration-cloud` renders the service glyph, no "unknown icon" warning; after adding `icon: lucide/box` to the entry, it renders the box.
6. Docs: `catalog/README.md` (generic entries, how an icon later replaces the glyph), `mcp/README.md` tool table, `mcp/skills/atlas/SKILL.md` ("when the pack has no icon for a product, create the entry with `kind` — do not pick a wrong icon").
7. Browser: run the curl from step 2, open `#catalog/org`, the new entry shows with the badge; open a diagram using it. Screenshots into `docs/findings/DG-69.md`.

## Acceptance

Step 2 curls quoted; step 5 and 7 screenshots; `typecheck:local`, `lint:local`; local-mode smoke; no file under `packages/` changed; the test entry removed (or kept as the first real the organization generic entry if the maintainer says so).

## Stop conditions

The kind glyphs are not exported as icons → use the node kind's existing default rendering path (the one a node without `icon:` already takes) and note it.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-69-catalog-update-new-entries.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-69
title: "catalog_update creates entries that have no icon (and new vendors) — the MCP can extend the catalog, not only fill it"
status: done
priority: P0
effort: S (half a day)
wave: 1
depends_on: [DG-24, DG-35]
blocks: [DG-26]
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/server/catalog-fs.mjs (readAll, missing, the write path)
  - apps/diagram/server/mcp/tools/catalog.mjs (catalog_update schema + description)
  - apps/diagram/src/catalog/catalog-service.ts (entries without icon)
  - apps/diagram/src/icons/* (resolve a catalog slug to its fallback icon)
  - apps/diagram/catalog/README.md, apps/diagram/mcp/README.md, apps/diagram/mcp/skills/atlas/SKILL.md
source: maintainer 2026-09-27 22:48 — "does it also provide to create new catalog entries? — enhance it directly"
```
