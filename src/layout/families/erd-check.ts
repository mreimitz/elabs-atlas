/**
 * DG-95 E2 — `checkErdGeometry`: what an ERD layout must satisfy, as data (like the lane-grid and
 * swimlane checks). Pure; it reads the layout and, for schema membership and anchors, the
 * compiled scene.
 *
 * Errors: overlapping cards; a card outside its schema frame or inside a frame it does not
 * belong to; overlapping frames; a relation end not on its anchor's vertical middle, on the
 * wrong border or with the wrong anchor for the detail mode; a first or last segment that is
 * not horizontal, runs into the card, or is shorter than `endStub`; a non-orthogonal segment
 * (`layered`); a self relation not on one side or with fewer than three segments; a route
 * through a card's interior (other than at its own ends), a schema frame's header strip, another
 * relation's self loop (its polyline's box and label) or another relation's label, in every
 * arrangement; a label over a card or another label, or away from its own route (more than
 * `LABEL_REACH` px off it; a self relation's may sit in the label column, `selfLabelPlaced`);
 * text outside its card; non-integer coordinates; a `size` that does not hold everything; scene
 * entities or relations without geometry.
 */
import {
  ERD_METRICS,
  type ErdLayout,
  type ErdPoint,
  type ErdRect,
  type ErdSide,
} from "../../spec/flow-spec/erd-layout";
import {
  HEADER_ANCHOR_Y,
  anchorKey,
  anchorSpread,
  endAnchor,
  readErdScene,
  type ErdScene,
} from "./erd-measure";
import {
  LABEL_PAD,
  LABEL_REACH,
  collinearOverlap,
  endZones,
  inflate,
  nearRoute,
  rectInside,
  selfLabelPlaced,
  rectsOverlap,
  segmentEntersRect,
} from "./erd-route";

const K = ERD_METRICS;

export type ErdGeometryIssueCode =
  | "missing"
  | "non-integer"
  | "card-overlap"
  | "card-outside-schema"
  | "card-in-foreign-schema"
  | "schema-overlap"
  | "anchor-mismatch"
  | "route-endpoint"
  | "route-stub"
  | "route-not-orthogonal"
  | "route-self"
  | "route-crosses-card"
  | "route-crosses-schema-header"
  | "route-crosses-loop"
  | "route-crosses-label"
  | "label-overlaps-card"
  | "label-overlap"
  | "label-overlaps-route"
  | "label-in-end-zone"
  | "label-off-route"
  | "route-overlap"
  | "text-outside-card"
  | "size";

export interface ErdGeometryIssue {
  code: ErdGeometryIssueCode;
  severity: "error" | "warning";
  /** The entity, schema or relation the issue is about. */
  id: string;
  message: string;
}

const isInt = (v: number) => Number.isInteger(v);
const rectInts = (r: ErdRect) =>
  isInt(r.x) && isInt(r.y) && isInt(r.width) && isInt(r.height);

/** Every issue of `layout` against its `scene` (empty: the layout meets the contract). */
export function checkErdGeometry(
  layout: ErdLayout,
  scene: ErdScene,
): ErdGeometryIssue[] {
  const issues: ErdGeometryIssue[] = [];
  const add = (
    code: ErdGeometryIssueCode,
    id: string,
    message: string,
    severity: "error" | "warning" = "error",
  ) => issues.push({ code, severity, id, message });
  const { entities, relations } = readErdScene(scene);
  const cardOf = new Map(layout.entities.map((e) => [e.id, e]));
  const frameOf = new Map(layout.schemas.map((s) => [s.id, s]));
  const routeOf = new Map(layout.relations.map((r) => [r.id, r]));
  const layered = layout.arrangement === "layered";

  for (const e of entities)
    if (!cardOf.has(e.id)) add("missing", e.id, "entity has no card");
  for (const r of relations)
    if (!routeOf.has(r.id)) add("missing", r.id, "relation has no route");

  // Integers.
  for (const e of layout.entities) {
    const boxes = [
      e.rect,
      e.header,
      e.accent,
      e.icon,
      e.title.box,
      ...e.rows.map((r) => r.rect),
    ];
    if (!boxes.every(rectInts))
      add("non-integer", e.id, "card geometry is not in whole px");
  }
  for (const s of layout.schemas)
    if (!rectInts(s.rect)) add("non-integer", s.id, "frame is not in whole px");
  for (const r of layout.relations) {
    if (!r.points.every((p) => isInt(p.x) && isInt(p.y)))
      add("non-integer", r.id, "route is not in whole px");
    if (r.label && !rectInts(r.label.box))
      add("non-integer", r.id, "label is not in whole px");
  }

  // Cards and frames.
  const cards = layout.entities;
  for (let i = 0; i < cards.length; i++)
    for (let j = i + 1; j < cards.length; j++)
      if (rectsOverlap(cards[i]!.rect, cards[j]!.rect))
        add("card-overlap", cards[i]!.id, `card overlaps ${cards[j]!.id}`);
  const frames = layout.schemas;
  for (let i = 0; i < frames.length; i++)
    for (let j = i + 1; j < frames.length; j++)
      if (rectsOverlap(frames[i]!.rect, frames[j]!.rect))
        add("schema-overlap", frames[i]!.id, `frame overlaps ${frames[j]!.id}`);
  for (const e of entities) {
    const card = cardOf.get(e.id);
    if (!card) continue;
    const own = e.data.schema ? frameOf.get(e.data.schema) : undefined;
    if (own) {
      const content = {
        x: own.rect.x,
        y: own.rect.y + K.schemaHeaderHeight,
        width: own.rect.width,
        height: own.rect.height - K.schemaHeaderHeight,
      };
      if (!rectInside(card.rect, content))
        add("card-outside-schema", e.id, `card is outside its frame ${own.id}`);
    }
    for (const f of frames)
      if (f !== own && rectsOverlap(card.rect, f.rect))
        add(
          "card-in-foreign-schema",
          e.id,
          `card overlaps the frame of ${f.id}`,
        );
    const texts = [
      card.title.box,
      ...(card.subtitle ? [card.subtitle.box] : []),
      ...card.hints.map((h) => h.rect),
      ...card.rows.flatMap((r) => [
        r.name.box,
        ...(r.type ? [r.type.box] : []),
      ]),
      ...(card.footer ? [card.footer.text.box] : []),
    ];
    if (!texts.every((t) => rectInside(t, card.rect)))
      add("text-outside-card", e.id, "text box leaves the card");
    // DG-116: a frame may widen its table past the cap.
    const maxWidth = card.frame
      ? Math.max(K.maxWidth, card.frame.width + 2 * K.paddingX)
      : K.maxWidth;
    if (card.rect.width < K.minWidth || card.rect.width > maxWidth)
      add(
        "text-outside-card",
        e.id,
        `card width ${card.rect.width} is outside ${K.minWidth}…${maxWidth}`,
      );
  }

  // Relations. A self loop's area: its polyline's box and its label.
  const loopAreas = layout.relations
    .filter((r) => {
      const e = relations.find((x) => x.id === r.id);
      return e !== undefined && e.source === e.target;
    })
    .map((r) => {
      const boxes = [
        ...r.points.map((p) => ({ x: p.x, y: p.y, width: 0, height: 0 })),
        ...(r.label ? [r.label.box] : []),
      ];
      const x = Math.min(...boxes.map((b) => b.x));
      const y = Math.min(...boxes.map((b) => b.y));
      return {
        id: r.id,
        owner: relations.find((x) => x.id === r.id)!.source,
        rect: {
          x,
          y,
          width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
          height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
        },
      };
    });
  // Ends that share one anchor on one side are spread around its middle, in relation order
  // (`anchorSpread`); a same-anchor self relation is the two-end case.
  const spreadOf = new Map<string, number>();
  {
    const groups = new Map<
      string,
      {
        anchor: (typeof layout.relations)[number]["sourceAnchor"];
        ends: string[];
      }
    >();
    for (const r of relations) {
      const route = routeOf.get(r.id);
      if (!route) continue;
      const ends = [
        [0, r.source, route.sourceSide, route.sourceAnchor],
        [1, r.target, route.targetSide, route.targetAnchor],
      ] as const;
      for (const [end, entity, side, anchor] of ends) {
        const key = anchorKey(entity, side, anchor);
        const group = groups.get(key) ?? { anchor, ends: [] };
        group.ends.push(`${r.id}\u0000${end}`);
        groups.set(key, group);
      }
    }
    for (const { anchor, ends } of groups.values()) {
      const offsets = anchorSpread(ends.length, anchor);
      ends.forEach((end, k) => spreadOf.set(end, offsets[k]!));
    }
  }
  const endCheck = (
    id: string,
    which: "source" | "target",
    point: ErdPoint,
    next: ErdPoint,
    side: ErdSide,
    entityId: string,
    column: string | undefined,
    anchor: (typeof layout.relations)[number]["sourceAnchor"],
    offset: number,
  ) => {
    const card = cardOf.get(entityId);
    if (!card) return;
    const entity = entities.find((e) => e.id === entityId)!;
    const expected = endAnchor(entity.data, column, layout.detail);
    if (
      expected.kind !== anchor.kind ||
      (expected.kind === "row" &&
        anchor.kind === "row" &&
        expected.column !== anchor.column)
    )
      add(
        "anchor-mismatch",
        id,
        `${which} anchors on ${anchor.kind} instead of ${expected.kind}`,
      );
    const row =
      anchor.kind === "row"
        ? card.rows.find((r) => r.column === anchor.column)
        : undefined;
    if (anchor.kind === "row" && !row)
      add("anchor-mismatch", id, `${which} row ${anchor.column} is not shown`);
    const middle = row
      ? row.rect.y + row.rect.height / 2
      : card.rect.y + HEADER_ANCHOR_Y;
    const x = side === "right" ? card.rect.x + card.rect.width : card.rect.x;
    if (point.x !== x || point.y !== middle + offset)
      add(
        "route-endpoint",
        id,
        `${which} end (${point.x}, ${point.y}) is not on the ${side} border at (${x}, ${middle + offset}): the anchor middle ${middle}, spread ${offset}`,
      );
    const out = side === "right" ? 1 : -1;
    if (next.y !== point.y || (next.x - point.x) * out < K.endStub)
      add(
        "route-stub",
        id,
        `${which} segment is not a horizontal run of ≥ ${K.endStub} px out of the ${side} border`,
      );
  };
  for (const r of relations) {
    const route = routeOf.get(r.id);
    if (!route) continue;
    const pts = route.points;
    if (pts.length < 2) {
      add("route-endpoint", r.id, "route has fewer than two points");
      continue;
    }
    const self = r.source === r.target;
    endCheck(
      r.id,
      "source",
      pts[0]!,
      pts[1]!,
      route.sourceSide,
      r.source,
      r.data.fromColumn,
      route.sourceAnchor,
      spreadOf.get(`${r.id}\u00000`) ?? 0,
    );
    endCheck(
      r.id,
      "target",
      pts[pts.length - 1]!,
      pts[pts.length - 2]!,
      route.targetSide,
      r.target,
      r.data.toColumn,
      route.targetAnchor,
      spreadOf.get(`${r.id}\u00001`) ?? 0,
    );
    if (self && (route.sourceSide !== route.targetSide || pts.length < 4))
      add(
        "route-self",
        r.id,
        "a self relation leaves and re-enters one side with at least three segments",
      );
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      if (layered && a.x !== b.x && a.y !== b.y)
        add(
          "route-not-orthogonal",
          r.id,
          `segment ${i} is not horizontal or vertical`,
        );
      for (const card of cards)
        if (segmentEntersRect(a, b, card.rect))
          add(
            "route-crosses-card",
            r.id,
            `segment ${i} passes through ${card.id}`,
          );
      for (const frame of frames)
        if (segmentEntersRect(a, b, frame.header))
          add(
            "route-crosses-schema-header",
            r.id,
            `segment ${i} passes through the header strip of ${frame.id}`,
          );
      for (const loop of loopAreas) {
        // A card's own loops nest inside each other by design.
        if (loop.id === r.id || (self && loop.owner === r.source)) continue;
        if (segmentEntersRect(a, b, loop.rect))
          add(
            "route-crosses-loop",
            r.id,
            `segment ${i} passes through the self loop ${loop.id}`,
          );
      }
      for (const other of layout.relations)
        if (
          other.id !== r.id &&
          other.label &&
          segmentEntersRect(a, b, other.label.box)
        )
          add(
            "route-crosses-label",
            r.id,
            `segment ${i} passes through the label of ${other.id}`,
          );
    }
  }

  // Routes sharing a run: a collinear overlap longer than a stub hides which line is which.
  const segs = layout.relations.flatMap((r) =>
    r.points.slice(1).map((b, i) => ({ id: r.id, a: r.points[i]!, b })),
  );
  const reported = new Set<string>();
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i]!;
      const t = segs[j]!;
      if (s.id === t.id) continue;
      const pair = `${s.id}\u0000${t.id}`;
      if (reported.has(pair)) continue;
      const shared = collinearOverlap(s.a, s.b, t.a, t.b);
      if (shared > K.endStub) {
        reported.add(pair);
        add(
          "route-overlap",
          s.id,
          `runs ${Math.round(shared)} px along ${t.id}`,
        );
      }
    }

  // Labels: clear of every route but their own (the pill around the text included), and of
  // every route's end zones.
  const zones = layout.relations.flatMap((r) =>
    endZones(r.points, r.sourceSide, r.targetSide).map((z) => ({
      id: r.id,
      z,
    })),
  );
  for (const r of layout.relations) {
    if (!r.label) continue;
    const pill = inflate(r.label.box, LABEL_PAD);
    for (const other of layout.relations) {
      if (other.id === r.id) continue;
      if (
        other.points.some(
          (p, i) => i > 0 && segmentEntersRect(other.points[i - 1]!, p, pill),
        )
      )
        add(
          "label-overlaps-route",
          r.id,
          `label lies on the route of ${other.id}`,
        );
    }
    for (const { id, z } of zones)
      if (rectsOverlap(r.label.box, z))
        add("label-in-end-zone", r.id, `label lies in an end zone of ${id}`);
    // On its own route: the pill touches it or lies within `LABEL_REACH` px. A self relation's
    // label may instead sit in the label column beside all of its card's loops.
    const rel = relations.find((x) => x.id === r.id);
    const self = rel !== undefined && rel.source === rel.target;
    const placed = self
      ? selfLabelPlaced(
          r.points,
          layout.relations
            .filter((o) => {
              const e = relations.find((x) => x.id === o.id);
              return e?.source === rel.source && e.target === rel.source;
            })
            .map((o) => o.points),
          pill,
        )
      : nearRoute(r.points, pill);
    if (!placed)
      add(
        "label-off-route",
        r.id,
        self
          ? `label is neither on its loop nor in the label column beside it`
          : `label is more than ${LABEL_REACH} px off its own route`,
      );
  }

  // Labels.
  const labels = layout.relations.filter((r) => r.label);
  for (const r of labels) {
    const box = r.label!.box;
    for (const card of cards)
      if (rectsOverlap(box, card.rect))
        add("label-overlaps-card", r.id, `label overlaps ${card.id}`);
  }
  for (let i = 0; i < labels.length; i++)
    for (let j = i + 1; j < labels.length; j++)
      if (rectsOverlap(labels[i]!.label!.box, labels[j]!.label!.box))
        add(
          "label-overlap",
          labels[i]!.id,
          `label overlaps the label of ${labels[j]!.id}`,
        );

  // Size.
  const all: ErdRect = {
    x: 0,
    y: 0,
    width: layout.size.width,
    height: layout.size.height,
  };
  const inside = (r: ErdRect) => rectInside(r, all);
  const outside =
    cards.some((c) => !inside(c.rect)) ||
    frames.some((f) => !inside(f.rect)) ||
    layout.relations.some(
      (r) =>
        r.points.some(
          (p) => !inside({ x: p.x, y: p.y, width: 0, height: 0 }),
        ) ||
        (r.label !== undefined && !inside(r.label.box)),
    );
  if (outside)
    add(
      "size",
      "layout",
      "size does not hold every card, frame, route and label",
    );
  return issues;
}

/**
 * DG-95 E7 — a measurement, not a contract rule: the proper crossings between the routes of two
 * different relations (each pair of segments that cross at a point inside both). Touching at an
 * end or a bend, and collinear runs (`route-overlap`), are not crossings, so two ends spread on
 * one anchor never count. Returns the crossing pairs as `a × b`, relation order, sorted.
 */
export function routeCrossings(layout: ErdLayout): string[] {
  const turn = (a: ErdPoint, b: ErdPoint, c: ErdPoint) =>
    Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  const cross = (a: ErdPoint, b: ErdPoint, c: ErdPoint, d: ErdPoint) =>
    turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
  const out: string[] = [];
  const routes = layout.relations;
  for (let i = 0; i < routes.length; i++)
    for (let j = i + 1; j < routes.length; j++) {
      const p = routes[i]!.points;
      const q = routes[j]!.points;
      for (let s = 1; s < p.length; s++)
        for (let t = 1; t < q.length; t++)
          if (cross(p[s - 1]!, p[s]!, q[t - 1]!, q[t]!))
            out.push(`${routes[i]!.id} × ${routes[j]!.id}`);
    }
  return out.sort();
}
