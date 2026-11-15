---
type: "Roadmap Item"
title: "Marketecture kind and lane-grid layout family"
description: "A marketecture kind of nested regions (panel, band, column, row, grid, stack, hub) and tiles with optional arrows and chevron rows, laid out by an in-house box-model engine; the visual lens re-founded on that engine with Promote lens to marketecture; drill-in references to components of any kind; org-capabilities and connectivity catalog parts and the usableIn facet."
tags: ["roadmap", "DG-93", "v2", "V2", "P1"]
timestamp: "2026-10-05T06:54:58Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-04 from RS-08 in delivery order 3 of 6"
depends_on: ["DG-91"]
effort: "L (1.5 weeks)"
milestone: "V2"
priority: "P1"
release: "v2"
source: "planning/Research/RS-08-diagram-kinds-and-layout-families/outputs/2026-10-04-diagram-kinds-proposal.md"
track: "v2"
---

# Marketecture kind and lane-grid layout family

> **V2 backlog — allocated from RS-08 on 2026-10-04 by owner decision.** The owner authorized the diagram-kind authoring track (DG-91…DG-96) to start on 2026-10-04 as a parallel V2 track and started this item after DG-92 was retired; it is not a direct or indirect V1 launch gate and must not touch `server/managed/`. The architecture kind never changes behaviour; every kind ships behind `kind:`.

## Goal

A marketecture kind of nested regions (panel, band, column, row, grid, stack, hub) and tiles with optional arrows and chevron rows, laid out by an in-house box-model engine; the visual lens re-founded on that engine with Promote lens to marketecture; drill-in references to components of any kind; org-capabilities and connectivity catalog parts and the usableIn facet.

## Why it matters

Presales overviews are box models, not graphs; one engine for lens and authored marketecture removes a duplicate and makes components the drill-down beneath an overview (RS-08 §4, §5, §7).

## Boundary

- Vocabulary: `regions` (`panel | band | column | row | grid | stack | hub`, nestable; `direction`, `gap`, `align`, `weight`, `columns`, `connector: chevron` on a row), `tiles` (icon, label, caption; size `chip | tile | card | bullet`; `ref` to catalog or component), `captions`, `badges`, optional `arrows` (region/tile → region/tile, straight or single-bend orthogonal).
- `src/layout/families/lane-grid.ts`: bottom-up intrinsic sizes from the shared text estimate → top-down flex/grid distribution → absolute rects; deterministic; `manual: reorder` (reorder tiles, resize region weights; **no free xy**, owner decision 2026-10-04).
- Visual lens re-founded on this family (owner decision 2026-10-04): `derive-visual.ts` emits a lane-grid document (lanes → a `row` of `column` regions); `lane-layout.ts` retired after parity proofs; "Promote lens to marketecture diagram" writes a marketecture file whose tiles drill into the source architecture.
- Drill-in references (RS-08 §5): a tile/step/participant/entity with `ref: ws/…` of any kind shows a collapsed card with icon, title, description and kind badge; Enter/double-click opens the nested read-only canvas via the existing `&into=` route; `component_replacements` matches tiles by the node heuristics.
- Catalog: `usableIn` facet; `catalog/parts/<org>-capabilities.yaml` and `catalog/parts/connectivity.yaml` with `tile: { short, caption }`; *Capabilities* and *Connectivity* folders; entry pages show "Use in" and a tile snippet.
- Starters: Blank, Stack, Pillars, Hub, Capability map, Journey. *Slide* lens fits a 16:9 sheet.

## Acceptance

- The three owner reference marketectures (AI foundation, platform overview, Answers/MCP ecosystem) are reproduced as starters with the organization style profile and export at 16:9 without overlaps (geometry check).
- Lens parity: every architecture example renders its visual lens through the lane-grid family with no regression in the existing `lens-*` browser proofs and unit tests; `lane-layout.ts` is removed.
- A tile referencing the Analytics Cloud tenant component drills in and back without losing the parent's editor state; promoting a lens produces a valid file that compiles and references the source.

## Test / gate

`pnpm check`, focused unit tests for the family and dialect tables, `#dev/spec-check` fixtures for the kind, and real browser evidence in both themes; viewer/export parity for every acceptance picture. Local mode, read-only guards and existing architecture behaviour stay unchanged. The owner authorized the authoring track to start on 2026-10-04 as a parallel V2 track; it still never enters a V1 dependency chain and never touches `server/managed/`.

## Steps and checks

Depends on DG-91. Order: D1 engine → D2 kind → D3 lens re-founding (solo; touches `src/visual/`) → D4 references and catalog.
**D1 engine.** Files: `src/layout/families/lane-grid.ts` (new), `scripts/tests/lane-grid.test.mjs` (new). Regions with `direction`, `gap`, `padding`, `align`, `weight`, `columns`; tiles with size variants; bottom-up intrinsic sizing from `visualTextWidth`, top-down distribution, absolute rects; arrows between nearest sides; `manual: reorder`. Pure, React-free, deterministic.
**D2 kind.** Files: `src/spec/dialect/` (marketecture tables), `src/nodes/marketecture/` (new: region, tile, caption, badge, chevron row), `workspace/starters/marketecture/{blank,stack,pillars,hub,capability-map,journey}.yaml`, `docs/dialect-v2.md`. The *Slide* lens fits a 16:9 sheet; export defaults to that ratio.
**D3 lens.** Files: `src/visual/derive-visual.ts`, `src/visual/build-visual-graph.ts`, `src/visual/lane-panel-node.tsx`, `src/visual/capability-box-node.tsx`, remove `src/visual/lane-layout.ts` after parity. `derive-visual.ts` emits a lane-grid document; existing `lens-*` browser proofs and `check-visual-geometry.ts` run against it; "Promote lens to marketecture diagram" writes a new file whose tiles carry `ref: ws/<source>` drill-ins.
**D4 references and catalog.** Files: `src/spec/dialect/catalog-refs.ts`, `src/spec/compile/compile-arch.ts` (drill-in card), `src/components/component-workflow.tsx`, `server/components-fs.mjs` (replacement matching for tiles), `catalog/parts/<org>-capabilities.yaml`, `catalog/parts/connectivity.yaml`, `catalog/.folders.yaml`, `src/catalog/entry-snippet.ts`, `src/catalog/entry-view.tsx` ("Use in"), `server/catalog-fs.mjs` (`usableIn`, `tile` fields).
Checks: the three owner reference marketectures reproduced as starters with zero geometry collisions at 16:9; visual-lens parity suite green with `lane-layout.ts` deleted; drill-in from a tile into the Analytics Cloud tenant component and back in the browser; promoted file validates and opens; `pnpm audit:ui --strict` clean.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work.
- [x] Verify the acceptance criteria.

## Linked research

- [RS-08](/Research/RS-08-diagram-kinds-and-layout-families/topic.md)
