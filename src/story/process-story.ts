/**
 * DG-94 P4a — stories over a process diagram (RS-08 section 8: process edges are natural story
 * steps; the implicit walk-through applies to them unchanged). React-free.
 *
 * - `resolveProcessStory` builds the `ResolvedStory` the step player and camera already read.
 *   An authored `story` steps through its targets in written order: a step lights itself, a
 *   next edge lights itself and its two ends, a lane or a phase lights its band and every step
 *   inside it (a band target means its content, as a zone target does in architecture).
 *   Callouts pin to a step (which they light) or a lane (which they only pin: no band lights or
 *   dims for a pin, and the camera takes in the pin, not the lane). Without an authored story
 *   the next edges that carry
 *   `step:` form the walk-through, one step per number in ascending order, as for architecture
 *   flows and sequence messages. Target ids were checked by the dialect
 *   (`unknown-story-target`, validate-process.ts), so an id the scene does not hold is skipped
 *   here, never reported twice.
 * - `processCameraFrame` is the box the story camera frames for a step: every lit band, every
 *   lit step with its outside label, and every lit next edge's route and branch label (a route
 *   can bend around other shapes, outside both ends). `null` when the step names nothing laid
 *   out (the camera then frames the selected nodes, as before).
 * - `isProcessBand` / `bandsLit`: the walk-through dims every node but the lit ones; bands are
 *   the process's frame, so they stay undimmed (as zones do) unless the step lights a band, in
 *   which case the other bands dim and the lit band stands out.
 */
import type { ArchDiagram } from "../spec/dialect/types";
import type { FlowSpec } from "../spec/flow-spec/types";
import {
  PROC_LANE_TYPE,
  PROC_NEXT_TYPE,
  PROC_PHASE_TYPE,
  PROC_STEP_TYPE,
  type ProcNextData,
  type ProcStepData,
} from "../spec/flow-spec/process";
import type { ProcRect } from "../spec/flow-spec/process-layout";
import {
  isFiniteRect,
  routeLabelBox,
  routePoints,
} from "../layout/route-geometry";
import type { ResolvedStory, ResolvedStoryStep } from "./types";
import { CALLOUT_PIN_HALF_WIDTH, CALLOUT_PIN_HEIGHT } from "./sequence-story";

/** The step player's default length of one step, as for architecture stories. */
const DEFAULT_DURATION = 8;

export function resolveProcessStory(
  ast: ArchDiagram,
  spec: FlowSpec,
): ResolvedStory {
  const steps = new Map<string, ProcStepData>();
  const bands = new Map<string, readonly string[]>();
  const lanes = new Set<string>();
  for (const node of spec.nodes) {
    if (node.type === PROC_STEP_TYPE)
      steps.set(node.id, node.data as ProcStepData);
    else if (node.type === PROC_LANE_TYPE) lanes.add(node.id);
  }
  for (const node of spec.nodes) {
    if (node.type !== PROC_LANE_TYPE && node.type !== PROC_PHASE_TYPE) continue;
    const key = node.type === PROC_LANE_TYPE ? "lane" : "phase";
    bands.set(
      node.id,
      [...steps].filter(([, d]) => d[key] === node.id).map(([id]) => id),
    );
  }
  const titleOf = (id: string) => {
    const data = steps.get(id);
    return data?.title ?? id;
  };
  const next = spec.edges
    .filter((e) => e.type === PROC_NEXT_TYPE)
    .map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      data: e.data as ProcNextData,
    }))
    .sort((a, b) => a.data.order - b.data.order);
  const byId = new Map(next.map((e) => [e.id, e]));
  const step = (
    id: string,
    title: string,
    duration = DEFAULT_DURATION,
  ): ResolvedStoryStep => ({
    id,
    title,
    duration,
    camera: "fit",
    nodeIds: [],
    edgeIds: [],
    callouts: [],
    follow: [],
  });
  const addEdge = (into: ResolvedStoryStep, id: string) => {
    const edge = byId.get(id);
    if (!edge) return false;
    into.edgeIds.push(id);
    into.follow.push({ edgeId: id, reverse: false });
    into.nodeIds.push(edge.source, edge.target);
    return true;
  };
  const addNode = (into: ResolvedStoryStep, id: string) => {
    if (steps.has(id)) into.nodeIds.push(id);
    else if (bands.has(id)) into.nodeIds.push(id, ...bands.get(id)!);
  };
  const out: ResolvedStoryStep[] = [];
  if (ast.story) {
    for (const [index, authored] of ast.story.steps.entries()) {
      const into = step(`story:${index}`, authored.title, authored.duration);
      if (authored.text !== undefined) into.text = authored.text;
      for (const target of authored.targets)
        if (!addEdge(into, target)) addNode(into, target);
      for (const callout of authored.callouts) {
        if (!steps.has(callout.at) && !lanes.has(callout.at)) continue;
        // A step callout lights its step, as in the other kinds. A lane callout only pins the
        // lane: lighting it would dim every other band and frame the whole lane while its
        // steps stay dim; the camera takes in the pin alone (`processCameraFrame`).
        if (steps.has(callout.at)) into.nodeIds.push(callout.at);
        into.callouts.push({ at: callout.at, text: callout.text });
      }
      out.push(into);
    }
  } else {
    const grouped = new Map<number, typeof next>();
    for (const edge of next)
      if (edge.data.step !== undefined)
        grouped.set(edge.data.step, [
          ...(grouped.get(edge.data.step) ?? []),
          edge,
        ]);
    for (const [number, group] of [...grouped].sort(([a], [b]) => a - b)) {
      const into = step(
        `step:${number}`,
        group
          .map((e) =>
            e.data.label !== undefined
              ? `${titleOf(e.source)}: ${e.data.label}`
              : `${titleOf(e.source)} → ${titleOf(e.target)}`,
          )
          .join("; "),
      );
      for (const edge of group) addEdge(into, edge.id);
      out.push(into);
    }
  }
  for (const entry of out) {
    // Selecting connected steps describes their local process. Keep the connecting routes
    // lit as well, without pulling in incoming/outgoing branches to unselected steps.
    const selected = new Set(entry.nodeIds);
    for (const edge of next)
      if (
        selected.has(edge.source) &&
        selected.has(edge.target) &&
        !entry.edgeIds.includes(edge.id)
      )
        addEdge(entry, edge.id);
    entry.context = [
      { label: "Lanes", type: PROC_LANE_TYPE, key: "lane" },
      { label: "Phases", type: PROC_PHASE_TYPE, key: "phase" },
    ].flatMap(({ label, type, key }) => {
      const ids = new Set(
        entry.nodeIds.flatMap((id) => {
          const data = steps.get(id);
          const band = data?.[key as "lane" | "phase"];
          return band ? [band] : [];
        }),
      );
      const items = spec.nodes
        .filter((node) => node.type === type && ids.has(node.id))
        .map((node) => String(node.data.title ?? node.id));
      return items.length ? [{ label, items }] : [];
    });
    entry.nodeIds = [...new Set(entry.nodeIds)];
    entry.edgeIds = [...new Set(entry.edgeIds)];
  }
  return { explicit: ast.story !== undefined, steps: out, issues: [] };
}

// ── Camera ───────────────────────────────────────────────────────────────────────────

export interface ProcessFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

type GeometryNode = {
  id: string;
  type?: string;
  hidden?: boolean;
  data?: Record<string, unknown>;
};
type RouteEdge = { id: string; type?: string; data?: Record<string, unknown> };

/** Whether `node` is a lane or phase band. */
export const isProcessBand = (node: { type?: string }): boolean =>
  node.type === PROC_LANE_TYPE || node.type === PROC_PHASE_TYPE;

/** Whether the lit set names a band (then the other bands dim; else no band does). */
export function bandsLit(
  lit: ReadonlySet<string>,
  nodes: readonly { id: string; type?: string }[],
): boolean {
  return nodes.some((node) => isProcessBand(node) && lit.has(node.id));
}

/**
 * The flow-coordinate box of a process story step: the lit bands' rects, the lit steps' shapes
 * and outside labels, and the lit next edges' routes and labels (see the file header). `null`
 * when nothing named carries process geometry.
 */
export function processCameraFrame(
  step: Pick<ResolvedStoryStep, "nodeIds" | "edgeIds" | "callouts">,
  nodes: readonly GeometryNode[],
  edges: readonly RouteEdge[],
): ProcessFrame | null {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  // Every box goes through route-geometry's checks: a half-written one is skipped, never NaN.
  const add = (r: unknown) => {
    if (!isFiniteRect(r)) return;
    left = Math.min(left, r.x);
    top = Math.min(top, r.y);
    right = Math.max(right, r.x + r.width);
    bottom = Math.max(bottom, r.y + r.height);
  };
  const ids = new Set(step.nodeIds);
  const pinned = new Set(step.callouts.map((callout) => callout.at));
  for (const node of nodes) {
    const lit = ids.has(node.id);
    if ((!lit && !pinned.has(node.id)) || node.hidden) continue;
    const g = node.data?.geometry as
      { rect?: ProcRect; label?: unknown } | undefined;
    if (
      !g ||
      (node.type !== PROC_STEP_TYPE &&
        node.type !== PROC_LANE_TYPE &&
        node.type !== PROC_PHASE_TYPE)
    )
      continue;
    if (lit) {
      add(g.rect);
      add(routeLabelBox(g.label));
    }
    // A callout pin stands on the top edge of its step or lane (`StoryCallouts`); a pinned
    // lane that the step does not light adds its pin only, never the whole band.
    if (pinned.has(node.id) && isFiniteRect(g.rect))
      add({
        x: g.rect.x + g.rect.width / 2 - CALLOUT_PIN_HALF_WIDTH,
        y: g.rect.y - CALLOUT_PIN_HEIGHT,
        width: 2 * CALLOUT_PIN_HALF_WIDTH,
        height: CALLOUT_PIN_HEIGHT,
      });
  }
  const lit = new Set(step.edgeIds);
  for (const edge of edges) {
    if (!lit.has(edge.id) || edge.type !== PROC_NEXT_TYPE) continue;
    const route = edge.data?.route as { label?: unknown } | undefined;
    for (const p of routePoints(route) ?? [])
      add({ x: p.x, y: p.y, width: 0, height: 0 });
    add(routeLabelBox(route?.label));
  }
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
