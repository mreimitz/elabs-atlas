---
type: "Roadmap Item"
title: "One hard-coded diagram on FlowNode/FlowGroupNode/FlowEdge laid out by layoutFlowElk"
description: "One hard-coded diagram on FlowNode/FlowGroupNode/FlowEdge laid out by layoutFlowElk"
tags: ["roadmap","DG-03","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "S (1 day)"
depends_on: ["DG-02"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §7 P0, §9; apps/diagram/docs/verified-apis.md"
---


# DG-03 Hard-coded diagram, nested ELK

This item is an **experiment**: ugly output is a valid result as long as it is measured and documented. Do not change the flow package.

## Finding

- `layoutFlowElk(nodes, edges, { direction, groups: [{ id, children }], edgeRouting, nodeSpacing, rankSpacing })` (`packages/flow/src/flow-layout/layout-flow-elk.ts` L319) sizes groups from children with `elk.padding` (L179), reserves header room (L103) and switches to `INCLUDE_CHILDREN` when groups exist (L195). Placed children come back with `parentId` (L258, L358). Never exercised at three levels with cross-boundary edges.
- `FlowGroupNode` needs `nodeTypes={{ group: FlowGroupNode }}`; children carry `parentId` + `extent: "parent"`; parents must precede children in the array.

## Steps

1. `fixtures/lakehouse-hardcoded.ts` — export `nodes: Node[]` and `edges: Edge[]`:
   - groups (`type: "group"`, `data: { title }`): `aws` (AWS account) ⊃ `vpc` (VPC 10.0.0.0/16) ⊃ `private` (private subnet); `databricks` (Databricks, SaaS); `snowflake` (Snowflake, SaaS).
   - leaves (`type: "brand"`, `data: { title, subtitle?, tone? }`): in `private`: `glue`, `s3-landing`, `s3-curated`, `msk`; in `vpc`: `nat`; in `aws`: `iam`; in `databricks`: `dbx-workspace`, `dbx-jobs`; in `snowflake`: `snow-wh`, `snow-db`; top-level: `okta` (actor-ish), `analytics-cloud`, `salesforce`, `postgres-rds` (inside `private`).
   - edges (`type: "brand"`, `data: { label }`): salesforce→s3-landing, postgres-rds→msk, msk→s3-landing, s3-landing→glue, glue→s3-curated, s3-curated→dbx-jobs (crosses aws→databricks), dbx-jobs→dbx-workspace, dbx-workspace→snow-db (crosses), snow-db→snow-wh, snow-wh→analytics-cloud, okta→analytics-cloud, iam→glue, nat→dbx-workspace (crosses two levels), **one group-to-group edge** `vpc`→`snowflake` labelled "PrivateLink".
   - order: `aws, vpc, private, databricks, snowflake` first, then leaves. Positions all `{x:0,y:0}`.
   **Check:** `typecheck:local` green; count = 5 groups, 14 leaves, 14 edges.
2. `layout/run-elk.ts`:
   ```ts
   export async function runElk(nodes: Node[], edges: Edge[], direction: "LR" | "TB") {
     const groups = nodes.filter((n) => n.type === "group").map((g) => ({ id: g.id, children: nodes.filter((n) => n.parentId === g.id).map((n) => n.id) }));
     const t0 = performance.now();
     const result = await layoutFlowElk(nodes, edges, { direction, groups, edgeRouting: "orthogonal" });
     return { ...result, ms: Math.round(performance.now() - t0) };
   }
   ```
   **Check:** returns nodes with `parentId` preserved and non-zero positions (console.table in dev).
3. `canvas-pane.tsx`: `useNodesState`/`useEdgesState` seeded from the fixture; `useEffect` → `runElk(...)` → set nodes/edges; `nodeTypes = { brand: FlowNode, group: FlowGroupNode }`, `edgeTypes = { brand: FlowEdge }` declared **outside** the component (React Flow warns otherwise); pass `fitViewKey` = a counter bumped after layout so `CanvasShell` refits. Add a temporary `LR | TB` toggle in `top-bar.tsx`? No — `touches` excludes it; use a `?dir=TB` query param read once.
   **Check:** the diagram renders; `?dir=TB` changes orientation.
4. Inspect and record in `docs/findings/DG-03-elk-nested.md` (with screenshots at LR and TB, both themes):
   - overlaps (node/node, node/header), edges crossing through group headers or other groups, where the group-to-group edge attaches (expected: nowhere sensible — `FlowEdge` needs handles), whether child order inside groups follows edge flow, spacing quality, `ms` timing;
   - a table "gap → where seen → proposed flow API" (candidates: per-group direction, header height option, floating group endpoints, spacing per level).
5. `typecheck:local`, `lint:local`, audit. **Check:** green / zero findings.

## Acceptance

- Renders all 19 nodes; every leaf inside its group at all three levels (screenshot zoomed to `private`).
- Cross-boundary edges terminate on handles; the group-to-group edge's behaviour is described in the findings doc.
- `ms` recorded for LR and TB (target < 300 ms; a miss is a finding, not a failure).
- Findings doc contains the gap table.

## Test / gate

Steps 3–5.

## Stop conditions

`layoutFlowElk` rejects nested `groups` (children of a group that is itself a child) → record the exact error in the findings doc as the primary gap and stop; wave 1 needs that answer.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-03-hardcoded-diagram-elk.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-03
title: "One hard-coded diagram on FlowNode/FlowGroupNode/FlowEdge laid out by layoutFlowElk"
status: done
priority: P0
effort: S (1 day)
wave: 0
depends_on: [DG-02]
blocks: [DG-05, DG-06, DG-07]
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/src/panes/canvas-pane.tsx
  - apps/diagram/src/fixtures/lakehouse-hardcoded.ts (new)
  - apps/diagram/src/layout/run-elk.ts (new)
  - apps/diagram/docs/findings/DG-03-elk-nested.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §7 P0, §9; apps/diagram/docs/verified-apis.md
```
