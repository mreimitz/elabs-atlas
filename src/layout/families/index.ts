/**
 * DG-91 D2 — the layout family registry. A diagram kind (`architecture`, later `sequence`,
 * `tree`, …) draws with one `LayoutFamily`; the canvas asks `familyFor(kind)` instead of calling
 * the ELK path directly. `layered` (the ELK path) draws `architecture`, DG-92's `sequence`
 * grid draws `sequence`, DG-93's `lane-grid` box model draws `marketecture` and DG-94's
 * `swimlane-layered` family draws `process`, DG-95's `erd` family draws `erd` and DG-96's `tree`
 * family draws `tree`; a kind with no family of its own falls back to `layered`, so a
 * `kind-not-implemented` kind is drawn from its shared keys as architecture.
 *
 * The types name what the code already passes around, not a new scene model: the scene is the
 * React Flow nodes and edges the canvas holds, the geometry is the laid-out nodes plus the edges
 * with their routes (`DiagramLayoutResult`, what ELK returns today). A family that does not use
 * ELK (a sequence grid) fills the same shapes: nodes carry `position`/`width`/`height`, edges
 * carry `data.route`.
 */
import type { Edge, Node } from "../../compat/flow";
import {
  DEFAULT_DIAGRAM_KIND,
  IMPLEMENTED_KINDS,
  type DiagramKind,
} from "../../spec/dialect/types";
import type { measureProbe } from "../measure-probe";
import type {
  DiagramLayoutOptions,
  DiagramLayoutResult,
} from "../layout-from-spec";
import { layeredFamily } from "./layered";
import { sequenceFamily } from "./sequence"; // DG-92
import { laneGridFamily } from "./lane-grid"; // DG-93
import { swimlaneLayeredFamily } from "./swimlane-layered"; // DG-94
import { erdFamily } from "./erd-layered"; // DG-95
import { registeredTreeFamily } from "./tree-fonts"; // DG-96
import { illustrationFamily } from "./illustration"; // DG-174

/** What a family lays out: the canvas's React Flow nodes and edges, as measured in the browser. */
export interface LayoutScene {
  nodes: Node[];
  edges: Edge[];
  /**
   * DG-96 T3: the React Flow element of the canvas laying the scene out, when there is one. A
   * family that measures its nodes in the DOM itself (the tree family sizes cards with
   * `measureTreeCard`) reads them there; every other family ignores it.
   */
  root?: HTMLElement | null;
}

/** Node id → the box the family lays it out with. */
export type SizeMap = ReadonlyMap<string, { width: number; height: number }>;

/** The measurement probe of `measure-probe.ts` (offscreen DOM; `undefined` where there is none). */
export type LayoutProbe = typeof measureProbe;

/**
 * Laid-out nodes (position, container size) and edges with their routes in `data.route`, plus the
 * engine that ran and how long it took — exactly `DiagramLayoutResult`.
 */
export type LayoutGeometry = DiagramLayoutResult;

/**
 * Direction, note anchors, the zones the text collapses, and measured handle anchors (and, for
 * the ERD family, the `erd` view bag of `DiagramLayoutOptions`).
 */
export type FamilyLayoutOptions = DiagramLayoutOptions & {
  collapse: readonly string[];
};

export interface LayoutFamily {
  id: string;
  /**
   * DG-95 E5: what the measurement needs before it runs (the ERD family loads the web faces its
   * scene's text needs, with a timeout). Optional; awaited by `layoutWithFamily` and
   * `relayoutWithFamily` only when set, so a family without it lays out exactly as before. A
   * `late` promise (faces that missed the timeout) rides on the result as `late`: the pane lays
   * the scene out once more when it resolves.
   */
  prepare?: (scene: LayoutScene) => Promise<{ late?: Promise<void> }>;
  /** The box of every node; DOM-measured sizes already on the scene, or the probe for a family that builds its own chrome. */
  measure(scene: LayoutScene, probe: LayoutProbe): SizeMap;
  /** Full layout: positions and container rects. */
  layout(
    scene: LayoutScene,
    sizes: SizeMap,
    options: FamilyLayoutOptions,
  ): Promise<LayoutGeometry>;
  /** After a zone was collapsed or expanded on the canvas: lay out only what is visible. */
  relayout(
    scene: LayoutScene,
    sizes: SizeMap,
    options: DiagramLayoutOptions,
  ): Promise<LayoutGeometry>;
  /**
   * DG-94 P4c, optional: the scene again when only its written positions changed since this
   * family laid it out (a drag under `layout: manual`): placed from that layout's prepared sizing
   * with no measure, or `null` when the family has none for this scene (lay it out in full).
   */
  replace?(
    scene: LayoutScene,
    options: FamilyLayoutOptions,
  ): Promise<LayoutGeometry | null>;
  /**
   * DG-94 P4e, optional: drop what `replace` would place `scene` from (its structure's prepared
   * sizing), so the next layout of it starts afresh. Called before a failed re-place is retried.
   */
  forget?(scene: LayoutScene, options: FamilyLayoutOptions): void;
  /** The edges with their paths and label anchors in `data.route`. */
  route(scene: LayoutScene, geometry: LayoutGeometry): Edge[];
  /** What dragging may change under `layout: manual`. */
  manual: "free" | "reorder" | "none";
  /** Whether the file's `direction` (LR/TB) applies to this family. */
  axes: { direction: boolean };
}

const defaults: ReadonlyArray<readonly [DiagramKind, LayoutFamily]> = [
  ["architecture", layeredFamily],
  ["sequence", sequenceFamily], // DG-92
  ["marketecture", laneGridFamily], // DG-93
  ["process", swimlaneLayeredFamily], // DG-94
  ["erd", erdFamily], // DG-95
  ["tree", registeredTreeFamily], // DG-96
  ["illustration", illustrationFamily], // DG-174
];

const registry = new Map<DiagramKind, LayoutFamily>(defaults);

/**
 * Register `family` for `kind`, replacing any family already there. Returns a function that
 * restores what was registered before, so a test can undo its stub.
 */
export function registerFamily(
  kind: DiagramKind,
  family: LayoutFamily,
): () => void {
  const previous = registry.get(kind);
  registry.set(kind, family);
  return () => {
    if (registry.get(kind) !== family) return;
    if (previous) registry.set(kind, previous);
    else registry.delete(kind);
  };
}

/** Back to the shipped registrations (`architecture` → `layered`, `sequence` → `sequence`, `marketecture` → `lane-grid`, `process` → `swimlane-layered`, `erd` → `erd`, `tree` → `tree`, `illustration` → `illustration`), dropping every other one. */
export function resetFamilies(): void {
  registry.clear();
  for (const [kind, family] of defaults) registry.set(kind, family);
}

/** The family that draws `kind`; no kind, or one without a family, is drawn by `layered`. */
export function familyFor(kind?: DiagramKind): LayoutFamily {
  return registry.get(kind ?? DEFAULT_DIAGRAM_KIND) ?? layeredFamily;
}

/** Whether `kind` has a family of its own (not the `layered` fallback `familyFor` hands every other kind). */
export function hasOwnFamily(kind: DiagramKind): boolean {
  return registry.has(kind);
}

/**
 * DG-92 S4a2: whether the Auto | Manual layout control applies to `kind`: it is implemented, has
 * a registered family, and that family can be arranged by hand. Today architecture, sequence,
 * marketecture and process (DG-94 P4c: a step slides within its lane, src/layout/use-process-drag.ts).
 */
export function kindOffersManualLayout(kind: DiagramKind): boolean {
  return (
    IMPLEMENTED_KINDS.includes(kind) &&
    hasOwnFamily(kind) &&
    familyFor(kind).manual !== "none"
  );
}

/** measure → layout → route through one family; the result the canvas applies. */
export async function layoutWithFamily(
  family: LayoutFamily,
  scene: LayoutScene,
  options: FamilyLayoutOptions,
  probe: LayoutProbe,
): Promise<DiagramLayoutResult> {
  const late = family.prepare ? (await family.prepare(scene)).late : undefined; // DG-95 E5
  const geometry = await family.layout(
    scene,
    family.measure(scene, probe),
    options,
  );
  return {
    ...geometry,
    edges: family.route(scene, geometry),
    ...(late ? { late } : {}),
  };
}

/** The same through `relayout`, after a zone fold. */
export async function relayoutWithFamily(
  family: LayoutFamily,
  scene: LayoutScene,
  options: DiagramLayoutOptions,
  probe: LayoutProbe,
): Promise<DiagramLayoutResult> {
  if (family.prepare) await family.prepare(scene); // DG-95 E5
  const geometry = await family.relayout(
    scene,
    family.measure(scene, probe),
    options,
  );
  return { ...geometry, edges: family.route(scene, geometry) };
}

/**
 * DG-94 P4c: a position-only change through `family.replace`, routed as `layoutWithFamily` routes;
 * `null` when the family cannot re-place this scene (no `replace`, or nothing prepared for it).
 */
export async function replaceWithFamily(
  family: LayoutFamily,
  scene: LayoutScene,
  options: FamilyLayoutOptions,
): Promise<DiagramLayoutResult | null> {
  const geometry = family.replace ? await family.replace(scene, options) : null;
  return geometry
    ? { ...geometry, edges: family.route(scene, geometry) }
    : null;
}

/**
 * DG-94 P4c/P4e: lay out a position-only change. The re-place (`replaceWithFamily`), else (nothing
 * prepared) a full layout. `retry` (the re-place of these positions failed once): a full layout
 * after `family.forget`, so it measures and sizes the scene again instead of placing from the
 * entry that just failed and failing the same way.
 */
export async function replaceOrLayoutWithFamily(
  family: LayoutFamily,
  scene: LayoutScene,
  options: FamilyLayoutOptions,
  probe: LayoutProbe,
  retry: boolean,
): Promise<DiagramLayoutResult> {
  if (retry) family.forget?.(scene, options);
  else {
    const quick = await replaceWithFamily(family, scene, options);
    if (quick) return quick;
  }
  return layoutWithFamily(family, scene, options, probe);
}
