---
type: "Roadmap Item"
title: "Equal line labels share only where the lines run together"
description: "Two flows with the same label share one 'label ×N' caption only when they meet their common box on the same side; flows on opposite sides keep their own labels, and a flow can opt out of sharing with shareLabel: false."
tags: ["roadmap", "DG-316"]
timestamp: "2026-11-11T08:56:59Z"
status: "active"
mcp: "in-item"
---

# Equal line labels share only where the lines run together

## Goal

Two flows with the same label share one 'label ×N' caption only when they meet their common box on the same side; flows on opposite sides keep their own labels, and a flow can opt out of sharing with shareLabel: false.

## Why it matters

Feedback from Atlas (GitHub issue 13, 2026-11-05): two ODBC lines on opposite sides of the organization Replication Server were merged into one 'ODBC ×2' caption on one line, leaving the other unlabeled, so Claude changed one line's protocol to get its label back and the diagram became inconsistent.

## Reverted 2026-11-05

The first attempt (commit 2ddeb80f5) was reverted on the owner's decision. It only split the shared caption; the line itself stays wrong. In the reported shape the Target platform line leaves Target's far side, runs back over the Target and Replication server boxes, and enters the server from the side facing Sources, so its own label lands on the wrong side, above the Sources gap. Before/after screenshots of the reported shape showed it. The real fix is the route: a flow from the zone on the right must enter the shared box from the right. Its test must check the route (side it enters, no crossing other boxes) and the label position, not only that a label box exists, and the change must be looked at in the browser on the reported shape before it is called done.

## Built 2026-11-06

- Route: `turnedFlows` (`src/layout/layout-from-spec.ts`) finds two-way flows whose first-pass route meets a box from across it (`routeMeeting`, `src/edges/group-flow-labels.ts`); a second pass lays them out reversed (`runElk` option `reverse`, as for `direction: back`), and `followZoneDirection` gives them the reverse zone ports. In the reported shape the Target platform line now runs straight from Target into the server's right side, with its label in that gap.
- Captions: `captionsApart` finds shared captions whose flows still meet the box at different places; a last pass lays the diagram out with them apart and writes `route.labelApart`, which `groupFlowLabels` uses on the canvas. The first pass is unchanged, so a diagram without such flows lays out exactly as before.
- Tests: `scripts/tests/shared-label-place.test.mjs` (route inside its gap, meeting side, label position, fan-in still shares, unit cases). Fails with the source reverted and with only the reversal disabled.
- Open: `shareLabel: false`; a same-side fan-out test.

## Built 2026-11-23

- `shareLabel: false` on a flow (architecture, dialect v1; default `true`): `groupFlowLabels` (`src/edges/group-flow-labels.ts`) leaves the flow out of every shared caption, so the layout reserves its own label and the canvas and published view draw it. Carried from the definitions (`FLOW_DEF`, editor hover and completion text, JSON schemas) through normalize and compile (`data.shareLabel: false`, only when written) and kept in published sources (`src/viewer/manifest.ts`). Documented in `docs/dialect-v0.md` §5.2; served by the MCP `guide` `write` rules and the generated Layout section (`layout-guide.ts`); `docs/managed-mcp.md` records it. Tool contract stays `3.14.0`.
- Tests in `scripts/tests/shared-label-place.test.mjs`: same-side fan-out still shares (laid out); `shareLabel: false` keeps both labels where they would share, and `true` behaves as omitted (laid out); a non-boolean is `wrong-type`; unit: an opted-out flow joins no group in either order while the others still share. Three fail with the source reverted; two fail with only the grouping line reverted. The fan-out test guards existing behaviour and passes either way.

## Milestones

- [x] Shared captions group by the side each flow meets the shared box, read from the laid-out route; pre-layout grouping (layout reservation, relayout key) is unchanged
- [x] A flow whose shared caption splits after the layout gets its own label placed beside its route, so no label is left without room
- [x] Per-flow shareLabel: false in the dialect, schema, editor help and MCP-facing guidance keeps that flow's own label
- [x] Unit tests that fail without the change: opposite-side flows split, same-side fan-in and fan-out still share, shareLabel false never shares
- [x] A flow between neighbouring zones enters the shared box from the side facing its far end, without running over other boxes; checked by a route test and by a browser screenshot of the reported shape

## Linked research

No linked research yet.
