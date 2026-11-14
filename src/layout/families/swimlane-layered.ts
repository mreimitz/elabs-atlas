/**
 * DG-94 P2 — the `swimlane-layered` layout family for the process kind: ELK layered ranking,
 * in-house lane and phase banding, and an orthogonal re-route over the fixed geometry (RS-08
 * section 4). Contracts: the scene src/spec/flow-spec/process.ts, the geometry and attachment
 * src/spec/flow-spec/process-layout.ts. Deterministic and React-free.
 *
 * - Pass 1 (`rankProcess`): ELK layered on the step graph in the file's direction with
 *   `considerModelOrder`; phases partition the ranking so every step of phase k ranks before
 *   every step of phase k + 1.
 * - Pass 2 (`placeProcess`): each layer is a row along the flow; lanes are bands across it in
 *   lane `order`, each as wide as its widest layer group (plus gutters and its header); phase
 *   bands span their layers. Steps sit inside their cell (lane content ∩ phase content), centred
 *   on their row, aligned with their neighbours by median sweeps within the lane.
 * - Pass 3: routes and branch labels over the fixed geometry. ELK interactive mode cannot keep
 *   fixed positions in elkjs 0.12 (see swimlane-layered-route.ts), so an own orthogonal
 *   visibility-grid router draws every edge; two rounds size the routing channels and gutters
 *   for the parallel tracks they need.
 * - Without lanes: plain layered in `direction` (TB unless written), no lane nodes. With phases
 *   only: phase bands across the whole width.
 *
 * Modules: `swimlane-layered-model.ts` (constants, text, shapes, the P4c clamp),
 * `swimlane-layered-place.ts` (the engine and the attachment), `swimlane-layered-route.ts`
 * (router and nudging), `swimlane-layered-check.ts` (`checkProcessGeometry`), this file (entry
 * point and the `LayoutFamily`).
 *
 * Manual layout (DG-94 P4c): the family's `layout` reads the positions a manual process wrote
 * (`ProcStepData.position`) and places those steps by the drag rule (`../process-drag-rule.ts`:
 * inside the cell, in the step's row, between its in-row neighbours); every step node also
 * carries `data.geometry.drag`, the range the canvas lets it be dragged in on this layout.
 *
 * Text: `measure` records every width the layout will ask for (the shared probe in the browser)
 * into the `SizeMap` under string keys, so `layout` (which gets no probe) reads the very same
 * numbers; a missing key falls back to the estimate, so Node tests lay out deterministically.
 * Wrapping never depends on geometry (header titles wrap at fixed maxima), which is what makes
 * that recording complete.
 *
 * Registration: this file defines the family only; its registration for `process` lives in
 * src/layout/families/index.ts.
 */
import type { DiagramLayoutResult } from "../layout-from-spec";
import { PROC_STEP_TYPE } from "../../spec/flow-spec/process";
import {
  dragModel,
  resolveStepPositions,
  stepDragRanges,
  type DragModel,
} from "../process-drag-rule"; // DG-94 P4c
import { textWidthKey } from "../text-measure";
import type { LayoutFamily, LayoutProbe, LayoutScene, SizeMap } from "./index";
import {
  estimateProcMeasure,
  probeProcMeasure,
  type ProcLayoutDirection,
  type ProcTextMeasure,
  type ProcTextRole,
} from "./swimlane-layered-model";
import {
  attachProcessLayout,
  buildProcessModel,
  placeProcess,
  prepareProcess,
  rankProcess,
  type PreparedProcess,
  type ProcessLayoutOverrides,
  type ProcessLayoutView,
  type ProcessLayoutWithDrag,
  type ProcessScene,
} from "./swimlane-layered-place";

export * from "./swimlane-layered-model";
export {
  branchSides,
  type BranchSide,
  attachProcessLayout,
  buildProcessModel,
  dragClamp,
  placeProcess,
  placeProcessWith,
  prepareProcess,
  type PreparedProcess,
  type ProcessDragFacts,
  type ProcessLayoutWithDrag,
  plusULabels,
  rankProcess,
  type ProcessLayoutOverrides,
  type ProcessLayoutView,
  type ProcessScene,
} from "./swimlane-layered-place";
export {
  checkProcessGeometry,
  type ProcessCheckScene,
  type ProcessGeometryIssue,
  type ProcessGeometryIssueCode,
} from "./swimlane-layered-check";
export {
  OrthogonalRouter,
  nudgeRoutes,
  routeOrthogonal,
  trackPlacement,
  type NudgeRoute,
  type RouteEnd,
  type RouteGrid,
  type RouteRequest,
  type RouteSearch,
  type RouterOptions,
  type SpreadLine,
} from "./swimlane-layered-route";

/**
 * The process layout of a compiled scene: shapes and texts measured with `measure` (the
 * estimate by default), ranked by ELK, banded, routed. `overrides.positions` (P4c) places those
 * steps at the given top-left, clamped into their cell; every other step keeps its automatic
 * position and every edge is re-routed.
 */
export async function layoutProcess(
  scene: ProcessScene,
  view: ProcessLayoutView,
  measure: ProcTextMeasure = estimateProcMeasure,
  overrides?: ProcessLayoutOverrides,
): Promise<ProcessLayoutWithDrag> {
  const model = buildProcessModel(scene, view, measure);
  const ranks = await rankProcess(model);
  return placeProcess(model, ranks, overrides);
}

const widthKey = (role: ProcTextRole, text: string) =>
  textWidthKey("proc-text", role, text);

/** Records every text width either direction asks for (see the file header). */
function measureScene(scene: LayoutScene, probe: LayoutProbe): SizeMap {
  const real = probeProcMeasure(probe);
  const sizes = new Map<string, { width: number; height: number }>();
  const record: ProcTextMeasure = (role, text) => {
    const width = real(role, text);
    sizes.set(widthKey(role, text), { width, height: 0 });
    return width;
  };
  for (const direction of ["TB", "LR"] as const)
    buildProcessModel(scene, { direction }, record);
  return sizes;
}

/**
 * DG-94 P4c: the positions a manual process wrote (`ProcStepData.position`, cell-relative; the
 * compiler carries them under `layout: manual` only), by step id. A step an expansion imported
 * (P4d `inner`) is read-only: a position it brought from its own file is not read here.
 */
function writtenPositions(
  scene: LayoutScene,
): Map<string, { x?: number; y?: number }> {
  const out = new Map<string, { x?: number; y?: number }>();
  for (const node of scene.nodes) {
    if (node.type !== PROC_STEP_TYPE) continue;
    const data = node.data as { position?: unknown; inner?: unknown };
    if (data.inner === true) continue;
    if (data.position && typeof data.position === "object")
      out.set(node.id, data.position as { x?: number; y?: number });
  }
  return out;
}

/** One scene's sizing, ranked and placed automatically once (`prepareProcess`). */
interface Prepared {
  /** The text widths it was measured with (`SizeMap` entries, sorted), to reuse it only for them. */
  sizes: string;
  placement: PreparedProcess;
  rule: DragModel;
}

/**
 * DG-94 P4c — prepared scenes by their structure: the scene's nodes and edges as the family reads
 * them, without written positions and without layout output, and the direction. A drag changes
 * only positions, so it finds its scene here and is re-placed with one placement round, with no
 * measure, no ranking and no sizing rounds (`replace`). Pure: the same scene and sizes always give
 * the same entry. A few entries (the canvas, the live view and a drill-down may each show one).
 */
const prepared = new Map<string, Prepared>();
const PREPARED_MAX = 6;

/**
 * `entry` stored under `key` as the most recently used (a `Map` keeps insertion order, and `set`
 * on a key it has keeps the old place): every hit and every store moves it last, so the scene
 * being dragged is the last to be evicted (P4e).
 */
function remember(key: string, entry: Prepared): Prepared {
  prepared.delete(key);
  prepared.set(key, entry);
  return entry;
}

function structureOf(
  scene: LayoutScene,
  direction: ProcLayoutDirection,
): string {
  const strip = (data: unknown, keys: readonly string[]) => {
    if (!data || typeof data !== "object") return data;
    const rest: Record<string, unknown> = {
      ...(data as Record<string, unknown>),
    };
    for (const key of keys) delete rest[key];
    return rest;
  };
  return JSON.stringify([
    direction,
    scene.nodes.map((n) => [
      n.id,
      n.type,
      strip(n.data, ["position", "geometry"]),
    ]),
    scene.edges.map((e) => [
      e.id,
      e.source,
      e.target,
      e.type,
      strip(e.data, ["route"]),
    ]),
  ]);
}

const sizesOf = (sizes: SizeMap) =>
  JSON.stringify([...sizes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

async function prepare(
  scene: LayoutScene,
  sizes: SizeMap,
  direction: ProcLayoutDirection,
): Promise<Prepared> {
  const key = structureOf(scene, direction);
  const signature = sizesOf(sizes);
  const hit = prepared.get(key);
  if (hit && hit.sizes === signature) return remember(key, hit);
  const measure: ProcTextMeasure = (role, text) =>
    sizes.get(widthKey(role, text))?.width ?? estimateProcMeasure(role, text);
  const model = buildProcessModel(scene, { direction }, measure);
  const ranks = await rankProcess(model);
  const placement = prepareProcess(model, ranks);
  const entry: Prepared = {
    sizes: signature,
    placement,
    rule: dragModel(placement.auto, direction),
  };
  remember(key, entry);
  while (prepared.size > PREPARED_MAX)
    prepared.delete(prepared.keys().next().value!);
  return entry;
}

/**
 * The layout of `scene` from a prepared sizing: its written positions resolved by the drag rule
 * (process-drag-rule.ts) and placed, every step given the range it may be dragged in on this
 * layout (`geometry.drag`, kept exactly as long as the geometry it was made from).
 */
function placePrepared(
  scene: LayoutScene,
  entry: Prepared,
  start: number,
): DiagramLayoutResult {
  const written = writtenPositions(scene);
  const positions =
    written.size > 0 ? resolveStepPositions(entry.rule, written) : new Map();
  const process =
    positions.size > 0
      ? entry.placement.place({ positions: Object.fromEntries(positions) })
      : entry.placement.auto;
  const ranges = stepDragRanges(entry.rule, process);
  const attached = attachProcessLayout(scene, process);
  const nodes = attached.nodes.map((node) => {
    const drag = node.type === PROC_STEP_TYPE ? ranges.get(node.id) : undefined;
    const data = node.data as { geometry?: object };
    return drag && data.geometry
      ? { ...node, data: { ...data, geometry: { ...data.geometry, drag } } }
      : node;
  });
  return {
    nodes,
    edges: attached.edges,
    engine: "elk",
    ms: Date.now() - start,
    process,
  };
}

async function placeLayout(
  scene: LayoutScene,
  sizes: SizeMap,
  direction: ProcLayoutDirection,
): Promise<DiagramLayoutResult> {
  const start = Date.now();
  return placePrepared(scene, await prepare(scene, sizes, direction), start);
}

/**
 * DG-94 P4c: `scene` again with only its written positions changed since a layout of it: placed
 * from the prepared sizing (one round), or `null` when this scene was not laid out (the caller
 * then lays it out in full).
 */
export async function replaceProcess(
  scene: LayoutScene,
  direction: ProcLayoutDirection,
): Promise<DiagramLayoutResult | null> {
  const start = Date.now();
  const key = structureOf(scene, direction);
  const entry = prepared.get(key);
  return entry ? placePrepared(scene, remember(key, entry), start) : null;
}

/**
 * DG-94 P4e: drop what was prepared for `scene`'s structure, so its next layout measures, ranks
 * and sizes it again. A re-place that failed retries as a full layout after this; with the entry
 * kept, that layout would place from the same entry and fail the same way.
 */
export function forgetProcess(
  scene: LayoutScene,
  direction: ProcLayoutDirection,
): void {
  prepared.delete(structureOf(scene, direction));
}

/**
 * DG-94 P4e, for tests (fault injection, eviction): the entry prepared for `scene`'s structure, if
 * any. Reading it does not change its recency.
 */
export function preparedProcessFor(
  scene: LayoutScene,
  direction: ProcLayoutDirection,
): { placement: PreparedProcess } | undefined {
  return prepared.get(structureOf(scene, direction));
}

/** The `swimlane-layered` family; its registration for `process` lives in src/layout/families/index.ts. */
export const swimlaneLayeredFamily: LayoutFamily = {
  id: "swimlane-layered",
  measure: measureScene,
  layout: (scene, sizes, options) =>
    placeLayout(scene, sizes, options.direction),
  relayout: (scene, sizes, options) =>
    placeLayout(scene, sizes, options.direction),
  replace: (scene, options) => replaceProcess(scene, options.direction),
  forget: (scene, options) => forgetProcess(scene, options.direction),
  route: (_scene, geometry) => geometry.edges,
  manual: "free",
  axes: { direction: true },
};
