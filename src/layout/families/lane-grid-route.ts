import {
  protocolLabelSize,
  withProtocolSize,
  type ProtocolData,
} from "../../edges/protocol-label-size";
/**
 * DG-93 D1 — `lane-grid` arrow routing: straight or single-bend orthogonal between nearest
 * sides, or a channel route through reserved rows; ports spread on shared sides; label anchors.
 */
import {
  LANE_GRID_METRICS,
  type LaneGridArrow,
  type LaneGridArrowRoute,
  type LaneGridPoint,
  type LaneGridRect,
  type LaneGridRegion,
  type LaneGridRegionBox,
  type LaneGridSide,
  type LaneGridTileBox,
} from "./lane-grid-model";
import {
  commonParent,
  rect,
  tw,
  type Entry,
  type Item,
} from "./lane-grid-util";

const K = LANE_GRID_METRICS;

export interface RouteContext {
  regions: LaneGridRegionBox[];
  tiles: LaneGridTileBox[];
  regionBoxOf: Map<LaneGridRegion, LaneGridRegionBox>;
  channelOf: Map<
    string,
    { region: LaneGridRegion; row: number; from: number; to: number }
  >;
}

const right = (r: LaneGridRect) => r.x + r.width;
const bottom = (r: LaneGridRect) => r.y + r.height;
const cx = (r: LaneGridRect) => r.x + Math.floor(r.width / 2);
const cy = (r: LaneGridRect) => r.y + Math.floor(r.height / 2);

/** Does an axis-parallel segment pass through the interior of `r`? */
export function segmentCrosses(
  a: LaneGridPoint,
  b: LaneGridPoint,
  r: LaneGridRect,
): boolean {
  const inside = (v: number, lo: number, hi: number) => v > lo && v < hi;
  if (a.y === b.y)
    return (
      inside(a.y, r.y, bottom(r)) &&
      Math.min(Math.max(a.x, b.x), right(r)) -
        Math.max(Math.min(a.x, b.x), r.x) >
        0
    );
  if (a.x === b.x)
    return (
      inside(a.x, r.x, right(r)) &&
      Math.min(Math.max(a.y, b.y), bottom(r)) -
        Math.max(Math.min(a.y, b.y), r.y) >
        0
    );
  return false;
}

export function routeArrows(
  arrows: readonly LaneGridArrow[],
  index: Map<string, Entry>,
  ctx: RouteContext,
): { arrows: LaneGridArrowRoute[]; unrouted: string[] } {
  const rectOf = new Map<string, LaneGridRect>();
  for (const box of ctx.regions)
    if (!rectOf.has(box.id)) rectOf.set(box.id, box.rect);
  for (const box of ctx.tiles)
    if (!rectOf.has(box.id)) rectOf.set(box.id, box.rect);
  const unrouted: string[] = [];
  /** Tiles an arrow may touch: its ends, what they contain, what contains them. */
  const related = (id: string) => {
    const entry = index.get(id)!;
    const ids = new Set<string>([id, ...entry.path.map((r) => r.id)]);
    const visit = (item: Item) => {
      ids.add(item.id);
      if (item.item === "region") item.children.forEach(visit);
    };
    visit(entry.item);
    return ids;
  };
  const crossings = (points: LaneGridPoint[], skip: Set<string>) => {
    let count = 0;
    for (const tile of ctx.tiles) {
      if (skip.has(tile.id)) continue;
      for (let i = 0; i + 1 < points.length; i++)
        if (segmentCrosses(points[i]!, points[i + 1]!, tile.rect)) {
          count += 1;
          break;
        }
    }
    return count;
  };

  interface Plan {
    arrow: LaneGridArrow;
    a: LaneGridRect;
    b: LaneGridRect;
    kind: "straight" | "elbow" | "channel";
    fromSide: LaneGridSide;
    toSide: LaneGridSide;
    /** elbow: horizontal first. */
    hFirst: boolean;
  }
  const plans: Plan[] = [];
  for (const arrow of arrows) {
    const ea = index.get(arrow.from);
    const eb = index.get(arrow.to);
    const a = rectOf.get(arrow.from);
    const b = rectOf.get(arrow.to);
    if (
      !ea ||
      !eb ||
      !a ||
      !b ||
      arrow.from === arrow.to ||
      (ea.item.item !== "region" && ea.item.item !== "tile") ||
      (eb.item.item !== "region" && eb.item.item !== "tile") ||
      !commonParent(ea, eb)
    ) {
      unrouted.push(arrow.id);
      continue;
    }
    const channel = ctx.channelOf.get(arrow.id);
    if (channel) {
      const forward = channel.to > channel.from;
      plans.push({
        arrow,
        a,
        b,
        kind: "channel",
        fromSide: forward ? "right" : "left",
        toSide: forward ? "left" : "right",
        hFirst: true,
      });
      continue;
    }
    const hSep = right(a) <= b.x ? 1 : right(b) <= a.x ? -1 : 0;
    const vSep = bottom(a) <= b.y ? 1 : bottom(b) <= a.y ? -1 : 0;
    const yShared = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);
    const xShared = Math.min(right(a), right(b)) - Math.max(a.x, b.x);
    const route = arrow.route ?? "auto";
    const straightH = hSep !== 0 && yShared >= K.STRAIGHT_MIN_SPAN;
    const straightV = vSep !== 0 && xShared >= K.STRAIGHT_MIN_SPAN;
    const straight = (): Plan | null =>
      straightH
        ? {
            arrow,
            a,
            b,
            kind: "straight",
            fromSide: hSep > 0 ? "right" : "left",
            toSide: hSep > 0 ? "left" : "right",
            hFirst: true,
          }
        : straightV
          ? {
              arrow,
              a,
              b,
              kind: "straight",
              fromSide: vSep > 0 ? "bottom" : "top",
              toSide: vSep > 0 ? "top" : "bottom",
              hFirst: false,
            }
          : null;
    if (route !== "elbow") {
      const plan = straight();
      if (plan) {
        plans.push(plan);
        continue;
      }
    }
    const hValid =
      (cx(b) < a.x || cx(b) > right(a)) && (cy(a) < b.y || cy(a) > bottom(b));
    const vValid =
      (cx(a) < b.x || cx(a) > right(b)) && (cy(b) < a.y || cy(b) > bottom(a));
    const hPlan: Plan = {
      arrow,
      a,
      b,
      kind: "elbow",
      fromSide: cx(b) > cx(a) ? "right" : "left",
      toSide: cy(a) < cy(b) ? "top" : "bottom",
      hFirst: true,
    };
    const vPlan: Plan = {
      arrow,
      a,
      b,
      kind: "elbow",
      fromSide: cy(b) > cy(a) ? "bottom" : "top",
      toSide: cx(a) < cx(b) ? "left" : "right",
      hFirst: false,
    };
    if (hValid || vValid) {
      const skip = new Set([...related(arrow.from), ...related(arrow.to)]);
      const hCross = hValid
        ? crossings(elbowPoints(hPlan, cy(a), cx(b)), skip)
        : Infinity;
      const vCross = vValid
        ? crossings(elbowPoints(vPlan, cx(a), cy(b)), skip)
        : Infinity;
      plans.push(hCross <= vCross ? hPlan : vPlan);
      continue;
    }
    const fallback = straight();
    if (fallback) plans.push(fallback);
    else unrouted.push(arrow.id);
  }

  // Ports: arrows sharing a side of a box spread along it; straight pairs spread in their span.
  const sideGroups = new Map<string, { plan: Plan; end: "a" | "b" }[]>();
  const straightGroups = new Map<string, Plan[]>();
  for (const plan of plans) {
    if (plan.kind === "straight") {
      const axis =
        plan.fromSide === "left" || plan.fromSide === "right" ? "h" : "v";
      const key = `${[plan.arrow.from, plan.arrow.to].sort().join("\0")}\0${axis}`;
      straightGroups.set(key, [...(straightGroups.get(key) ?? []), plan]);
      continue;
    }
    for (const end of ["a", "b"] as const) {
      const id = end === "a" ? plan.arrow.from : plan.arrow.to;
      const side = end === "a" ? plan.fromSide : plan.toSide;
      const key = `${id}\0${side}`;
      sideGroups.set(key, [...(sideGroups.get(key) ?? []), { plan, end }]);
    }
  }
  const port = new Map<string, number>();
  const portKey = (plan: Plan, end: "a" | "b") => `${plan.arrow.id}\0${end}`;
  for (const group of sideGroups.values()) {
    const along = (side: LaneGridSide) => side === "left" || side === "right";
    const other = ({ plan, end }: { plan: Plan; end: "a" | "b" }) => {
      const r = end === "a" ? plan.b : plan.a;
      const side = end === "a" ? plan.fromSide : plan.toSide;
      return along(side) ? cy(r) : cx(r);
    };
    group.sort(
      (p, q) =>
        other(p) - other(q) ||
        (p.plan.arrow.id < q.plan.arrow.id
          ? -1
          : p.plan.arrow.id > q.plan.arrow.id
            ? 1
            : 0),
    );
    group.forEach((member, k) => {
      const r = member.end === "a" ? member.plan.a : member.plan.b;
      const side =
        member.end === "a" ? member.plan.fromSide : member.plan.toSide;
      const vertical = along(side);
      const start = (vertical ? r.y : r.x) + K.PORT_INSET;
      const length = Math.max(
        0,
        (vertical ? r.height : r.width) - K.PORT_INSET * 2,
      );
      port.set(
        portKey(member.plan, member.end),
        start + Math.round(((k + 1) / (group.length + 1)) * length),
      );
    });
  }
  const labelWidthOf = (group: readonly Plan[]) =>
    Math.max(
      0,
      ...group.map(
        ({ arrow }) =>
          withProtocolSize(arrow, {
            width: arrow.label
              ? Math.min(K.LABEL_MAX_W, tw(arrow.label) + K.LABEL_PAD_X)
              : 0,
            height: arrow.label ? K.LABEL_H : 0,
          }).width,
      ),
    );
  /**
   * DG-121: a vertical arrow between two neighbouring children of one `equalGapsAmong` group
   * (consecutive layers) belongs to that group's gutters; null otherwise.
   */
  const gutterParentOf = (plan: Plan): LaneGridRegion | null => {
    if (plan.fromSide === "left" || plan.fromSide === "right") return null;
    const ea = index.get(plan.arrow.from);
    const eb = index.get(plan.arrow.to);
    const common = ea && eb ? commonParent(ea, eb) : null;
    const among = common?.region.equalGapsAmong;
    if (!common || !among || Math.abs(common.from - common.to) !== 1)
      return null;
    const { children } = common.region;
    return children[common.from]?.id === plan.arrow.from &&
      children[common.to]?.id === plan.arrow.to &&
      among.includes(plan.arrow.from) &&
      among.includes(plan.arrow.to)
      ? common.region
      : null;
  };
  /** The widest label across each gutter group, so every layer chip centres on one x. */
  const gutterLabelWidth = new Map<LaneGridRegion, number>();
  for (const group of straightGroups.values()) {
    const parent = gutterParentOf(group[0]!);
    if (parent)
      gutterLabelWidth.set(
        parent,
        Math.max(gutterLabelWidth.get(parent) ?? 0, labelWidthOf(group)),
      );
  }
  for (const group of straightGroups.values()) {
    group.sort((p, q) =>
      p.arrow.id < q.arrow.id ? -1 : p.arrow.id > q.arrow.id ? 1 : 0,
    );
    const gutterParent = gutterParentOf(group[0]!);
    group.forEach((plan, k) => {
      const horizontal = plan.fromSide === "left" || plan.fromSide === "right";
      const lo = horizontal
        ? Math.max(plan.a.y, plan.b.y)
        : Math.max(plan.a.x, plan.b.x);
      const hi = horizontal
        ? Math.min(bottom(plan.a), bottom(plan.b))
        : Math.min(right(plan.a), right(plan.b));
      // Region relationships belong to the layer boundary, not to its middle child. Route
      // them beside the leading header inset. Tile-to-tile arrows keep centered ports.
      const regionPair =
        index.get(plan.arrow.from)?.item.item === "region" &&
        index.get(plan.arrow.to)?.item.item === "region";
      const layerLabelWidth = gutterParent
        ? gutterLabelWidth.get(gutterParent)!
        : labelWidthOf(group);
      // The leading strip also carries walkthrough markers. Keep the entire label beyond
      // that strip, not merely its anchor; long labels must remain inside the shared span.
      const layerInset = K.HEADER_CHROME_X + K.PORT_INSET + layerLabelWidth / 2;
      const at =
        !horizontal && regionPair
          ? lo +
            Math.min(
              Math.max((hi - lo) / 2, layerInset),
              layerInset + k * (layerLabelWidth + K.PORT_INSET),
              Math.max(
                (hi - lo) / 2,
                hi - lo - layerLabelWidth / 2 - K.PORT_INSET,
              ),
            )
          : lo + Math.round(((k + 1) / (group.length + 1)) * (hi - lo));
      port.set(portKey(plan, "a"), at);
      port.set(portKey(plan, "b"), at);
    });
  }

  // Channel tracks: per gap, the channel arrows using it, by id.
  const tracks = new Map<string, string[]>();
  const gapUse = (plan: Plan) => {
    const channel = ctx.channelOf.get(plan.arrow.id)!;
    const forward = channel.to > channel.from;
    return {
      out: forward ? channel.from : channel.from - 1,
      in: forward ? channel.to - 1 : channel.to,
      channel,
    };
  };
  for (const plan of [...plans]
    .filter((p) => p.kind === "channel")
    .sort((p, q) =>
      p.arrow.id < q.arrow.id ? -1 : p.arrow.id > q.arrow.id ? 1 : 0,
    )) {
    const use = gapUse(plan);
    for (const gap of new Set([use.out, use.in])) {
      const key = `${use.channel.region.id}\0${gap}`;
      tracks.set(key, [...(tracks.get(key) ?? []), plan.arrow.id]);
    }
  }

  const routes: LaneGridArrowRoute[] = plans.map((plan) => {
    const pa = port.get(portKey(plan, "a"))!;
    const pb = port.get(portKey(plan, "b"))!;
    let points: LaneGridPoint[];
    if (plan.kind === "straight") {
      points =
        plan.fromSide === "right"
          ? [
              { x: right(plan.a), y: pa },
              { x: plan.b.x, y: pb },
            ]
          : plan.fromSide === "left"
            ? [
                { x: plan.a.x, y: pa },
                { x: right(plan.b), y: pb },
              ]
            : plan.fromSide === "bottom"
              ? [
                  { x: pa, y: bottom(plan.a) },
                  { x: pb, y: plan.b.y },
                ]
              : [
                  { x: pa, y: plan.a.y },
                  { x: pb, y: bottom(plan.b) },
                ];
    } else if (plan.kind === "elbow") points = elbowPoints(plan, pa, pb);
    else {
      const use = gapUse(plan);
      const box = ctx.regionBoxOf.get(use.channel.region)!;
      const trackX = (gap: number) => {
        const g = box.gaps[gap]!.rect;
        const key = `${box.id}\0${gap}`;
        return (
          g.x +
          g.width -
          K.TRACK_INSET -
          (tracks.get(key) ?? []).indexOf(plan.arrow.id) * K.TRACK_STEP
        );
      };
      const xOut = trackX(use.out);
      const xIn = trackX(use.in);
      const y = box.channels[use.channel.row]!;
      const forward = plan.fromSide === "right";
      points = [
        { x: forward ? right(plan.a) : plan.a.x, y: pa },
        { x: xOut, y: pa },
        { x: xOut, y },
        { x: xIn, y },
        { x: xIn, y: pb },
        { x: forward ? plan.b.x : right(plan.b), y: pb },
      ];
    }
    // A row/stack/hub is normally frameless. Its relationship needs an explicit whole-group
    // boundary, otherwise a tip on the row's bottom reads as a link to just the nearest child.
    const frameless = (id: string) => {
      const item = index.get(id)?.item;
      return (
        item?.item === "region" && ["row", "stack", "hub"].includes(item.type)
      );
    };
    const scopeEnds =
      plan.kind === "straight"
        ? [frameless(plan.arrow.from), frameless(plan.arrow.to)]
        : [false, false];
    const count = scopeEnds.filter(Boolean).length;
    const start = points[0]!;
    const end = points[points.length - 1]!;
    const distance = Math.abs(start.x - end.x) + Math.abs(start.y - end.y);
    const scopeOffset = count
      ? Math.min(
          8,
          Math.max(
            0,
            (distance -
              withProtocolSize(plan.arrow, {
                width: 0,
                height: plan.arrow.label ? K.LABEL_H : 0,
              }).height -
              8) /
              count,
          ),
        )
      : 0;
    const scope = (
      r: LaneGridRect,
      side: LaneGridSide,
      endpoint: LaneGridPoint,
    ) => {
      const horizontal = side === "top" || side === "bottom";
      const sign = side === "top" || side === "left" ? -1 : 1;
      const edge = horizontal ? endpoint.y : endpoint.x;
      const outside = edge + sign * scopeOffset;
      if (horizontal) {
        endpoint.y = outside;
        return [
          { x: r.x, y: edge },
          { x: r.x, y: outside },
          { x: right(r), y: outside },
          { x: right(r), y: edge },
        ];
      }
      endpoint.x = outside;
      return [
        { x: edge, y: r.y },
        { x: outside, y: r.y },
        { x: outside, y: bottom(r) },
        { x: edge, y: bottom(r) },
      ];
    };
    const fromScope = scopeEnds[0]
      ? scope(plan.a, plan.fromSide, start)
      : undefined;
    const toScope = scopeEnds[1] ? scope(plan.b, plan.toSide, end) : undefined;
    return {
      id: plan.arrow.id,
      from: plan.arrow.from,
      to: plan.arrow.to,
      kind: plan.kind,
      fromSide: plan.fromSide,
      toSide: plan.toSide,
      points,
      ...(fromScope ? { fromScope } : {}),
      ...(toScope ? { toScope } : {}),
      label:
        plan.arrow.label || protocolLabelSize(plan.arrow)
          ? labelFor(plan.arrow.label ?? "", points, plan.arrow)
          : null,
    };
  });
  return { arrows: routes, unrouted };
}

function elbowPoints(
  plan: {
    a: LaneGridRect;
    b: LaneGridRect;
    fromSide: LaneGridSide;
    toSide: LaneGridSide;
    hFirst: boolean;
  },
  pa: number,
  pb: number,
): LaneGridPoint[] {
  const { a, b } = plan;
  if (plan.hFirst) {
    const x0 = plan.fromSide === "right" ? right(a) : a.x;
    const y1 = plan.toSide === "top" ? b.y : bottom(b);
    return [
      { x: x0, y: pa },
      { x: pb, y: pa },
      { x: pb, y: y1 },
    ];
  }
  const y0 = plan.fromSide === "bottom" ? bottom(a) : a.y;
  const x1 = plan.toSide === "left" ? b.x : right(b);
  return [
    { x: pa, y: y0 },
    { x: pa, y: pb },
    { x: x1, y: pb },
  ];
}

function labelFor(
  text: string,
  points: LaneGridPoint[],
  protocol: ProtocolData,
) {
  const segments = points.slice(1).map((to, i) => ({ from: points[i]!, to }));
  const length = (s: { from: LaneGridPoint; to: LaneGridPoint }) =>
    Math.abs(s.to.x - s.from.x) + Math.abs(s.to.y - s.from.y);
  const horizontal = segments.filter((s) => s.from.y === s.to.y);
  const pool = horizontal.length ? horizontal : segments;
  let chosen = pool[0]!;
  for (const s of pool) if (length(s) > length(chosen)) chosen = s;
  const x = Math.floor((chosen.from.x + chosen.to.x) / 2);
  const y = Math.floor((chosen.from.y + chosen.to.y) / 2);
  const maxWidth = horizontal.length
    ? Math.min(K.LABEL_MAX_W, Math.max(0, length(chosen) - 12))
    : K.LABEL_MAX_W;
  const size = withProtocolSize(protocol, {
    width: text ? Math.min(maxWidth, tw(text) + K.LABEL_PAD_X) : 0,
    height: text ? K.LABEL_H : 0,
  });
  const width = size.width;
  return {
    text,
    x,
    y,
    maxWidth: Math.max(maxWidth, width),
    rect: rect(
      x - Math.floor(width / 2),
      y - size.height / 2,
      width,
      size.height,
    ),
  };
}
