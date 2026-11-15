---
type: "Roadmap Item"
title: "Tree kind: tidy tree and radial variants"
description: "A tree kind of nodes with children and optional cross links, laid out by a tidy-tree family (d3-hierarchy or ELK mrtree) with a radial variant for mind maps, with capability-tree and decomposition starters."
tags: ["roadmap", "DG-96", "v2", "V2", "P3"]
timestamp: "2026-10-06T13:54:55Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-04 from RS-08 in delivery order 6 of 6"
depends_on: ["DG-91"]
effort: "S (1 day)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-08-diagram-kinds-and-layout-families/outputs/2026-10-04-diagram-kinds-proposal.md"
track: "v2"
---

# Tree kind: tidy tree and radial variants

> **V2 backlog — allocated from RS-08 on 2026-10-04 by owner decision.** Work starts after the internal platform release (DG-83) and is not a direct or indirect V1 launch gate. The architecture kind never changes behaviour; every kind ships behind `kind:`.

## Goal

A tree kind of nodes with children and optional cross links, laid out by a tidy-tree family (d3-hierarchy or ELK mrtree) with a radial variant for mind maps, with capability-tree and decomposition starters.

## Why it matters

Decomposition and capability trees are cheap once the registry exists and recur in the organization enablement material (RS-08 §4).

## Boundary

- Vocabulary: `nodes` with `children` (nestable), optional `cross` links (dashed), `ref` for identity or drill-in; `direction` TB/LR and `variant: tidy | radial`.
- `src/layout/families/tree.ts`: tidy tree via `d3-hierarchy` (the only new dependency, tiny) or ELK `mrtree`, chosen by a parity test on the capability-tree starter; radial variant for mind maps. `manual: reorder` (siblings).
- Starters: Blank, Capability tree, Decomposition.

## Acceptance

- A 60-node capability tree renders without overlaps in TB, LR and radial, exports, and plays a story that frames a subtree.
- Cross links never affect placement and are drawn dashed.

## Test / gate

`pnpm check`, focused unit tests for the family and dialect tables, `#dev/spec-check` fixtures for the kind, and real browser evidence in both themes; viewer/export parity for every acceptance picture. Local mode, read-only guards and existing architecture behaviour stay unchanged. The owner authorized the authoring track to start on 2026-10-04 as a parallel V2 track; it still never enters a V1 dependency chain and never touches `server/managed/`.

## Steps and checks

Depends on DG-91. Files: `src/spec/dialect/` (tree tables), `src/layout/families/tree.ts` (new), `package.json` (`d3-hierarchy` only if ELK `mrtree` loses the parity test; record the decision in `log.md`), `src/nodes/tree/` (new, reuses the node card), `workspace/starters/tree/{blank,capability-tree,decomposition}.yaml`, `scripts/tests/tree-layout.test.mjs` (new), `docs/dialect-v2.md`.
1. Dialect: `nodes[]` with nested `children`, `cross[]` links, `variant: tidy | radial`, `direction`.
2. Family: tidy tree and radial; `manual: reorder` (siblings); cross links drawn dashed and excluded from placement.
Checks: 60-node fixture without overlaps in TB, LR and radial (geometry check); story frames a subtree; export parity.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work.
- [x] Verify the acceptance criteria.

## Linked research

- [RS-08](/Research/RS-08-diagram-kinds-and-layout-families/topic.md)
