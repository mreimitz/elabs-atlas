/**
 * DG-12 — the pure half of edit → canvas: what counts as a structural change, how a data-only
 * change is patched into the laid-out graph, and how a text offset maps to a diagram
 * element. React-free; `diagram-store.ts` and the panes call it.
 */
import type { Edge, Node } from "../compat/flow";
import { parseArchYaml, type SourceRange } from "../spec/dialect";
import { locate } from "../spec/dialect/source-map";
import type { ReactFlowGraph } from "../spec/flow-spec";
import type { CompiledDiagram } from "./compile-text";
import { NODE_TYPE_KEY } from "../spec/compile/arch-definitions"; // DG-15

import { groupFlowLabels } from "../edges/group-flow-labels";
import type { DataFlowEdgeData } from "../edges/data-flow-edge-data";
import { keepProcessGeometry, keepProcessRoute } from "./process-graph"; // DG-94
import { keepErdGeometry, keepErdRoute } from "./erd-graph"; // DG-95
import { keepTreeGeometry, keepTreeRoute } from "./tree-graph"; // DG-96
import { drillRefOf } from "../interaction/drill-refs"; // DG-96 T4

const NOTE_TYPE: string = NODE_TYPE_KEY.note; // DG-15

type TextSize = { width: number; height: number };

/** A zone's `size:` from the text (compile-arch writes it under `layout: manual` only). */
function textSizeOf(node: Node): TextSize | undefined {
  return (node.data as { size?: TextSize }).size;
}

const sameSize = (a: TextSize | undefined, b: TextSize | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.width === b.width &&
    a.height === b.height);

/**
 * Owner decision 2026-10-10 — a zone the text sizes is drawn at that size: `width`/`height`
 * are what React Flow draws a node at, and the compiled `sizing: "manual"` keeps the auto-fit
 * off it. A zone without a `size:` keeps whatever box it has (the auto-fit's, or none yet).
 */
function withTextSize(node: Node): Node {
  const size = textSizeOf(node);
  return size ? { ...node, width: size.width, height: size.height } : node;
}

/** `data` without a process step's written `position` (P4c: not structure). */
function withoutPosition(data: unknown): unknown {
  if (!data || typeof data !== "object" || !("position" in data)) return data;
  const { position: _position, ...rest } = data as Record<string, unknown>;
  void _position;
  return rest;
}

/**
 * DG-94 P4c — the written positions of a manual process's steps (`""` for any other diagram):
 * when only this changes, the canvas re-places the steps through the family without a fresh
 * layout or a fit (`replaceKey` in `useDiagramLayout`), as a dragged node moves without one.
 */
export function processPositionsKey(compiled: CompiledDiagram): string {
  return compiled.process && compiled.spec
    ? positionsKeyOf(compiled.spec.nodes)
    : "";
}

/**
 * The same key read off nodes (compiled, or on a canvas): step id → written position, sorted by
 * id. A step an expansion imported (P4d `inner`) is read-only and brings no position.
 */
export function positionsKeyOf(
  nodes: readonly { id: string; data?: unknown }[],
): string {
  return JSON.stringify(
    nodes
      .flatMap((n) => {
        const data = n.data as
          { position?: unknown; inner?: unknown } | undefined;
        return data?.position === undefined || data.inner === true
          ? []
          : [[n.id, data.position] as const];
      })
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/**
 * `nodes` with exactly the written positions `key` (`processPositionsKey`) names on their data,
 * every other step's position removed: a layout run reads the positions of the text it was
 * started for, never whatever the canvas nodes carried. `""` (not a process) leaves them alone.
 */
export function withPositions<
  T extends { id: string; type?: string; data?: unknown },
>(nodes: readonly T[], key: string): T[] {
  if (key === "") return [...nodes];
  const positions = new Map(JSON.parse(key) as [string, unknown][]);
  return nodes.map((node) => {
    const data = node.data as Record<string, unknown> | undefined;
    if (!data || typeof data !== "object") return node;
    const want = positions.get(node.id);
    if (want === undefined && !("position" in data)) return node;
    const { position: _old, ...rest } = data;
    void _old;
    return {
      ...node,
      data: want === undefined ? rest : { ...rest, position: want },
    };
  });
}

/**
 * Everything that moves a box: ids, types, parents, edge ends and handles, direction,
 * engine, per-zone direction, a node's `variant` (icon and card differ in size), the text's
 * collapsed zones and note anchors. Equal keys → patch `data` in place; different keys →
 * lay out again. `""` when there is no graph. DG-15: a manual `position` is not structure —
 * `patchGraph` moves the node (a re-layout would re-fit the viewport after every drag).
 */
function frameBoxOf(data: unknown): [number, number][] {
  const frame = (data as { frame?: { width: number; height: number } })?.frame;
  return frame ? [[frame.width, frame.height]] : [];
}

export function structureKey(compiled: CompiledDiagram): string {
  const { spec, view, graph } = compiled;
  if (!spec || !view || !graph) return "";
  // DG-92: every word of a sequence moves a box (column widths follow the widest label, rows
  // follow wrapped text, activations follow message kinds), so its whole compiled scene is the
  // key: an edit lays it out again, and the same text always gives the same picture.
  if (compiled.sequence)
    return JSON.stringify([
      "sequence",
      spec.layout,
      spec.nodes.map((n) => [n.id, n.type, n.data]),
      spec.edges.map((e) => [
        e.id,
        e.source,
        e.target,
        e.sourcePort,
        e.targetPort,
        e.data,
      ]),
    ]);
  // DG-93: likewise every word of a marketecture sizes its boxes (the lane-grid family sizes text
  // with the shared estimate), so its whole compiled scene is the key, as for a sequence.
  if (compiled.marketecture)
    return JSON.stringify([
      "marketecture",
      spec.nodes.map((n) => [n.id, n.type, n.parent ?? null, n.data]),
      spec.edges.map((e) => [e.id, e.source, e.target, e.data]),
    ]);
  // DG-94: every word of a process sizes a shape or a band (the family wraps and measures each
  // title), so its whole compiled scene is the key, as for a sequence and a marketecture. P4c: a
  // step's written `position` is not structure, as DG-15 keeps a node's out: a drag re-places the
  // steps without a fresh layout and its fit (`processPositionsKey`, `useDiagramLayout`).
  // DG-95: every word of an ERD sizes a card, and the arrangement, centre and authored detail
  // change the layout, so the scene and the ERD view are the key. The view-mode switch's detail
  // joins it in the pane that draws it.
  // DG-96: every word of a tree sizes a card or a cross-link label, and the variant and the
  // direction change the layout, so the scene and the variant are the key. DG-96 T4: so does a
  // card's drill-in mark (it sits in the card's row and widens it), which comes from the workspace
  // (`withDrillRefs`), not the text: a `ws/` ref that starts or stops resolving lays the tree out
  // again, so the card is measured with or without the mark.
  if (compiled.tree)
    return JSON.stringify([
      "tree",
      spec.layout,
      compiled.tree.variant,
      spec.nodes.map((n) => [n.id, n.type, n.data]),
      spec.edges.map((e) => [e.id, e.type, e.source, e.target, e.data]),
      graph.nodes.flatMap((n) => {
        const drill = drillRefOf(n.data);
        return drill ? [[n.id, drill.component]] : [];
      }),
    ]);
  if (compiled.erd)
    return JSON.stringify([
      "erd",
      spec.layout,
      [
        compiled.erd.detail,
        compiled.erd.arrangement,
        compiled.erd.center ?? null,
      ],
      spec.nodes.map((n) => [n.id, n.type, n.data]),
      spec.edges.map((e) => [e.id, e.source, e.target, e.data]),
    ]);
  if (compiled.process)
    return JSON.stringify([
      "process",
      spec.layout,
      spec.nodes.map((n) => [n.id, n.type, withoutPosition(n.data)]),
      spec.edges.map((e) => [e.id, e.source, e.target, e.data]),
    ]);
  // DG-174: an illustration is one figure node whose size is its whole drawing, so its whole
  // compiled scene is the key: an edit draws it again at its new size.
  if (compiled.illustration)
    return JSON.stringify([
      "illustration",
      spec.nodes.map((n) => [n.id, n.type, n.data]),
    ]);
  return JSON.stringify([
    spec.layout,
    graph.nodes.map((n) => [
      n.id,
      n.type,
      n.parentId ?? null,
      n.data.variant ?? null,
      n.data.direction ?? null,
      // DG-116: a frame's box sizes its host.
      ...frameBoxOf(n.data),
    ]),
    graph.edges.map((e) => [
      e.id,
      e.source,
      e.target,
      e.sourceHandle,
      e.targetHandle,
    ]),
    // Story target changes can remove a technical label and its ELK box; a label mode
    // (DG-119 B) resizes it, and a label placement (DG-119 C) takes it out of ELK.
    graph.edges.map((e) => {
      const data = (e.data ?? {}) as DataFlowEdgeData;
      return [
        e.id,
        data.walkthrough
          ? data.walkthrough.length > 0
          : data.step !== undefined,
        ...(data.labelMode ? [data.labelMode] : []),
        ...(data.labelPlacement ? [data.labelPlacement] : []),
      ];
    }),
    // A split/join changes which label boxes ELK must reserve. Ordinary word edits
    // retain their positions; only a change in group membership triggers layout.
    [...groupFlowLabels(graph.edges).values()]
      .filter((group, index, groups) => groups.indexOf(group) === index)
      .map((group) => [group.endpoint, group.endpointId, group.memberIds]),
    view.collapsed,
    view.noteAnchors,
  ]);
}

/**
 * Keys flow's `collapseGroup` writes into a zone's `data` (group-operations.ts L279–284:
 * `collapsed`, `childCount`, `__flowGroupCollapsedState`). The compiler never writes them.
 * DG-92: nor `geometry`, which the `sequence` family owns (a compiled sequence node carries only
 * a provisional estimate, `state/sequence-graph.ts`), so it is not part of "did the words change"
 * either and a patch keeps the laid-out one.
 */
function withoutRuntime(
  data: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (
      key === "collapsed" ||
      key === "childCount" ||
      key === "geometry" ||
      key.startsWith("__flowGroup")
    )
      continue;
    out[key] = value;
  }
  return out;
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * An edge's `data` without the layout-owned `route` (wave-2 review M2): the compiler never
 * writes it, so it is not part of "did the words change".
 */
function withoutRoute(
  data: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!data || !("route" in data)) return data ?? {};
  const { route: _layout, ...rest } = data;
  return rest;
}

/**
 * Same structure, new words: copy the compiled `data` (plus the `ariaLabel` and an edge's
 * markers, which DG-10's `decorate` derives from it) onto the laid-out nodes and edges by
 * id. Positions, sizes, handles, selection and collapse state stay, and so does an edge's
 * layout-owned `data.route` (merged, not replaced — a label whose words changed keeps the
 * route and label box of the last layout; its new box may be a little wider or narrower
 * until the next structural change lays it out again). Unchanged items keep their object
 * identity, so React Flow re-renders only what changed.
 *
 * Returns the input arrays when nothing changed. Returns `null` when a patch cannot be
 * exact: the change is inside a zone collapsed on the canvas, or on the collapsed zone
 * itself. `collapseGroup` snapshots those objects and `expandGroup` would restore the old
 * words (group-operations.ts L45–57). The caller then lays out again instead.
 *
 * DG-15 — under `layout: manual`, pass `previous`, the graph the canvas was last built
 * from: a node whose text `position` changed since then moves there. A position the text
 * did not change stays the canvas's (a zone the auto-fit moved or one resized by hand). A
 * moved note, or a moved node that is hidden, makes the patch inexact: notes sit beside
 * their anchor (`placeNotesBeside`) and hidden nodes are in a collapse snapshot.
 */
export function patchGraph(
  nodes: Node[],
  edges: Edge[],
  next: ReactFlowGraph,
  previous?: ReactFlowGraph,
): { nodes: Node[]; edges: Edge[] } | null {
  const nextNodes = new Map(next.nodes.map((n) => [n.id, n]));
  const nextEdges = new Map(next.edges.map((e) => [e.id, e]));
  const before = new Map(previous?.nodes.map((n) => [n.id, n.position])); // DG-15
  let exact = true;
  let changed = false;
  const patchedNodes = nodes.map((node) => {
    const want = nextNodes.get(node.id);
    if (!want) return node;
    const moved =
      previous !== undefined && !same(before.get(node.id), want.position); // DG-15
    // A zone whose `size:` changed in the text (manual layout only) takes the new box.
    const resized =
      previous !== undefined && !sameSize(textSizeOf(node), textSizeOf(want));
    if (
      !moved &&
      same(withoutRuntime(node.data), withoutRuntime(want.data)) &&
      node.ariaLabel === want.ariaLabel
    ) {
      return node;
    }
    if (node.hidden || node.data.collapsed) exact = false;
    if (moved && want.type === NOTE_TYPE) exact = false; // DG-15
    changed = true;
    return {
      ...node,
      // DG-92: a sequence node keeps its laid-out geometry, as an edge keeps its route.
      data:
        node.data.geometry === undefined
          ? want.data
          : { ...want.data, geometry: node.data.geometry },
      ariaLabel: want.ariaLabel,
      ...(moved && { position: { ...want.position } }), // DG-15
      ...(resized && textSizeOf(want) && { ...textSizeOf(want) }),
    };
  });
  const patchedEdges = edges.map((edge) => {
    const want = nextEdges.get(edge.id);
    if (!want) return edge; // a collapse proxy edge: not in the compiled graph
    if (
      same(withoutRoute(edge.data), withoutRoute(want.data)) &&
      edge.ariaLabel === want.ariaLabel &&
      same(edge.markerStart, want.markerStart) &&
      same(edge.markerEnd, want.markerEnd)
    ) {
      return edge;
    }
    if (edge.hidden) exact = false;
    changed = true;
    const route = edge.data?.route;
    return {
      ...edge,
      data: route === undefined ? want.data : { ...want.data, route },
      ariaLabel: want.ariaLabel,
      markerStart: want.markerStart,
      markerEnd: want.markerEnd,
    };
  });
  if (!exact) return null;
  // Nothing changed: hand back the same arrays, so `setNodes` is a no-op.
  return changed
    ? { nodes: patchedNodes, edges: patchedEdges }
    : { nodes, edges };
}

/**
 * A node between a structural change and the layout that places it: mounted (React Flow
 * must measure it) but not seen. A style, not a class: React Flow writes `visibility`
 * inline on every node wrapper and spreads `node.style` after it (@xyflow/react
 * dist/esm/index.mjs L2342), so a `className` like `invisible` loses once the node is
 * measured. `useDiagramLayout`'s `apply` calls `unstage`.
 */
export function stage(node: Node): Node {
  return { ...node, style: { ...node.style, visibility: "hidden" } };
}

export function unstage(node: Node): Node {
  if (node.style?.visibility !== "hidden") return node;
  const { visibility: _staged, ...style } = node.style;
  return { ...node, style };
}

/**
 * Before a re-layout: nodes already on the canvas keep their laid-out position (nothing
 * jumps to `{0,0}`); new nodes are staged invisible; edges that touch a new node are
 * `hidden` until the layout places it (drawn now, they would run to the origin). Hidden,
 * not left out: DG-08's legend counts every edge in the store, so it already has its final
 * size when the fit measures it (`chromeFitPadding`). Data comes from the new compile.
 *
 * DG-15 — `manual`: every node keeps the TEXT's position (`layout: manual` draws what the
 * text says; before DG-15 an edited `position:` was dropped here for the old one).
 *
 * DG-94 — layout-owned data the compile cannot carry stays until the new layout lands, as
 * `patchGraph` keeps `geometry` and `route`: a process node keeps its last `geometry`
 * (`keepProcessGeometry`) and a process edge, from `currentEdges`, its last `route`
 * (`keepProcessRoute`); DG-95: an ERD node and relation the same (`keepErdGeometry`,
 * `keepErdRoute`). Every caller passes the edges it shows, so the canvas, the live view,
 * a drill-down and a preview all hold still while a process re-lays out.
 */
export function stageGraph(
  current: readonly Node[],
  next: ReactFlowGraph,
  manual = false,
  currentEdges: readonly Edge[] = [],
): ReactFlowGraph {
  const placed = new Map(current.map((n) => [n.id, n]));
  const fresh = new Set<string>();
  const nodes = next.nodes.map((node) => {
    const old = placed.get(node.id);
    if (old && old.parentId === node.parentId) {
      // Keep a compatible box while the next layout runs. Inline expansion reuses
      // the reference ID for a zone; carrying that zone's width/height back onto
      // the reference makes React Flow measure the expanded box as a leaf.
      const box =
        old.type === node.type &&
        old.data.variant === node.data.variant &&
        old.width !== undefined &&
        old.height !== undefined &&
        !old.data.collapsed
          ? { width: old.width, height: old.height }
          : {};
      // DG-94: a process node keeps its last laid-out geometry until the new layout lands.
      // DG-95: an ERD node too. DG-96: a tree card too.
      const kept = keepTreeGeometry(
        keepErdGeometry(
          keepProcessGeometry(
            {
              ...node,
              position: manual ? node.position : old.position,
              ...box,
            },
            old,
          ),
          old,
        ),
        old,
      ); // DG-15
      // A zone's written size wins over the box it had (a size edited in the text applies).
      return manual ? withTextSize(kept) : kept;
    }
    fresh.add(node.id);
    return stage(manual ? withTextSize(node) : node);
  });
  const shown = new Map(currentEdges.map((e) => [e.id, e]));
  const edges = next.edges.map((edge) =>
    fresh.has(edge.source) || fresh.has(edge.target)
      ? { ...edge, hidden: true }
      : keepTreeRoute(
          keepErdRoute(
            keepProcessRoute(edge, shown.get(edge.id)),
            shown.get(edge.id),
          ),
          shown.get(edge.id),
        ),
  );
  return { nodes, edges };
}

/** A diagram element's place in the text it was compiled from. */
export interface ElementRange {
  id: string;
  range: SourceRange;
}

/**
 * Node and edge id → the text range of the dialect entry it came from (DG-10 `origin` +
 * DG-09 `locate`). Parses `text` once more: DG-09's `checkArchYaml` does not return its
 * source map. Call it lazily (on a cursor move or a selection), never per keystroke.
 */
export function elementRanges(
  text: string,
  compiled: CompiledDiagram,
): ElementRange[] {
  const { spec, origin } = compiled;
  if (!spec) return [];
  const { sourceMap } = parseArchYaml(text);
  const out: ElementRange[] = [];
  spec.nodes.forEach((node, index) => {
    const path = origin[`nodes[${index}]`];
    if (path !== undefined)
      out.push({ id: node.id, range: locate(sourceMap, path, "value") });
  });
  spec.edges.forEach((edge, index) => {
    const path = origin[`edges[${index}]`];
    if (path !== undefined)
      out.push({ id: edge.id, range: locate(sourceMap, path, "value") });
  });
  return out;
}

/** The innermost element whose range holds `offset` (a zone's range holds its children). */
export function elementAt(
  ranges: readonly ElementRange[],
  offset: number,
): string | null {
  let best: ElementRange | undefined;
  for (const entry of ranges) {
    const [start, end] = entry.range.offset;
    if (offset < start || offset > end) continue;
    if (!best || end - start < best.range.offset[1] - best.range.offset[0])
      best = entry;
  }
  return best?.id ?? null;
}

/**
 * `next` with each item's `selected` flag taken from `live`, the canvas's current state. A
 * restaged graph is built from a fresh compile and a layout lands on the snapshot it started
 * from; neither may drop the selection the canvas and the editor share.
 */
export function keepSelection<T extends Node | Edge>(
  next: readonly T[],
  live: readonly T[],
): T[] {
  const selected = new Set(
    live.filter((item) => item.selected).map((item) => item.id),
  );
  return next.map((item) =>
    Boolean(item.selected) === selected.has(item.id)
      ? item
      : { ...item, selected: selected.has(item.id) },
  );
}
