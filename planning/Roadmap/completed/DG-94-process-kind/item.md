---
type: "Roadmap Item"
title: "Process diagram kind with swimlanes"
description: "A process kind with lanes and optional phases, steps (start, end, task, decision, gateway, document, data, event, annotation), labelled next edges and subprocess drill-in, laid out by ELK layered ranking plus in-house lane banding and an ELK interactive re-route pass."
tags: ["roadmap", "DG-94", "v2", "V2", "P2"]
timestamp: "2026-10-05T21:51:52Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-04 from RS-08 in delivery order 4 of 6"
depends_on: ["DG-91"]
effort: "M (4 days)"
milestone: "V2"
priority: "P2"
release: "v2"
source: "planning/Research/RS-08-diagram-kinds-and-layout-families/outputs/2026-10-04-diagram-kinds-proposal.md"
track: "v2"
---

# Process diagram kind with swimlanes

> **V2 backlog — allocated from RS-08 on 2026-10-04 by owner decision.** The owner authorized the diagram-kind authoring track (DG-91…DG-96) to start on 2026-10-04 as a parallel V2 track and started this item on 2026-10-05 after DG-93 was retired; it is not a direct or indirect V1 launch gate and must not touch `server/managed/`. The architecture kind never changes behaviour; every kind ships behind `kind:`.

## Goal

A process kind with lanes and optional phases, steps (start, end, task, decision, gateway, document, data, event, annotation), labelled next edges and subprocess drill-in, laid out by ELK layered ranking plus in-house lane banding and an ELK interactive re-route pass.

## Why it matters

Flowcharts with decisions and swimlanes are a standing presales and enablement need, and ELK partitioning cannot place lanes perpendicular to the flow axis (RS-08 §4).

## Boundary

- Vocabulary: `lanes` (role/actor, `ref` to personas), optional `phases` perpendicular to the flow axis, `steps` (`start | end | task | decision | gateway | document | data | event | annotation`, `subprocess` with `ref` for drill-in or inline expansion), `next` edges with sugar `check -> ship: Yes`, `condition`, `default`.
- `src/layout/families/swimlane-layered.ts`: pass 1 ELK layered on the whole graph with `considerModelOrder` so authored order survives; pass 2 group each layer by lane, assign lane bands, fix positions, re-run ELK in `INTERACTIVE` mode for orthogonal routes and edge-label placement; plain layered TB without lanes. `manual: free` within a lane only.
- Nodes/edges: diamond, rounded task, gateway, document, terminal; Yes/No labels at the branch origin; lane headers; legend of lanes. Personas added to `parts/generic.yaml`: developer, data steward, executive, support engineer.
- Starters: Blank, With swimlanes, Approval.

## Acceptance

- The owner's sales hand-off flowchart is reproduced as a starter: decisions branch left/right with Yes/No labels, merges route cleanly, and no edge crosses a node (geometry check) in TB and LR.
- With three lanes, every step sits inside its lane band and cross-lane edges stay orthogonal; dragging a step keeps it inside its lane.
- A subprocess step drills into its referenced process diagram and expands inline when `expand: true`.

## Test / gate

`pnpm check`, focused unit tests for the family and dialect tables, `#dev/spec-check` fixtures for the kind, and real browser evidence in both themes; viewer/export parity for every acceptance picture. Local mode, read-only guards and existing architecture behaviour stay unchanged. The owner authorized the authoring track to start on 2026-10-04 as a parallel V2 track; it still never enters a V1 dependency chain and never touches `server/managed/`.

## Steps and checks

Depends on DG-91. Files: `src/spec/dialect/` (process tables), `src/layout/families/swimlane-layered.ts` (new; reuses `run-elk.ts` helpers), `src/nodes/process/` (new: terminal, task, decision, gateway, document, data, event, lane header, phase band), `src/edges/` (branch label at origin), `workspace/starters/process/{blank,swimlanes,approval}.yaml`, `catalog/parts/generic.yaml` (personas), `scripts/tests/swimlane-layout.test.mjs` (new), `docs/dialect-v2.md`.
1. Dialect: `lanes[]`, optional `phases[]`, `steps[]` (`type`, `lane`, `title`, `ref`, `expand`), `next[]` with sugar `a -> b: Yes` and map form (`label`, `condition`, `default`). Validation: step outside a declared lane, decision with fewer than two outgoing edges (warning), unknown type.
2. Family: pass 1 ELK layered with `considerModelOrder`; pass 2 lane banding; pass 3 ELK `INTERACTIVE` re-route with fixed positions; `manual: free` constrained to the lane band. Without lanes: plain layered.
3. Subprocess: `ref` drill-in card; `expand: true` inline expansion reusing the DG-26 prefixing rules.
Checks: unit tests that every step's rect lies inside its lane band and layers are monotonic; the sales hand-off starter has no edge–node crossings in TB and LR (geometry check); browser proof of drag inside a lane and of a subprocess drill-in.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work.
- [x] Verify the acceptance criteria.

## Linked research

- [RS-08](/Research/RS-08-diagram-kinds-and-layout-families/topic.md)
