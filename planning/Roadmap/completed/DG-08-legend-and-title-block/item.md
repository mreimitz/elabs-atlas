---
type: "Roadmap Item"
title: "Spec-driven legend (owners / providers / edge kinds) and title block"
description: "Spec-driven legend (owners / providers / edge kinds) and title block"
tags: ["roadmap","DG-08","P1"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P1"
effort: "S (1 day)"
depends_on: ["DG-06","DG-07"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §4 (`legend:`), §5, §6; apps/diagram/docs/verified-apis.md → flow (Legend)"
---


# DG-08 Legend + title block

Read `docs/verified-apis.md` → flow. **Verified limitation:** flow's `Legend` categorical variant takes `items: { label: string; color: string }[]` only and draws every swatch as a colour dot (`packages/flow/src/legend/legend.tsx:73-99`) — there is no custom swatch renderer. Owners are distinguished by border style, edge kinds by marker/dash, so a colour-only swatch cannot show them. This item therefore builds the legend rows itself from ui parts. Record the gap.

## Finding

- D9: the legend must be in the exported picture → a React Flow `Panel` inside the canvas, not app chrome.
- Owners (DG-06) and edge kinds (DG-07) already define the visuals; the legend must reuse those exact exports, never restate them:
  - `src/nodes/zone-variants.ts`: `zoneVariants({ owner, kind })` (real `cva`), `zoneBodyVariants({ owner })` (the SaaS hatch lives on the BODY, not the frame).
  - `src/nodes/zone-node.tsx`: `OWNER_LABEL: Record<ZoneOwner, string>`.
  - `src/nodes/zone-data.ts`: `ZoneOwner`, `ZONE_NODE_TYPE = "arch/zone"`, `isZoneNode(node)`; the provider is `data.provider` (a vendor key; the header shows the mark `<vendor>/<vendor>`).
  - `src/edges/edge-style.ts`: `KIND_STROKE` (token references for the INLINE `stroke`, e.g. `"var(--flow-edge)"`), `MARKER_TYPE` (`MarkerType.ArrowClosed` / `Arrow` / `undefined`), `resolveLineStyle(kind, style)`, `resolveDash(lineStyle, animated)`, `KIND_GLYPH` (access → `KeyRound`, control → `Cog`), `SECURE_GLYPH`, `SECURE_WORDS`.
  - `src/edges/data-flow-edge-data.ts`: `FlowKind`, `FlowSecure`, `FLOW_EDGE_TYPE_KEY = "arch/flow"`, `DataFlowEdgeData.step`.
  - `src/edges/edge-label-cluster.tsx:50-53`: the step badge is `<Badge className="min-w-5 justify-center rounded-full px-1.5 tabular-nums">`.
  - `src/icons/register-packs.ts`: `ICON_INDEX["<vendor>/<vendor>"].label` (note: `aws/aws` → "Aws", `k8s/k8s` → "K8s").
- The floating-surface look is flow `Legend`'s own: `rounded-lg bg-surface-elevated/90 p-3 text-meta shadow-ring-sm backdrop-blur` (`legend.tsx:79`) — floating surfaces take `shadow-ring-*` and no border (conventions, Elevation).
- The main canvas (`canvas-pane.tsx`) still renders DG-03's lakehouse with built-in `FlowNode`/`FlowGroupNode` and `brand` edges — no zones, owners or `arch/flow` edges — so a legend there would be empty. The legend and title block are proven on a new `#legend` demo route; mounting them in the canvas pane from the compiled spec is DG-12's job.

## Steps

1. `build-legend.ts`: `buildLegend(nodes, edges, mode: "auto" | "none" | Array<"owners" | "providers" | "edges">)` → `null` for `none`, else `{ owners: ZoneOwner[], providers: string[], edgeKinds: FlowKind[], secure: Exclude<FlowSecure, "none">[], hasSteps: boolean }` from what is actually used (zones via `isZoneNode`, edges via `type === FLOW_EDGE_TYPE_KEY`), in first-seen order; sections not named in an array mode come back empty; `auto` = every section. Pure, React-free.
   **Check:** a dev-only assertion in the gallery view logs the result for the demo fixture and it equals the expected sets.
2. `diagram-legend.tsx`: `DiagramLegend({ mode })` reads nodes/edges from the React Flow store (`useNodes`/`useEdges` from `@xyflow/react`, or flow's re-exports — verify), calls `buildLegend`, renders `<Panel position="bottom-left">` with the floating-surface classes above and `data-slot="diagram-legend"`. Sections, each a heading (`Text variant="eyebrow" tone="muted"`) plus a `<ul>`:
   - **Owners**: per owner a 28×16 sample `<span aria-hidden className={cn(zoneVariants({ owner, kind: "generic" }), "inline-block h-4 w-7")}>` holding a body span with `zoneBodyVariants({ owner })` so the SaaS hatch shows, + `OWNER_LABEL[owner]`.
   - **Edges**: per kind an `aria-hidden` inline `<svg>` 28×12: a `<line>` with `stroke` = `KIND_STROKE[kind]` (inline — a `stroke-*` class is overridden, see the `KIND_STROKE` comment) and `strokeDasharray` = `resolveDash(resolveLineStyle(kind, undefined), false)`, plus an arrowhead `<path>` matching `MARKER_TYPE[kind]` (closed → filled triangle, open → open chevron, none → nothing), + the `KIND_GLYPH` if any, + the kind word. Then one row per used `secure` value (`SECURE_GLYPH` + `SECURE_WORDS`), then a step row (the step badge from `edge-label-cluster.tsx:50-53` showing `1` + "Numbered step") when `hasSteps`.
   - **Providers**: `ServiceLogo name={`${p}/${p}`} size={16} decorative` + the label from `ICON_INDEX`, with a small in-file override for labels the index spells badly (`aws` → "AWS", `k8s` → "Kubernetes"; record the index-label gap as a note in the findings file — the index is DG-04's).
     Whole legend inside ui `Collapsible` (open by default) whose `CollapsibleTrigger asChild` wraps a ui `Button variant="ghost" size="sm"` labelled "Legend" with a Lucide chevron; renders nothing when `buildLegend` returns `null` or every section is empty. Panel gets `pointer-events-auto` if needed (check).
     **Check:** in the browser, select the partner zone and press Backspace (React Flow deletes it) → the "Partner" row disappears; select the only `control` edge and delete it → the "control" row disappears; reload restores both.
3. `title-block.tsx`: `TitleBlock({ title, description, meta })` → `<Panel position="top-left">`, same floating surface, `data-slot="diagram-title"`; `Heading level={2} size="subtitle"` for the title (the top bar already owns the page `h1`), optional `Text variant="caption" tone="muted"` description, optional `Text variant="meta" tone="muted"` meta line; renders nothing without a title. Long titles `truncate` with `min-w-0` on the flex parent (width capped, e.g. `max-w-sm`).
4. `legend-demo.ts` + `legend-gallery-view.tsx` + `app.tsx`: a small hand-placed fixture (positions in code, like `fixtures/edge-gallery.ts` — no ELK): four zones, one per owner (`customer`, `saas`, `hosted`, `partner`), with at least three providers (e.g. `azure`, `org`, `aws`); DG-05 `arch/service` leaves inside them; `arch/flow` edges covering all five kinds, at least two `secure` values and steps 1–3, each edge built with `edgeMarkers(...)` + `edgeAriaLabel(...)` like the edge gallery fixture. The view renders `CanvasShell` (`archNodeTypes`, `archEdgeTypes`, `fitView`, `ZoomControls`) inside `<main aria-label="Legend demo">`, with `TitleBlock` (fixture title, description, a meta line) and `DiagramLegend`. The legend mode comes from the hash: `#legend` = `auto`, `#legend/none`, `#legend/<section>[,<section>…]` (read with `useHash` from `src/routes/use-hash.ts`). `app.tsx`: one branch for `hash === "#legend" || hash.startsWith("#legend/")`, full-viewport like `#edges`, under a `// DG-08` comment.
   **Check:** `#legend`, `#legend/none`, `#legend/edges` each render as expected (screenshots).
5. Keyboard: the legend trigger is a real `<button>` reachable by Tab; Enter/Space toggles it and `aria-expanded` follows. **Check:** focus-ring screenshot + `aria-expanded` read back before/after.
6. `docs/findings/DG-08-legend.md`: gap "`Legend` needs non-colour items (`renderSwatch` or an item `swatch: ReactNode`)" with proposed API; any other gap met (Panel tab order, title block has no library part, index labels).
7. `typecheck:local`, `lint:local`, `pnpm brand-ui audit --strict apps/diagram/src`, `pnpm exec prettier --check apps/diagram`. **Check:** green / zero findings / no new lint warnings in DG-08 files.

## Acceptance

- Screenshots (1440×900) of `#legend`, `#legend/none`, `#legend/edges` in light and dark; `#legend` in org-light; `#legend` greyscale (light) — every owner and edge kind still tellable apart by line style, arrowhead, glyph and word.
- A side-by-side crop: each legend swatch next to the real zone border / edge it explains, visibly the same.
- Step 2 live-removal check and step 5 keyboard proof.

## Test / gate

Steps 1, 2, 4, 5, 7.

## Stop conditions

`useNodes`/`useEdges` unavailable inside `CanvasShell` children → take nodes/edges as props from the gallery view and note it · `Panel` is not a descendant of `ReactFlow` in `CanvasShell`'s tree → read `canvas-shell.tsx` and place it where `ZoomControls` is placed · the SaaS hatch cannot render on a 28×16 swatch → keep the fill + the word, record it, do not invent a pattern · any file outside `touches` needed → stop and report.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-08-legend-and-title-block.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-08
title: "Spec-driven legend (owners / providers / edge kinds) and title block"
status: done
priority: P1
effort: S (1 day)
wave: 1
depends_on: [DG-06, DG-07]
blocks: [DG-13]
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/src/chrome/build-legend.ts (new)
  - apps/diagram/src/chrome/diagram-legend.tsx (new)
  - apps/diagram/src/chrome/title-block.tsx (new)
  - apps/diagram/src/fixtures/legend-demo.ts (new)
  - apps/diagram/src/galleries/legend-gallery-view.tsx (new)
  - apps/diagram/src/app.tsx (one hash branch `#legend`, append-only under `// DG-08`)
  - apps/diagram/docs/findings/DG-08-legend.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §4 (`legend:`), §5, §6; apps/diagram/docs/verified-apis.md → flow (Legend)
hardened: 2026-09-26 against diagram/integrate fef46ebf (names verified in the merged DG-05/06/07 code)
```
