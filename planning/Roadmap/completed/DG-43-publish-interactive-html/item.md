---
type: "Roadmap Item"
title: "Publish: self-contained interactive HTML (viewer bundle — both lenses, story, particles, catalog descriptions, icons inlined; read-only) + folder → static site + embed"
description: "Publish: self-contained interactive HTML (viewer bundle — both lenses, story, particles, catalog descriptions, icons inlined; read-only) + folder → static site + embed"
tags: ["roadmap","DG-43","R1","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
release: "R1"
effort: "L (4 days)"
depends_on: ["DG-38","DG-31"]
source: "PRODUCT.md §3/§5; persona gap review G1; PRODUCT.md §3 R1; N12"
---


# DG-43 Publish

## R1 closure — 2026-09-29

Merged and pushed as `fbcb4df5`. The slim R1 contract is one self-contained customer-safe HTML file; folder sites and embed remain deferred. Actual app canvas, both lenses, stories, particles, fixed theme/profile and safe details are bundled without an editor or workspace backend. Notes and metrics are excluded; invalid dependencies fail closed. Final 24 browser/viewport cases and 15 interaction/security cases pass in Chromium, Firefox and WebKit, with no errors, external requests or writes. Largest artifact: 2,035,529 bytes gzip. Native Safari was not run. Independent privacy/UI/camera review passed. Local gates: 466 Node, 98 repository rules, 470 rule fixtures, 17 generated gates; build/typecheck/audit/format pass, lint has 11 inherited warnings and zero errors. Durable details: `../docs/findings/DG-43.md`; local evidence: `../.evidence/roadmap-publish/`. This closure supersedes the older broader acceptance below.

Read `PRODUCT.md` (releases, policies N1–N12) and the concept named in `source` first.

## Finding

- Nothing leaves the laptop today. The deliverable is a file the customer opens: one HTML with the viewer, both lenses, the story, particles, descriptions and icons, no network, no code from the author's machine. Rendering parity (N12) means the viewer *is* the app's canvas in read-only mode, not a re-implementation.

## Change

1. Viewer entry (`viewer/main.tsx`): canvas + lens switch + story bar + details card + legend + title block in view mode only; no editor, no workspace client; theme fixed by the publisher. 2. Build target producing `viewer.template.html` with all JS/CSS inlined (single file, ≤ 3 MB gzip target), CSP-safe (hashed inline script). 3. `publish.ts`: resolve components, subset the catalog to used entries, inline used icons as data URIs, the active profiles, customer-safe stripping (internal notes/metrics), write `<title>.atlas.html`. 4. Folder → static site: an index page with thumbnails linking to one HTML per diagram. 5. Embed snippet.

## Acceptance

- The lakehouse published HTML opens from disk in Chromium, Safari and Firefox with no network: lens morph, story, particles, hover cards all work; byte size reported; a folder publishes to a browsable index; the viewer renders pixel-identical to the app in view mode (side-by-side on the three showcases).

## Test / gate

Browser proof as listed; app gates; local-mode smoke (N2); root gates prove the app stays out of the library's `typecheck`/`lint`.

## Orchestrator notes

**Hardening pending:** before this wave starts, verify every API in the source, update `docs/verified-apis.md`, expand `## Change` into Steps→Check with skeletons, add Stop conditions.

Opus. This is R1's closing item; the R1 tour ends with it.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-43-publish-interactive-html.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-43
title: "Publish: self-contained interactive HTML (viewer bundle — both lenses, story, particles, catalog descriptions, icons inlined; read-only) + folder → static site + embed"
status: done
priority: P0
effort: L (4 days)
wave: 3
release: R1
depends_on: [DG-38, DG-31]
blocks: [DG-58, DG-49]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/viewer/* (new — the read-only viewer app built from the same components)
  - apps/diagram/scripts/build-viewer.mjs (new — a second Vite build target producing one self-contained HTML template)
  - apps/diagram/src/io/publish.ts (new — inline diagram + resolved components + catalog subset + used icons as data URIs into the template)
  - apps/diagram/src/io/export-menu.tsx (Publish… interactive HTML / folder site)
  - apps/diagram/server/mcp/tools/render.mjs (`diagram.publish`)
source: PRODUCT.md §3/§5; persona gap review G1; PRODUCT.md §3 R1; N12
```
