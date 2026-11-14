/**
 * DG-94 P2 — `checkProcessGeometry`: what a laid-out process must satisfy, as a list of issues.
 * Pure and React-free; the family's tests, the starters' acceptance check ("no edge crosses a
 * node" in TB and LR) and later the dev spec-check read it. It trusts nothing the layout says
 * about itself: cells are recomputed from the lane and phase rects.
 *
 * Errors:
 * - steps: a `cell` that is not its lane content ∩ phase content (`bad-cell`); a step outside that
 *   cell; two steps overlapping;
 * - routes (next edges and associations): a segment through a shape, its own ends included (a
 *   route only touches its ends' boundaries); through a branch label or a text beside a shape
 *   (`edge-crosses-label`); through a band header; a point outside the drawing; a segment that
 *   is not horizontal or vertical; a route that does not start or end on its shapes' sides; a
 *   forward next edge running against the flow axis;
 * - texts: text inside a shape that overflows it; a text beside a shape or a branch label outside
 *   its step's cell; label overlaps (label vs shape, label vs label, label vs band header);
 * - headers: overlapping each other or a step, or outside their band.
 *
 * Info: every true back edge (target in the same or an earlier layer, self loops included) is
 * reported as `back-edge`, so a loop is never silently allowed; every pair of routes that cross
 * as `edge-crossing` with the count; every pair of routes with two segments that run on top of
 * each other along one line for more than `OVERLAP_MIN` px as `edge-overlap` with the longest such
 * run (segments of one fork or merge share runs by design: the first two segments of routes
 * leaving one source side, the last two of routes entering one target side, as the nudge pass
 * groups them); an association with more than one bend as `association-bends`.
 */
import type {
  ProcPoint,
  ProcRect,
  ProcSide,
  ProcessLayout,
} from "../../spec/flow-spec/process-layout";
import { collinearOverlap } from "./route-overlap";
import {
  rectInside,
  rectsOverlap,
  segmentHitsRect,
} from "./swimlane-layered-model";

export type ProcessGeometryIssueCode =
  | "bad-cell"
  | "step-outside-cell"
  | "step-overlap"
  | "edge-crosses-step"
  | "edge-crosses-label"
  | "edge-crosses-header"
  | "out-of-bounds"
  | "non-orthogonal"
  | "bad-endpoint"
  | "label-overflow"
  | "label-outside-cell"
  | "label-overlap"
  | "against-flow"
  | "back-edge"
  | "edge-crossing"
  | "edge-overlap"
  | "association-bends"
  | "header-collision";

export interface ProcessGeometryIssue {
  code: ProcessGeometryIssueCode;
  severity: "error" | "info";
  /** The scene ids involved (steps, edges, lanes, phases). */
  ids: string[];
  message: string;
}

/**
 * The scene, so the check knows each route's ends and each step's lane and phase (a `FlowSpec`
 * fits). Without it, ends are inferred from the route's first and last points and membership
 * from the band that holds the step's centre.
 */
export interface ProcessCheckScene {
  nodes?: readonly { id: string; type?: string; data?: unknown }[];
  edges: readonly { id: string; source: string; target: string }[];
}

const TOL = 0.5;
/**
 * The shortest run of one segment along another that `edge-overlap` reports: segments that only
 * touch (a corner on the other's line, rounding) share less; the test suite's near-parallel rule
 * uses the same 2 px. Each pair of segments is measured on its own, never summed.
 */
const OVERLAP_MIN = 2;

function onSide(p: ProcPoint, r: ProcRect, side: ProcSide): boolean {
  const inX = p.x >= r.x - TOL && p.x <= r.x + r.width + TOL;
  const inY = p.y >= r.y - TOL && p.y <= r.y + r.height + TOL;
  switch (side) {
    case "top":
      return Math.abs(p.y - r.y) <= TOL && inX;
    case "bottom":
      return Math.abs(p.y - (r.y + r.height)) <= TOL && inX;
    case "left":
      return Math.abs(p.x - r.x) <= TOL && inY;
    case "right":
      return Math.abs(p.x - (r.x + r.width)) <= TOL && inY;
  }
}

const onBoundary = (p: ProcPoint, r: ProcRect) =>
  (["top", "bottom", "left", "right"] as const).some((s) => onSide(p, r, s));

const intersect = (a: ProcRect, b: ProcRect): ProcRect => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
};

const sameRect = (a: ProcRect, b: ProcRect) =>
  Math.abs(a.x - b.x) <= TOL &&
  Math.abs(a.y - b.y) <= TOL &&
  Math.abs(a.width - b.width) <= TOL &&
  Math.abs(a.height - b.height) <= TOL;

const centreIn = (r: ProcRect, c: ProcRect) => {
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  return x >= c.x && x <= c.x + c.width && y >= c.y && y <= c.y + c.height;
};

/**
 * The longest run two routes' segments share along one line (`collinearOverlap`), over the pairs
 * of segments that are not of one fork or merge: the first two segments of each route belong to
 * their source side (`out`), the last two to their target side (`in`), as the nudge pass groups
 * them, and segments of two routes in one such group may share.
 */
function longestSharedRun(
  p: readonly ProcPoint[],
  pe: { out: string; in: string },
  q: readonly ProcPoint[],
  qe: { out: string; in: string },
): number {
  const groups = (n: number, k: number, e: { out: string; in: string }) => [
    ...(k <= 1 ? [`out:${e.out}`] : []),
    ...(k >= n - 2 ? [`in:${e.in}`] : []),
  ];
  let longest = 0;
  for (let i = 0; i + 1 < p.length; i++) {
    const gi = groups(p.length - 1, i, pe);
    for (let j = 0; j + 1 < q.length; j++) {
      const run = collinearOverlap(p[i]!, p[i + 1]!, q[j]!, q[j + 1]!);
      if (run <= longest) continue;
      const gj = groups(q.length - 1, j, qe);
      if (gi.some((g) => gj.includes(g))) continue;
      longest = run;
    }
  }
  return longest;
}

/** Proper crossings between two orthogonal polylines (interior points of both segments). */
function crossings(p: readonly ProcPoint[], q: readonly ProcPoint[]): number {
  let count = 0;
  for (let i = 0; i + 1 < p.length; i++)
    for (let j = 0; j + 1 < q.length; j++) {
      const [a, b] = [p[i]!, p[i + 1]!];
      const [c, d] = [q[j]!, q[j + 1]!];
      const ah = a.y === b.y;
      const ch = c.y === d.y;
      if (ah === ch) continue;
      const [h0, h1, v0, v1] = ah ? [a, b, c, d] : [c, d, a, b];
      const x = v0.x;
      const y = h0.y;
      if (
        x > Math.min(h0.x, h1.x) + TOL &&
        x < Math.max(h0.x, h1.x) - TOL &&
        y > Math.min(v0.y, v1.y) + TOL &&
        y < Math.max(v0.y, v1.y) - TOL
      )
        count += 1;
    }
  return count;
}

export function checkProcessGeometry(
  layout: ProcessLayout,
  scene?: ProcessCheckScene,
): ProcessGeometryIssue[] {
  const issues: ProcessGeometryIssue[] = [];
  const error = (
    code: ProcessGeometryIssueCode,
    ids: string[],
    message: string,
  ) => issues.push({ code, severity: "error", ids, message });
  const info = (
    code: ProcessGeometryIssueCode,
    ids: string[],
    message: string,
  ) => issues.push({ code, severity: "info", ids, message });
  const steps = layout.steps;
  const stepById = new Map(steps.map((s) => [s.id, s]));
  const drawing: ProcRect = { x: 0, y: 0, ...layout.size };
  const ends = new Map(
    (scene?.edges ?? []).map((e) => [
      e.id,
      { source: e.source, target: e.target },
    ]),
  );
  const endAt = (p: ProcPoint) => steps.find((s) => onBoundary(p, s.rect))?.id;
  const nodeData = new Map(
    (scene?.nodes ?? []).map((n) => [
      n.id,
      (n.data ?? {}) as { lane?: unknown; phase?: unknown },
    ]),
  );

  // Cells, recomputed from the bands.
  const laneById = new Map(layout.lanes.map((l) => [l.id, l]));
  const phaseById = new Map(layout.phases.map((p) => [p.id, p]));
  const expectedCell = new Map<string, ProcRect>();
  for (const s of steps) {
    const data = nodeData.get(s.id);
    const lane = layout.lanes.length
      ? ((typeof data?.lane === "string"
          ? laneById.get(data.lane)
          : undefined) ?? layout.lanes.find((l) => centreIn(s.rect, l.content)))
      : undefined;
    const phase = layout.phases.length
      ? ((typeof data?.phase === "string"
          ? phaseById.get(data.phase)
          : undefined) ??
        layout.phases.find((p) => centreIn(s.rect, p.content)))
      : undefined;
    const cell =
      lane && phase
        ? intersect(lane.content, phase.content)
        : (lane?.content ?? phase?.content ?? drawing);
    expectedCell.set(s.id, cell);
    if (!sameRect(s.cell, cell))
      error(
        "bad-cell",
        [s.id],
        `The cell of "${s.id}" is not its lane content ∩ phase content.`,
      );
  }

  // Steps.
  for (const s of steps) {
    if (!rectInside(s.rect, expectedCell.get(s.id)!))
      error("step-outside-cell", [s.id], `Step "${s.id}" leaves its cell.`);
    if (!rectInside(s.rect, drawing))
      error("out-of-bounds", [s.id], `Step "${s.id}" leaves the drawing.`);
  }
  for (let a = 0; a < steps.length; a++)
    for (let b = a + 1; b < steps.length; b++)
      if (rectsOverlap(steps[a]!.rect, steps[b]!.rect, TOL))
        error(
          "step-overlap",
          [steps[a]!.id, steps[b]!.id],
          `Steps "${steps[a]!.id}" and "${steps[b]!.id}" overlap.`,
        );

  // Texts outside shapes: beside texts and branch labels, each with the step it belongs to.
  const labels: { id: string; box: ProcRect; owner?: string }[] = [];
  for (const s of steps) {
    if (!s.label) continue;
    if (
      rectsOverlap(s.label.box, s.rect, 0) &&
      !rectInside(s.label.box, s.rect, TOL)
    )
      error(
        "label-overflow",
        [s.id],
        `The text of "${s.id}" overflows its shape.`,
      );
    else if (!rectInside(s.label.box, s.rect, TOL))
      labels.push({ id: s.id, box: s.label.box, owner: s.id });
  }
  const sourceOf = (route: ProcessLayout["next"][number]) =>
    ends.get(route.id)?.source ?? endAt(route.points[0]!);
  for (const r of layout.next)
    if (r.label)
      labels.push({ id: r.id, box: r.label.box, owner: sourceOf(r) });
  for (const route of layout.associations)
    if (route.label) labels.push({ id: route.id, box: route.label.box });
  for (const l of labels) {
    const cell = l.owner ? expectedCell.get(l.owner) : undefined;
    if (cell && !rectInside(l.box, cell))
      error(
        "label-outside-cell",
        [l.id],
        `The text of "${l.id}" leaves the cell of "${l.owner}".`,
      );
    if (!rectInside(l.box, drawing))
      error(
        "out-of-bounds",
        [l.id],
        `The text of "${l.id}" leaves the drawing.`,
      );
  }

  // Routes.
  const routes = [
    ...layout.next.map((r) => ({ ...r, kind: "next" as const })),
    ...layout.associations.map((r) => ({
      ...r,
      kind: "association" as const,
    })),
  ];
  const headers = [
    ...layout.lanes.map((l) => ({ id: l.id, header: l.header, rect: l.rect })),
    ...layout.phases.map((p) => ({
      id: p.id,
      header: p.header,
      rect: p.rect,
    })),
  ];
  const flowY = layout.direction === "TB";
  // Each route's fork and merge groups (its source and target sides), for routes with a segment:
  // the pair checks below read them.
  const routeEnds: ({ out: string; in: string } | undefined)[] = [];
  for (const [index, route] of routes.entries()) {
    const p = route.points;
    if (p.length < 2) {
      error(
        "non-orthogonal",
        [route.id],
        `Route "${route.id}" has no segment.`,
      );
      continue;
    }
    if (p.some((q) => !rectInside({ ...q, width: 0, height: 0 }, drawing)))
      error(
        "out-of-bounds",
        [route.id],
        `Route "${route.id}" leaves the drawing.`,
      );
    const hit = new Set<string>();
    for (let k = 0; k + 1 < p.length; k++) {
      const a = p[k]!;
      const b = p[k + 1]!;
      if (Math.abs(a.x - b.x) > TOL && Math.abs(a.y - b.y) > TOL)
        error(
          "non-orthogonal",
          [route.id],
          `Route "${route.id}" segment ${k} is not horizontal or vertical.`,
        );
      for (const s of steps)
        if (!hit.has(`s:${s.id}`) && segmentHitsRect(a, b, s.rect, 1)) {
          hit.add(`s:${s.id}`);
          error(
            "edge-crosses-step",
            [route.id, s.id],
            `Route "${route.id}" crosses step "${s.id}".`,
          );
        }
      for (const l of labels)
        if (
          !(route.kind === "association" && route.id === l.id) &&
          !hit.has(`l:${l.id}`) &&
          segmentHitsRect(a, b, l.box, TOL)
        ) {
          hit.add(`l:${l.id}`);
          error(
            "edge-crosses-label",
            [route.id, l.id],
            `Route "${route.id}" crosses the text of "${l.id}".`,
          );
        }
      for (const h of headers)
        if (!hit.has(`h:${h.id}`) && segmentHitsRect(a, b, h.header, TOL)) {
          hit.add(`h:${h.id}`);
          error(
            "edge-crosses-header",
            [route.id, h.id],
            `Route "${route.id}" crosses the header of "${h.id}".`,
          );
        }
    }
    const known = ends.get(route.id);
    const source = known?.source ?? endAt(p[0]!);
    const target = known?.target ?? endAt(p[p.length - 1]!);
    // An association has no sides: the direction it leaves and enters by stands in.
    const leave = (a: ProcPoint, b: ProcPoint) =>
      b.x > a.x ? "right" : b.x < a.x ? "left" : b.y > a.y ? "bottom" : "top";
    const sourceSide =
      route.kind === "next" ? route.sourceSide : leave(p[0]!, p[1]!);
    const targetSide =
      route.kind === "next"
        ? route.targetSide
        : leave(p[p.length - 1]!, p[p.length - 2]!);
    routeEnds[index] = {
      out: `${source ?? `?${route.id}`}:${sourceSide}`,
      in: `${target ?? `?${route.id}`}:${targetSide}`,
    };
    if (route.kind === "next") {
      const s = source ? stepById.get(source) : undefined;
      const t = target ? stepById.get(target) : undefined;
      if (s && !onSide(p[0]!, s.rect, route.sourceSide))
        error(
          "bad-endpoint",
          [route.id, s.id],
          `Route "${route.id}" does not start on the ${route.sourceSide} of "${s.id}".`,
        );
      if (t && !onSide(p[p.length - 1]!, t.rect, route.targetSide))
        error(
          "bad-endpoint",
          [route.id, t.id],
          `Route "${route.id}" does not end on the ${route.targetSide} of "${t.id}".`,
        );
      if (s && t) {
        if (s.id === t.id || t.layer <= s.layer)
          info(
            "back-edge",
            [route.id],
            `"${route.id}" is a back edge (a loop from layer ${s.layer} to ${t.layer}).`,
          );
        else
          for (let k = 0; k + 1 < p.length; k++) {
            const d = flowY ? p[k + 1]!.y - p[k]!.y : p[k + 1]!.x - p[k]!.x;
            if (d < -TOL) {
              error(
                "against-flow",
                [route.id],
                `Forward edge "${route.id}" runs against the flow (segment ${k}).`,
              );
              break;
            }
          }
      }
    } else {
      for (const [id, at] of [
        [source, p[0]!],
        [target, p[p.length - 1]!],
      ] as const)
        if (!id || !stepById.has(id) || !onBoundary(at, stepById.get(id)!.rect))
          error(
            "bad-endpoint",
            [route.id],
            `Association "${route.id}" does not end on its shapes.`,
          );
      if (p.length - 2 > 1)
        info(
          "association-bends",
          [route.id],
          `Association "${route.id}" bends ${p.length - 2} times (straight or one bend reads best).`,
        );
    }
  }
  for (let a = 0; a < routes.length; a++)
    for (let b = a + 1; b < routes.length; b++) {
      const [ra, rb] = [routes[a]!, routes[b]!];
      const n = crossings(ra.points, rb.points);
      if (n)
        info(
          "edge-crossing",
          [ra.id, rb.id],
          `"${ra.id}" and "${rb.id}" cross ${n} time${n === 1 ? "" : "s"}.`,
        );
      const [ea, eb] = [routeEnds[a], routeEnds[b]];
      if (!ea || !eb) continue;
      const run = longestSharedRun(ra.points, ea, rb.points, eb);
      if (run > OVERLAP_MIN)
        info(
          "edge-overlap",
          [ra.id, rb.id],
          `"${ra.id}" and "${rb.id}" share ${Math.round(run * 10) / 10} px of one line: drawn on top of each other they read as one.`,
        );
    }

  // Label overlaps.
  for (const l of labels)
    for (const s of steps)
      if (rectsOverlap(l.box, s.rect, TOL))
        error(
          "label-overlap",
          [l.id, s.id],
          `The label of "${l.id}" overlaps step "${s.id}".`,
        );
  for (let a = 0; a < labels.length; a++)
    for (let b = a + 1; b < labels.length; b++)
      if (rectsOverlap(labels[a]!.box, labels[b]!.box, TOL))
        error(
          "label-overlap",
          [labels[a]!.id, labels[b]!.id],
          `The labels of "${labels[a]!.id}" and "${labels[b]!.id}" overlap.`,
        );
  for (const l of labels)
    for (const h of headers)
      if (rectsOverlap(l.box, h.header, TOL))
        error(
          "label-overlap",
          [l.id, h.id],
          `The label of "${l.id}" overlaps the header of "${h.id}".`,
        );

  // Headers.
  for (const h of headers) {
    if (!rectInside(h.header, h.rect))
      error(
        "header-collision",
        [h.id],
        `The header of "${h.id}" leaves its band.`,
      );
    for (const s of steps)
      if (rectsOverlap(h.header, s.rect, TOL))
        error(
          "header-collision",
          [h.id, s.id],
          `Step "${s.id}" overlaps the header of "${h.id}".`,
        );
  }
  for (let a = 0; a < headers.length; a++)
    for (let b = a + 1; b < headers.length; b++)
      if (rectsOverlap(headers[a]!.header, headers[b]!.header, TOL))
        error(
          "header-collision",
          [headers[a]!.id, headers[b]!.id],
          `The headers of "${headers[a]!.id}" and "${headers[b]!.id}" overlap.`,
        );
  return issues;
}
