/**
 * DG-95 E2 — the `erd` layout family for the entity-relationship kind: measured entity cards,
 * relation ends anchored on their column rows, and three arrangements (ELK `layered` with
 * orthogonal routes and schemas as compound nodes, ELK `stress` for large schemas, and a `star`
 * on the concentric algorithm of `@elabs-ai/components-flow`). Contracts: the scene
 * src/spec/flow-spec/erd.ts, the geometry and attachment src/spec/flow-spec/erd-layout.ts.
 * Deterministic and React-free.
 *
 * Modules: `erd-measure.ts` (text, detail rules, anchors, cards), `erd-place.ts` (the model, the
 * arrangements and the assembly), `erd-route.ts` (end stubs, self loops, straight routes,
 * labels), `erd-repair.ts` (re-drawing blocked routes), `erd-check.ts` (`checkErdGeometry`), this file (entry point, attachment and the
 * `LayoutFamily`).
 *
 * Options: `FamilyLayoutOptions` carries `direction` (LR unless given) and, since the switch-on
 * (E5), the optional `erd` bag of `DiagramLayoutOptions`: `detail`, `arrangement` and `center`
 * (defaults: `columns`, `layered`, none).
 *
 * Text: `measure` records every width the layout can ask for, in all three detail modes (the
 * view-mode switch re-lays out without a new measure), through the shared probe in the browser
 * into the `SizeMap` under string keys; `layout` (which gets no probe) reads the very same
 * numbers, and a missing key falls back to the estimate, so Node tests lay out deterministically.
 *
 * Registered for `erd` by the switch-on (E5, src/layout/families/index.ts).
 */
import type { Edge, Node } from "../../compat/flow";
import {
  ERD_DETAILS,
  ERD_ENTITY_TYPE,
  ERD_RELATION_TYPE,
  ERD_SCHEMA_TYPE,
} from "../../spec/flow-spec/erd";
import type { ErdLayout } from "../../spec/flow-spec/erd-layout";
import type { DiagramLayoutResult } from "../layout-from-spec";
import { textWidthKey } from "../text-measure";
import type {
  FamilyLayoutOptions,
  LayoutFamily,
  LayoutProbe,
  LayoutScene,
  SizeMap,
} from "./index";
import {
  estimateErdMeasure,
  probeErdMeasure,
  type ErdScene,
  type ErdTextMeasure,
  type ErdTextRole,
} from "./erd-measure";
import { buildErdModel, layoutErdModel, type ErdLayoutView } from "./erd-place";
import { primeErdFonts } from "./erd-fonts";

export * from "./erd-measure";
export {
  SPREAD_GAP,
  buildErdModel,
  layoutErdModel,
  starCenter,
  type ErdLayoutView,
  type ErdModel,
} from "./erd-place";
export { LABEL_PAD, rectsOverlap, segmentEntersRect } from "./erd-route";
export {
  checkErdGeometry,
  type ErdGeometryIssue,
  type ErdGeometryIssueCode,
} from "./erd-check";

/** The family's result: `DiagramLayoutResult` with its optional `erd` always set. */
export type ErdLayoutResult = DiagramLayoutResult & { erd: ErdLayout };

const strip = <T extends { id: string }>(g: T): Omit<T, "id"> => {
  const { id: _id, ...rest } = g;
  void _id;
  return rest;
};

/**
 * The layout's geometry attached to the scene's nodes and edges (erd-layout.ts, "Attachment"):
 * schema and entity nodes get `position`, `width`, `height` and `data.geometry` (schemas
 * `zIndex: -1`); relation edges get `data.route`. A schema without a frame (`star`) is hidden.
 */
export function attachErdLayout(
  scene: { nodes: readonly Node[]; edges: readonly Edge[] },
  layout: ErdLayout,
): { nodes: Node[]; edges: Edge[] } {
  const schemas = new Map(layout.schemas.map((s) => [s.id, s]));
  const entities = new Map(layout.entities.map((e) => [e.id, e]));
  const relations = new Map(layout.relations.map((r) => [r.id, r]));
  const nodes = scene.nodes.map((node): Node => {
    if (node.type === ERD_SCHEMA_TYPE) {
      const g = schemas.get(node.id);
      if (!g) return { ...node, hidden: true, zIndex: -1 };
      return {
        ...node,
        position: { x: g.rect.x, y: g.rect.y },
        width: g.rect.width,
        height: g.rect.height,
        zIndex: -1,
        data: { ...node.data, geometry: strip(g) },
      };
    }
    if (node.type === ERD_ENTITY_TYPE) {
      const g = entities.get(node.id);
      if (!g) return node;
      return {
        ...node,
        position: { x: g.rect.x, y: g.rect.y },
        width: g.rect.width,
        height: g.rect.height,
        data: { ...node.data, geometry: strip(g) },
      };
    }
    return node;
  });
  const edges = scene.edges.map((edge): Edge => {
    const route =
      edge.type === ERD_RELATION_TYPE ? relations.get(edge.id) : undefined;
    if (!route) return edge;
    return { ...edge, data: { ...(edge.data ?? {}), route: strip(route) } };
  });
  return { nodes, edges };
}

/**
 * The ERD layout of a scene (`FlowSpec` or React Flow nodes and edges) and the attached nodes
 * and edges. Pure and deterministic: the same input gives deep-equal output.
 */
export async function layoutErd(
  nodes: readonly Node[],
  edges: readonly Edge[],
  options: ErdLayoutView = {},
  measure: ErdTextMeasure = estimateErdMeasure,
): Promise<{ erd: ErdLayout; nodes: Node[]; edges: Edge[] }> {
  const scene: ErdScene = { nodes, edges };
  const erd = await layoutErdModel(buildErdModel(scene, options, measure));
  return { erd, ...attachErdLayout({ nodes, edges }, erd) };
}

const widthKey = (role: ErdTextRole, text: string) =>
  textWidthKey("erd-text", role, text);

/** Records every text width any detail mode asks for (see the file header). */
function measureScene(scene: LayoutScene, probe: LayoutProbe): SizeMap {
  const real = probeErdMeasure(probe);
  const sizes = new Map<string, { width: number; height: number }>();
  const record: ErdTextMeasure = (role, text) => {
    const width = real(role, text);
    sizes.set(widthKey(role, text), { width, height: 0 });
    return width;
  };
  for (const detail of ERD_DETAILS) buildErdModel(scene, { detail }, record);
  // Schema titles are fitted to their frames, whose widths only the layout knows: record each
  // whole title and every "…" candidate the fitting search can ask for.
  for (const node of scene.nodes) {
    if (node.type !== ERD_SCHEMA_TYPE) continue;
    const title = String((node.data as { title?: unknown }).title ?? node.id);
    const chars = Array.from(title);
    record("title", title);
    for (let k = 0; k < chars.length; k++)
      record("title", `${chars.slice(0, k).join("").trimEnd()}…`);
  }
  return sizes;
}

/**
 * Every string the layout measures, by role: the same dry run `measureScene` records (all three
 * detail modes, schema titles whole; their "…" candidates hold no other character).
 */
export function measuredTexts(
  scene: LayoutScene,
): Map<ErdTextRole, Set<string>> {
  const texts = new Map<ErdTextRole, Set<string>>();
  const record: ErdTextMeasure = (role, text) => {
    const set = texts.get(role) ?? new Set<string>();
    set.add(text);
    texts.set(role, set);
    return estimateErdMeasure(role, text);
  };
  for (const detail of ERD_DETAILS) buildErdModel(scene, { detail }, record);
  for (const node of scene.nodes) {
    if (node.type !== ERD_SCHEMA_TYPE) continue;
    record(
      "title",
      String((node.data as { title?: unknown }).title ?? node.id),
    );
  }
  return texts;
}

/** The view of the family options: direction, then the `erd` bag. */
export function erdView(options: FamilyLayoutOptions): ErdLayoutView {
  return {
    direction: options.direction === "TB" ? "TB" : "LR",
    ...(options.erd?.detail ? { detail: options.erd.detail } : {}),
    ...(options.erd?.arrangement
      ? { arrangement: options.erd.arrangement }
      : {}),
    ...(options.erd?.center !== undefined
      ? { center: options.erd.center }
      : {}),
  };
}

async function placeLayout(
  scene: LayoutScene,
  sizes: SizeMap,
  options: FamilyLayoutOptions,
): Promise<ErdLayoutResult> {
  const start = Date.now();
  const measure: ErdTextMeasure = (role, text) =>
    sizes.get(widthKey(role, text))?.width ?? estimateErdMeasure(role, text);
  const { erd, nodes, edges } = await layoutErd(
    scene.nodes,
    scene.edges,
    erdView(options),
    measure,
  );
  return { nodes, edges, engine: "elk", ms: Date.now() - start, erd };
}

/** The `erd` family, registered for the `erd` kind (src/layout/families/index.ts). */
export const erdFamily: LayoutFamily = {
  id: "erd",
  // Refine 1–2: the faces its text needs are loaded before it is measured (erd-fonts.ts).
  prepare: (scene) => primeErdFonts(measuredTexts(scene)),
  measure: measureScene,
  layout: (scene, sizes, options) => placeLayout(scene, sizes, options),
  relayout: (scene, sizes, options) =>
    placeLayout(scene, sizes, { ...options, collapse: [] }),
  route: (_scene, geometry) => geometry.edges,
  manual: "none",
  axes: { direction: true },
};
