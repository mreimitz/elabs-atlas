---
type: "Roadmap Item"
title: "Catalog entry images and uploaded icons"
description: "Any catalog entry's image can be replaced from the entry editor, with a shipped icon or an uploaded SVG or PNG; uploaded images join the icon library as custom/<name> and every drawing, completion and published page uses the replacement."
tags: ["roadmap", "DG-97", "catalog", "P1"]
timestamp: "2026-10-05T16:19:15Z"
status: "done"
depends_on: ["DG-90"]
effort: "M (one to two days)"
priority: "P1"
track: "experience"
---

# Catalog entry images and uploaded icons

## Goal

Any catalog entry's image can be replaced from the entry editor, with a shipped icon or an uploaded SVG or PNG; uploaded images join the icon library as custom/<name> and every drawing, completion and published page uses the replacement.

## Why it matters

Owner feedback 2026-10-05: the catalog entry editor (DG-90) could change every field but the image, so 26 the organization entries share the plain organization logo and a wrong or outdated product logo cannot be corrected without editing files by hand.

## Owner decisions (2026-10-05)

- Any logo can be replaced, including a product's shipped logo (the organization Alerting, AWS Lambda), with a shipped image or an uploaded SVG or PNG.
- Uploaded images become part of the icon library.

## Design

Two designs were compared:

1. Uploads written into `public/icons/custom/` and the build-time index regenerated. Every consumer of the index would see them, but the dev server would write into `src/` at runtime, the page would reload on every upload, and user data would mix with the vendored, licence-tracked packs.
2. Uploads kept as catalog data in `catalog/images/`, served at `/icons/custom/<file>`, and joined to the library at runtime. No reload, user data stays in `catalog/`, and the shipped packs stay untouched; the cost is a runtime layer over the build-time icon set.

Chosen: 2. Assumptions: a replaced shipped logo applies everywhere the icon name is drawn (an `icon:` of that name, a `ref:` to the entry, catalog cards, publish and export), because the owner asked to replace the logo, not one placement; a shipped logo is replaced by an image (shipped or uploaded), not by a Lucide glyph, because the offline viewer draws glyphs by name and cannot remap a vendor name onto one.

## Boundary

- `server/catalog-fs.mjs`: uploaded images under `catalog/images/<slug>.svg|png` form the `custom` pack (`custom/<slug>`), merged into the index `readAll`, `update` and `packs` read; `addImage` refuses a bad name, an existing name, more than 512 KB, a PNG without its signature, and an SVG with script, event handlers, `javascript:`, external references, `foreignObject`, a DOCTYPE or entities. `readAll` lets a shipped entry's `icon:` name its replacement (an image icon, never a glyph, ignored on a leftover `generic: true` entry); `editEntry` writes `icon` (reset when empty or the entry's own name; a part keeps a required image) and creates the vendor-file entry for a known icon that has none; the MCP fill no longer deletes a replacement.
- `server/workspace-plugin.mjs`: `POST /api/catalog/image { name, data }` (a base64 data URL) behind the local guard, `GET /icons/custom/<file>` from `catalog/images/` without a charset, a `catalog` event when an image changes, and uploaded names joined to `ICON_NAMES` for every server check; registered in `schema/managed-api.v1.json`'s local operation inventory.
- `src/catalog/catalog-merge.ts`: the same replacement rule as `readAll` (parity test).
- `src/icons/`: `icon-names.ts` gains `addIconNames`; a viewer-safe library module holds uploaded images and replacements, resolves a name to what it draws, and re-registers `ServiceLogo` marks; `ArchMark` draws the resolved name; `src/io/publish.ts` embeds the resolved image.
- `src/catalog/entry-editor.tsx` and a new image picker: the entry's image with "Change image" (search the library, upload an SVG or PNG) and "Use original logo".
- Out of scope: deleting or renaming uploaded images, cropping, the managed runtime (its static icon registry and hash do not include uploads), and the serverless bundled catalog (a static build without the dev server shows the original logos).

## Acceptance

- On `#catalog/<org>/analytics/reporting/alerting`, "Edit entry" → "Change image" → a shipped image → Save writes `icon:` into `catalog/<org>.yaml` (header comment and order kept); the entry page, the catalog card and a diagram node with `icon: org/alerting` draw the new image without a page reload; "Use original logo" restores it.
- Uploading a PNG and an SVG adds `custom/<name>`: it appears in the picker, in the catalog, in YAML completions, and `icon: custom/<name>` draws with no unknown-icon warning; an unsafe SVG, a non-PNG `.png`, an oversize file and a duplicate name are refused with a message.
- A diagram using a replaced logo and an uploaded image publishes to self-contained HTML that shows both offline.
- Node tests cover the upload checks, the replacement rule in both merges, `editEntry`'s `icon`, the fill keeping a replacement, and the route behind the local guard; `pnpm check`, `format:check`, `planning:check`, `lint:claude` green; browser check in both themes.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work (branch `feat/catalog-entry-images`).
- [x] Verify the acceptance criteria (evidence in `docs/findings/2026-10-05-dg97-catalog-images.md`). Retire with `/complete-roadmap` after merge.

## Linked research

No linked research yet.
