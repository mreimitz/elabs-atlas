---
type: "Roadmap Item"
title: "Layout from spec: nested ELK, per-diagram and per-zone direction, notes placement, manual positions"
description: "Layout from spec: nested ELK, per-diagram and per-zone direction, notes placement, manual positions"
tags: ["roadmap","DG-11","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2 days)"
depends_on: ["DG-10"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D6, §9; apps/diagram/docs/findings/DG-03-elk-nested.md; apps/diagram/docs/findings/DG-03-canvas-states.md"
---


# DG-11 Layout from spec

Read `docs/verified-apis.md` → **flow** (incl. **Layout (DG-11)** and **Not re-exported by flow**), **React Flow engine facts**, **Browser checks**, then `docs/findings/DG-03-elk-nested.md` and `docs/findings/DG-03-canvas-states.md`, then DG-10's item file (the graph this lays out). DG-10 must be merged first.

Every code block below was typechecked, linted (0 errors), Prettier-formatted with the repo config and audited (0 findings) on b6b6857a + DG-09 + DG-10 on 2026-09-26. During hardening, steps 6a, 6b and 6d were run in Chromium at 1440×900 (Vite 6.4.3); 6c was checked on the finished wave-2 tree by measuring the five boxes (same left edge, rising tops), not with the script below; steps 6e–6h were not run (they are the builder's checks). **Type the files in exactly as given.**

## Finding

- **After DG-10** the canvas draws `compileText(text).graph` unlaid-out: every node at `{0,0}`, no fit, no loading state. `app.tsx` recompiles on every keystroke (`useMemo`), so this item lays out every compile from scratch; DG-12 replaces that with patching.
- **`layoutFlowElk`** (`packages/flow/src/flow-layout/layout-flow-elk.ts:319`, exported from `packages/flow/src/index.ts:77` with `FlowElkEngine` L78, `FlowElkGraph` L79, `FlowLayoutElkOptions` L80, `FlowLayoutElkResult` L81):
  - takes one `direction` for the whole graph (L40) and `groups` (L54); no per-group options.
  - `loadEngine` (L62) is the only hook that sees the ELK graph: this item passes an engine whose `layout` decorates the graph first.
  - the root sets `elk.hierarchyHandling: INCLUDE_CHILDREN` (L195), under which a zone's own `elk.direction` is ignored.
  - if the engine throws, it warns (`warnFallback` L140) and returns dagre with `engine: "dagre"` (L93) — this item treats that as a failed layout.
  - every placed child gets `extent: "parent"` (L359) and per-direction `sourcePosition`/`targetPosition`; this item takes only positions and group sizes (DG-06's auto-fit must be able to drag a child across a zone edge).
  - `edgeRouting: "orthogonal"` (L42) returns no bend points (DG-03 gap 2); DG-07's edges draw their own paths.
- **Collapse** (flow `use-flow-groups`, `packages/flow/src/index.ts:30`): `collapseGroup` (`group-operations.ts:228`) snapshots the children and shrinks the zone to `OVERVIEW_WIDTH × OVERVIEW_HEIGHT` = 220×48 (L21–22); `expandGroup` (L308) restores the snapshot. The zone's toggle (DG-06, `zone-node.tsx` L239–245, named "Collapse <title>" / "Expand <title>") calls these; nothing re-lays out today, so a collapsed chip sits at its old position inside a parent of the old size (`DG-03-canvas-states.md` §4, wave-0 review screenshot `.evidence/review-wave0/08-light-vpc-collapsed.png`).
- **Measurement:** React Flow renders a node with `visibility: hidden` until measured (`@xyflow/react` 12.11.1 `dist/esm/index.mjs` L2342), then writes an inline `visibility: visible` that overrides any hidden ancestor — so the pane hides unlaid-out nodes with `opacity-0` + `inert`, never `invisible` (wave-1 review M1). `useNodesInitialized` (`@xyflow/react` `dist/esm/index.d.ts:24`) is true once every node is measured; flow does not re-export it (verified-apis.md → flow, "Not re-exported by flow").
- **Fit:** `fitView` clamps to the store's `minZoom` unless the call passes one, padding default 0.1 (`@xyflow/system` 0.0.78 `fitViewport`, `dist/esm/index.js` L427/L433). React Flow's default `minZoom` 0.5 cannot show the LR lakehouse in a 710 px pane (`DG-03-elk-nested.md` §5). CanvasShell's `fitViewKey` (`canvas-shell.tsx` L57) fits on a key change only; this item calls `useReactFlow().fitView` (flow L41) after every layout instead (orchestrator rule).
- **Per-zone `direction:`** reaches the node as `ZoneData.direction` (`src/nodes/zone-data.ts:33`, DG-10 copies it). Handles: DG-10's `pickPort` chooses ports for the diagram direction only.
- **DG-06 auto-fit** (`fitZones`, `src/nodes/use-zone-autofit.ts:74`; hook `useZoneAutofit` L162) grows a zone round its children; after an ELK layout it adjusts `aws`/`vpc` once by a few pixels (ELK's box is not exactly DG-06's fixed point — record in the findings doc).
- **DG-03 timing:** the first layout includes loading elkjs (cold ≈ 1 s); later layouts of the lakehouse took 25–142 ms.

## Design (binding)

- **One ELK pass per layout, through flow.** `runElk` calls `layoutFlowElk` with `direction`, `groups` (zones with a visible child) and a `loadEngine` that loads `elkjs/lib/elk.bundled.js` once and decorates the graph before `layout`. No second ELK integration.
- **Per-zone direction** (`decorateElkGraph`): a zone whose effective direction differs from its parent's gets `elk.algorithm: layered` + `elk.hierarchyHandling: SEPARATE_CHILDREN` + its own `elk.direction`; a zone inside such a zone gets `INCLUDE_CHILDREN` back. ELK rejects an edge that crosses a separately laid-out zone's border, so each such edge is lifted to the outermost separate zone that does not hold the other end (for ELK only — rendered edges are untouched); edges between a zone and its own descendant are dropped from the ELK graph. The P4 gap (`groups[].layoutOptions` or a `decorateGraph` hook on `layoutFlowElk`) goes in a comment and the findings doc.
- **Handles follow the zone:** after layout, `followZoneDirection` re-runs `pickPort` with the direction of the innermost zone that holds both ends.
- **Notes:** auto layout ties each note to its anchor with a layout-only edge (`layout-note__<note>`, never rendered), so ELK places it in the next layer beside the anchor, inside the same zone, with no overlap (question 16). Manual layout moves a note `NOTE_GAP` (24 px) right of its anchor.
- **Collapse is two passes** (this item owns collapse re-layout): pass 1 lays out everything expanded, so `collapseGroup` snapshots real positions; then the zones in `view.collapsed` fold, deepest first; pass 2 lays out only what is visible (a collapsed zone is a 220×48 leaf). A collapse or expand on the canvas re-runs pass 2 only (`relayoutVisible`).
- **Manual** (`layout: manual`): positions are the text's; notes move beside their anchors; `fitZones` wraps each zone round its children; collapsed zones fold. No ELK, `engine: "none"`.
- **Fit after every layout**, `padding 0.1`, `minZoom` `FIT_MIN_ZOOM = 0.1`; the canvas passes the same `minZoom` prop so a wheel zoom does not snap back (question 18). This supersedes the original "fit only when > 30 % of nodes changed" rule (question 7): the view must show the whole diagram after every layout (orchestrator addition). DG-12 keeps the viewport for patches that need no layout.
- **States:** until the first layout for the current `layoutKey` lands, the canvas wrapper is `opacity-0` + `inert` and `StatePanel kind="loading"` overlays it; if ELK fails (or flow fell back to dagre), `StatePanel kind="error"`. Nodes are never visible at `{0,0}`.
- **`layoutKey`:** a counter the pane bumps on every new compile (DG-12 bumps it only on structural change). A result for an old key is dropped and the hook re-runs for the new one.

## Steps

### 1. `src/layout/run-elk.ts` — rewritten

Replace DG-03's file (no other file imports it after DG-10).

```ts
import {
  layoutFlowElk,
  type Edge,
  type FlowElkEngine,
  type FlowElkGraph,
  type FlowLayoutElkResult,
  type Node,
} from "@elabs-ai/components-flow";

export type DiagramDirection = "LR" | "TB";

const ELK_DIRECTION: Record<DiagramDirection, string> = {
  LR: "RIGHT",
  TB: "DOWN",
};

type ElkEdge = NonNullable<FlowElkGraph["edges"]>[number];

/**
 * Per-zone `direction:` for ELK. Under the root's `INCLUDE_CHILDREN` a zone's own
 * `elk.direction` is ignored, so a zone whose direction differs from its parent's is laid
 * out on its own (`SEPARATE_CHILDREN`); ELK then rejects any edge that crosses its border
 * (`UnsupportedGraphException`), so such an edge is lifted to the outermost separate zone
 * that does not also hold the other end. Edges between a zone and its own descendant are
 * dropped (nothing to lay out). Only the graph ELK sees changes — the rendered edges are
 * untouched.
 *
 * P4: library gap — `layoutFlowElk` takes one `direction` for the whole graph and no
 * per-group layout options (proposed: `groups[].layoutOptions` or a `decorateGraph` hook).
 */
export function decorateElkGraph(
  graph: FlowElkGraph,
  zoneDirection: ReadonlyMap<string, DiagramDirection>,
  rootDirection: DiagramDirection,
): FlowElkGraph {
  const parentOf = new Map<string, string>();
  const containers: FlowElkGraph[] = [];
  const walk = (node: FlowElkGraph, parent: string | undefined) => {
    if (parent !== undefined) parentOf.set(node.id, parent);
    if (node.children && node.children.length > 0) containers.push(node);
    for (const child of node.children ?? []) walk(child, node.id);
  };
  for (const child of graph.children ?? []) walk(child, undefined);

  const ancestors = (id: string): string[] => {
    const out: string[] = [];
    for (let p = parentOf.get(id); p !== undefined; p = parentOf.get(p)) out.push(p);
    return out;
  };
  const effective = (id: string | undefined): DiagramDirection => {
    if (id === undefined) return rootDirection;
    for (const zone of [id, ...ancestors(id)]) {
      const direction = zoneDirection.get(zone);
      if (direction) return direction;
    }
    return rootDirection;
  };

  // `containers` is in pre-order, so a parent is decided before its children.
  const separate = new Set<string>();
  for (const zone of containers) {
    const direction = effective(zone.id);
    const options: Record<string, string> = {
      ...zone.layoutOptions,
      "elk.direction": ELK_DIRECTION[direction],
    };
    if (direction !== effective(parentOf.get(zone.id))) {
      separate.add(zone.id);
      options["elk.algorithm"] = "layered";
      options["elk.hierarchyHandling"] = "SEPARATE_CHILDREN";
    } else if (ancestors(zone.id).some((a) => separate.has(a))) {
      options["elk.hierarchyHandling"] = "INCLUDE_CHILDREN";
    }
    zone.layoutOptions = options;
  }
  if (separate.size === 0) return graph;

  /** The outermost separate zone around `id` (or `id` itself) that does not hold `other`. */
  const lift = (id: string, other: string): string => {
    const otherChain = new Set([other, ...ancestors(other)]);
    let lifted = id;
    for (const candidate of [id, ...ancestors(id)]) {
      if (separate.has(candidate) && !otherChain.has(candidate)) lifted = candidate;
    }
    return lifted;
  };
  const edges: ElkEdge[] = [];
  for (const edge of graph.edges ?? []) {
    const source = edge.sources[0];
    const target = edge.targets[0];
    if (source === undefined || target === undefined) continue;
    if (ancestors(source).includes(target) || ancestors(target).includes(source)) continue;
    const from = lift(source, target);
    const to = lift(target, source);
    if (from !== to) edges.push({ ...edge, sources: [from], targets: [to] });
  }
  return { ...graph, edges };
}

let elk: Promise<FlowElkEngine> | undefined;

/** One ELK instance, loaded on first use (keeps elkjs out of the first chunk). */
function loadElk(): Promise<FlowElkEngine> {
  elk ??= import("elkjs/lib/elk.bundled.js").then(({ default: ELK }) => new ELK());
  return elk;
}

export interface RunElkOptions {
  direction: DiagramDirection;
  /** Zone id → its own `direction:` (zones without one inherit). */
  zoneDirection: ReadonlyMap<string, DiagramDirection>;
  /** Compound nodes: zones that have at least one child in `nodes`. */
  groups: { id: string; children: string[] }[];
}

export type RunElkResult = FlowLayoutElkResult & { ms: number };

/**
 * One ELK pass through flow's `layoutFlowElk`, with the per-zone decoration above.
 * `engine === "dagre"` means ELK failed and flow fell back (it logs a warning) — the
 * caller treats that as a failed layout.
 */
export async function runElk(
  nodes: Node[],
  edges: Edge[],
  options: RunElkOptions,
): Promise<RunElkResult> {
  const t0 = performance.now();
  // P4: library gap — `edgeRouting: "orthogonal"` only steers ELK's own internal graph
  // computation; the returned `edges` are the input array unchanged (no bend points), and
  // the edges draw their own paths. See DG-03-elk-nested.md gap 2.
  const result = await layoutFlowElk(nodes, edges, {
    direction: options.direction,
    groups: options.groups,
    edgeRouting: "orthogonal",
    loadEngine: async () => {
      const engine = await loadElk();
      return {
        layout: (graph) =>
          engine.layout(decorateElkGraph(graph, options.zoneDirection, options.direction)),
      };
    },
  });
  return { ...result, ms: Math.round(performance.now() - t0) };
}
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local` exit 0. `apps/diagram/node_modules/elkjs/lib/elk.bundled.js` and `elk.bundled.d.ts` exist (elkjs 0.12.0, already a dependency — `apps/diagram/package.json`).

### 2. `src/layout/place-notes.ts`

```ts
import type { Edge, Node } from "@elabs-ai/components-flow";

/** Gap between a note and the node it annotates, in manual layout. */
export const NOTE_GAP = 24;

/** The id prefix of a layout-only note edge. Never rendered. */
const NOTE_EDGE_PREFIX = "layout-note__";

/**
 * Auto layout: one layout-only edge per note, from the node it annotates to the note, so
 * ELK puts the note in the next layer beside it and inside the same zone (DG-10 gives the
 * note its anchor's parent). ELK spaces it like any node, so a note never overlaps.
 * Only for notes whose anchor and note are both in `visible`.
 */
export function noteLayoutEdges(
  noteAnchors: Readonly<Record<string, string>>,
  visible: ReadonlySet<string>,
): Edge[] {
  return Object.entries(noteAnchors)
    .filter(([note, anchor]) => visible.has(note) && visible.has(anchor))
    .map(([note, anchor]) => ({
      id: `${NOTE_EDGE_PREFIX}${note}`,
      source: anchor,
      target: note,
    }));
}

/**
 * Manual layout: DG-10 gives a note its anchor's `position`; move it `NOTE_GAP` to the
 * right of the anchor's measured box, top-aligned. Same parent, so the same frame.
 */
export function placeNotesBeside(
  nodes: Node[],
  noteAnchors: Readonly<Record<string, string>>,
): Node[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return nodes.map((node) => {
    const anchorId = noteAnchors[node.id];
    const anchor = anchorId === undefined ? undefined : byId.get(anchorId);
    if (!anchor) return node;
    const width = anchor.measured?.width ?? anchor.width ?? 0;
    return {
      ...node,
      position: {
        x: anchor.position.x + width + NOTE_GAP,
        y: anchor.position.y,
      },
    };
  });
}
```

**Check:** `typecheck:local` exit 0.

### 3. `src/layout/layout-from-spec.ts`

```ts
import { collapseGroup, type Edge, type Node } from "@elabs-ai/components-flow";
import { isZoneNode } from "../nodes/zone-data";
import { fitZones } from "../nodes/use-zone-autofit";
import { ARCH_DEFINITIONS } from "../spec/compile/arch-definitions";
import { pickPort } from "../spec/flow-spec";
import { noteLayoutEdges, placeNotesBeside } from "./place-notes";
import { runElk, type DiagramDirection } from "./run-elk";

export interface DiagramLayoutOptions {
  direction: DiagramDirection;
  /** Note id → the node or zone it annotates (DG-10 `view.noteAnchors`). */
  noteAnchors: Readonly<Record<string, string>>;
}

export interface DiagramLayoutResult {
  nodes: Node[];
  edges: Edge[];
  /** `"dagre"`: ELK failed and flow fell back — treat as a failed layout. `"none"`: manual. */
  engine: "elk" | "dagre" | "none";
  ms: number;
}

const depthOf = (node: Node, byId: ReadonlyMap<string, Node>): number => {
  let depth = 0;
  for (let p = node.parentId; p !== undefined; p = byId.get(p)?.parentId) depth += 1;
  return depth;
};

/** Zone id → its own `direction:`. */
function zoneDirections(nodes: readonly Node[]): Map<string, DiagramDirection> {
  const out = new Map<string, DiagramDirection>();
  for (const node of nodes) {
    if (isZoneNode(node) && node.data.direction) out.set(node.id, node.data.direction);
  }
  return out;
}

/**
 * Handles follow the direction of the innermost zone that holds both ends: an edge inside
 * a `direction: TB` zone leaves from the bottom port and enters on top, when both node
 * types have those ports (DG-10 `pickPort`). Group proxy edges (no handles) stay as they are.
 */
export function followZoneDirection(
  nodes: readonly Node[],
  edges: Edge[],
  root: DiagramDirection,
): Edge[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const own = zoneDirections(nodes);
  const chain = (id: string): string[] => {
    const out: string[] = [];
    for (let p = byId.get(id)?.parentId; p !== undefined; p = byId.get(p)?.parentId) out.push(p);
    return out;
  };
  return edges.map((edge) => {
    if (edge.sourceHandle == null || edge.targetHandle == null) return edge;
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source?.type || !target?.type) return edge;
    const targetChain = new Set(chain(edge.target));
    const common = chain(edge.source).filter((zone) => targetChain.has(zone));
    const direction = common.map((zone) => own.get(zone)).find((d) => d !== undefined) ?? root;
    const out = pickPort(ARCH_DEFINITIONS.get(source.type), "output", direction);
    const inn = pickPort(ARCH_DEFINITIONS.get(target.type), "input", direction);
    if (out === undefined || inn === undefined) return edge;
    const sourceHandle = `out:${out}`;
    const targetHandle = `in:${inn}`;
    return sourceHandle === edge.sourceHandle && targetHandle === edge.targetHandle
      ? edge
      : { ...edge, sourceHandle, targetHandle };
  });
}

/**
 * One ELK pass over what is VISIBLE: hidden nodes and edges are left out, a collapsed zone
 * is a 220×48 leaf (its `width`/`height` from `collapseGroup`; `measured` still holds the
 * expanded size until React Flow re-measures), a zone is a group only while it has a
 * visible child, and each note is tied to its anchor by a layout-only edge.
 */
async function layoutVisible(
  nodes: Node[],
  edges: Edge[],
  options: DiagramLayoutOptions,
): Promise<{ nodes: Node[]; engine: "elk" | "dagre"; ms: number }> {
  const shown = nodes.filter((node) => !node.hidden);
  const visible = new Set(shown.map((node) => node.id));
  const leaves = shown.map((node) =>
    isZoneNode(node) && node.data.collapsed && node.width && node.height
      ? { ...node, measured: { width: node.width, height: node.height } }
      : node,
  );
  const children = new Map<string, string[]>();
  for (const node of shown) {
    if (node.parentId === undefined || !visible.has(node.parentId)) continue;
    children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
  }
  const groups = shown
    .filter((node) => isZoneNode(node) && !node.data.collapsed && children.has(node.id))
    .map((zone) => ({ id: zone.id, children: children.get(zone.id) ?? [] }));
  const layoutEdges = [
    ...edges.filter((edge) => !edge.hidden && visible.has(edge.source) && visible.has(edge.target)),
    ...noteLayoutEdges(options.noteAnchors, visible),
  ];

  const result = await runElk(leaves, layoutEdges, {
    direction: options.direction,
    zoneDirection: zoneDirections(shown),
    groups,
  });
  const groupIds = new Set(groups.map((group) => group.id));
  const placed = new Map(result.nodes.map((node) => [node.id, node]));
  return {
    engine: result.engine,
    ms: result.ms,
    // Only position (and a group's size) is taken from ELK. Its `extent: "parent"`
    // (layout-flow-elk.ts:359) would clamp a drag at the zone edge, which DG-06's
    // auto-fit needs to cross, and its per-direction `source/targetPosition` is unused.
    nodes: nodes.map((node) => {
      const laid = placed.get(node.id);
      if (!laid) return node;
      return groupIds.has(node.id) && laid.width !== undefined && laid.height !== undefined
        ? {
            ...node,
            position: laid.position,
            width: laid.width,
            height: laid.height,
          }
        : { ...node, position: laid.position };
    }),
  };
}

/**
 * Full auto layout (plan D6). Pass 1 lays out everything expanded, so `collapseGroup`
 * snapshots real positions for a later expand; then every zone in `collapse` is folded,
 * deepest first; pass 2 lays out only what is visible, so parents shrink round the chips.
 * `nodes` must be measured (React Flow's `getNodes()` once `useNodesInitialized()`).
 */
export async function layoutDiagram(
  nodes: Node[],
  edges: Edge[],
  options: DiagramLayoutOptions & { collapse: readonly string[] },
): Promise<DiagramLayoutResult> {
  const first = await layoutVisible(nodes, edges, options);
  if (first.engine === "dagre") return { ...first, edges };
  const byId = new Map(first.nodes.map((node) => [node.id, node]));
  const fold = options.collapse
    .map((id) => byId.get(id))
    .filter((node): node is Node => node !== undefined && isZoneNode(node))
    .sort((a, b) => depthOf(b, byId) - depthOf(a, byId));
  let graph = { nodes: first.nodes, edges };
  for (const zone of fold) graph = collapseGroup(graph.nodes, graph.edges, zone.id);
  if (fold.length === 0) {
    return {
      ...first,
      edges: followZoneDirection(first.nodes, edges, options.direction),
    };
  }
  const second = await layoutVisible(graph.nodes, graph.edges, options);
  return {
    nodes: second.nodes,
    edges: followZoneDirection(second.nodes, graph.edges, options.direction),
    engine: second.engine,
    ms: first.ms + second.ms,
  };
}

/** After a zone was collapsed or expanded on the canvas: pass 2 only, over what is visible. */
export async function relayoutVisible(
  nodes: Node[],
  edges: Edge[],
  options: DiagramLayoutOptions,
): Promise<DiagramLayoutResult> {
  const result = await layoutVisible(nodes, edges, options);
  return {
    ...result,
    edges: followZoneDirection(result.nodes, edges, options.direction),
  };
}

/**
 * `layout: manual`: positions are the text's (DG-10), relative to the parent. Notes move
 * beside their anchors, zones wrap their children (DG-06 `fitZones`), then the text's
 * collapsed zones fold. No ELK.
 */
export function layoutManual(
  nodes: Node[],
  edges: Edge[],
  options: DiagramLayoutOptions & { collapse: readonly string[] },
): DiagramLayoutResult {
  const t0 = performance.now();
  const placed = fitZones(placeNotesBeside(nodes, options.noteAnchors));
  const byId = new Map(placed.map((node) => [node.id, node]));
  let graph = { nodes: placed, edges };
  const fold = options.collapse
    .map((id) => byId.get(id))
    .filter((node): node is Node => node !== undefined && isZoneNode(node))
    .sort((a, b) => depthOf(b, byId) - depthOf(a, byId));
  for (const zone of fold) graph = collapseGroup(graph.nodes, graph.edges, zone.id);
  return {
    nodes: graph.nodes,
    edges: followZoneDirection(graph.nodes, graph.edges, options.direction),
    engine: "none",
    ms: Math.round(performance.now() - t0),
  };
}
```

**Check:** `typecheck:local` exit 0; `grep -n "extent" apps/diagram/src/layout/*.ts` prints only the comment line.

### 4. `src/layout/use-diagram-layout.ts`

```ts
import { useEffect, useRef, useState } from "react";
// P4: library gap — flow does not re-export `useNodesInitialized` (verified-apis.md → flow,
// "Not re-exported by flow"); read straight from the engine, as the DG-06 zone gallery does.
import { useNodesInitialized } from "@xyflow/react";
import { useReactFlow, type Edge, type Node } from "@elabs-ai/components-flow";
import { isZoneNode } from "../nodes/zone-data";
import {
  layoutDiagram,
  layoutManual,
  relayoutVisible,
  type DiagramLayoutResult,
} from "./layout-from-spec";
import type { DiagramDirection } from "./run-elk";

/**
 * The zoom floor for fitting. React Flow's default `minZoom` (0.5) cannot show the LR
 * lakehouse in a 710 px pane (DG-03-elk-nested.md §5). `fitView` clamps to the store's
 * `minZoom` unless the call passes one (`@xyflow/system` `fitViewport`), and a zoom below
 * the `minZoom` prop is undone by the next wheel zoom, so the canvas passes this as its
 * `minZoom` prop too.
 */
export const FIT_MIN_ZOOM = 0.1;
const FIT = { padding: 0.1, minZoom: FIT_MIN_ZOOM } as const;

export type LayoutStatus = "pending" | "ready" | "error";

export interface UseDiagramLayoutOptions {
  /** Change it to lay out the current nodes from scratch (a new graph, a new direction). */
  layoutKey: string | number;
  direction: DiagramDirection;
  /** `layout: manual` — positions come from the text; no ELK. */
  manual: boolean;
  /** Zones the text marks `collapsed: true` (DG-10 `view.collapsed`). */
  collapse: readonly string[];
  noteAnchors: Readonly<Record<string, string>>;
  /** The canvas's node state: re-read on every change to see measurement and collapse. */
  nodes: Node[];
  /**
   * The compiled edges. A from-scratch layout lays these out — never the edge state, which
   * may hold collapse proxies or (DG-12) leave out edges to nodes not yet placed.
   */
  layoutEdges: Edge[];
  setNodes: (nodes: Node[]) => void;
  setEdges: (edges: Edge[]) => void;
}

/** The zones that are collapsed right now, as one comparable string. */
function collapsedKey(nodes: readonly Node[]): string {
  return nodes
    .filter((node) => isZoneNode(node) && node.data.collapsed)
    .map((node) => node.id)
    .sort()
    .join(",");
}

/** Every visible node has a measured box (React Flow's `getNodes()`). */
function isMeasured(nodes: readonly Node[]): boolean {
  return (
    nodes.length > 0 &&
    nodes.every((node) => node.hidden || (node.measured?.width && node.measured.height))
  );
}

/**
 * DG-11 — lays the diagram out once its nodes are measured, re-lays out the visible graph
 * when a zone is collapsed or expanded on the canvas, and fits the whole diagram after
 * every layout. Must run inside the canvas's `ReactFlowProvider`. Returns the status the
 * pane shows: nodes stay invisible behind a loading state until the layout lands.
 */
export function useDiagramLayout(options: UseDiagramLayoutOptions): LayoutStatus {
  const {
    layoutKey,
    direction,
    manual,
    collapse,
    noteAnchors,
    nodes,
    layoutEdges,
    setNodes,
    setEdges,
  } = options;
  const { fitView, getNodes, getEdges } = useReactFlow();
  const initialized = useNodesInitialized();
  const [settled, setSettled] = useState<{
    key: string | number;
    status: LayoutStatus;
  }>({
    key: Number.NaN,
    status: "pending",
  });
  const status: LayoutStatus = settled.key === layoutKey ? settled.status : "pending";
  const busy = useRef(false);
  const laidOutKey = useRef<string | number | null>(null);
  const foldedKey = useRef("");
  const folded = collapsedKey(nodes);
  // The key of the latest render: a run that finishes after the key moved on is dropped.
  const latestKey = useRef(layoutKey);
  latestKey.current = layoutKey;

  const apply = (result: DiagramLayoutResult) => {
    setNodes(result.nodes);
    setEdges(result.edges);
    foldedKey.current = collapsedKey(result.nodes);
    // Queued by React Flow until the new nodes are adopted and measured.
    void fitView(FIT);
    if (process.env.NODE_ENV !== "production") {
      console.log(`[DG-11] engine=${result.engine} ms=${result.ms} nodes=${result.nodes.length}`);
    }
  };

  // Full layout: once per `layoutKey`, when every visible node has been measured.
  useEffect(() => {
    if (!initialized || busy.current || laidOutKey.current === layoutKey) return;
    const current = getNodes();
    if (!isMeasured(current)) return;
    const key = layoutKey;
    busy.current = true;
    laidOutKey.current = key;
    const layoutOptions = { direction, noteAnchors, collapse };
    const run = manual
      ? Promise.resolve(layoutManual(current, layoutEdges, layoutOptions))
      : layoutDiagram(current, layoutEdges, layoutOptions);
    run
      .then((result) => {
        if (key !== latestKey.current) {
          // Stale: a newer graph arrived mid-run. Re-render so this effect runs for it.
          setSettled({ key, status: "pending" });
          return;
        }
        if (result.engine === "dagre") throw new Error("ELK failed; flow fell back to dagre");
        apply(result);
        setSettled({ key, status: "ready" });
      })
      .catch((error: unknown) => {
        console.error("[DG-11] layout failed", error);
        setSettled({ key, status: "error" });
      })
      .finally(() => {
        busy.current = false;
      });
    // The option values are read when a run starts; these are the triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, nodes, layoutKey, settled]);

  // A zone collapsed or expanded on the canvas (ZoneNode's toggle → flow `toggleCollapse`).
  useEffect(() => {
    if (status !== "ready" || manual || busy.current || folded === foldedKey.current) return;
    foldedKey.current = folded;
    busy.current = true;
    const key = layoutKey;
    relayoutVisible(getNodes(), getEdges(), { direction, noteAnchors })
      .then((result) => {
        if (key === latestKey.current && result.engine !== "dagre") apply(result);
      })
      .catch((error: unknown) => console.error("[DG-11] re-layout failed", error))
      .finally(() => {
        busy.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folded, status]);

  return status;
}
```

**Check:** `typecheck:local` exit 0; `lint:local` 0 errors (the two `react-hooks/exhaustive-deps` disables are deliberate: the options are read when a run starts, the listed values are the triggers).

### 5. `src/panes/canvas-pane.tsx` — layout, fit and states

Replace DG-10's file. Against DG-10 it adds: the `useDiagramLayout` + `useZoneAutofit` calls, a `layoutKey` counter bumped with each new graph, `minZoom={FIT_MIN_ZOOM}`, the `opacity-0` + `inert` wrapper, the loading/error overlay (with its P4 comment), and three labels in `CANVAS_LABELS`. `app.tsx` is unchanged by this item.

```tsx
import { useEffect, useState } from "react";
import {
  CanvasShell,
  FlowMiniMap,
  ReactFlowProvider,
  ZoomControls,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
} from "@elabs-ai/components-flow";
import { StatePanel, cn } from "@elabs-ai/components-ui";
import { FIT_MIN_ZOOM, useDiagramLayout } from "../layout/use-diagram-layout";
import { useZoneAutofit } from "../nodes/use-zone-autofit";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { FlowSpec } from "../spec/flow-spec";
import { archRegistry, type CompiledDiagram } from "../state/compile-text";

/** The pane's strings, in one place (`conventions/i18n-strings`). */
const CANVAS_LABELS = {
  notADiagram: "Nothing to draw yet",
  notADiagramHint: "The text is not a diagram. Fix the first error in the editor.",
  layingOut: "Laying out the diagram…",
  layoutFailed: "The diagram could not be laid out",
  layoutFailedHint: "The layout engine failed. Reload the page to try again.",
} as const;

export interface CanvasPaneProps {
  compiled: CompiledDiagram;
}

/**
 * The right-hand canvas: the compiled graph (DG-10), laid out once measured (DG-11). Every
 * new compile is laid out from scratch — DG-12 swaps that for patching.
 */
export function CanvasPane({ compiled }: CanvasPaneProps) {
  const { graph, spec, view } = compiled;
  if (!graph || !spec || !view) {
    return (
      <div className="grid h-full w-full place-items-center p-6">
        <StatePanel
          kind="empty"
          title={CANVAS_LABELS.notADiagram}
          description={CANVAS_LABELS.notADiagramHint}
        />
      </div>
    );
  }
  return (
    <ReactFlowProvider>
      <DiagramCanvas nodes={graph.nodes} edges={graph.edges} spec={spec} view={view} />
    </ReactFlowProvider>
  );
}

interface DiagramCanvasProps {
  nodes: Node[];
  edges: Edge[];
  spec: FlowSpec;
  view: ArchCompileView;
}

function DiagramCanvas(props: DiagramCanvasProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(props.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(props.edges);
  // DG-11 only: a new compile replaces the graph and bumps the key, so it is laid out
  // again once measured. DG-12 swaps this for patching.
  const [layoutKey, setLayoutKey] = useState(0);
  useEffect(() => {
    setNodes(props.nodes);
    setEdges(props.edges);
    setLayoutKey((key) => key + 1);
  }, [props.nodes, props.edges, setNodes, setEdges]);

  const status = useDiagramLayout({
    layoutKey,
    direction: props.spec.layout.direction,
    manual: props.spec.layout.engine === "none",
    collapse: props.view.collapsed,
    noteAnchors: props.view.noteAnchors,
    nodes,
    layoutEdges: props.edges,
    setNodes,
    setEdges,
  });
  useZoneAutofit(nodes, setNodes);

  return (
    <div className="relative h-full w-full">
      {/* Unlaid-out nodes sit at {0,0}: they mount (React Flow must measure them) behind
          `opacity-0` + `inert` (hidden from sight, assistive tech and the tab order) until
          layout lands. Not `invisible`: React Flow writes an inline `visibility: visible` on
          every measured node, which overrides a hidden ancestor (wave-1 review M1). */}
      <div
        className={cn("h-full w-full", status !== "ready" && "opacity-0")}
        inert={status !== "ready"}
      >
        <CanvasShell
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          nodeTypes={archRegistry.nodeTypes}
          edgeTypes={archRegistry.edgeTypes}
          minZoom={FIT_MIN_ZOOM}
          // No canvas delete: the YAML is the source of truth (plan D2), no undo yet (DG-16).
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
        >
          {/* Hidden below `md`: at phone width it covers the zoom controls (wave-0 review m11). */}
          <FlowMiniMap position="bottom-left" pannable zoomable className="max-md:hidden" />
          <ZoomControls />
        </CanvasShell>
      </div>
      {/* P4: library gap — CanvasShell has no `loading` prop; the state overlays the canvas.
          See docs/findings/DG-03-canvas-states.md. */}
      {status !== "ready" && (
        <div className="absolute inset-0 grid place-items-center p-6">
          {status === "pending" ? (
            <StatePanel kind="loading" title={CANVAS_LABELS.layingOut} />
          ) : (
            <StatePanel
              kind="error"
              title={CANVAS_LABELS.layoutFailed}
              description={CANVAS_LABELS.layoutFailedHint}
            />
          )}
        </div>
      )}
    </div>
  );
}
```

**Check:** `typecheck:local` exit 0; `lint:local` 0 errors.

### 6. Browser checks

`pnpm --filter @elabs-ai/diagram dev` → http://localhost:5180, viewport **1440×900**, editor pane at its default width. Before reading any result, `document.visibilityState` must be `"visible"` (a hidden tab never measures nodes; open a new tab if not). Editing the text: click the line in the editor, then `press` keys (`End`, `Backspace`, one `press` per character) — agent-browser `type`/`fill` do not reach Monaco's input (verified-apis.md → Browser checks).

**a. Fit, LR.** Load `/`. The console shows `[DG-11] engine=elk ms=<n> nodes=19` (first load includes loading elkjs; record `<n>`). Run:

```js
(() => {
  const pane = document.querySelector(".react-flow").getBoundingClientRect();
  const nodes = [...document.querySelectorAll(".react-flow__node")];
  const outside = nodes
    .filter((n) => {
      const r = n.getBoundingClientRect();
      return (
        r.left < pane.left - 0.5 ||
        r.top < pane.top - 0.5 ||
        r.right > pane.right + 0.5 ||
        r.bottom > pane.bottom + 0.5
      );
    })
    .map((n) => n.dataset.id);
  return { nodes: nodes.length, outside };
})();
```

**Check:** `{ nodes: 19, outside: [] }` — every node's bounds are inside the viewport rect. Screenshot `.evidence/DG-11/lr-light.png`.

**b. Fit, TB.** Edit line 4 `direction: LR` → `direction: TB`. **Check:** a new `[DG-11] engine=elk` line; the script of 6a returns `{ nodes: 19, outside: [] }`. Screenshot `tb-light.png`. Edit back to `LR`.

**c. Per-zone direction.** After line 21 (`title: Private subnet`) add `direction: TB` at the same indentation (12 spaces). **Check:**

```js
(() => {
  const ids = ["postgres-rds", "msk", "s3-landing", "glue", "s3-curated"];
  const boxes = ids
    .map((id) => document.querySelector(`.react-flow__node[data-id="${id}"]`).getBoundingClientRect())
    .sort((a, b) => a.top - b.top);
  return boxes.every((box, i) => i === 0 || box.top >= boxes[i - 1].bottom - 0.5);
})();
```

returns `true` (the five children stack; none sit side by side) and the 6a script still returns `outside: []`. Screenshot `zone-tb-light.png`. Remove the line again.

**d. Collapse re-layout.** Note `document.querySelector('.react-flow__node[data-id="aws"]').offsetHeight`. Click the button named **Collapse VPC 10.0.0.0/16**. **Check:** a new `[DG-11] engine=elk` line; `document.querySelector('.react-flow__node[data-id="vpc"]')` has `offsetWidth` 220 and `offsetHeight` 48; `aws`'s `offsetHeight` is smaller than before; the 6a script returns `outside: []` (hidden children are not rendered). Screenshot `vpc-collapsed-light.png`. Click **Expand VPC 10.0.0.0/16**: **Check:** the children are back and 6a returns `outside: []`.

**e. Never at `{0,0}`.** Reload. **Check:** while the loading panel ("Laying out the diagram…", `role="status"`) is up, `document.querySelector(".react-flow").closest("[inert]")` is non-null and a screenshot shows the loading panel only; after the `[DG-11]` line it is `null`.

**f. Error state.** In `run-elk.ts`, temporarily make `loadElk` return `Promise.reject(new Error("DG-11 check"))`. **Check:** the console shows flow's fallback warning and `[DG-11] layout failed`; the pane shows **The diagram could not be laid out**; no node is visible. Revert; `git diff --stat` shows no trace of the edit.

**g. Manual layout.** Replace the whole text (`Meta+A`, `Backspace`) with these three lines (Monaco auto-closes quotes and braces; typing the closing character types over it — correct any stray character by hand):

```yaml
diagram: "0"
layout: manual
nodes: [{ id: a, position: { x: 0, y: 0 } }, { id: b, position: { x: 300, y: 120 } }]
```

**Check:** the console shows `[DG-11] engine=none`; `document.querySelector('.react-flow__node[data-id="b"]').style.transform` is `translate(300px, 120px)` and node `a`'s is `translate(0px, 0px)`. Reload to get the lakehouse back.

**h. Themes and greyscale.** Repeat the 6a screenshot in `dark` and `org-light` (ThemeSwitcher), and one with `document.documentElement.style.filter = "grayscale(1)"`. **Check:** the loading/error panels and the diagram read in all three; nothing relies on colour alone (the chrome is DG-02's; the nodes DG-05/06/07's).

### 7. `docs/findings/DG-11-layout.md`

One findings file (`docs/findings/README.md`: one file per WP) with: the screenshots of step 6 (LR, TB, zone TB, collapsed; light, dark, org-light); the timings (cold first layout, then warm — five edits, min/max — the "< 500 ms" criterion is measured warm, question 42); the DG-06 auto-fit adjustment after ELK; the remaining defects; the P4 gaps with their code comments: per-group layout options on `layoutFlowElk`, `extent: "parent"` forced on every child, `useNodesInitialized` not re-exported, no `loading` prop on CanvasShell, no bend points from `edgeRouting`.

**Check:** the file exists, links every screenshot under `.evidence/DG-11/`, and quotes the `[DG-11]` lines it timed.

### 8. Gates

From the repo root:

```sh
pnpm --filter @elabs-ai/diagram typecheck:local
pnpm --filter @elabs-ai/diagram lint:local
pnpm brand-ui audit --strict apps/diagram/src
pnpm exec prettier --check apps/diagram/src apps/diagram/docs/findings/DG-11-layout.md
pnpm check
git status --short
```

**Check:** exit 0 each; lint warnings only `conventions/i18n-strings` (measured: 23, unchanged from DG-10 — the new strings sit in `CANVAS_LABELS`); audit 0 findings; Prettier clean; `git status` lists only paths from `touches` (`.evidence/` is git-ignored).

## Acceptance

- The lakehouse (the DG-03 fixture as YAML) lays out with no overlap, zone headers uncovered, at LR and TB; with `direction: TB` on the private subnet its children stack vertically (step 6a–c, screenshots). The other D13 examples do not exist yet; DG-13 lays them out and tunes this item's code if needed.
- Collapsing a zone re-lays out the visible graph: the parent shrinks, the chip is 220×48, edges re-attach, nothing leaves the view; expanding restores (step 6d).
- After every layout the whole diagram is inside the canvas viewport at 1440×900 with the editor open, LR and TB (step 6a/b **Check**).
- Loading and error `StatePanel`s kept; nodes never shown at `{0,0}` (step 6e/f).
- `layout: manual` positions are honoured exactly (step 6g). The original "auto → manual with copied positions is pixel-identical" needs positions written back to the text — DG-14/15 (question 62).
- Timings recorded in the findings doc; warm layout of the lakehouse < 500 ms.

## Test / gate

Step 6 (browser) and step 8.

## Stop conditions

- `canvas-pane.tsx` differs from DG-10's version (another item landed first) → keep that change, re-apply only this item's additions listed in step 5; if they conflict, stop and report.
- A flow or engine line in **Finding** moved or changed (`layoutFlowElk` options, `collapseGroup`, `useNodesInitialized`) → re-read, adapt, quote the new line; never edit `packages/`.
- The console shows flow's dagre fallback warning outside step 6f → stop: ELK is failing; report the error.
- Step 6a/b returns a non-empty `outside` → stop and report the ids and viewport size; do not raise `FIT_MIN_ZOOM` or add per-example hacks.
- `document.visibilityState` is `"hidden"` → open a new visible tab; never read results from a hidden one.
- "Maximum update depth exceeded" in the console → reload; if it reproduces on a fresh load, stop and report the steps (question 59).
- A needed change outside `touches` → stop and report.
- `pnpm check` fails on a DG-11 file → quote the rule and stop; no exemption.

## Notes for later items

- **DG-12:** pass `layoutKey` only on structural change; `layoutEdges` must be the compiled edges (never the edge state, which holds collapse proxies); add the `fitPadding` option for the chrome; `apply` is where staged nodes become visible.
- **DG-13:** tune spacing in `run-elk.ts` (one place for every example), never per example.
- **DG-15:** `layoutManual` is the manual path; write-back of dragged positions uses DG-10's `fromReactFlow`.

## Orchestrator additions (folded in)

- **Re-layout on collapse** — Design "Collapse is two passes", step 6d.
- **Fit shows the whole diagram** at 1440×900, LR and TB, editor open — `FIT_MIN_ZOOM`, fit after every layout, step 6a/b with the bounds-in-viewport **Check**. `useReactFlow().fitView` directly, not `fitViewKey`.
- **Keep the loading state** — loading and error `StatePanel`s kept; never nodes at `{0,0}` — step 6e/f.
- Scope `apps/diagram/**`; library gaps as `// P4: library gap — …` comments plus the findings doc. `elkjs` is used only through `layoutFlowElk`'s `loadEngine` (the documented stopgap the original note allows); P4 retires it with per-group options.
- Shared files: `canvas-pane.tsx` replaced (step 5); `app.tsx` untouched.
- Opus. Hardened; the original "Hardening pending" note is resolved by this file.

## Orchestrator rulings (2026-09-26, after hardening)

- Every open question in the hardening report is ruled **as recommended** (fit after every layout, `FIT_MIN_ZOOM = 0.1`, no debounce here, auto → manual pixel identity deferred to DG-14/15).
- Wave-1 carry-forward: the fit must end up clear of the legend and title block. DG-11 mounts neither, so its fit uses plain padding; DG-12's `chromeFitPadding` owns the per-side insets. Do not use `CanvasShell`'s `fitViewKey` (numeric padding only).
- Keep `deleteKeyCode={null}` on the canvas.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-11-layout-from-spec.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-11
title: "Layout from spec: nested ELK, per-diagram and per-zone direction, notes placement, manual positions"
status: done
priority: P0
effort: M (2 days)
wave: 2
depends_on: [DG-10]
blocks: [DG-12, DG-13]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/layout/run-elk.ts (existing, DG-03 — rewritten: one ELK pass with per-zone direction)
  - apps/diagram/src/layout/place-notes.ts (new — note layout edges; manual note placement)
  - apps/diagram/src/layout/layout-from-spec.ts (new — `layoutDiagram`, `relayoutVisible`, `layoutManual`)
  - apps/diagram/src/layout/use-diagram-layout.ts (new — the hook: measure → layout → fit; re-layout on collapse)
  - apps/diagram/src/panes/canvas-pane.tsx (existing, DG-10 — layout, fit, loading/error states)
  - apps/diagram/docs/findings/DG-11-layout.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D6, §9; apps/diagram/docs/findings/DG-03-elk-nested.md; apps/diagram/docs/findings/DG-03-canvas-states.md
hardened: 2026-09-26 against diagram/integrate b6b6857a (code typechecked, linted, audited and run on b6b6857a + DG-09's item code; library lines re-read at ee5c91dc, where apps/diagram, packages/flow and the editor's code-editor are unchanged; DG-08 names checked at 74fb0552, re-checked at 13688d8a and b6b6857a)
```
