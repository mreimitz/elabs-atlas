---
type: "Roadmap Item"
title: "DataFlowEdge: kind/style/animated/secure/direction/step/protocol/schedule; floating variant for zone endpoints"
description: "DataFlowEdge: kind/style/animated/secure/direction/step/protocol/schedule; floating variant for zone endpoints"
tags: ["roadmap","DG-07","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2 days)"
depends_on: ["DG-03"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D12, §4 flows; apps/diagram/docs/verified-apis.md → flow"
---


# DG-07 DataFlowEdge

Read `docs/verified-apis.md` → flow, then **in full**: `packages/flow/src/flow-edge/flow-edge.tsx`, `flow-edge-path/`, `flow-floating-edge/` (endpoint geometry), `flow-weighted-edge/` (selected style, `EdgeLabelPill` use), `flow-edge-tokens/`. Copy their patterns.

## Finding

- Rule (`.claude/rules/flow-maps-editor.md`): a custom edge draws through `FlowEdgePath`, never `BaseEdge`; `selected` recolour is not the only focus cue; an edge ends on a measured handle, never the node rectangle. Stroke width literals are a known debt — read the width from `flow-edge-tokens`, do not add a literal.
- D12 axes: `kind` data|request|access|control|network · `style` solid|dashed|dotted · `animated` · `secure` tls|vpn|private-link|sso|none · direction forward|back|both · `step` · `protocol` · `schedule`.
- Flows may target a zone (DG-06 gives zones `in`/`out` ports, so a zone endpoint *can* be a handle). A floating endpoint on the zone rectangle is nicer; do it only if `FlowFloatingEdge` exports its geometry helper — otherwise use the zone's ports and note the gap.

## Steps

1. `data-flow-edge-data.ts`:
   ```ts
   export type FlowKind = "data" | "request" | "access" | "control" | "network";
   export interface DataFlowEdgeData extends Record<string, unknown> {
     label?: string; kind?: FlowKind; style?: "solid" | "dashed" | "dotted"; animated?: boolean;
     secure?: "tls" | "vpn" | "private-link" | "sso" | "none"; direction?: "forward" | "back" | "both";
     step?: number; protocol?: string; schedule?: string; floating?: boolean; classes?: string[];
   }
   export const FLOW_EDGE_TYPE_KEY = "arch/flow" as const;
   export type DataFlowEdge = Edge<DataFlowEdgeData, typeof FLOW_EDGE_TYPE_KEY>;
   ```
2. `edge-style.ts`: pure maps — `DASH: { solid: undefined, dashed: "6 4", dotted: "2 3" }`; `MARKER_END: { data: MarkerType.ArrowClosed, request: MarkerType.Arrow, access: MarkerType.Arrow, control: MarkerType.ArrowClosed, network: undefined }`; `KIND_CLASS: { data: "stroke-flow-edge", request: "stroke-flow-edge", access: "stroke-flow-edge-strong", control: "stroke-flow-edge", network: "stroke-border-strong" }` — **verify each class exists** by grepping `flow-edge` in `packages/tokens/src/themes.css`; use only tokens found there. `SECURE_GLYPH: { tls: Lock, vpn: Shield, "private-link": Cable, sso: Key }` (Lucide named imports). Second channel per kind: `data` closed arrow solid · `request` open arrow · `access` open arrow + `Key`/`Lock` glyph always shown · `control` closed arrow + `dotted` forced when no style given · `network` no arrow, `border-strong`.
3. `edge-label-cluster.tsx`: rendered inside `EdgeLabelRenderer` at `labelX/labelY`; one flex column: `[step badge] [label text]`, then `[secure glyph + protocol code chip] [schedule meta]`. Use `EdgeLabelPill` for the label; `Badge` (round, `tabular-nums`) for `step`; `<code className="text-code">` for protocol; `text-meta text-muted-foreground` for schedule. Wrapper `className="nodrag nopan pointer-events-auto"`.
4. `data-flow-edge.tsx`:
   ```tsx
   export function DataFlowEdge(props: EdgeProps<DataFlowEdge>) {
     const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data = {}, selected, id } = props;
     const [path, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 8 });
     const kind = data.kind ?? "data"; const dir = data.direction ?? "forward";
     return (
       <>
         <FlowEdgePath id={id} path={path} selected={selected}
           className={cn(KIND_CLASS[kind], data.animated && "react-flow__edge-path--animated")}
           strokeDasharray={DASH[data.style ?? (kind === "control" ? "dotted" : "solid")]}
           markerEnd={dir !== "back" ? MARKER_END[kind] : undefined} markerStart={dir !== "forward" ? MARKER_END[kind] : undefined}
           aria-label={`${props.source} to ${props.target}${data.label ? `: ${data.label}` : ""}`} />
         <EdgeLabelRenderer><EdgeLabelCluster x={labelX} y={labelY} data={data} kind={kind} /></EdgeLabelRenderer>
       </>
     );
   }
   ```
   Adapt the `FlowEdgePath` props to its real signature (read `flow-edge-path.tsx`; it may take `markerEnd` differently or own `selected` styling — copy what `FlowWeightedEdge` does). For `animated`, React Flow animates when the **edge object** has `animated: true`; set that in `toReactFlow` (DG-10) and here only add the dash class if `FlowEdgePath` does not handle it. `both` direction = markers at both ends. Reduced motion: if `data-motion-pref="reduced"` on `html`, do not set `animated` (read via `matchMedia("(prefers-reduced-motion)")` or the tokens `useMotionPreference` if exported — grep `packages/tokens/src/index.ts`).
   **Check:** an edge renders with label, step, protocol, secure glyph in a scratch canvas.
5. `zone-endpoint.ts` + floating: if `FlowFloatingEdge`'s geometry (`getFloatingEdgeParams` or similar — grep `packages/flow/src/flow-floating-edge`) is exported, use it when `data.floating` and the source/target is an `arch/zone`; else fall back to the zone's `in`/`out` ports and write the finding "floating helper not exported".
6. `edge-types.ts`: `export const archEdgeTypes = { [FLOW_EDGE_TYPE_KEY]: DataFlowEdge }`.
7. `fixtures/edge-gallery.ts` + `#edges` route: pairs of `arch/service` nodes with one edge each: 5 kinds × 3 styles; animated; each `secure`; steps 1–3; protocol + schedule; `both`; `back`; node→zone; zone→zone. Laid out in code.
   **Check:** screenshots light/dark; greyscale copy — five kinds distinguishable by marker/dash/glyph; `data-motion-pref="reduced"` set on `<html>` → no animation (screen recording, 3 s).
8. Keyboard: Tab reaches edges (React Flow `edgesFocusable`), focus indicator visible (from `FlowEdgePath`). **Check:** screenshot with an edge focused.
9. Compare against `@tisoap/react-flow-smart-edge` **on paper only** (do not install): on the DG-03 fixture, count edges crossing through zones with `getSmoothStepPath`; note whether `FlowSmartEdge` (try it as the path source on the fixture) reduces that; write the result in the findings doc.
10. `docs/findings/DG-07-edge-primitives.md`: the "edge group" proposal (stroke/selected/label cluster once), floating-helper export, animated + reduced motion handling, marker set per kind.
11. `typecheck:local`, `lint:local`, audit. **Check:** green / zero findings.

## Acceptance

- Step 7 screenshots + greyscale + reduced-motion recording; step 8 focus screenshot; no literal stroke width or raw colour (audit + grep `strokeWidth=` in `src/edges` returns nothing).
- Zone endpoints follow a zone's resize and collapse (short recording).

## Test / gate

Steps 7, 8, 11.

## Stop conditions

`FlowEdgePath` requires props not derivable here → read `flow-weighted-edge.tsx` for the exact usage; if still blocked, stop and quote the signature · a needed `stroke-flow-*` token is missing → use `stroke-border-strong`/`stroke-flow-edge` and note it.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-07-data-flow-edge.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-07
title: "DataFlowEdge: kind/style/animated/secure/direction/step/protocol/schedule; floating variant for zone endpoints"
status: done
priority: P0
effort: M (2 days)
wave: 1
depends_on: [DG-03]
blocks: [DG-08, DG-10]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/edges/data-flow-edge-data.ts (new)
  - apps/diagram/src/edges/edge-style.ts (new — kind → marker/dash maps)
  - apps/diagram/src/edges/data-flow-edge.tsx (new)
  - apps/diagram/src/edges/edge-label-cluster.tsx (new)
  - apps/diagram/src/edges/zone-endpoint.ts (new — rectangle intersection)
  - apps/diagram/src/edges/edge-types.ts (new)
  - apps/diagram/src/fixtures/edge-gallery.ts (new)
  - apps/diagram/src/app.tsx (hash route `#edges`)
  - apps/diagram/docs/findings/DG-07-edge-primitives.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D12, §4 flows; apps/diagram/docs/verified-apis.md → flow
```
