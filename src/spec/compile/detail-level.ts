/**
 * DG-234 — the detail level of the technical lens: `faithful | balanced | simplified`.
 *
 * View state, never YAML: the canvas, the published viewer and `layout_report` pass it to the
 * architecture compile (`ArchCompileOptions.detail`), which hands its result to
 * `applyDetailLevel`. `faithful` draws the file as written. `balanced` and `simplified` fold
 * zones until at most `DETAIL_LEAF_BUDGET` leaves are visible (12 and 7) and read the root
 * `overview:` hint; `simplified` also hides subtitles and descriptions, draws every flow label
 * in the `overview` label mode (one caps token, the rest on hover; `edges/label-budget.ts`) and
 * draws a nested `layoutRole: support` zone as a crosscut bar (DG-232).
 *
 * Folds: the hint's `overview.fold` when written (exactly those zones), else the automatic
 * choice: the deepest open zone first (then the one hiding the most leaves, then document
 * order), one at a time, until the budget holds or no zone is left whose fold removes a leaf.
 * Never a crosscut bar, never a zone holding a focal element. Each folded zone carries
 * `data.detailFold` (`hint` or `auto`), which the layout plan traces as `detail.fold.*`.
 *
 * Focal: the hint's `overview.focal` replaces every written `emphasis: focal`; the flows ending
 * on it take the accent and every other flow mutes (DG-231's rule).
 *
 * Pure and deterministic: no DOM, no React; the input spec and view are never mutated.
 */
import type { FlowSpec, FlowSpecNode } from "../flow-spec";
import type { OverviewHint } from "../dialect/types";

export const DETAIL_LEVELS = ["faithful", "balanced", "simplified"] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];

/** The most leaves a level leaves visible; `faithful` has no budget. */
export const DETAIL_LEAF_BUDGET = { balanced: 12, simplified: 7 } as const;

export const isDetailLevel = (value: unknown): value is DetailLevel =>
  typeof value === "string" &&
  (DETAIL_LEVELS as readonly string[]).includes(value);

/** Why a zone is folded by the detail level: the `overview.fold` hint, or the leaf budget. */
export type DetailFoldReason = "hint" | "auto";

const ZONE = "arch/zone";
const NOTE = "arch/note";

const isZone = (node: FlowSpecNode) => node.type === ZONE;
const isLeaf = (node: FlowSpecNode) => node.type !== ZONE && node.type !== NOTE;

/** The leaves drawn when `folded` are folded: open leaves plus the outermost folded zones. */
export function visibleLeafCount(
  nodes: readonly FlowSpecNode[],
  folded: ReadonlySet<string>,
): number {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const hidden = (node: FlowSpecNode) => {
    for (let p = node.parent; p !== undefined; p = byId.get(p)?.parent)
      if (folded.has(p)) return true;
    return false;
  };
  let count = 0;
  for (const node of nodes) {
    if (hidden(node)) continue;
    if (isLeaf(node) || (isZone(node) && folded.has(node.id))) count++;
  }
  return count;
}

/**
 * The zones the level folds, in fold order, with the reason. `authored` are the zones the
 * text already folds (`collapsed: true`); they count as folded and are never listed.
 */
export function detailFolds(
  nodes: readonly FlowSpecNode[],
  level: DetailLevel,
  hint: OverviewHint | undefined,
  authored: readonly string[],
): Map<string, DetailFoldReason> {
  const out = new Map<string, DetailFoldReason>();
  if (level === "faithful") return out;
  const zones = nodes.filter(isZone);
  const zoneIds = new Set(zones.map((zone) => zone.id));
  const folded = new Set(authored);
  if (hint?.fold !== undefined) {
    for (const id of hint.fold)
      if (zoneIds.has(id) && !folded.has(id)) {
        folded.add(id);
        out.set(id, "hint");
      }
    return out;
  }
  const budget = DETAIL_LEAF_BUDGET[level];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const ancestors = (node: FlowSpecNode): string[] => {
    const chain: string[] = [];
    for (let p = node.parent; p !== undefined; p = byId.get(p)?.parent)
      chain.push(p);
    return chain;
  };
  const chains = new Map(nodes.map((node) => [node.id, ancestors(node)]));
  // A focal element stays on show: its ancestors stay open, and so does a focal zone itself.
  const keepOpen = new Set<string>();
  for (const node of nodes)
    if (node.data.focal === true)
      for (const id of [node.id, ...(chains.get(node.id) ?? [])])
        keepOpen.add(id);
  const order = new Map(zones.map((zone, index) => [zone.id, index]));
  for (;;) {
    if (visibleLeafCount(nodes, folded) <= budget) break;
    let best: { id: string; depth: number; gain: number } | undefined;
    for (const zone of zones) {
      if (folded.has(zone.id) || keepOpen.has(zone.id)) continue;
      if (zone.data.layoutRole === "crosscut") continue;
      const chain = chains.get(zone.id) ?? [];
      if (chain.some((id) => folded.has(id))) continue;
      const before = visibleLeafCount(nodes, folded);
      const after = visibleLeafCount(nodes, new Set([...folded, zone.id]));
      const gain = before - after;
      if (gain <= 0) continue;
      const depth = chain.length;
      if (
        !best ||
        depth > best.depth ||
        (depth === best.depth && gain > best.gain) ||
        (depth === best.depth &&
          gain === best.gain &&
          order.get(zone.id)! < order.get(best.id)!)
      )
        best = { id: zone.id, depth, gain };
    }
    if (!best) break;
    folded.add(best.id);
    out.set(best.id, "auto");
  }
  return out;
}

/** The parts of an architecture compile view this module reads and writes. */
export interface DetailView {
  collapsed: string[];
}

/** `spec` and `view` as drawn at `level` (the same objects at `faithful`). */
export function applyDetailLevel<V extends DetailView>(
  spec: FlowSpec,
  view: V,
  hint: OverviewHint | undefined,
  level: DetailLevel,
): { spec: FlowSpec; view: V } {
  if (level === "faithful") return { spec, view };
  const simplified = level === "simplified";
  let nodes = spec.nodes.map((node) => ({ ...node, data: { ...node.data } }));
  let edges = spec.edges.map((edge) => ({ ...edge, data: { ...edge.data } }));
  const ids = new Set(nodes.map((node) => node.id));

  // The hint's focal replaces every written one (DG-231's accent and mute).
  const focal = hint?.focal;
  if (focal !== undefined && ids.has(focal)) {
    for (const node of nodes) {
      if (node.id === focal) node.data.focal = true;
      else delete node.data.focal;
    }
    for (const edge of edges) {
      delete edge.data.emphasis;
      if (edge.source === focal || edge.target === focal) {
        edge.data.focal = true;
        delete edge.data.muted;
      } else {
        edge.data.muted = true;
        delete edge.data.focal;
      }
    }
  }

  if (simplified) {
    nodes = nodes.map((node) => {
      if (node.type === NOTE) return node;
      delete node.data.subtitle;
      delete node.data.description;
      // DG-232's bar for a nested support zone (a crosscut needs a parent to span).
      if (
        isZone(node) &&
        node.parent !== undefined &&
        node.data.layoutRole === "support"
      ) {
        node.data.layoutRole = "crosscut";
        node.data.crosscut = "after";
        delete node.data.supports;
      }
      return node;
    });
    edges = edges.map((edge) => {
      edge.data.labelMode = "overview";
      delete edge.data.labelIndex;
      return edge;
    });
  }

  const folds = detailFolds(nodes, level, hint, view.collapsed);
  for (const node of nodes) {
    const reason = folds.get(node.id);
    if (reason) node.data.detailFold = reason;
  }
  return {
    spec: { ...spec, nodes, edges },
    view: {
      ...view,
      collapsed: [
        ...view.collapsed,
        ...[...folds.keys()].filter((id) => !view.collapsed.includes(id)),
      ],
    },
  };
}

/**
 * A compile result (`{spec, view}`, `view.overview` the written hint) as drawn at `level`:
 * what `layout_report` and `diagram_render` lay out for their `detail` argument. Apply it to a
 * `faithful` compile only (a compile at another level already holds its folds).
 */
export function withDetailLevel<
  V extends { collapsed?: string[]; overview?: OverviewHint },
>(
  input: { spec: FlowSpec; view?: V | null },
  level: DetailLevel,
): { spec: FlowSpec; view: V & DetailView } {
  const view = { ...input.view, collapsed: input.view?.collapsed ?? [] } as V &
    DetailView;
  return applyDetailLevel(input.spec, view, input.view?.overview, level);
}
