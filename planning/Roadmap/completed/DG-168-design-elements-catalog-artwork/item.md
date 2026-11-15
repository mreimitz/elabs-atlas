---
type: "Roadmap Item"
title: "Design elements in the catalog and artwork placement"
description: "Brand artwork is a design/ family in the catalog (SVG under public/icons/design/, metadata in catalog/design.yaml: anchor, bleed, size, tone, source, curated), served by the catalog API and page, searchable through the MCP catalog tools, referenced as design/<slug>, and placed on pages by a design's placement rules or an explicit ::decoration directive."
tags: ["roadmap", "DG-168", "documents"]
timestamp: "2026-10-18T15:03:42Z"
status: "done"
depends_on: ["DG-166"]
---

# Design elements in the catalog and artwork placement

## Goal

Brand artwork is a design/ family in the catalog (SVG under public/icons/design/, metadata in catalog/design.yaml: anchor, bleed, size, tone, source, curated), served by the catalog API and page, searchable through the MCP catalog tools, referenced as design/<slug>, and placed on pages by a design's placement rules or an explicit ::decoration directive.

## Why it matters

The whitepaper look depends on streak, data-line and swoosh artwork bleeding off page edges; the owner wants it in the catalog as a Design section (RS-14 gap 2.3); owner decision 2026-10-18: Atlas draws the artwork itself as SVG instead of importing files. Depends on the document designs item and the full-bleed spike.

## Order and dependencies

Delivery order 3 of 4 in the whitepaper track (RS-14 §3). Depends on DG-166 and the full-bleed spike finding.

## Milestones

- [x] design/ family: files, catalog/design.yaml metadata, catalog API, hosted catalog page preview, MCP catalog search
- [x] ::decoration directive and design placement rules (cover, chapter openers, closing band)
- [x] Artwork drawn as original SVG (streaks, data lines, swooshes, light and dark variants) and filed as the catalog's Design entry, curated
- [x] Gates: unit tests, hosted walk step with a decorated cover

## Linked research

- [RS-14](/Research/RS-14-document-designs/topic.md)
