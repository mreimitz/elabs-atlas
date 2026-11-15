---
type: "Roadmap Item"
title: "Compiler: dialect → FlowSpec v1 (minimal in-app core) → React Flow nodes/edges"
description: "Compiler: dialect → FlowSpec v1 (minimal in-app core) → React Flow nodes/edges"
tags: ["roadmap","DG-10","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2 days)"
depends_on: ["DG-09","DG-05","DG-06","DG-07"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D1, §3, §11; docs/review/2026-09-25-flow-unified-contract-and-yaml-review.md §4.2, §4.4"
---


# DG-10 Compiler

Read `docs/verified-apis.md` → **flow**, **FlowSpec core (DG-10 … DG-13)** and **App names (wave 1)**, then DG-09's item file (the AST this compiles; DG-09 must be merged first). Plan §11 is binding where it answers a question below.

Every code block below was typechecked with the app's compiler settings, linted with the app's ESLint config (0 errors), formatted with the repo's Prettier config and audited with `brand-ui audit --strict` (0 findings), on b6b6857a plus DG-09's item code, on 2026-09-26. The step 13 Node check ran on that tree; the `#spec-check` route was run in Chromium (Vite 6.4.3) on the finished wave-2 tree (DG-10…DG-13 together), not on DG-10 alone. **Type the files in exactly as given.** Everything under `src/spec/` except `compile/registry.ts` stays React-free: it is the P4 candidate for `flow/spec`.

## Finding

- **State before this item** (b6b6857a, unchanged at ee5c91dc): `src/spec/` holds only DG-09's `dialect/`. `src/panes/canvas-pane.tsx` draws DG-03's hard-coded lakehouse (`src/fixtures/lakehouse-hardcoded.ts`) with flow's built-in `FlowNode`/`FlowGroupNode`, laid out by `src/layout/run-elk.ts` (`runElk(nodes, edges, "LR" | "TB")`), fitted through CanvasShell's `fitViewKey`, direction from `?dir=TB` (`readDirectionOnce`), edge names from a local `withEdgeNames`. `src/app.tsx` keeps the editor text in `useState(SAMPLE_YAML)` ("Customer app / Web / API"), which contradicts the canvas.
- **Compile targets** (the merged DG-05/06/07 code):
  - Nodes: `src/nodes/arch-node-data.ts` — `ArchNodeKind` L12, `ArchNodeVariant` L15 (`"icon" | "card"`), `ArchNodeData` L17, `ARCH_NODE_TYPE` L37 (`arch/<kind>`), `ArchNodeType` L46, `ArchMarkedKind` L51 (every kind but `note`).
  - Zones: `src/nodes/zone-data.ts` — `ZoneKind` L10, `ZoneOwner` L21, `ZoneData` L23 (`direction?: "LR" | "TB"` L33), `ZONE_NODE_TYPE = "arch/zone"` L42, `isZoneNode` L47.
  - Flows: `src/edges/data-flow-edge-data.ts` — `FlowKind` L4, `FlowLineStyle` L7, `FlowSecure` L10, `FlowDirection` L16, `DataFlowEdgeData` L19 (`floating?` L36 — DG-07's zone-border variant), `FLOW_EDGE_TYPE_KEY = "arch/flow"` L42.
  - Component maps: `archNodeTypes` (`src/nodes/node-types.ts:21`), `archEdgeTypes` (`src/edges/edge-types.ts:8`).
- **Ports** (what an edge may attach to): `ArchPorts` (`src/nodes/service-node.tsx:28`) gives service/datastore/queue/external `in`, `out`, `top`, `bottom` (L34–37); actor has side ports only (`actor-node.tsx` L24–25); a zone has side ports only (`zone-node.tsx` L165–166); a note has none. Handle ids are `in:<port>` / `out:<port>` — flow's `flowPortId` (`packages/flow/src/flow-port/flow-port.tsx:16`), which lives in a React module, so the React-free core mirrors the format.
- **Names for assistive tech:** CanvasShell names a node from `data.title` alone (`defaultNodeAriaLabel`, `packages/flow/src/canvas-shell/node-aria-label.ts:21`); DG-05's `archNodeAriaLabel(kind, title)` (`service-node.tsx:63`) adds the kind (wave-1 review m1). DG-07's `edgeMarkers` (`src/edges/edge-style.ts:129`) and `edgeAriaLabel` (L147) give each edge its markers and name. These helpers live in React modules, so they run in the registry, not the core.
- **Z-order needs no `zIndex`:** React Flow's basic z-index mode lifts children above their parent and edges that touch a child (`@xyflow/system` 0.0.78 `getElevatedEdgeZIndex`, `dist/esm/index.js` L1000–1007).
- **No `extent: "parent"`:** DG-06's auto-fit grows a zone when a child is dragged across its edge (DG-06 finding 6); `extent` would clamp the drag.
- **DG-09 surface used here** (line numbers in DG-09's item file): `ArchZoneSpec` L161, `ArchNodeSpec` L178, `ArchFlowSpec` L196, `ArchNoteSpec` L214, `ArchStyleSpec` L220, `ArchDiagram` L225, `ID_SOURCE` L249 (no `:` in an id), `ArchIssueSeverity` L535, `SourceRange` L603, `SourceMap` L609 (`values` L613), `locate` L645, `ParsedArchYaml` L683, `parseArchYaml` L696, `checkArchYaml` L1278. `checkArchYaml` does not return its source map, so a flow-spec issue is positioned by parsing once more (question 6 in the hardening report).
- **Icon names:** DG-09's view builds the `icon:` set from `ICON_INDEX` (`src/icons/register-packs.ts:23`) plus `LUCIDE_ICONS` (`src/icons/lucide-map.ts:50`) (DG-09 addition 16). The compiler needs the same set, so this item moves it to `src/icons/icon-names.ts`.
- **`?raw`:** `vite/client` declares `*?raw` as a `string` module (`apps/diagram/node_modules/vite/client.d.ts:243`); DG-09's `src/vite-env.d.ts` brings those types in (the app's `tsconfig.json` sets `types: ["react", "react-dom"]`).

## Design (binding)

- **Pipeline** (`src/state/compile-text.ts`): `text → checkArchYaml (DG-09) → compileArch → validateFlowSpec → toReactFlow → registry.decorate`. Synchronous and side-effect free. No layout (DG-11), no debounce or patching (DG-12), no store.
- **Folders:** `src/spec/flow-spec/` is review §4.4's core with the same names and shapes (`FlowSpec`, `validateFlowSpec`, `toReactFlow`, `fromReactFlow`), taking **definitions, never components**; P4 replaces the folder, not its callers. `normalizeFlowSpec` is not built: `compileArch` already emits the normalized shape (parents first, defaults filled), and no caller reads a hand-written spec before P4 (question 61). `src/spec/compile/` turns the arch dialect into a FlowSpec: `arch-definitions.ts` is pure, `registry.ts` is the ONLY file under `src/spec/` that imports components. `compile-text.ts` sits outside `src/spec/` because it binds the registry and the icon index (JSON).
- **Ids:** zones and nodes keep their dialect ids (one id space); a note is `note:<index>` (cannot collide: the id grammar has no `:`); a flow is `<from>-><to>`, repeats `<from>-><to>#2`, … — stable while flows are reordered.
- **Owners** (plan §11): a nested zone without `owner:` inherits its parent's; a top-level zone without one gets `DEFAULT_ZONE_OWNER = "customer"` (the `zoneVariants` default, `src/nodes/zone-variants.ts:50`).
- **Handles:** definition-driven. With no port in the spec, `pickPort` takes the port on the side the flow runs (output right / input left in LR; bottom / top in TB), else the first port with that direction. Actor and zone have side ports only. An end with no port at all (a note) → `no-port` issue, edge dropped. DG-11 re-runs `pickPort` for zones with their own `direction:`.
- **Zone endpoints:** a flow from or to a zone gets `data.floating: true` (DG-07 draws that end on the zone border).
- **Collapse is view state:** `collapsed: true` goes to `view.collapsed`, never into `data` — flow's `expandGroup` can only undo a `collapseGroup` it snapshotted (DG-06 finding 8). DG-11 folds these zones after layout.
- **Notes:** an `arch/note` node in its target's parent; `view.noteAnchors` maps note → target. DG-11 places it.
- **Positions:** `{0,0}` for every node until DG-11, except `layout: manual` (the text's positions).
- **One issue list:** `DiagramIssue = ArchIssue + stage` (`"dialect" | "flow-spec"`). Flow-spec issues get the range of the dialect entry they came from (`origin` + DG-09's `locate`).
- **Parity:** `registry.ts` holds a `VocabularyParity` tuple of type assertions; any drift between the dialect vocabulary and the component unions fails `typecheck:local` (DG-09 addition 18).
- **Canvas in this item:** draws the compile with the arch node/edge types, unlaid-out: every node sits at `{0,0}` until DG-11 lands (accepted by the original item; question 47). No fit.

## Steps

### 1. `src/spec/flow-spec/types.ts`

```ts
/**
 * FlowSpec v1 — the minimal in-app core of the flow review §4.4
 * (docs/review/2026-09-25-flow-unified-contract-and-yaml-review.md). Same names and shapes as
 * the review, so P4 replaces this folder, not its callers. React-free.
 */

export const FLOW_SPEC_VERSION = "1";

/** `elk` = laid out by DG-11; `none` = every node carries its own `position` (`layout: manual`). */
export type FlowSpecLayoutEngine = "elk" | "none";
export type FlowSpecDirection = "LR" | "TB";

export interface FlowSpecPoint {
  x: number;
  y: number;
}

export interface FlowSpecNode {
  id: string;
  /** A registered type key (`arch/service`, `arch/zone`, …). */
  type: string;
  data: Record<string, unknown>;
  parent?: string;
  position?: FlowSpecPoint;
}

export interface FlowSpecEdge {
  id: string;
  source: string;
  target: string;
  /** Port NAME on the source (`out`, `bottom`); unset → `toReactFlow` picks one from the definition. */
  sourcePort?: string;
  targetPort?: string;
  type: string;
  data: Record<string, unknown>;
}

export interface FlowSpec {
  flow: typeof FLOW_SPEC_VERSION;
  title?: string;
  layout: { engine: FlowSpecLayoutEngine; direction: FlowSpecDirection };
  nodes: FlowSpecNode[];
  edges: FlowSpecEdge[];
}

// ── Definitions: the stand-in for defineFlowNodeType / defineFlowEdgeType (review §4.1) ──

export type FlowPortSide = "left" | "right" | "top" | "bottom";

export interface FlowPortDefinition {
  direction: "input" | "output";
  side: FlowPortSide;
  /** Most edges this port accepts. Unset → unlimited. */
  max?: number;
}

export type FlowFieldKind = "string" | "number" | "boolean" | "string[]" | "object";

export interface FlowFieldDefinition {
  kind: FlowFieldKind;
  required?: boolean;
}

export interface FlowSpecDefinition {
  /** The type key a spec node/edge names in `type`. */
  id: string;
  kind: "node" | "edge";
  label: string;
  /** Light field map (key → kind). Unknown keys are allowed — the dialect already checked them. */
  fields: Readonly<Record<string, FlowFieldDefinition>>;
  /**
   * Ports by NAME (nodes only). The React Flow handle id is `in:<name>` / `out:<name>` — flow's
   * `flowPortId` (packages/flow/src/flow-port/flow-port.tsx:16), mirrored here because that
   * module is React.
   */
  targets?: Readonly<Record<string, FlowPortDefinition>>;
  capabilities?: { container?: boolean };
}

export type FlowSpecDefinitions = ReadonlyMap<string, FlowSpecDefinition>;

export type FlowSpecIssueCode =
  | "unsupported-flow-version"
  | "duplicate-id"
  | "unknown-type"
  | "unknown-parent"
  | "parent-not-container"
  | "parent-cycle"
  | "dangling-edge"
  | "no-port"
  | "unknown-port"
  | "port-limit"
  | "missing-position"
  | "missing-field"
  | "wrong-field-type";

/** Same shape as DG-09's `ArchIssue` minus `range` (a FlowSpec has no text). */
export interface FlowSpecIssue {
  /** `nodes[3].data.title`, `edges[1].target`, … */
  path: string;
  code: FlowSpecIssueCode;
  message: string;
  severity: "error" | "warning";
}
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local` exit 0.

### 2. `src/spec/flow-spec/validate.ts`

```ts
/** `validateFlowSpec(spec, definitions)` — review §4.4. Never throws. React-free. */
import {
  FLOW_SPEC_VERSION,
  type FlowFieldDefinition,
  type FlowSpec,
  type FlowSpecDefinition,
  type FlowSpecDefinitions,
  type FlowSpecIssue,
  type FlowSpecIssueCode,
  type FlowSpecNode,
} from "./types";

type Push = (code: FlowSpecIssueCode, path: string, message: string) => void;

function fieldOk(field: FlowFieldDefinition, value: unknown): boolean {
  switch (field.kind) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "string[]":
      return Array.isArray(value) && value.every((v) => typeof v === "string");
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
  }
}

function checkFields(
  def: FlowSpecDefinition,
  data: Record<string, unknown>,
  path: string,
  push: Push,
): void {
  for (const [key, field] of Object.entries(def.fields)) {
    const value = data[key];
    if (value === undefined) {
      if (field.required) push("missing-field", `${path}.${key}`, `"${key}" is required.`);
    } else if (!fieldOk(field, value)) {
      push("wrong-field-type", `${path}.${key}`, `"${key}" must be a ${field.kind}.`);
    }
  }
}

export function validateFlowSpec(
  spec: FlowSpec,
  definitions: FlowSpecDefinitions,
): FlowSpecIssue[] {
  const out: FlowSpecIssue[] = [];
  const push: Push = (code, path, message) => out.push({ code, path, message, severity: "error" });

  if (spec.flow !== FLOW_SPEC_VERSION) {
    push(
      "unsupported-flow-version",
      "flow",
      `FlowSpec version "${String(spec.flow)}" is not supported.`,
    );
  }

  const nodes = new Map<string, FlowSpecNode>();
  spec.nodes.forEach((node, i) => {
    const path = `nodes[${i}]`;
    if (nodes.has(node.id)) push("duplicate-id", `${path}.id`, `Duplicate node id "${node.id}".`);
    else nodes.set(node.id, node);
    const def = definitions.get(node.type);
    if (!def || def.kind !== "node") {
      push("unknown-type", `${path}.type`, `Unknown node type "${node.type}".`);
      return;
    }
    checkFields(def, node.data, `${path}.data`, push);
    if (spec.layout.engine === "none" && !node.position) {
      push(
        "missing-position",
        `${path}.position`,
        `"${node.id}" needs a position under manual layout.`,
      );
    }
  });

  spec.nodes.forEach((node, i) => {
    if (node.parent === undefined) return;
    const path = `nodes[${i}].parent`;
    const parent = nodes.get(node.parent);
    if (!parent) {
      push("unknown-parent", path, `No node has the id "${node.parent}".`);
      return;
    }
    if (!definitions.get(parent.type)?.capabilities?.container) {
      push("parent-not-container", path, `"${node.parent}" (${parent.type}) cannot contain nodes.`);
    }
    const seen = new Set([node.id]);
    for (
      let p: FlowSpecNode | undefined = parent;
      p;
      p = p.parent ? nodes.get(p.parent) : undefined
    ) {
      if (seen.has(p.id)) {
        push("parent-cycle", path, `"${node.id}" is inside itself.`);
        break;
      }
      seen.add(p.id);
    }
  });

  const edgeIds = new Set<string>();
  const portUse = new Map<string, number>();
  spec.edges.forEach((edge, i) => {
    const path = `edges[${i}]`;
    if (edgeIds.has(edge.id)) push("duplicate-id", `${path}.id`, `Duplicate edge id "${edge.id}".`);
    edgeIds.add(edge.id);
    const def = definitions.get(edge.type);
    if (!def || def.kind !== "edge")
      push("unknown-type", `${path}.type`, `Unknown edge type "${edge.type}".`);
    else checkFields(def, edge.data, `${path}.data`, push);

    for (const end of ["source", "target"] as const) {
      const node = nodes.get(edge[end]);
      if (!node) {
        push("dangling-edge", `${path}.${end}`, `No node has the id "${edge[end]}".`);
        continue;
      }
      const want = end === "source" ? "output" : "input";
      const ports = definitions.get(node.type)?.targets ?? {};
      const name = end === "source" ? edge.sourcePort : edge.targetPort;
      if (name === undefined) {
        if (!Object.values(ports).some((p) => p.direction === want)) {
          push("no-port", `${path}.${end}`, `"${node.id}" (${node.type}) has no ${want} port.`);
        }
        continue;
      }
      const port = ports[name];
      if (!port || port.direction !== want) {
        push("unknown-port", `${path}.${end}Port`, `"${node.id}" has no ${want} port "${name}".`);
        continue;
      }
      const key = `${node.id}\u0000${name}`;
      const used = (portUse.get(key) ?? 0) + 1;
      portUse.set(key, used);
      if (port.max !== undefined && used > port.max) {
        push(
          "port-limit",
          `${path}.${end}Port`,
          `Port "${name}" on "${node.id}" takes ${port.max}.`,
        );
      }
    }
  });

  return out;
}
```

**Check:** `typecheck:local` exit 0.

### 3. `src/spec/flow-spec/to-react-flow.ts`

`@xyflow/react` is imported for its **types only** (erased at build), so the file stays React-free. `Node`/`Edge` are the engine's types (flow re-exports the same ones at `packages/flow/src/index.ts:46`, but `src/spec/` does not import the flow package).

```ts
/**
 * `toReactFlow(spec, definitions)` — review §4.4. FlowSpec → React Flow `nodes`/`edges`.
 * React-free: `@xyflow/react` is imported for its TYPES only (erased).
 */
import type { Edge, Node } from "@xyflow/react";
import type {
  FlowPortSide,
  FlowSpec,
  FlowSpecDefinition,
  FlowSpecDefinitions,
  FlowSpecDirection,
  FlowSpecNode,
} from "./types";

export interface ReactFlowGraph {
  nodes: Node[];
  edges: Edge[];
}

/** The side an edge leaves / enters on, per diagram direction — edges follow the flow. */
const OUT_SIDE: Record<FlowSpecDirection, FlowPortSide> = { LR: "right", TB: "bottom" };
const IN_SIDE: Record<FlowSpecDirection, FlowPortSide> = { LR: "left", TB: "top" };

/**
 * The port an edge uses when the spec names none: the wanted direction's port on the side
 * the flow runs (`output` → right in LR, bottom in TB; `input` → left / top), else the
 * first port with that direction, else none. DG-11 reuses it for zones with their own
 * `direction:`.
 */
export function pickPort(
  def: FlowSpecDefinition | undefined,
  want: "input" | "output",
  direction: FlowSpecDirection,
): string | undefined {
  const side = want === "output" ? OUT_SIDE[direction] : IN_SIDE[direction];
  const ports = Object.entries(def?.targets ?? {}).filter(([, p]) => p.direction === want);
  return (ports.find(([, p]) => p.side === side) ?? ports[0])?.[0];
}

/** Ids whose parent chain loops (reported as `parent-cycle`): they get no `parentId`. */
function cyclic(nodes: readonly FlowSpecNode[]): Set<string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Set<string>();
  for (const node of nodes) {
    const seen = new Set<string>();
    for (let p: FlowSpecNode | undefined = node; p; p = p.parent ? byId.get(p.parent) : undefined) {
      if (seen.has(p.id)) {
        out.add(node.id);
        break;
      }
      seen.add(p.id);
    }
  }
  return out;
}

/**
 * Parents before children, otherwise document order: React Flow (and flow's group
 * operations) need a parent earlier in `nodes` than its children (verified-apis.md → flow).
 * The dialect allows `parent:` to point forward (DG-09 "Notes for later items").
 */
function parentFirst(nodes: readonly FlowSpecNode[], skip: ReadonlySet<string>): FlowSpecNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const depth = (node: FlowSpecNode): number => {
    let d = 0;
    for (let p = node.parent; p !== undefined && !skip.has(node.id); ) {
      const parent = byId.get(p);
      if (!parent) break;
      d += 1;
      p = parent.parent;
    }
    return d;
  };
  return nodes
    .map((node, index) => ({ node, index, depth: depth(node) }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index)
    .map((entry) => entry.node);
}

/**
 * Node `position` is the spec's (manual layout) or `{0,0}` until DG-11 lays it out. No
 * `extent`: DG-06's auto-fit needs a drag to cross the zone edge (DG-06 finding 6). No
 * `zIndex`: React Flow's basic z-index mode already lifts children above their parent and
 * edges that touch a child (`@xyflow/system` 0.0.78 `getElevatedEdgeZIndex`, dist/esm/index.js
 * L1000–1007).
 * Edges whose end does not exist or has no port are skipped — `validateFlowSpec` reports them.
 */
export function toReactFlow(spec: FlowSpec, definitions: FlowSpecDefinitions): ReactFlowGraph {
  const byId = new Map(spec.nodes.map((n) => [n.id, n]));
  const loops = cyclic(spec.nodes);
  const nodes: Node[] = parentFirst(spec.nodes, loops).map((n) => ({
    id: n.id,
    type: n.type,
    data: { ...n.data },
    position: n.position ? { ...n.position } : { x: 0, y: 0 },
    ...(n.parent !== undefined && byId.has(n.parent) && !loops.has(n.id)
      ? { parentId: n.parent }
      : {}),
  }));

  const direction = spec.layout.direction;
  const edges: Edge[] = [];
  for (const e of spec.edges) {
    const source = byId.get(e.source);
    const target = byId.get(e.target);
    if (!source || !target) continue;
    const sourcePort = e.sourcePort ?? pickPort(definitions.get(source.type), "output", direction);
    const targetPort = e.targetPort ?? pickPort(definitions.get(target.type), "input", direction);
    if (sourcePort === undefined || targetPort === undefined) continue;
    edges.push({
      id: e.id,
      type: e.type,
      source: e.source,
      target: e.target,
      sourceHandle: `out:${sourcePort}`,
      targetHandle: `in:${targetPort}`,
      data: { ...e.data },
    });
  }
  return { nodes, edges };
}
```

**Check:** `typecheck:local` exit 0; `grep -n '@xyflow/react' apps/diagram/src/spec/flow-spec/*.ts` prints only `import type` lines.

### 4. `src/spec/flow-spec/from-react-flow.ts` and `src/spec/flow-spec/index.ts`

`RUNTIME_DATA_KEYS` are the keys flow's `collapseGroup` writes into a zone's `data` (`packages/flow/src/use-flow-groups/group-operations.ts` L281–283; `COLLAPSED_STATE_KEY` L59) plus DG-06's `sizing`; `PROXY_KEY` is the flag on its stand-in edges (L63, L253).

```ts
/**
 * `fromReactFlow(nodes, edges, base)` — review §4.4, the inverse of `toReactFlow` for ids,
 * types, parents, data, ports and (manual layout only) positions. DG-14/15 write the canvas
 * back to YAML through it. React-free: `@xyflow/react` is imported for its TYPES only.
 */
import type { Edge, Node } from "@xyflow/react";
import { FLOW_SPEC_VERSION, type FlowSpec, type FlowSpecEdge, type FlowSpecNode } from "./types";

/**
 * Runtime keys that never go back into the spec: collapse is view state (review §4.4, "Group
 * collapse stays runtime view state"). `collapsed`/`childCount`/`__flowGroupCollapsedState`
 * are written by flow's `collapseGroup`, `sizing` by a manual zone resize (DG-06).
 */
const RUNTIME_DATA_KEYS = new Set([
  "collapsed",
  "childCount",
  "__flowGroupCollapsedState",
  "sizing",
]);

/** flow's `collapseGroup` marks its re-routed stand-in edges with this data key. */
const PROXY_KEY = "__flowGroupProxy";

const portName = (handle: string | null | undefined) =>
  handle ? handle.replace(/^(in|out):/, "") : undefined;

function specData(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([key]) => !RUNTIME_DATA_KEYS.has(key)));
}

export function fromReactFlow(
  nodes: readonly Node[],
  edges: readonly Edge[],
  base: Pick<FlowSpec, "title" | "layout">,
): FlowSpec {
  const manual = base.layout.engine === "none";
  const specNodes: FlowSpecNode[] = nodes.map((n) => ({
    id: n.id,
    type: n.type ?? "default",
    data: specData(n.data),
    ...(n.parentId !== undefined ? { parent: n.parentId } : {}),
    ...(manual ? { position: { x: n.position.x, y: n.position.y } } : {}),
  }));
  const specEdges: FlowSpecEdge[] = edges
    .filter((e) => (e.data as Record<string, unknown> | undefined)?.[PROXY_KEY] !== true)
    .map((e) => {
      const sourcePort = portName(e.sourceHandle);
      const targetPort = portName(e.targetHandle);
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: e.type ?? "default",
        data: specData((e.data ?? {}) as Record<string, unknown>),
        ...(sourcePort !== undefined ? { sourcePort } : {}),
        ...(targetPort !== undefined ? { targetPort } : {}),
      };
    });
  return {
    flow: FLOW_SPEC_VERSION,
    ...(base.title !== undefined ? { title: base.title } : {}),
    layout: { ...base.layout },
    nodes: specNodes,
    edges: specEdges,
  };
}
```

```ts
/** Public surface of the in-app FlowSpec core (review §4.4). P4 swaps this folder for flow's `/spec`. */
export * from "./types";
export { validateFlowSpec } from "./validate";
export { pickPort, toReactFlow, type ReactFlowGraph } from "./to-react-flow";
export { fromReactFlow } from "./from-react-flow";
```

**Check:** `typecheck:local` exit 0.

### 5. `src/spec/compile/arch-definitions.ts`

```ts
/**
 * The pure half of the arch registry (review §4.2): one FlowSpec definition per `arch/*`
 * type. Ports mirror the components' `FlowPort`s — `ArchPorts` (src/nodes/service-node.tsx)
 * on service/datastore/queue/external, side ports only on actor (actor-node.tsx) and zone
 * (zone-node.tsx), none on note (note-node.tsx). React-free; `registry.ts` binds components.
 */
import type { ArchNodeType } from "../dialect";
import type {
  FlowFieldDefinition,
  FlowPortDefinition,
  FlowSpecDefinition,
  FlowSpecDefinitions,
} from "../flow-spec/types";

/** Dialect node type → React Flow type key. `registry.ts` asserts these equal `ARCH_NODE_TYPE`. */
export const NODE_TYPE_KEY = {
  service: "arch/service",
  actor: "arch/actor",
  datastore: "arch/datastore",
  queue: "arch/queue",
  external: "arch/external",
  note: "arch/note",
} as const satisfies Record<ArchNodeType, string>;

export const ZONE_TYPE_KEY = "arch/zone";
export const FLOW_TYPE_KEY = "arch/flow";

const SIDE_PORTS = {
  in: { direction: "input", side: "left" },
  out: { direction: "output", side: "right" },
} as const satisfies Record<string, FlowPortDefinition>;

const ALL_PORTS = {
  ...SIDE_PORTS,
  top: { direction: "input", side: "top" },
  bottom: { direction: "output", side: "bottom" },
} as const satisfies Record<string, FlowPortDefinition>;

const NODE_FIELDS = {
  title: { kind: "string", required: true },
  subtitle: { kind: "string" },
  icon: { kind: "string" },
  badges: { kind: "string[]" },
  variant: { kind: "string" },
  tone: { kind: "string" },
  description: { kind: "string" },
  href: { kind: "string" },
  classes: { kind: "string[]" },
  text: { kind: "string" },
} as const satisfies Record<string, FlowFieldDefinition>;

const ZONE_FIELDS = {
  title: { kind: "string", required: true },
  subtitle: { kind: "string" },
  kind: { kind: "string", required: true },
  owner: { kind: "string", required: true },
  provider: { kind: "string" },
  icon: { kind: "string" },
  direction: { kind: "string" },
  classes: { kind: "string[]" },
} as const satisfies Record<string, FlowFieldDefinition>;

const FLOW_FIELDS = {
  label: { kind: "string" },
  kind: { kind: "string" },
  style: { kind: "string" },
  animated: { kind: "boolean" },
  secure: { kind: "string" },
  direction: { kind: "string" },
  step: { kind: "number" },
  protocol: { kind: "string" },
  schedule: { kind: "string" },
  floating: { kind: "boolean" },
  classes: { kind: "string[]" },
} as const satisfies Record<string, FlowFieldDefinition>;

const node = (
  type: ArchNodeType,
  label: string,
  targets: Record<string, FlowPortDefinition>,
): FlowSpecDefinition => ({
  id: NODE_TYPE_KEY[type],
  kind: "node",
  label,
  fields: NODE_FIELDS,
  targets,
});

export const ARCH_DEFINITION_LIST: readonly FlowSpecDefinition[] = [
  node("service", "Service", ALL_PORTS),
  node("actor", "Actor", SIDE_PORTS),
  node("datastore", "Data store", ALL_PORTS),
  node("queue", "Queue", ALL_PORTS),
  node("external", "External system", ALL_PORTS),
  node("note", "Note", {}),
  {
    id: ZONE_TYPE_KEY,
    kind: "node",
    label: "Zone",
    fields: ZONE_FIELDS,
    targets: SIDE_PORTS,
    capabilities: { container: true },
  },
  { id: FLOW_TYPE_KEY, kind: "edge", label: "Flow", fields: FLOW_FIELDS },
];

/** Later entries win (review §4.2). */
export const ARCH_DEFINITIONS: FlowSpecDefinitions = new Map(
  ARCH_DEFINITION_LIST.map((def) => [def.id, def]),
);
```

**Check:** `typecheck:local` exit 0.

### 6. `src/spec/compile/compile-arch.ts`

```ts
/**
 * `compileArch(ast)` — dialect AST (DG-09) → FlowSpec v1 (plan D1). Total: never throws, and
 * silently skips what the dialect stage already reported (unknown endpoints, unknown or
 * non-zone parents, unknown note targets), so one mistake is reported once. React-free.
 */
import type {
  ArchDiagram,
  ArchStyleSpec,
  ArchZoneSpec,
  Direction,
  FlowDirection,
  FlowKind,
  FlowSecure,
  FlowStyle,
  LegendPart,
  NodeStyle,
  Tone,
  ZoneKind,
  ZoneOwner,
} from "../dialect";
import {
  FLOW_SPEC_VERSION,
  type FlowSpec,
  type FlowSpecEdge,
  type FlowSpecNode,
} from "../flow-spec/types";
import { FLOW_TYPE_KEY, NODE_TYPE_KEY, ZONE_TYPE_KEY } from "./arch-definitions";

/**
 * The owner of a top-level zone without `owner:` (nested zones inherit their parent's).
 * Matches `zoneVariants`' default owner (src/nodes/zone-variants.ts).
 */
export const DEFAULT_ZONE_OWNER: ZoneOwner = "customer";

/** What the compiler writes into `data`. `registry.ts` asserts each is assignable to the component's data type. */
export type CompiledNodeData = {
  title: string;
  subtitle?: string;
  icon?: string;
  badges?: string[];
  variant?: NodeStyle;
  tone?: Tone;
  description?: string;
  href?: string;
  classes?: string[];
  text?: string;
};

export type CompiledZoneData = {
  title: string;
  subtitle?: string;
  kind: ZoneKind;
  owner: ZoneOwner;
  provider?: string;
  icon?: string;
  direction?: Direction;
  classes?: string[];
};

export type CompiledFlowData = {
  label?: string;
  kind: FlowKind;
  style?: FlowStyle;
  animated: boolean;
  secure?: FlowSecure;
  direction: FlowDirection;
  step?: number;
  protocol?: string;
  schedule?: string;
  /** Set when either end is a zone: DG-07 floats that end onto the zone border. */
  floating?: true;
  classes?: string[];
};

export interface ArchCompileView {
  /**
   * Zones the text marks `collapsed: true`. Never written into `data`: collapse is runtime
   * view state (review §4.4), and flow's `expandGroup` can only undo a `collapseGroup` it
   * snapshotted (DG-06 finding 8). DG-11 applies `collapseGroup` to these after layout.
   */
  collapsed: string[];
  /** Note node id → the node or zone it annotates (`notes[].at`). DG-11 places notes beside it. */
  noteAnchors: Record<string, string>;
  /** `legend:` as a mutable copy — DG-08's `LegendMode` (`src/chrome/build-legend.ts:14`) takes `LegendSection[]`. */
  legend: "auto" | "none" | LegendPart[];
  theme?: string;
}

export interface ArchCompileResult {
  spec: FlowSpec;
  view: ArchCompileView;
  /** FlowSpec path prefix (`nodes[3]`, `edges[0]`) → dialect path (`zones[0].children[1]`, `flows[2]`), to position flow-spec issues. */
  origin: Record<string, string>;
}

/** Drops keys whose value is `undefined`, so `data` holds only what the text said. */
function compact<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key];
  return value;
}

/** `class:` → the styles' tone (later class wins) and badges, in class order. */
function applyStyles(
  classes: readonly string[] | undefined,
  styles: Record<string, ArchStyleSpec>,
) {
  let tone: Tone | undefined;
  const badges: string[] = [];
  for (const name of classes ?? []) {
    const style = styles[name];
    if (!style) continue;
    if (style.tone) tone = style.tone;
    if (style.badge) badges.push(style.badge);
  }
  return { tone, badges };
}

/** The first entry per id. DG-09 reports `duplicate-id` on a repeat; the compiler skips it. */
function firstById<T extends { id: string }>(items: readonly T[], taken: Set<string>): T[] {
  const kept: T[] = [];
  for (const item of items) {
    if (taken.has(item.id)) continue;
    taken.add(item.id);
    kept.push(item);
  }
  return kept;
}

/** Zones whose `parent:` chain comes back to themselves (DG-09 reports `parent-cycle`). */
function zonesOnCycle(zones: readonly ArchZoneSpec[]): Set<string> {
  const parentOf = new Map(zones.map((z) => [z.id, z.parent]));
  const onCycle = new Set<string>();
  for (const zone of zones) {
    const seen = new Set<string>();
    for (let id: string | undefined = zone.id; id !== undefined; id = parentOf.get(id)) {
      if (seen.has(id)) {
        if (id === zone.id) onCycle.add(zone.id);
        break;
      }
      seen.add(id);
    }
  }
  return onCycle;
}

/** Zones with every parent before its children (`parent:` may point forward). */
function zonesParentFirst(zones: readonly ArchZoneSpec[]): ArchZoneSpec[] {
  const byId = new Map(zones.map((z) => [z.id, z]));
  const depth = (zone: ArchZoneSpec) => {
    const seen = new Set([zone.id]);
    let d = 0;
    for (let p = zone.parent; p !== undefined && !seen.has(p); p = byId.get(p)?.parent) {
      if (!byId.has(p)) break;
      seen.add(p);
      d += 1;
    }
    return d;
  };
  return zones
    .map((zone, index) => ({ zone, index, depth: depth(zone) }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index)
    .map((entry) => entry.zone);
}

export function compileArch(ast: ArchDiagram): ArchCompileResult {
  const manual = ast.layout === "manual";
  const taken = new Set<string>();
  const zones = firstById(ast.zones, taken);
  const archNodes = firstById(ast.nodes, taken);
  const zoneIds = new Set(zones.map((z) => z.id));
  const nodeIds = new Set(archNodes.map((n) => n.id));
  const onCycle = zonesOnCycle(zones);
  const parentOf = new Map<string, string>();
  const positionOf = new Map<string, { x: number; y: number }>();
  const origin: Record<string, string> = {};
  const nodes: FlowSpecNode[] = [];
  const add = (node: FlowSpecNode, from: string) => {
    origin[`nodes[${nodes.length}]`] = from;
    nodes.push(node);
    if (node.parent !== undefined) parentOf.set(node.id, node.parent);
    if (node.position) positionOf.set(node.id, node.position);
  };
  // Unknown, non-zone and cyclic parents are dropped: DG-09 already reported each.
  const validParent = (id: string, parent: string | undefined) =>
    parent !== undefined && zoneIds.has(parent) && !onCycle.has(id) ? parent : undefined;

  // Zones — owner inheritance (plan §11): a nested zone without `owner:` takes its parent's.
  const ownerOf = new Map<string, ZoneOwner>();
  for (const zone of zonesParentFirst(zones)) {
    const parent = validParent(zone.id, zone.parent);
    const owner =
      zone.owner ?? (parent !== undefined ? ownerOf.get(parent) : undefined) ?? DEFAULT_ZONE_OWNER;
    ownerOf.set(zone.id, owner);
  }
  const collapsed: string[] = [];
  for (const zone of zones) {
    const parent = validParent(zone.id, zone.parent);
    const data: CompiledZoneData = compact({
      title: zone.title,
      subtitle: zone.subtitle,
      kind: zone.kind,
      owner: ownerOf.get(zone.id) ?? DEFAULT_ZONE_OWNER,
      provider: zone.provider,
      icon: zone.icon,
      direction: zone.direction,
      classes: zone.class ? [...zone.class] : undefined,
    });
    if (zone.collapsed) collapsed.push(zone.id);
    add(
      compact({
        id: zone.id,
        type: ZONE_TYPE_KEY,
        data,
        parent,
        position: manual && zone.position ? { ...zone.position } : undefined,
      }),
      zone.path,
    );
  }

  // Nodes — variant from `nodeStyle`; tone and badges merged from `styles`.
  for (const node of archNodes) {
    const styled = applyStyles(node.class, ast.styles);
    const badges = [...new Set([...(node.badges ?? []), ...styled.badges])];
    const data: CompiledNodeData = compact({
      title: node.title,
      subtitle: node.subtitle,
      icon: node.icon,
      badges: badges.length > 0 ? badges : undefined,
      variant: node.type === "note" ? undefined : (node.variant ?? ast.nodeStyle),
      tone: node.tone ?? styled.tone,
      description: node.description,
      href: node.href,
      classes: node.class ? [...node.class] : undefined,
      text: node.text,
    });
    add(
      compact({
        id: node.id,
        type: NODE_TYPE_KEY[node.type],
        data,
        parent: validParent(node.id, node.parent),
        position: manual && node.position ? { ...node.position } : undefined,
      }),
      node.path,
    );
  }

  // Notes — an `arch/note` beside its target, in the target's parent. `note:<n>` cannot
  // collide with a dialect id (the id grammar has no ":", DG-09 ids.ts ID_SOURCE).
  const noteAnchors: Record<string, string> = {};
  ast.notes.forEach((note, index) => {
    if (!zoneIds.has(note.at) && !nodeIds.has(note.at)) return;
    const id = `note:${index}`;
    noteAnchors[id] = note.at;
    const anchor = positionOf.get(note.at);
    const data: CompiledNodeData = { title: note.text, text: note.text };
    add(
      compact({
        id,
        type: NODE_TYPE_KEY.note,
        data,
        parent: parentOf.get(note.at),
        // Manual layout needs a position on every node; DG-11 moves the note beside its target.
        position: manual && anchor ? { ...anchor } : undefined,
      }),
      note.path,
    );
  });

  // Flows — id `<from>-><to>` (+ `#n` for repeats): stable while flows are reordered or
  // inserted, and unambiguous (an id never ends in "-" nor starts with ">").
  const seen = new Map<string, number>();
  const edges: FlowSpecEdge[] = [];
  const endpoints = new Set([...zoneIds, ...nodeIds]);
  for (const flow of ast.flows) {
    if (!endpoints.has(flow.from) || !endpoints.has(flow.to)) continue;
    const key = `${flow.from}->${flow.to}`;
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    // A flow's `class:` is passed through only: DG-07's edge data has no tone or badge.
    const data: CompiledFlowData = compact({
      label: flow.label,
      kind: flow.kind,
      style: flow.style,
      animated: flow.animated,
      secure: flow.secure,
      direction: flow.direction,
      step: flow.step,
      protocol: flow.protocol,
      schedule: flow.schedule,
      floating: zoneIds.has(flow.from) || zoneIds.has(flow.to) ? true : undefined,
      classes: flow.class ? [...flow.class] : undefined,
    });
    origin[`edges[${edges.length}]`] = flow.path;
    edges.push({
      id: count === 1 ? key : `${key}#${count}`,
      source: flow.from,
      target: flow.to,
      type: FLOW_TYPE_KEY,
      data,
    });
  }

  const spec: FlowSpec = {
    flow: FLOW_SPEC_VERSION,
    ...(ast.title !== undefined ? { title: ast.title } : {}),
    layout: { engine: manual ? "none" : "elk", direction: ast.direction },
    nodes,
    edges,
  };
  return {
    spec,
    view: compact({
      collapsed,
      noteAnchors,
      legend: typeof ast.legend === "string" ? ast.legend : [...ast.legend],
      theme: ast.theme,
    }),
    origin,
  };
}
```

**Check:** `typecheck:local` exit 0.

### 7. `src/spec/compile/registry.ts`

The type-only imports of `ZONE_NODE_TYPE`, `FLOW_EDGE_TYPE_KEY`, `ZONE_TYPE_KEY` and `FLOW_TYPE_KEY` are deliberate: `typeof` of a type-only-imported const is allowed and keeps the values out of the bundle.

```ts
/**
 * The arch registry (review §4.2): `{ definition, component }` bound for the canvas. The ONLY
 * file under `src/spec/` that imports components — everything else here stays React-free.
 * Also the compile-time parity check between the dialect vocabulary (DG-09) and the
 * component unions (DG-05/06/07): a drift fails `typecheck:local` on this file.
 */
import type { FlowToneInput } from "@elabs-ai/components-flow";
import type {
  ArchNodeType as DialectNodeType,
  Direction,
  FlowDirection as DialectFlowDirection,
  FlowKind as DialectFlowKind,
  FlowSecure as DialectFlowSecure,
  FlowStyle,
  NodeStyle,
  Tone,
  ZoneKind as DialectZoneKind,
  ZoneOwner as DialectZoneOwner,
} from "../dialect";
import type { FlowSpecDefinitions } from "../flow-spec/types";
import type { ReactFlowGraph } from "../flow-spec/to-react-flow";
import type {
  ArchMarkedKind,
  ArchNodeData,
  ArchNodeKind,
  ArchNodeType as ComponentNodeType,
  ArchNodeVariant,
} from "../../nodes/arch-node-data";
import type { ZoneData, ZoneKind, ZoneOwner, ZONE_NODE_TYPE } from "../../nodes/zone-data";
import type {
  DataFlowEdgeData,
  FlowDirection,
  FlowKind,
  FlowLineStyle,
  FlowSecure,
  FLOW_EDGE_TYPE_KEY,
} from "../../edges/data-flow-edge-data";
import { archNodeTypes } from "../../nodes/node-types";
import { archNodeAriaLabel } from "../../nodes/service-node";
import { archEdgeTypes } from "../../edges/edge-types";
import { edgeAriaLabel, edgeMarkers } from "../../edges/edge-style";
import {
  ARCH_DEFINITIONS,
  NODE_TYPE_KEY,
  type FLOW_TYPE_KEY,
  type ZONE_TYPE_KEY,
} from "./arch-definitions";
import type { LegendMode } from "../../chrome/build-legend";
import type {
  ArchCompileView,
  CompiledFlowData,
  CompiledNodeData,
  CompiledZoneData,
} from "./compile-arch";

// ── Parity (plan §11 / DG-09 addition 18) ─────────────────────────────────────────────
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

export type VocabularyParity = [
  Assert<Equals<DialectZoneKind, ZoneKind>>,
  Assert<Equals<DialectZoneOwner, ZoneOwner>>,
  Assert<Equals<DialectFlowKind, FlowKind>>,
  Assert<Equals<FlowStyle, FlowLineStyle>>,
  Assert<Equals<DialectFlowSecure, FlowSecure>>,
  Assert<Equals<DialectFlowDirection, FlowDirection>>,
  Assert<Equals<DialectNodeType, ArchNodeKind>>,
  Assert<Equals<NodeStyle, ArchNodeVariant>>,
  Assert<Equals<Direction, NonNullable<ZoneData["direction"]>>>,
  Assert<Tone extends FlowToneInput ? true : false>,
  Assert<Equals<(typeof NODE_TYPE_KEY)[keyof typeof NODE_TYPE_KEY], ComponentNodeType>>,
  Assert<Equals<typeof ZONE_TYPE_KEY, typeof ZONE_NODE_TYPE>>,
  Assert<Equals<typeof FLOW_TYPE_KEY, typeof FLOW_EDGE_TYPE_KEY>>,
  Assert<CompiledNodeData extends ArchNodeData ? true : false>,
  Assert<CompiledZoneData extends ZoneData ? true : false>,
  Assert<CompiledFlowData extends DataFlowEdgeData ? true : false>,
  Assert<Equals<ArchCompileView["legend"], LegendMode>>,
];

/** `arch/<kind>` → the kind, for every type that draws a mark (all but `arch/note`). */
const MARKED_KIND = new Map<string, ArchMarkedKind>(
  (Object.entries(NODE_TYPE_KEY) as [ArchNodeKind, string][])
    .filter((entry): entry is [ArchMarkedKind, string] => entry[0] !== "note")
    .map(([kind, type]) => [type, kind]),
);

export interface ArchRegistry {
  nodeTypes: typeof archNodeTypes;
  edgeTypes: typeof archEdgeTypes;
  /** The pure half, for `validateFlowSpec` / `toReactFlow`. */
  definitions: FlowSpecDefinitions;
  /**
   * Arch-only finishing that needs component-side helpers: a node's accessible name
   * ("<title>, <kind>", `archNodeAriaLabel` — wave-1 review m1: CanvasShell names a node
   * from `data.title` alone), DG-07's markers (`edgeMarkers`, never the edge object's
   * `animated`) and an edge's accessible name (`edgeAriaLabel`, from the end nodes'
   * titles). Those helpers live in React modules, so they cannot run inside the core.
   */
  decorate(graph: ReactFlowGraph): ReactFlowGraph;
}

export function createArchRegistry(): ArchRegistry {
  return {
    nodeTypes: archNodeTypes,
    edgeTypes: archEdgeTypes,
    definitions: ARCH_DEFINITIONS,
    decorate({ nodes, edges }) {
      const title = new Map(
        nodes.map((n) => [n.id, typeof n.data.title === "string" ? n.data.title : n.id]),
      );
      return {
        nodes: nodes.map((node) => {
          const kind = node.type ? MARKED_KIND.get(node.type) : undefined;
          return kind
            ? { ...node, ariaLabel: archNodeAriaLabel(kind, title.get(node.id) ?? node.id) }
            : node;
        }),
        edges: edges.map((edge) => {
          const data = (edge.data ?? {}) as DataFlowEdgeData;
          return {
            ...edge,
            ...edgeMarkers(data.kind, data.direction),
            ariaLabel: edgeAriaLabel(
              title.get(edge.source) ?? edge.source,
              title.get(edge.target) ?? edge.target,
              data,
            ),
          };
        }),
      };
    },
  };
}
```

**Check:** `typecheck:local` exit 0. Purity — from `apps/diagram`:

```sh
grep -rhoE 'from "[^"]+"' src/spec --exclude=registry.ts | sort -u
```

prints exactly these 16 lines (DG-09's 11 plus this item's; `@xyflow/react` is type-only):

```text
from "../dialect"
from "../flow-spec/types"
from "./arch-definitions"
from "./definitions"
from "./from-react-flow"
from "./ids"
from "./issues"
from "./normalize"
from "./parse"
from "./source-map"
from "./to-react-flow"
from "./types"
from "./validate"
from "@elabs-ai/components-ui/definition"
from "@xyflow/react"
from "yaml"
```

### 8. `src/icons/icon-names.ts` and `src/state/compile-text.ts`

```ts
import { LUCIDE_ICONS } from "./lucide-map";
import { ICON_INDEX } from "./register-packs";

/**
 * Every icon name the YAML may use: DG-04's vendored index plus the reserved `lucide/*`
 * names — the set `checkArchYaml` checks `icon:` against (built the way DG-09's
 * `#spec-check` view builds it, orchestrator addition 16).
 */
export const ICON_NAMES: ReadonlySet<string> = new Set([
  ...Object.keys(ICON_INDEX),
  ...Object.keys(LUCIDE_ICONS).map((name) => `lucide/${name}`),
]);
```

```ts
/**
 * text → dialect check (DG-09) → `compileArch` → `validateFlowSpec` → `toReactFlow` →
 * registry `decorate`. Synchronous and side-effect free; layout is DG-11, debounce and
 * patching are DG-12. Not under `src/spec/`: it binds the registry (components) and the icon
 * index (JSON).
 */
import {
  checkArchYaml,
  parseArchYaml,
  type ArchDiagram,
  type ArchIssueSeverity,
  type SourceRange,
} from "../spec/dialect";
import { locate } from "../spec/dialect/source-map";
import { compileArch, type ArchCompileView } from "../spec/compile/compile-arch";
import { createArchRegistry } from "../spec/compile/registry";
import {
  toReactFlow,
  validateFlowSpec,
  type FlowSpec,
  type ReactFlowGraph,
} from "../spec/flow-spec";
import { ICON_NAMES } from "../icons/icon-names";

/** Module level: `nodeTypes`/`edgeTypes` must keep one identity (React Flow warns otherwise). */
export const archRegistry = createArchRegistry();

export type IssueStage = "dialect" | "flow-spec";

/** One issue list for every stage (DG-09's `ArchIssue` shape + `stage`). */
export interface DiagramIssue {
  stage: IssueStage;
  path: string;
  code: string;
  message: string;
  severity: ArchIssueSeverity;
  range?: SourceRange;
}

export interface CompiledDiagram {
  /** null when the text is not a diagram at all (YAML error, wrong root, wrong version). */
  ast: ArchDiagram | null;
  spec: FlowSpec | null;
  /** Decorated React Flow graph, NOT laid out (every position `{0,0}` unless manual). */
  graph: ReactFlowGraph | null;
  view: ArchCompileView | null;
  /** FlowSpec path (`nodes[3]`) → dialect path (`zones[0].children[1]`); DG-12 maps selection with it. */
  origin: Readonly<Record<string, string>>;
  issues: DiagramIssue[];
  /** No issue of severity "error" in any stage. */
  ok: boolean;
}

export function compileText(text: string): CompiledDiagram {
  const checked = checkArchYaml(text, ICON_NAMES);
  const issues: DiagramIssue[] = checked.issues.map((i) => ({ ...i, stage: "dialect" }));
  if (!checked.ast) {
    return { ast: null, spec: null, graph: null, view: null, origin: {}, issues, ok: false };
  }
  const { spec, view, origin } = compileArch(checked.ast);
  const specIssues = validateFlowSpec(spec, archRegistry.definitions);
  if (specIssues.length > 0) {
    // DG-09's `checkArchYaml` does not return its source map; parse once more to put a
    // flow-spec issue on the line of the dialect entry it came from.
    const { sourceMap } = parseArchYaml(text);
    for (const i of specIssues) {
      const prefix = /^(nodes|edges)\[\d+\]/.exec(i.path)?.[0];
      const from = prefix !== undefined ? origin[prefix] : undefined;
      issues.push({
        ...i,
        stage: "flow-spec",
        ...(from !== undefined ? { range: locate(sourceMap, from, "value") } : {}),
      });
    }
    issues.sort(
      (a, b) =>
        (a.range?.offset[0] ?? Number.MAX_SAFE_INTEGER) -
        (b.range?.offset[0] ?? Number.MAX_SAFE_INTEGER),
    );
  }
  const graph = archRegistry.decorate(toReactFlow(spec, archRegistry.definitions));
  return {
    ast: checked.ast,
    spec,
    graph,
    view,
    origin,
    issues,
    ok: !issues.some((i) => i.severity === "error"),
  };
}
```

**Check:** `typecheck:local` exit 0.

### 9. `src/examples/lakehouse-aws.yaml`

The first draft of DG-13's lakehouse example (plan D13), written now so the editor can show what the canvas draws (wave-0 addition to DG-12). Every icon name is in the merged index (step 13 proves it). DG-13 may tune it.

```yaml
# yaml-language-server: $schema=../../schema/arch-diagram.v0.schema.json
diagram: "0"
title: Lakehouse on AWS with Databricks and Snowflake
direction: LR
nodeStyle: icon
legend: auto

zones:
  - id: aws
    kind: cloud-account
    owner: customer
    provider: aws
    title: AWS account
    children:
      - id: vpc
        kind: vnet
        title: VPC 10.0.0.0/16
        children:
          - id: private
            kind: subnet
            title: Private subnet
            children:
              - id: postgres-rds
                type: datastore
                icon: aws/rds
                title: Postgres (RDS)
                subtitle: OLTP source
              - id: msk
                type: queue
                icon: aws/managed-streaming-for-apache-kafka
                title: Amazon MSK
                subtitle: Kafka
              - id: s3-landing
                type: datastore
                icon: aws/simple-storage-service
                title: S3 — landing
                subtitle: Object storage
              - id: glue
                icon: aws/glue
                title: AWS Glue
                subtitle: ETL
              - id: s3-curated
                type: datastore
                icon: aws/simple-storage-service
                title: S3 — curated
                subtitle: Object storage
          - id: nat
            icon: aws/virtual-private-cloud
            title: NAT gateway
            subtitle: Egress
      - id: iam
        icon: aws/identity-and-access-management
        title: IAM
        subtitle: Identity
  - id: databricks
    kind: cloud-account
    owner: saas
    provider: databricks
    title: Databricks (SaaS)
    children:
      - id: dbx-jobs
        icon: databricks/databricks
        title: Databricks jobs
        subtitle: ETL
      - id: dbx-workspace
        icon: databricks/workspace
        title: Databricks workspace
  - id: snowflake
    kind: cloud-account
    owner: saas
    provider: snowflake
    title: Snowflake (SaaS)
    children:
      - id: snow-db
        type: datastore
        icon: snowflake/snowflake
        title: Snowflake DB
        subtitle: Storage
      - id: snow-wh
        icon: snowflake/warehouse
        title: Snowflake warehouse
        subtitle: Compute

nodes:
  - id: okta
    type: external
    icon: lucide/key
    title: Okta
    subtitle: SSO
  - id: analytics-cloud
    icon: org/cloud
    title: Analytics Cloud
    subtitle: SaaS
  - id: salesforce
    type: external
    icon: salesforce/salesforce
    title: Salesforce
    subtitle: SaaS
    tone: info

flows:
  - salesforce -> s3-landing: Data export
  - postgres-rds -> msk: CDC
  - msk -> s3-landing: Stream
  - s3-landing -> glue: Catalog
  - glue -> s3-curated: ETL
  - s3-curated -> dbx-jobs: Load
  - dbx-jobs -> dbx-workspace: Run
  - dbx-workspace -> snow-db: Write
  - snow-db -> snow-wh: Query
  - snow-wh -> analytics-cloud: Direct Query
  - okta -> analytics-cloud: { label: SSO, kind: access, secure: sso }
  - iam -> glue: { label: IAM role, kind: access }
  - nat -> dbx-workspace: { label: Egress, kind: network }
  - vpc -> snowflake: { label: PrivateLink, kind: network, secure: private-link }
```

**Check:** `pnpm exec prettier --check apps/diagram/src/examples` (repo root) clean. Prettier formats YAML: if it reports the file, run `--write` on it and re-check.

### 10. `src/dev/spec-check-view.tsx` — the Compiled column

Edit DG-09's view; the diff is against the view **as DG-09's item file prints it**. Two differences are possible in the landed file, and both are handled the same way:

- DG-09 addition 16 moved the view to `import { ICON_INDEX } from "../icons/register-packs"`. Whichever form landed (`iconIndex` from the public JSON, or `ICON_INDEX`), delete that import, the `LUCIDE_ICONS` import and the local `ICON_NAMES` constant, and add the `icon-names` import below. The view then imports no icon module besides `../icons/icon-names`.
- Everything else is additive and marked `// DG-10`.

```diff
--- a/apps/diagram/src/dev/spec-check-view.tsx
+++ b/apps/diagram/src/dev/spec-check-view.tsx
@@ -11,9 +11,10 @@
   TableRow,
   Text,
 } from "@elabs-ai/components-ui";
-import iconIndex from "../../public/icons/index.json";
-import { LUCIDE_ICONS } from "../icons/lucide-map";
+import { ICON_NAMES } from "../icons/icon-names"; // DG-10
 import { checkArchYaml, type ArchCheckResult, type ArchIssue } from "../spec/dialect";
+import { fromReactFlow, toReactFlow } from "../spec/flow-spec"; // DG-10
+import { archRegistry, compileText, type CompiledDiagram } from "../state/compile-text"; // DG-10
 
 /** Every fixture as raw text, keyed by its path ("../spec/dialect/__fixtures__/valid-min.yaml"). */
 const FIXTURES = import.meta.glob<string>(
@@ -26,12 +27,6 @@
   },
 );
 
-/** DG-04's vendor index + the reserved lucide/ names. */
-const ICON_NAMES: ReadonlySet<string> = new Set([
-  ...Object.keys(iconIndex),
-  ...Object.keys(LUCIDE_ICONS).map((name) => `lucide/${name}`),
-]);
-
 /** Fixture pairs whose ASTs must be identical once `path` and `form` are dropped. */
 const SAME_AST = [
   ["valid-sugar-shorthand.yaml", "valid-sugar-object.yaml"],
@@ -52,8 +47,28 @@
   actual: string[];
   pass: boolean;
   result: ArchCheckResult;
+  compiled: CompiledDiagram;
+  /** null = nothing to round-trip (no graph). */
+  roundTrip: boolean | null;
 }
 
+/**
+ * DG-10: `toReactFlow(fromReactFlow(toReactFlow(spec)))` must give the same ids, types,
+ * parents, handles and data as `toReactFlow(spec)` — compared as JSON of those fields.
+ */
+function roundTrips(compiled: CompiledDiagram): boolean | null {
+  if (!compiled.spec) return null;
+  const defs = archRegistry.definitions;
+  const canon = ({ nodes, edges }: ReturnType<typeof toReactFlow>) =>
+    JSON.stringify([
+      nodes.map((n) => [n.id, n.type, n.parentId, n.data]),
+      edges.map((e) => [e.id, e.type, e.source, e.target, e.sourceHandle, e.targetHandle, e.data]),
+    ]);
+  const once = toReactFlow(compiled.spec, defs);
+  const twice = toReactFlow(fromReactFlow(once.nodes, once.edges, compiled.spec), defs);
+  return canon(once) === canon(twice);
+}
+
 const label = (i: ArchIssue) =>
   `${i.code} @ ${i.range?.start.line ?? 0}:${i.range?.start.col ?? 0}`;
 
@@ -66,8 +81,13 @@
         .filter((e) => e !== "none");
       const result = checkArchYaml(text, ICON_NAMES);
       const actual = result.issues.map(label);
-      const pass = JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort());
-      return { name, expected, actual, pass, result };
+      const compiled = compileText(text); // DG-10
+      const roundTrip = roundTrips(compiled); // DG-10
+      const pass =
+        JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort()) &&
+        !compiled.issues.some((i) => i.stage === "flow-spec") && // DG-10
+        roundTrip !== false; // DG-10
+      return { name, expected, actual, pass, result, compiled, roundTrip };
     })
     .sort((a, b) => a.name.localeCompare(b.name));
 }
@@ -113,6 +133,7 @@
             <TableHead>Result</TableHead>
             <TableHead>Expected</TableHead>
             <TableHead>Issues found</TableHead>
+            <TableHead>{COMPILED_LABELS.column}</TableHead>
           </TableRow>
         </TableHeader>
         <TableBody>
@@ -153,6 +174,9 @@
                   ))}
                 </ul>
               </TableCell>
+              <TableCell>
+                <CompiledCell compiled={row.compiled} roundTrip={row.roundTrip} />
+              </TableCell>
             </TableRow>
           ))}
         </TableBody>
@@ -186,3 +210,48 @@
     </main>
   );
 }
+
+/** DG-10's strings, in one place (`conventions/i18n-strings`). */
+const COMPILED_LABELS = {
+  column: "Compiled",
+  notCompiled: "not compiled",
+  nodes: "nodes",
+  edges: "edges",
+  roundTrip: "Round trip",
+  roundTripDiffers: "Round trip differs",
+  stage: "flow-spec",
+} as const;
+
+/** DG-10: node/edge counts, flow-spec issues and the round-trip result for one fixture. */
+function CompiledCell({
+  compiled,
+  roundTrip,
+}: {
+  compiled: CompiledDiagram;
+  roundTrip: boolean | null;
+}) {
+  if (!compiled.graph) {
+    return (
+      <Text as="span" variant="caption" tone="muted">
+        {COMPILED_LABELS.notCompiled}
+      </Text>
+    );
+  }
+  const specIssues = compiled.issues.filter((i) => i.stage === "flow-spec");
+  return (
+    <div className="flex flex-col gap-1" data-compiled-nodes={compiled.graph.nodes.length}>
+      <Text as="span" variant="code" className="tabular-nums">
+        {compiled.graph.nodes.length} {COMPILED_LABELS.nodes} · {compiled.graph.edges.length}{" "}
+        {COMPILED_LABELS.edges}
+      </Text>
+      <StatusBadge status={roundTrip ? "complete" : "failed"}>
+        {roundTrip ? COMPILED_LABELS.roundTrip : COMPILED_LABELS.roundTripDiffers}
+      </StatusBadge>
+      {specIssues.map((i) => (
+        <Text key={`${i.code}-${i.path}`} as="span" variant="caption" tone="muted">
+          {COMPILED_LABELS.stage} {i.code} {i.path}: {i.message}
+        </Text>
+      ))}
+    </div>
+  );
+}
```

**Check:** `typecheck:local` exit 0; `lint:local` 0 errors and no warning other than `conventions/i18n-strings` (the new strings sit in `COMPILED_LABELS`, so the view's warning count does not grow).

### 11. `src/panes/canvas-pane.tsx` — rewritten

Replace the whole file. Gone: the hard-coded fixture import, `runElk`, the `fitViewKey` fit, `readDirectionOnce`, `withEdgeNames`, the built-in node/edge maps, the loading overlay. DG-11 brings layout, fit and the loading/error states back on top of this file.

```tsx
import { useEffect } from "react";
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
import { StatePanel } from "@elabs-ai/components-ui";
import { archRegistry, type CompiledDiagram } from "../state/compile-text";

/** The pane's strings, in one place (`conventions/i18n-strings`). */
const CANVAS_LABELS = {
  notADiagram: "Nothing to draw yet",
  notADiagramHint: "The text is not a diagram. Fix the first error in the editor.",
} as const;

export interface CanvasPaneProps {
  compiled: CompiledDiagram;
}

/**
 * The right-hand canvas. DG-10: renders the compiled graph with the arch registry's node
 * and edge types. NOT laid out yet — every node sits at `{0,0}` unless `layout: manual`
 * (DG-11 adds layout, DG-12 adds patching).
 */
export function CanvasPane({ compiled }: CanvasPaneProps) {
  if (!compiled.graph) {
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
      <DiagramCanvas nodes={compiled.graph.nodes} edges={compiled.graph.edges} />
    </ReactFlowProvider>
  );
}

function DiagramCanvas(props: { nodes: Node[]; edges: Edge[] }) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(props.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(props.edges);
  // DG-10 only: replace the whole graph on every compile. DG-12 swaps this for patching.
  useEffect(() => {
    setNodes(props.nodes);
    setEdges(props.edges);
  }, [props.nodes, props.edges, setNodes, setEdges]);

  return (
    <CanvasShell
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodeTypes={archRegistry.nodeTypes}
      edgeTypes={archRegistry.edgeTypes}
      // No canvas delete: the YAML is the source of truth (plan D2), no undo yet (DG-16).
      deleteKeyCode={null}
      proOptions={{ hideAttribution: true }}
    >
      {/* Hidden below `md`: at phone width it covers the zoom controls (wave-0 review m11). */}
      <FlowMiniMap position="bottom-left" pannable zoomable className="max-md:hidden" />
      <ZoomControls />
    </CanvasShell>
  );
}
```

**Check:** `typecheck:local` exit 0.

### 12. `src/app.tsx` — three edits, each marked `// DG-10`

Against `app.tsx` as DG-09 leaves it (DG-09's `SpecCheckView` import and `#spec-check` branch in place). Keep every other line.

```diff
--- a/apps/diagram/src/app.tsx
+++ b/apps/diagram/src/app.tsx
@@ -1,9 +1,11 @@
-import { useState } from "react";
+import { useMemo, useState } from "react";
 import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@elabs-ai/components-ui";
 import { DiagramShell } from "./shell/diagram-shell";
 import { EditorPane } from "./panes/editor-pane";
 import { CanvasPane } from "./panes/canvas-pane";
 import { useHash } from "./routes/use-hash";
+import { compileText } from "./state/compile-text"; // DG-10
+import lakehouseYaml from "./examples/lakehouse-aws.yaml?raw"; // DG-10
 // Dev routes — one gallery per work package, each in its own file so parallel items
 // merge without touching each other's code.
 import { IconSheet, iconSheetVendor } from "./icons/icon-sheet"; // DG-04
@@ -13,27 +15,15 @@
 import { LegendGalleryView } from "./galleries/legend-gallery-view"; // DG-08
 import { SpecCheckView } from "./dev/spec-check-view"; // DG-09
 
-const SAMPLE_YAML = `diagram: "0"
-title: Sample architecture
-direction: LR
-zones:
-  - id: app
-    title: Customer app
-    children:
-      - id: web
-        title: Web
-      - id: api
-        title: API
-`;
-
 /**
  * The dashboard app shell (DG-02) — sidebar + top bar around the editor/canvas
  * split. `text` is a plain `useState` for now; DG-12 replaces it with the
  * shared parse/validate/compile pipeline's store.
  */
 export function App() {
-  const [text, setText] = useState(SAMPLE_YAML);
+  const [text, setText] = useState(lakehouseYaml); // DG-10: the editor shows what the canvas draws
   const hash = useHash();
+  const compiled = useMemo(() => compileText(text), [text]); // DG-10
 
   // DG-04: "#icons" or "#icons/<vendor>" (sidebar "Icon packs" menu) → the icon sheet.
   // The hash is the pack filter's single source of truth; the sheet's filter buttons write
@@ -78,7 +68,7 @@
         </ResizablePanel>
         <ResizableHandle withHandle aria-label="Resize editor and canvas" />
         <ResizablePanel minSize={25}>
-          <CanvasPane />
+          <CanvasPane compiled={compiled} />
         </ResizablePanel>
       </ResizablePanelGroup>
     </DiagramShell>
```

`src/fixtures/lakehouse-hardcoded.ts` and `src/layout/run-elk.ts` are no longer imported by the main route; leave both files (DG-11 rewrites `run-elk.ts`; the fixture is DG-03's evidence — question 54).

**Check:** `typecheck:local` exit 0; `lint:local` 0 errors.

### 13. Compile every fixture and example

From `apps/diagram` (needs DG-09's fixtures, DG-04's `public/icons/index.json` and `src/icons/lucide-map.ts`; `runnerImport` as in DG-09 step 9):

```sh
node --input-type=module -e '
import fs from "node:fs";
import { runnerImport } from "vite";
const load = async (id) => (await runnerImport(id, { configFile: false, logLevel: "error" })).module;
const { checkArchYaml } = await load("./src/spec/dialect/index.ts");
const { compileArch } = await load("./src/spec/compile/compile-arch.ts");
const { ARCH_DEFINITIONS } = await load("./src/spec/compile/arch-definitions.ts");
const { validateFlowSpec, toReactFlow, fromReactFlow } = await load("./src/spec/flow-spec/index.ts");
const { LUCIDE_ICONS } = await load("./src/icons/lucide-map.ts");
const icons = new Set([
  ...Object.keys(JSON.parse(fs.readFileSync("public/icons/index.json", "utf8"))),
  ...Object.keys(LUCIDE_ICONS).map((n) => `lucide/${n}`),
]);
const canon = ({ nodes, edges }) => JSON.stringify([
  nodes.map((n) => [n.id, n.type, n.parentId, n.data]),
  edges.map((e) => [e.id, e.type, e.source, e.target, e.sourceHandle, e.targetHandle, e.data]),
]);
const dirs = ["src/spec/dialect/__fixtures__", "src/examples"];
let failing = 0;
for (const dir of dirs) {
  for (const name of fs.readdirSync(dir).filter((f) => /\.yaml(\.txt)?$/.test(f)).sort()) {
    const { ast } = checkArchYaml(fs.readFileSync(`${dir}/${name}`, "utf8"), icons);
    if (!ast) { console.log("SKIP", name, "(not a diagram)"); continue; }
    const { spec } = compileArch(ast);
    const issues = validateFlowSpec(spec, ARCH_DEFINITIONS);
    const once = toReactFlow(spec, ARCH_DEFINITIONS);
    const twice = toReactFlow(fromReactFlow(once.nodes, once.edges, spec), ARCH_DEFINITIONS);
    const ok = issues.length === 0 && canon(once) === canon(twice);
    if (!ok) failing += 1;
    const why = issues.map((i) => `${i.code}@${i.path}`);
    if (canon(once) !== canon(twice)) why.push("round-trip differs");
    console.log(ok ? "PASS" : "FAIL", name, `${once.nodes.length} nodes, ${once.edges.length} edges`, ...why);
  }
}
console.log(`${failing} failing`);
process.exit(failing === 0 ? 0 : 1);
'
```

**Check:** exit 0 and this output (on b6b6857a + DG-09's item fixtures; the four SKIPs are the fixtures that are not a diagram):

```text
PASS issue-ambiguous-entry.yaml 1 nodes, 0 edges
PASS issue-bad-flow.yaml 2 nodes, 0 edges
PASS issue-bad-id.yaml 1 nodes, 0 edges
PASS issue-duplicate-id.yaml 1 nodes, 0 edges
PASS issue-duplicate-step.yaml 2 nodes, 2 edges
PASS issue-external-in-zone.yaml 2 nodes, 0 edges
PASS issue-missing-prop.yaml 0 nodes, 0 edges
SKIP issue-not-a-diagram.yaml (not a diagram)
PASS issue-not-in-enum.yaml 0 nodes, 0 edges
PASS issue-out-of-range.yaml 2 nodes, 1 edges
PASS issue-parent-conflict.yaml 3 nodes, 0 edges
PASS issue-parent-cycle.yaml 2 nodes, 0 edges
PASS issue-parent-not-zone.yaml 2 nodes, 0 edges
PASS issue-position-without-manual.yaml 1 nodes, 0 edges
PASS issue-unknown-class.yaml 1 nodes, 0 edges
PASS issue-unknown-endpoint.yaml 1 nodes, 0 edges
PASS issue-unknown-icon.yaml 1 nodes, 0 edges
PASS issue-unknown-note-target.yaml 1 nodes, 0 edges
PASS issue-unknown-parent.yaml 1 nodes, 0 edges
PASS issue-unknown-prop.yaml 0 nodes, 0 edges
PASS issue-unknown-provider.yaml 1 nodes, 0 edges
SKIP issue-unsupported-version.yaml (not a diagram)
PASS issue-wrong-type.yaml 1 nodes, 0 edges
SKIP issue-yaml-duplicate-key.yaml.txt (not a diagram)
SKIP issue-yaml-syntax.yaml.txt (not a diagram)
PASS issue-yaml-warning.yaml 0 nodes, 0 edges
PASS issue-zone-endpoint.yaml 3 nodes, 1 edges
PASS valid-full.yaml 13 nodes, 7 edges
PASS valid-manual.yaml 2 nodes, 0 edges
PASS valid-min.yaml 1 nodes, 0 edges
PASS valid-nesting-children.yaml 3 nodes, 0 edges
PASS valid-nesting-parent.yaml 3 nodes, 0 edges
PASS valid-sugar-object.yaml 2 nodes, 2 edges
PASS valid-sugar-shorthand.yaml 2 nodes, 2 edges
PASS lakehouse-aws.yaml 19 nodes, 14 edges
0 failing
```

Then prove the flow-spec stage reaches the same list — a flow into a note, which the dialect accepts and the flow-spec stage rejects:

```sh
node --input-type=module -e '
import { runnerImport } from "vite";
const load = async (id) => (await runnerImport(id, { configFile: false, logLevel: "error" })).module;
const { checkArchYaml } = await load("./src/spec/dialect/index.ts");
const { compileArch } = await load("./src/spec/compile/compile-arch.ts");
const { ARCH_DEFINITIONS } = await load("./src/spec/compile/arch-definitions.ts");
const { validateFlowSpec } = await load("./src/spec/flow-spec/index.ts");
const text = [
  "diagram: \"0\"",
  "nodes:",
  "  - id: api",
  "  - { id: memo, type: note, text: Remember }",
  "flows:",
  "  - api -> memo",
].join("\n");
const { ast, issues } = checkArchYaml(text, new Set());
const { spec, origin } = compileArch(ast);
console.log("dialect", issues.map((i) => i.code));
console.log("flow-spec", validateFlowSpec(spec, ARCH_DEFINITIONS).map((i) => `${i.code} ${i.path} <- ${origin[i.path.match(/^(nodes|edges)\[\d+\]/)[0]]}`));
'
```

**Check:** prints `dialect []` and `flow-spec [ 'no-port edges[0].target <- flows[0]' ]`.

Browser (`pnpm --filter @elabs-ai/diagram dev`, http://localhost:5180; check `document.visibilityState === "visible"` first — a hidden tab never measures nodes, verified-apis.md → Browser checks):

- `/#spec-check`: the Compiled column shows node/edge counts and **Round trip** on 30 rows, **not compiled** on the 4 non-diagram fixtures, no **Round trip differs**, no `flow-spec` line. The headline reads **36 of 36**, or **35 of 36** where the one failing row is `valid-full.yaml` failing on its **Expected** column only (DG-09's stale `unknown-icon @ 24:19` expectation — question 55); its Compiled cell reads `13 nodes · 7 edges` + Round trip. Screenshots in `light` and `dark`.
- `/`: the editor shows the lakehouse YAML; the canvas mounts 19 nodes (`document.querySelectorAll(".react-flow__node").length`), all stacked at the origin (expected until DG-11); the console shows no error.

### 14. Gates

From the repo root:

```sh
pnpm --filter @elabs-ai/diagram typecheck:local
pnpm --filter @elabs-ai/diagram lint:local
pnpm brand-ui audit --strict apps/diagram/src
pnpm exec prettier --check apps/diagram/src
pnpm check
git status --short
```

**Check:** exit 0 each; lint warnings only `conventions/i18n-strings` (measured: 23 = 14 at ee5c91dc + 11 in DG-09's view − the 2 in the old `canvas-pane.tsx`); audit 0 findings; Prettier clean; `git status` lists only paths from `touches`.

## Acceptance

- Step 13 output quoted: 30 fixture PASS, 4 SKIP, `valid-full.yaml 13 nodes, 7 edges` (the plan §4 sample), `lakehouse-aws.yaml 19 nodes, 14 edges` (the DG-03 fixture as YAML), `0 failing` — every fixture compiles, validates with no flow-spec issue, and `toReactFlow → fromReactFlow → toReactFlow` keeps ids, types, parents, handles and data (the original item's idempotence criterion, checked on the React Flow graph).
- Step 7 purity output quoted; `registry.ts` compiles, so the vocabulary parity holds.
- Issues from both stages share one list, each tagged with its stage (`CompiledDiagram.issues`, `stage: "dialect" | "flow-spec"`); the step 13 note check proves the flow-spec stage catches what the dialect lets through.
- `#spec-check` screenshots (light, dark) with the Compiled column.
- The editor shows the lakehouse YAML and the canvas draws its 19 compiled nodes with the DG-05/06/07 components (unlaid-out is fine here).

## Test / gate

Step 13 (Node + browser) and step 14. No vitest (the app is off-CI; the route and the command are the test).

## Stop conditions

- A DG-09 name or line in **Finding** differs from the merged `src/spec/dialect/` → open the file, adapt the import, quote the new line in the report. Never change DG-09's files.
- A DG-05/06/07 name differs (e.g. a wave-1 fix renamed it) → re-verify in the file named in **Finding**, adapt, quote the line. `registry.ts` failing typecheck on a `VocabularyParity` line means the vocabularies drifted: stop and report which pair.
- `canvas-pane.tsx` or `app.tsx` differs from the base this item assumes (another item landed first) → keep that change and apply only this item's edits; if they conflict, stop and report.
- Step 13 shows a `FAIL`, or a count differs from the quoted output → stop and report the line; never edit DG-09's fixtures.
- The browser tab reports `document.visibilityState === "hidden"` → open a new visible tab; do not read results from a hidden one.
- A needed change outside `touches` → stop and report.
- `pnpm check` fails on a DG-10 file → quote the rule and stop; no exemption.

## Notes for later items

- **DG-11:** `compileText(text).graph` is the unlaid-out, decorated graph; `spec.layout` (`engine`, `direction`), `view.collapsed` and `view.noteAnchors` drive layout. Re-use `pickPort` for zones with their own `direction:` (the handles `toReactFlow` picks follow the diagram's direction only).
- **DG-12:** `origin` maps `nodes[i]`/`edges[i]` to the dialect path, for selection sync and issue ranges; `DiagramIssue.range` is 1-based and matches Monaco's marker fields.
- **DG-14/15:** `fromReactFlow(nodes, edges, base)` drops collapse state and proxy edges; positions come back only under manual layout.

## Orchestrator additions (folded in)

- Scope `apps/diagram/**` only; library gaps go to a findings file plus a `// P4: library gap — …` comment (none new in this item beyond the ones quoted in code).
- `src/spec/**` stays React-free; `registry.ts` is the only spec file importing components; this item asserts the vocabulary parity (DG-09 addition 18).
- DG-10 decides handles (`pickPort`), zone floating (`data.floating`) and owner inheritance (plan §11) — all in **Design**.
- Data flow: text → `checkArchYaml` → `compileArch` → `validateFlowSpec` → `toReactFlow` → (DG-11 layout) → canvas. No zustand.
- Shared files: `canvas-pane.tsx` is replaced whole (step 11); `app.tsx` gets exactly the three `// DG-10` edits of step 12.
- Opus. Hardened; the original "Hardening pending" note is resolved by this file.

## Orchestrator rulings (2026-09-26, after hardening)

- Every open question in the hardening report is ruled **as recommended**, except question 6: DG-09 is not changed; keep `compileText`'s second parse (it runs only when flow-spec issues exist).
- DG-09 now adds one fixture (`issue-missing-owner.yaml`) and `valid-full.yaml` expects `none` (DG-09 additions 20–21). The fixture counts in step 13's quoted output shift by that one fixture; every row must still pass. Record the real counts in the report.
- A top-level zone without `owner:` still compiles with `DEFAULT_ZONE_OWNER = "customer"` (question 1); the warning comes from DG-09.
- Wave-1 carry-forward (explicit handles on every arch edge) is met by `toReactFlow` + `pickPort`; step 13's Node check must assert that every compiled edge has both `sourceHandle` and `targetHandle`.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-10-compiler-to-flowspec.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-10
title: "Compiler: dialect → FlowSpec v1 (minimal in-app core) → React Flow nodes/edges"
status: done
priority: P0
effort: M (2 days)
wave: 2
depends_on: [DG-09, DG-05, DG-06, DG-07]
blocks: [DG-11, DG-12]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/spec/flow-spec/types.ts (new — FlowSpec v1 subset + the definition stand-in)
  - apps/diagram/src/spec/flow-spec/validate.ts (new — `validateFlowSpec`)
  - apps/diagram/src/spec/flow-spec/to-react-flow.ts (new — `toReactFlow`, `pickPort`)
  - apps/diagram/src/spec/flow-spec/from-react-flow.ts (new — `fromReactFlow`, used by DG-14/15)
  - apps/diagram/src/spec/flow-spec/index.ts (new — public surface)
  - apps/diagram/src/spec/compile/arch-definitions.ts (new — the pure half of the registry)
  - apps/diagram/src/spec/compile/compile-arch.ts (new — `compileArch`)
  - apps/diagram/src/spec/compile/registry.ts (new — components + vocabulary parity; the only `src/spec/` file importing components)
  - apps/diagram/src/state/compile-text.ts (new — text → decorated React Flow graph, one issue list)
  - apps/diagram/src/icons/icon-names.ts (new — the icon-name set, shared by the view and the compiler)
  - apps/diagram/src/examples/lakehouse-aws.yaml (new — first draft of DG-13's example; the editor seed)
  - apps/diagram/src/dev/spec-check-view.tsx (existing, DG-09 — adds the Compiled column)
  - apps/diagram/src/panes/canvas-pane.tsx (existing, DG-03 — rewritten: draws the compile)
  - apps/diagram/src/app.tsx (existing — seed text, compile, pass it to the canvas; three edits marked `// DG-10`)
source: apps/diagram/docs/2026-09-26-plan.md §2 D1, §3, §11; docs/review/2026-09-25-flow-unified-contract-and-yaml-review.md §4.2, §4.4
hardened: 2026-09-26 against diagram/integrate b6b6857a (code typechecked, linted, audited and run on b6b6857a + DG-09's item code; library lines re-read at ee5c91dc, where apps/diagram, packages/flow and the editor's code-editor are unchanged; DG-08 names checked at 74fb0552, re-checked at 13688d8a and b6b6857a)
```
