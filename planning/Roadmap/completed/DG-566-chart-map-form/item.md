---
type: "Roadmap Item"
title: "Map charts"
description: "A filled map is a chart form: regions coloured by a value in steps or a continuous scale, with optional sized symbols, place labels, an inset, emphasis of regions and notes, joined to the data by a region code or name with unmatched rows listed."
tags: ["roadmap", "DG-566"]
timestamp: "2026-12-19T04:17:51Z"
status: "done"
depends_on: ["DG-555"]
mcp: "in-item"
---

# Map charts

## Goal

A filled map is a chart form: regions coloured by a value in steps or a continuous scale, with optional sized symbols, place labels, an inset, emphasis of regions and notes, joined to the data by a region code or name with unmatched rows listed.

## Why it matters

The owner named the filled map in the complexity yardstick. Where something happens is one of the basic stories and every editorial competitor offers maps.

## Milestones

- [x] Border data chosen and recorded: one open global source for countries and for first-level regions of every country, with licence, attribution, size, update route and the handling of disputed borders; served by Atlas itself, loaded per country on demand
- [x] World countries map and a regions map for every country whose first-level codes could be verified (125 in edition 1; a country without one says its borders are not available, decision 2026-12-07), with region matching by code or name, a list of rows that did not match and a one-click fix
- [x] Colour in steps or continuous with a readable key; no-data styling; fit to the regions that have data; symbols, labels, inset; emphasis and notes on regions
- [x] Walkthrough steps move and zoom between regions; on narrow widths the key moves below and notes become a numbered key
- [x] Further and finer region sets are added as data files without product changes; published self-contained pages carry only the borders they show; MCP covers the form

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Log

- 2026-12-07: Selected Natural Earth v5.1.2 for compact, public-domain world and first-level borders. Atlas can carry the optional “Made with Natural Earth” credit and refresh the layers from a pinned release. Compared with geoBoundaries gbOpen, whose archived country layers offer finer detail and use several licences. Its CC BY 4.0 layers require attribution and notice of changes. Its sampled regional layers were larger and its country and composite files apply different disputed-border rules.
- 2026-12-07: Compared both Natural Earth viewpoints against the pinned source and found differences in Crimea, Kosovo, Northern Cyprus, Somaliland, Kashmir and the Golan Heights. The owner will decide how Atlas draws disputed areas. The generator requires an explicit viewpoint and records it in each preview. The ISO preview withholds regional layers that would conflict with its world layer.
- 2026-12-07: Checked first-level codes against two ISO 3166-2 references. Reviewed code corrections, combined lower-level geometry when it reconstructs the required regions, and recorded known coverage omissions per country. The de facto preview has 125 country layers and 8.73 MB of data. The ISO preview has 120 country layers and 6.93 MB. Some source borders predate reforms, including changes in Estonia and Norway. The milestone remains open pending the viewpoint decision and complete first-level coverage.
- 2026-12-07: Implemented same-origin loading and managed serving of one boundary file per requested country or the world. Targeted tests cover missing layers, packaged files and exact request names. Generated geometry remains in local review evidence.
- 2026-12-07: The repository lead approved Natural Earth as the only boundary source for the first version. The map form will explicitly identify countries without regional coverage. Estonia and Kenya are the first candidates for later additions based on current first-level codes and documented reuse terms. Their outlines differ from the world layer. The [boundary source comparison](/Research/RS-42-chart-studio-charts-as/notes/2026-12-07-map-boundary-sources.md) records the licensing and coverage evidence. The code and tests can land independently of the geometry. The owner’s viewpoint decision is still pending.
- 2026-12-07: When the boundary files ship, add “Made with Natural Earth” and the pinned subdivision code reference’s MIT notice to `NOTICE`, alongside the in-file provenance.
