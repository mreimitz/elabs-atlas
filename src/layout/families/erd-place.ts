import {
  protocolLabelSize,
  withProtocolSize,
} from "../../edges/protocol-label-size";
/**
 * DG-95 E2 — the engine of the ERD family: the model (measured cards, anchored relation ends,
 * labels), the three arrangements and the assembly of `ErdLayout`. Pure, React-free and
 * deterministic: the same scene, view and measure give deep-equal output.
 *
 * - `layered` (default): ELK layered, orthogonal routing, schemas as compound nodes
 *   (`hierarchyHandling: INCLUDE_CHILDREN`). Each relation end is an ELK port on the card's left
 *   or right border at its anchor's vertical middle. Ports use `FIXED_POS`, not the item's
 *   `FIXED_SIDE`: `FIXED_SIDE` lets ELK reorder and re-space ports along a side, which would
 *   detach a relation from its column row; `FIXED_POS` pins each port at the row's exact point.
 *   Sides are chosen from a first pass without ports (each end faces the other card, or both ends
 *   share the side towards the other when the cards overlap across the flow), then ELK runs with
 *   the ports; a third pass runs only if the second moved a card past the other end. ELK's routes
 *   are then snapped to the contract (`fixEnds`): exact anchor points, horizontal end stubs of at
 *   least `endStub` (ELK keeps `edgeNodeBetweenLayers` = `endStub` and `edgeNode` = `endStub`
 *   between routes and cards, so a stub rarely needs moving). Self relations are not given to
 *   ELK: a card with self loops gets room on its right in the ELK box, and the family draws each
 *   loop there (a C on the right border; `ERD_METRICS.selfSplit` parts two ends on one anchor).
 *   An end whose run would cross a card's loops or their labels leaves by the left border
 *   (`avoidLoops`). ELK places the other labels on their routes (`edgeLabels.inline`).
 * - `stress`: ELK stress per schema, then over the schema frames and top-level cards; overlaps
 *   removed by a deterministic push (cards keep `SPREAD_GAP` between them, which keeps every end
 *   stub outside other cards); routes are stubs plus one straight segment where that is clear.
 * - `star`: `layoutGraph({ algorithm: "concentric" })` from `@elabs-ai/components-flow` with the
 *   centre entity as `centerId` gives the rings (hops from the centre). E7 chooses the angles so
 *   the routes need not cross: ring 1 is two fans, left and right of the centre, ordered by the
 *   centre's rows; outer rings keep the even spacing, turned to follow their inner neighbours
 *   (`placeStar`). The ring radius is the smallest that keeps every card `SPREAD_GAP` from every
 *   other and every ring-1 card horizontally clear of the centre (positions scale linearly with
 *   the radius, so a binary search finds it). Schema frames are not drawn: ring placement
 *   scatters a schema's entities, so a frame would cover other cards (the subtitle still names
 *   the schema). A relation between the centre and ring 1 is an orthogonal route of at most two
 *   bends, facing sides at both ends (`starRoutes`); the rest are routed as in `stress`. Ring
 *   positions are footprint centres (card plus loop room), the boxes the spacing kept apart.
 * - Every arrangement then ends in `finishRoutes`: a route through a card, a header strip, a
 *   self loop or a label is re-drawn around them (erd-repair.ts), and every label is placed
 *   clear of cards, header strips, loops, other labels and other routes.
 */
import { layoutGraph, type Edge, type Node } from "../../compat/flow";
import type {
  ErdArrangement,
  ErdDetail,
  ErdRelationData,
} from "../../spec/flow-spec/erd";
import {
  ERD_METRICS,
  type ErdAnchor,
  type ErdEntityGeometry,
  type ErdLayout,
  type ErdLayoutDirection,
  type ErdPoint,
  type ErdRect,
  type ErdRelationRoute,
  type ErdSchemaGeometry,
  type ErdSide,
  type ErdText,
} from "../../spec/flow-spec/erd-layout";
import { loadElk } from "../run-elk";
import {
  headerOf,
  repairRoutes,
  separateRuns,
  type RepairRoute,
  type RepairScene,
} from "./erd-repair";
import {
  anchorY,
  buildCard,
  estimateErdMeasure,
  moveRect,
  moveText,
  placeCard,
  placeText,
  readErdScene,
  ERD_TEXT,
  endAnchor,
  anchorKey,
  anchorSpread,
  type ErdCard,
  type ErdScene,
  type ErdTextMeasure,
  type SceneSchema,
} from "./erd-measure";
import {
  LABEL_PAD,
  LABEL_REACH,
  LOOP_LABEL_GAP,
  LOOP_STEP,
  fixEnds,
  nearRoute,
  outward,
  placeLabel,
  rectsOverlap,
  segmentEntersRect,
  endZones,
  selfLabelPlaced,
  selfLoop,
  simplify,
  straightRoute,
} from "./erd-route";

const K = ERD_METRICS;

/** Longest label text before it is shortened with "…". */
const LABEL_MAX = 160;
/** Room past a self loop's label, kept clear of the next card or route. */
const LOOP_CLEAR = 12;
/** Least distance between two cards (or a card and a frame) in `stress` and `star`. */
export const SPREAD_GAP = 80;
/**
 * Refine 2: extra room between a schema frame's header strip and its first cards. Routes that
 * enter a frame beside its header run here (the strip itself is closed to them), on parallel
 * tracks 10 px apart (erd-repair.ts).
 */
export const SCHEMA_ROUTE_BAND = 32;
/**
 * Refine 2: least distance between schema frames and top-level cards in `stress`. The routes
 * between schemas run in these corridors; at least six parallel tracks fit (erd-repair.ts).
 */
export const UNIT_GAP = 96;
/** ELK spacing (layered). */
const NODE_GAP = 40;
const LAYER_GAP = 64;
const SCHEMA_TITLE_X = 12;

// ── View and model ───────────────────────────────────────────────────────────────────

/** What the layout reads beside the scene (an `ErdCompileView` fits). */
export interface ErdLayoutView {
  direction?: ErdLayoutDirection;
  detail?: ErdDetail;
  arrangement?: ErdArrangement;
  center?: string;
}

interface ModelRelation {
  id: string;
  source: string;
  target: string;
  data: ErdRelationData;
  sourceAnchor: ErdAnchor;
  targetAnchor: ErdAnchor;
  /** Card-local y of each end's anchor middle. */
  baseSourceY: number;
  baseTargetY: number;
  /** Card-local y of each end: the anchor middle, spread when ends share it (`spreadEnds`). */
  sourceY: number;
  targetY: number;
  self: boolean;
  /** The label's fitted text (box at the origin) and its pill size. */
  label?: { text: ErdText; width: number; height: number };
}

interface ModelSchema {
  id: string;
  title: string;
  members: string[];
}

export interface ErdModel {
  direction: ErdLayoutDirection;
  detail: ErdDetail;
  arrangement: ErdArrangement;
  center?: string;
  schemas: ModelSchema[];
  cards: ErdCard[];
  cardById: Map<string, ErdCard>;
  schemaOf: Map<string, string>;
  relations: ModelRelation[];
  /** Entity id → room on its right for its self loops (0: none). */
  loopRoom: Map<string, number>;
  /** Self relation id → its loop's reach and its label pill's top-left (card-local). */
  loops: Map<string, { reach: number; label?: ErdPoint }>;
  /** Entity id → the card-local y band its loops and their labels take on its right. */
  loopBand: Map<string, { top: number; bottom: number }>;
  measure: ErdTextMeasure;
}

/** Everything the layout knows before it places anything: cards and labels are measured here. */
export function buildErdModel(
  scene: ErdScene,
  view: ErdLayoutView,
  measure: ErdTextMeasure = estimateErdMeasure,
): ErdModel {
  const detail = view.detail ?? "columns";
  const { schemas, entities, relations } = readErdScene(scene);
  const schemaById = new Map<string, SceneSchema>(
    schemas.map((s) => [s.id, s]),
  );
  const cards = entities.map((e) =>
    buildCard(
      e.id,
      e.data,
      detail,
      // Framed arrangements already label the enclosing schema. Keep the subtitle only
      // when there is no frame (star or an unresolved schema); accessible names retain it.
      e.data.schema &&
        (view.arrangement === "star" || !schemaById.has(e.data.schema))
        ? (schemaById.get(e.data.schema)?.data.title ?? e.data.schema)
        : undefined,
      measure,
    ),
  );
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const schemaOf = new Map<string, string>();
  for (const e of entities)
    if (e.data.schema && schemaById.has(e.data.schema))
      schemaOf.set(e.id, e.data.schema);
  const modelSchemas = schemas.map((s) => ({
    id: s.id,
    title: s.data.title,
    members: entities
      .filter((e) => schemaOf.get(e.id) === s.id)
      .map((e) => e.id),
  }));
  const rels: ModelRelation[] = relations.map((r) => {
    const sourceCard = cardById.get(r.source)!;
    const targetCard = cardById.get(r.target)!;
    const sourceAnchor = endAnchor(sourceCard.data, r.data.fromColumn, detail);
    const targetAnchor = endAnchor(targetCard.data, r.data.toColumn, detail);
    const sourceY = anchorY(sourceCard, sourceAnchor);
    const targetY = anchorY(targetCard, targetAnchor);
    const self = r.source === r.target;
    const rel: ModelRelation = {
      id: r.id,
      source: r.source,
      target: r.target,
      data: r.data,
      sourceAnchor,
      targetAnchor,
      baseSourceY: sourceY,
      baseTargetY: targetY,
      sourceY,
      targetY,
      self,
    };
    if (r.data.label || protocolLabelSize(r.data)) {
      const text = placeText(
        measure,
        "meta",
        r.data.label ?? "",
        LABEL_PAD,
        LABEL_PAD,
        LABEL_MAX,
      );
      text.box = {
        ...text.box,
        ...withProtocolSize(r.data, {
          width: text.box.width,
          height: r.data.label ? text.box.height : 0,
        }),
      };
      rel.label = {
        text,
        width: text.box.width + 2 * LABEL_PAD,
        height: text.box.height + 2 * LABEL_PAD,
      };
    }
    return rel;
  });
  const loopRoom = new Map<string, number>();
  for (const card of cards) {
    const loops = rels.filter((r) => r.self && r.source === card.id);
    if (!loops.length) continue;
    const labelWidth = Math.max(0, ...loops.map((r) => r.label?.width ?? 0));
    loopRoom.set(
      card.id,
      K.endStub +
        LOOP_STEP * (loops.length - 1) +
        (labelWidth ? LOOP_LABEL_GAP + labelWidth : 0) +
        LOOP_CLEAR,
    );
  }
  // Self loops always sit on the right; their ends are spread now, the rest once sides are known.
  spreadEnds(rels, withSelf(rels, new Map()));
  const loops = new Map<string, { reach: number; label?: ErdPoint }>();
  const loopBand = new Map<string, { top: number; bottom: number }>();
  for (const card of cards) {
    const own = rels.filter((r) => r.self && r.source === card.id);
    const mid = (r: ModelRelation) => (r.sourceY + r.targetY) / 2;
    // Labels in one column right of the outermost loop, each at its own loop's middle, pushed
    // down only as far as the label above needs.
    const labelAt = new Map<string, ErdPoint>();
    let below = -Infinity;
    for (const rel of [...own].sort((a, b) => mid(a) - mid(b))) {
      if (!rel.label) continue;
      const y = Math.max(
        Math.round(mid(rel) - rel.label.height / 2),
        below + 2,
      );
      below = y + rel.label.height;
      labelAt.set(rel.id, {
        x:
          card.width +
          K.endStub +
          LOOP_STEP * (own.length - 1) +
          LOOP_LABEL_GAP,
        y,
      });
    }
    own.forEach((rel, i) => {
      const entry: { reach: number; label?: ErdPoint } = {
        reach: K.endStub + LOOP_STEP * i,
      };
      let top = Math.min(rel.sourceY, rel.targetY);
      let bottom = Math.max(rel.sourceY, rel.targetY);
      const label = labelAt.get(rel.id);
      if (label && rel.label) {
        entry.label = label;
        top = Math.min(top, label.y);
        bottom = Math.max(bottom, label.y + rel.label.height);
      }
      loops.set(rel.id, entry);
      const band = loopBand.get(card.id);
      loopBand.set(card.id, {
        top: Math.min(band?.top ?? top, top),
        bottom: Math.max(band?.bottom ?? bottom, bottom),
      });
    });
  }
  return {
    direction: view.direction ?? "LR",
    detail,
    arrangement: view.arrangement ?? "layered",
    ...(view.center !== undefined ? { center: view.center } : {}),
    schemas: modelSchemas,
    cards,
    cardById,
    schemaOf,
    relations: rels,
    loopRoom,
    loops,
    loopBand,
    measure,
  };
}

// ── Placement result ─────────────────────────────────────────────────────────────────

export interface Placement {
  /** Entity id → top-left of its card. */
  at: Map<string, ErdPoint>;
  /** Schema id → frame (only schemas that are drawn). */
  frames: Map<string, ErdRect>;
  /** Relation id → points and label pill top-left (relations the arrangement routed). */
  routes: Map<
    string,
    {
      points: ErdPoint[];
      sourceSide: ErdSide;
      targetSide: ErdSide;
      label?: ErdPoint;
    }
  >;
  center?: string;
}

const cardRect = (model: ErdModel, id: string, at: ErdPoint): ErdRect => {
  const card = model.cardById.get(id)!;
  return { x: at.x, y: at.y, width: card.width, height: card.height };
};

/** A card's footprint: the card plus the room its self loops take on its right. */
const footprint = (model: ErdModel, id: string, at: ErdPoint): ErdRect => {
  const r = cardRect(model, id, at);
  return { ...r, width: r.width + (model.loopRoom.get(id) ?? 0) };
};

/**
 * The sides of a relation between two placed cards: facing sides when they are apart across x
 * (by two stubs), else one shared side towards the other card's centre.
 */
function sidesFor(a: ErdRect, b: ErdRect): [ErdSide, ErdSide] {
  if (b.x >= a.x + a.width + 2 * K.endStub) return ["right", "left"];
  if (b.x + b.width <= a.x - 2 * K.endStub) return ["left", "right"];
  const side: ErdSide =
    b.x + b.width / 2 >= a.x + a.width / 2 ? "right" : "left";
  return [side, side];
}

const endPoint = (
  model: ErdModel,
  id: string,
  at: ErdPoint,
  side: ErdSide,
  y: number,
): ErdPoint => {
  const card = model.cardById.get(id)!;
  return { x: side === "right" ? at.x + card.width : at.x, y: at.y + y };
};

/** Self loops of every card, nested on its right, with labels beside them. */
function drawSelfLoops(model: ErdModel, place: Placement) {
  for (const rel of model.relations) {
    if (!rel.self) continue;
    const at = place.at.get(rel.source);
    const loop = model.loops.get(rel.id);
    if (!at || !loop) continue;
    const card = model.cardById.get(rel.source)!;
    const entry: Placement["routes"] extends Map<string, infer V> ? V : never =
      {
        points: selfLoop(
          at.x + card.width,
          at.y + rel.sourceY,
          at.y + rel.targetY,
          "right",
          loop.reach,
        ),
        sourceSide: "right",
        targetSide: "right",
      };
    if (loop.label)
      entry.label = { x: at.x + loop.label.x, y: at.y + loop.label.y };
    place.routes.set(rel.id, entry);
  }
}

/** `sides` plus every self relation, which always leaves and re-enters on the right. */
function withSelf(
  relations: readonly ModelRelation[],
  sides: ReadonlyMap<string, [ErdSide, ErdSide]>,
): Map<string, [ErdSide, ErdSide]> {
  const out = new Map(sides);
  for (const rel of relations)
    if (rel.self) out.set(rel.id, ["right", "right"]);
  return out;
}

/**
 * Refine 2: ends that share one anchor on one side of a card are spread around the anchor
 * middle (`anchorSpread`, in relation order), so their stubs and routes stay apart. Ends of a
 * relation without sides keep the middle.
 */
function spreadEnds(
  relations: readonly ModelRelation[],
  sides: ReadonlyMap<string, [ErdSide, ErdSide]>,
) {
  const groups = new Map<string, Array<{ rel: ModelRelation; end: 0 | 1 }>>();
  for (const rel of relations) {
    rel.sourceY = rel.baseSourceY;
    rel.targetY = rel.baseTargetY;
    const s = sides.get(rel.id);
    if (!s) continue;
    for (const end of [0, 1] as const) {
      const key = anchorKey(
        end === 0 ? rel.source : rel.target,
        s[end],
        end === 0 ? rel.sourceAnchor : rel.targetAnchor,
      );
      const members = groups.get(key);
      if (members) members.push({ rel, end });
      else groups.set(key, [{ rel, end }]);
    }
  }
  for (const members of groups.values()) {
    const first = members[0]!;
    const offsets = anchorSpread(
      members.length,
      first.end === 0 ? first.rel.sourceAnchor : first.rel.targetAnchor,
    );
    members.forEach(({ rel, end }, k) => {
      if (end === 0) rel.sourceY = rel.baseSourceY + offsets[k]!;
      else rel.targetY = rel.baseTargetY + offsets[k]!;
    });
  }
}

/** How far an end on the loop side stays above or below a card's loop band. */
const LOOP_BAND_MARGIN = 6;

/** Whether an end at card-local `y` on the right of card `id` would cross its loops or labels. */
function loopBlocks(model: ErdModel, id: string, y: number): boolean {
  const band = model.loopBand.get(id);
  return (
    !!band &&
    y >= band.top - LOOP_BAND_MARGIN &&
    y <= band.bottom + LOOP_BAND_MARGIN
  );
}

/**
 * Refine 1: an end on the loop side (right) of a card with self loops whose run would cross the
 * loops or their labels leaves by the left border instead.
 */
function avoidLoops(
  model: ErdModel,
  rel: ModelRelation,
  [source, target]: [ErdSide, ErdSide],
): [ErdSide, ErdSide] {
  const side = (id: string, y: number, s: ErdSide): ErdSide =>
    s === "right" && loopBlocks(model, id, y) ? "left" : s;
  return [
    side(rel.source, rel.baseSourceY, source),
    side(rel.target, rel.baseTargetY, target),
  ];
}

// ── Layered (ELK) ────────────────────────────────────────────────────────────────────

interface ElkPortJson {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  layoutOptions: Record<string, string>;
}
interface ElkNodeJson {
  id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  layoutOptions?: Record<string, string>;
  ports?: ElkPortJson[];
  children?: ElkNodeJson[];
  edges?: ElkEdgeJson[];
}
interface ElkEdgeJson {
  id: string;
  sources: string[];
  targets: string[];
  labels?: Array<{
    id: string;
    text: string;
    width: number;
    height: number;
    x?: number;
    y?: number;
    layoutOptions?: Record<string, string>;
  }>;
  sections?: Array<{
    id: string;
    startPoint: ErdPoint;
    endPoint: ErdPoint;
    bendPoints?: ErdPoint[];
    incomingSections?: string[];
    outgoingSections?: string[];
  }>;
}
type ElkEngine = { layout(graph: object): Promise<ElkNodeJson> };

const spacingOptions = (
  direction: ErdLayoutDirection,
): Record<string, string> => ({
  "elk.direction": direction === "TB" ? "DOWN" : "RIGHT",
  "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
  "elk.spacing.nodeNode": String(NODE_GAP),
  "elk.layered.spacing.nodeNodeBetweenLayers": String(LAYER_GAP),
  "elk.layered.spacing.edgeNodeBetweenLayers": String(K.endStub),
  "elk.spacing.edgeNode": String(K.endStub),
  "elk.spacing.edgeEdge": "10",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "10",
  "elk.spacing.edgeLabel": "4",
  "elk.spacing.labelLabel": "4",
});

type Sides = Map<string, [ErdSide, ErdSide]>;

function layeredGraph(model: ErdModel, sides: Sides | undefined): ElkNodeJson {
  const portsOf = new Map<string, ElkPortJson[]>();
  const portId = (
    entity: string,
    side: ErdSide,
    y: number,
    role: "in" | "out",
  ) => {
    const id = `${entity}::${side}:${y}:${role}`;
    const ports = portsOf.get(entity) ?? [];
    if (!ports.some((p) => p.id === id)) {
      const card = model.cardById.get(entity)!;
      ports.push({
        id,
        x:
          side === "right" ? card.width + (model.loopRoom.get(entity) ?? 0) : 0,
        y,
        width: 0,
        height: 0,
        layoutOptions: { "elk.port.side": side === "right" ? "EAST" : "WEST" },
      });
      portsOf.set(entity, ports);
    }
    return id;
  };
  const edges: ElkEdgeJson[] = [];
  for (const rel of model.relations) {
    if (rel.self) continue;
    const s = sides?.get(rel.id);
    edges.push({
      id: rel.id,
      sources: [s ? portId(rel.source, s[0], rel.sourceY, "out") : rel.source],
      targets: [s ? portId(rel.target, s[1], rel.targetY, "in") : rel.target],
      ...(rel.label
        ? {
            labels: [
              {
                id: `${rel.id}::label`,
                // elkjs 0.12 places no label without text (see run-elk.ts); the size counts.
                text: rel.id,
                width: rel.label.width,
                height: rel.label.height,
                layoutOptions: {
                  "elk.edgeLabels.placement": "CENTER",
                  "elk.edgeLabels.inline": "true",
                },
              },
            ],
          }
        : {}),
    });
  }
  const entityNode = (card: ErdCard): ElkNodeJson => {
    const ports = portsOf.get(card.id);
    return {
      id: card.id,
      width: card.width + (model.loopRoom.get(card.id) ?? 0),
      height: card.height,
      ...(ports
        ? { ports, layoutOptions: { "elk.portConstraints": "FIXED_POS" } }
        : {}),
    };
  };
  const children: ElkNodeJson[] = [];
  const placedSchemas = new Set<string>();
  for (const card of model.cards) {
    const schemaId = model.schemaOf.get(card.id);
    if (!schemaId) {
      children.push(entityNode(card));
      continue;
    }
    if (placedSchemas.has(schemaId)) continue;
    placedSchemas.add(schemaId);
    const schema = model.schemas.find((s) => s.id === schemaId)!;
    children.push({
      id: schema.id,
      layoutOptions: {
        ...spacingOptions(model.direction),
        "elk.padding": `[top=${K.schemaHeaderHeight + K.schemaPadding + SCHEMA_ROUTE_BAND},left=${K.schemaPadding},bottom=${K.schemaPadding},right=${K.schemaPadding}]`,
      },
      children: schema.members.map((id) => entityNode(model.cardById.get(id)!)),
    });
  }
  return {
    id: "erd",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.cycleBreaking.strategy": "GREEDY_MODEL_ORDER",
      "elk.randomSeed": "1",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
      "org.eclipse.elk.json.edgeCoords": "ROOT",
      ...spacingOptions(model.direction),
    },
    children,
    edges,
  };
}

/** A section chain's points, start to end. */
function sectionPoints(
  sections: NonNullable<ElkEdgeJson["sections"]>,
): ErdPoint[] {
  const byId = new Map(sections.map((s) => [s.id, s]));
  let section =
    sections.find((s) => !s.incomingSections?.length) ?? sections[0];
  const points: ErdPoint[] = [];
  const seen = new Set<string>();
  while (section && !seen.has(section.id)) {
    seen.add(section.id);
    for (const p of [
      section.startPoint,
      ...(section.bendPoints ?? []),
      section.endPoint,
    ])
      points.push({ x: Math.round(p.x), y: Math.round(p.y) });
    const next = section.outgoingSections?.[0];
    section = next === undefined ? undefined : byId.get(next);
  }
  return simplify(points);
}

interface ElkPass {
  at: Map<string, ErdPoint>;
  frames: Map<string, ErdRect>;
  edges: Map<string, ElkEdgeJson>;
}

async function runLayered(
  model: ErdModel,
  sides: Sides | undefined,
): Promise<ElkPass> {
  const elk = (await loadElk()) as unknown as ElkEngine;
  const laid = await elk.layout(layeredGraph(model, sides));
  const at = new Map<string, ErdPoint>();
  const frames = new Map<string, ErdRect>();
  const edges = new Map<string, ElkEdgeJson>();
  const walk = (node: ElkNodeJson, ox: number, oy: number) => {
    for (const edge of node.edges ?? []) edges.set(edge.id, edge);
    for (const child of node.children ?? []) {
      const x = ox + (child.x ?? 0);
      const y = oy + (child.y ?? 0);
      if (model.cardById.has(child.id))
        at.set(child.id, { x: Math.round(x), y: Math.round(y) });
      else
        frames.set(child.id, {
          x: Math.round(x),
          y: Math.round(y),
          width: Math.round(child.width ?? 0),
          height: Math.round(child.height ?? 0),
        });
      walk(child, x, y);
    }
  };
  walk(laid, 0, 0);
  return { at, frames, edges };
}

function chooseSides(
  model: ErdModel,
  at: ReadonlyMap<string, ErdPoint>,
): Sides {
  const sides: Sides = new Map();
  for (const rel of model.relations) {
    if (rel.self) continue;
    sides.set(
      rel.id,
      avoidLoops(
        model,
        rel,
        sidesFor(
          cardRect(model, rel.source, at.get(rel.source)!),
          cardRect(model, rel.target, at.get(rel.target)!),
        ),
      ),
    );
  }
  return sides;
}

const sameSides = (a: Sides, b: Sides) =>
  [...a].every(([id, [s, t]]) => {
    const other = b.get(id);
    return other?.[0] === s && other[1] === t;
  });

async function placeLayered(model: ErdModel): Promise<Placement> {
  const first = await runLayered(model, undefined);
  let sides = chooseSides(model, first.at);
  spreadEnds(model.relations, withSelf(model.relations, sides));
  let pass = await runLayered(model, sides);
  const again = chooseSides(model, pass.at);
  if (!sameSides(sides, again)) {
    sides = again;
    spreadEnds(model.relations, withSelf(model.relations, sides));
    pass = await runLayered(model, sides);
  }
  const place: Placement = {
    at: pass.at,
    frames: new Map(),
    routes: new Map(),
  };
  for (const schema of model.schemas) {
    const frame = pass.frames.get(schema.id);
    if (frame) place.frames.set(schema.id, frame);
  }
  for (const rel of model.relations) {
    if (rel.self) continue;
    const edge = pass.edges.get(rel.id);
    const [sourceSide, targetSide] = sides.get(rel.id)!;
    const start = endPoint(
      model,
      rel.source,
      pass.at.get(rel.source)!,
      sourceSide,
      rel.sourceY,
    );
    const end = endPoint(
      model,
      rel.target,
      pass.at.get(rel.target)!,
      targetSide,
      rel.targetY,
    );
    const raw = edge?.sections?.length
      ? sectionPoints(edge.sections)
      : [start, end];
    const points = fixEnds(
      raw,
      { point: start, side: sourceSide },
      { point: end, side: targetSide },
    );
    const entry: Placement["routes"] extends Map<string, infer V> ? V : never =
      {
        points,
        sourceSide,
        targetSide,
      };
    const label = edge?.labels?.[0];
    if (rel.label && label?.x !== undefined && label.y !== undefined)
      entry.label = { x: Math.round(label.x), y: Math.round(label.y) };
    place.routes.set(rel.id, entry);
  }
  drawSelfLoops(model, place);
  finishRoutes(model, place);
  return place;
}

// ── Overlap removal (stress) ─────────────────────────────────────────────────────────

interface Box {
  id: string;
  /** Centre. */
  cx: number;
  cy: number;
  width: number;
  height: number;
}

/**
 * Pushes boxes apart until every pair keeps `gap`: each overlapping pair moves apart along the
 * axis of least penetration, half each, in a fixed order; after `rounds` the layout is scaled
 * about its centre until nothing overlaps (separation only grows under scaling).
 */
function removeOverlaps(boxes: Box[], gap: number, rounds = 400) {
  const overlap = (a: Box, b: Box) => {
    const px = (a.width + b.width) / 2 + gap - Math.abs(a.cx - b.cx);
    const py = (a.height + b.height) / 2 + gap - Math.abs(a.cy - b.cy);
    return px > 0 && py > 0 ? { px, py } : undefined;
  };
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const o = overlap(a, b);
        if (!o) continue;
        moved = true;
        if (o.px <= o.py) {
          const dir = b.cx > a.cx || (b.cx === a.cx && j > i) ? 1 : -1;
          a.cx -= (dir * o.px) / 2;
          b.cx += (dir * o.px) / 2;
        } else {
          const dir = b.cy > a.cy || (b.cy === a.cy && j > i) ? 1 : -1;
          a.cy -= (dir * o.py) / 2;
          b.cy += (dir * o.py) / 2;
        }
      }
    }
    if (!moved) return;
  }
  const mx = boxes.reduce((s, b) => s + b.cx, 0) / boxes.length;
  const my = boxes.reduce((s, b) => s + b.cy, 0) / boxes.length;
  const any = () =>
    boxes.some((a, i) => boxes.some((b, j) => j > i && overlap(a, b)));
  while (any()) {
    for (const b of boxes) {
      b.cx = mx + (b.cx - mx) * 1.1;
      b.cy = my + (b.cy - my) * 1.1;
    }
  }
}

/** ELK stress over `boxes` (centres in, centres out), then overlap removal. */
async function stressBoxes(
  boxes: Box[],
  links: Array<[string, string]>,
  gap: number,
): Promise<void> {
  if (boxes.length > 1 && links.length) {
    const elk = (await loadElk()) as unknown as ElkEngine;
    const columns = Math.ceil(Math.sqrt(boxes.length));
    const laid = await elk.layout({
      id: "stress",
      layoutOptions: {
        "elk.algorithm": "stress",
        "elk.stress.desiredEdgeLength": "280",
        "elk.randomSeed": "1",
      },
      children: boxes.map((b, i) => ({
        id: b.id,
        width: b.width,
        height: b.height,
        x: (i % columns) * 320,
        y: Math.floor(i / columns) * 320,
      })),
      edges: links.map(([s, t], i) => ({
        id: `l${i}`,
        sources: [s],
        targets: [t],
      })),
    });
    const byId = new Map((laid.children ?? []).map((c) => [c.id, c]));
    for (const b of boxes) {
      const c = byId.get(b.id);
      if (!c) continue;
      b.cx = (c.x ?? 0) + b.width / 2;
      b.cy = (c.y ?? 0) + b.height / 2;
    }
  } else {
    const columns = Math.ceil(Math.sqrt(boxes.length));
    boxes.forEach((b, i) => {
      b.cx = (i % columns) * 320;
      b.cy = Math.floor(i / columns) * 320;
    });
  }
  removeOverlaps(boxes, gap);
}

async function placeStress(model: ErdModel): Promise<Placement> {
  const place: Placement = {
    at: new Map(),
    frames: new Map(),
    routes: new Map(),
  };
  const unitOf = new Map<string, string>();
  for (const card of model.cards)
    unitOf.set(card.id, model.schemaOf.get(card.id) ?? card.id);
  const linksWithin = (members: ReadonlySet<string>) => {
    const seen = new Set<string>();
    const out: Array<[string, string]> = [];
    for (const r of model.relations) {
      if (r.self || !members.has(r.source) || !members.has(r.target)) continue;
      const key = [r.source, r.target].sort().join("\u0000");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([r.source, r.target]);
    }
    return out;
  };
  // Inside each schema: card centres relative to the frame's top-left.
  const inner = new Map<
    string,
    { size: { width: number; height: number }; at: Map<string, ErdPoint> }
  >();
  for (const schema of model.schemas) {
    const boxes: Box[] = schema.members.map((id) => {
      const f = footprint(model, id, { x: 0, y: 0 });
      return { id, cx: 0, cy: 0, width: f.width, height: f.height };
    });
    const at = new Map<string, ErdPoint>();
    if (!boxes.length) {
      const titleWidth =
        model.measure("title", schema.title) + 2 * SCHEMA_TITLE_X;
      inner.set(schema.id, {
        size: {
          width: Math.max(K.minWidth, titleWidth),
          height: K.schemaHeaderHeight + 2 * K.schemaPadding,
        },
        at,
      });
      continue;
    }
    await stressBoxes(boxes, linksWithin(new Set(schema.members)), SPREAD_GAP);
    const minX = Math.min(...boxes.map((b) => b.cx - b.width / 2));
    const minY = Math.min(...boxes.map((b) => b.cy - b.height / 2));
    let maxX = 0;
    let maxY = 0;
    for (const b of boxes) {
      const x = Math.round(b.cx - b.width / 2 - minX) + K.schemaPadding;
      const y =
        Math.round(b.cy - b.height / 2 - minY) +
        K.schemaHeaderHeight +
        K.schemaPadding +
        SCHEMA_ROUTE_BAND;
      at.set(b.id, { x, y });
      maxX = Math.max(maxX, x + b.width);
      maxY = Math.max(maxY, y + b.height);
    }
    inner.set(schema.id, {
      size: { width: maxX + K.schemaPadding, height: maxY + K.schemaPadding },
      at,
    });
  }
  // The top level: schema frames and cards without a schema.
  const units: Box[] = [];
  for (const schema of model.schemas) {
    const size = inner.get(schema.id)!.size;
    units.push({
      id: schema.id,
      cx: 0,
      cy: 0,
      width: size.width,
      height: size.height,
    });
  }
  for (const card of model.cards) {
    if (model.schemaOf.has(card.id)) continue;
    const f = footprint(model, card.id, { x: 0, y: 0 });
    units.push({ id: card.id, cx: 0, cy: 0, width: f.width, height: f.height });
  }
  const seen = new Set<string>();
  const links: Array<[string, string]> = [];
  for (const r of model.relations) {
    const s = unitOf.get(r.source)!;
    const t = unitOf.get(r.target)!;
    if (s === t) continue;
    const key = [s, t].sort().join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    links.push([s, t]);
  }
  await stressBoxes(units, links, UNIT_GAP);
  for (const unit of units) {
    const x = Math.round(unit.cx - unit.width / 2);
    const y = Math.round(unit.cy - unit.height / 2);
    const schema = inner.get(unit.id);
    if (schema) {
      place.frames.set(unit.id, {
        x,
        y,
        width: unit.width,
        height: unit.height,
      });
      for (const [id, p] of schema.at)
        place.at.set(id, { x: x + p.x, y: y + p.y });
    } else place.at.set(unit.id, { x, y });
  }
  straightRoutes(model, place);
  return place;
}

// ── Star (concentric) ────────────────────────────────────────────────────────────────

/** The centre: `center` when it names an entity, else the most relations (ties: lowest order). */
export function starCenter(model: ErdModel): string | undefined {
  if (model.center && model.cardById.has(model.center)) return model.center;
  let best: string | undefined;
  let bestDegree = -1;
  for (const card of model.cards) {
    const degree = model.relations.filter(
      (r) => r.source === card.id || r.target === card.id,
    ).length;
    if (degree > bestDegree) {
      best = card.id;
      bestDegree = degree;
    }
  }
  return best;
}

/** Least room between two vertical runs of a star side's comb (E7). */
const RUN_GAP = 12;
/** The half-angles (degrees) a star side's fan may spread over (E7), narrowest first. */
const FAN_ANGLES = [15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80];
const TAU = 2 * Math.PI;

/**
 * E7: the star's rings. Ring membership (hops from the centre) comes from `layoutGraph`'s
 * concentric pass; the angles are chosen here so the routes need not cross:
 * - Ring 1 is two fans, one on each side of the centre. A neighbour goes to the side its
 *   relation leaves the centre by: in the order of the centre's rows (a neighbour with several
 *   relations to the centre by its first row; ties in relation order), alternating right and
 *   left so the halves balance. A row inside the centre's loop band leaves by the left (as
 *   `avoidLoops` would), and a neighbour whose own loops block the end facing the centre from
 *   the left half prefers the right. Each fan runs top to bottom in that order, symmetric about
 *   the horizontal, over the half-angle (`FAN_ANGLES`) that gives the smallest radius
 *   (narrowest on a tie).
 * - Ring 2 and beyond keep the concentric even spacing; a member is ordered by the angle of its
 *   first neighbour on the ring inside it, and the ring is turned to follow those angles best
 *   (members without such a neighbour come last, in model order).
 * - A centre without neighbours keeps the concentric even spacing on ring 1 (refine 1).
 * - The radius is the smallest that keeps every card `SPREAD_GAP` from every other and every
 *   ring-1 card horizontally clear of the centre by two stubs plus room for its side's comb
 *   (`RUN_GAP` per further neighbour on that side), so each route can leave the centre on the
 *   side facing its neighbour and enter the neighbour on the side facing the centre.
 */
function placeStar(model: ErdModel): Placement {
  const place: Placement = {
    at: new Map(),
    frames: new Map(),
    routes: new Map(),
  };
  const center = starCenter(model);
  if (!center) return place;
  place.center = center;
  const nodes: Node[] = model.cards.map((c) => ({
    id: c.id,
    position: { x: 0, y: 0 },
    data: {},
  }));
  const edges: Edge[] = model.relations
    .filter((r) => !r.self)
    .map((r) => ({ id: r.id, source: r.source, target: r.target }));
  const sizes = new Map(
    model.cards.map((c) => [c.id, footprint(model, c.id, { x: 0, y: 0 })]),
  );
  // Hops from the centre: at ring radius 1, ring h lies at distance h.
  const hop = new Map(
    layoutGraph(nodes, edges, {
      algorithm: "concentric",
      centerId: center,
      ringRadius: 1,
    }).map((n) => [n.id, Math.round(Math.hypot(n.position.x, n.position.y))]),
  );
  const index = new Map(model.cards.map((c, i) => [c.id, i]));

  // Ring 1: each neighbour's first row on the centre, and the half it goes to.
  const ring1 = model.cards.filter((c) => hop.get(c.id) === 1).map((c) => c.id);
  const firstRow = new Map<string, { y: number; order: number }>();
  const blocked = new Set<string>();
  const ownLoops = new Set<string>();
  model.relations.forEach((rel, order) => {
    if (rel.self) return;
    const fromCenter = rel.source === center;
    if (!fromCenter && rel.target !== center) return;
    const other = fromCenter ? rel.target : rel.source;
    if (hop.get(other) !== 1) return;
    const y = fromCenter ? rel.baseSourceY : rel.baseTargetY;
    const f = firstRow.get(other);
    if (!f || y < f.y) firstRow.set(other, { y, order });
    if (loopBlocks(model, center, y)) blocked.add(other);
    if (
      loopBlocks(model, other, fromCenter ? rel.baseTargetY : rel.baseSourceY)
    )
      ownLoops.add(other);
  });
  // Refine 1: `layoutGraph` puts the cards it cannot reach from the centre on the ring after the
  // last one, which is ring 1 when the centre has no neighbour. Beside neighbours such a card
  // goes beyond the deepest ring; without any, ring 1 keeps the concentric even spacing.
  const even: string[] = [];
  const loose = ring1.filter((id) => !firstRow.has(id));
  if (loose.length) {
    if (loose.length < ring1.length) {
      const outer = Math.max(...hop.values()) + 1;
      for (const id of loose) hop.set(id, outer);
    } else even.push(...loose);
    ring1.splice(0, ring1.length, ...ring1.filter((id) => firstRow.has(id)));
  }
  ring1.sort(
    (a, b) =>
      firstRow.get(a)!.y - firstRow.get(b)!.y ||
      firstRow.get(a)!.order - firstRow.get(b)!.order,
  );
  const half = new Map<string, ErdSide>();
  const fans: Record<ErdSide, string[]> = { right: [], left: [] };
  for (const id of ring1) {
    const side: ErdSide = blocked.has(id)
      ? "left"
      : ownLoops.has(id) || fans.right.length <= fans.left.length
        ? "right"
        : "left";
    half.set(id, side);
    fans[side].push(id);
  }

  // Unit positions (ring radius 1) for a fan half-angle `phi` (radians).
  const deepest = Math.max(0, ...hop.values());
  const unitAt = (phi: number) => {
    const angle = new Map<string, number>();
    even.forEach((id, i) => angle.set(id, (i * TAU) / even.length));
    for (const side of ["right", "left"] as const) {
      const fan = fans[side];
      fan.forEach((id, i) => {
        const t =
          fan.length === 1 ? 0 : -phi + (2 * phi * i) / (fan.length - 1);
        angle.set(id, side === "right" ? t : Math.PI - t);
      });
    }
    for (let h = 2; h <= deepest; h++) {
      const ring = model.cards.filter((c) => hop.get(c.id) === h);
      if (!ring.length) continue;
      const ideal = new Map<string, number>();
      for (const rel of model.relations) {
        if (rel.self) continue;
        for (const [a, b] of [
          [rel.source, rel.target],
          [rel.target, rel.source],
        ] as const)
          if (hop.get(a) === h && hop.get(b) === h - 1 && !ideal.has(a))
            ideal.set(a, (((angle.get(b) ?? 0) % TAU) + TAU) % TAU);
      }
      const order = ring
        .map((c) => c.id)
        .sort(
          (a, b) =>
            (ideal.get(a) ?? Infinity) - (ideal.get(b) ?? Infinity) ||
            index.get(a)! - index.get(b)!,
        );
      const step = TAU / order.length;
      let sin = 0;
      let cos = 0;
      order.forEach((id, j) => {
        const t = ideal.get(id);
        if (t === undefined) return;
        sin += Math.sin(t - j * step);
        cos += Math.cos(t - j * step);
      });
      const offset =
        sin === 0 && cos === 0 ? ((h - 1) * step) / 2 : Math.atan2(sin, cos);
      order.forEach((id, j) => angle.set(id, offset + j * step));
    }
    const at = new Map<string, ErdPoint>([[center, { x: 0, y: 0 }]]);
    for (const [id, t] of angle) {
      const h = hop.get(id)!;
      at.set(id, { x: h * Math.cos(t), y: h * Math.sin(t) });
    }
    return at;
  };

  // Refine 3: two cards a labelled relation joins side by side keep room for the label on its
  // own line between the end zones: both stubs, the pill and `LABEL_REACH` either side of it.
  const pair = (a: string, b: string) =>
    a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
  const labelRoom = new Map<string, number>();
  for (const rel of model.relations) {
    if (rel.self || !rel.label) continue;
    const key = pair(rel.source, rel.target);
    const room = 2 * K.endStub + rel.label.width + 2 * LABEL_REACH;
    labelRoom.set(key, Math.max(labelRoom.get(key) ?? 0, room));
  }
  const gapX = (a: string, b: string) =>
    Math.max(SPREAD_GAP, labelRoom.get(pair(a, b)) ?? 0);
  const centerWidth = sizes.get(center)!.width;
  // Positions are footprint centres and scale with the radius, so overlap and clearance are
  // monotonic in it.
  const fits = (unit: Map<string, ErdPoint>, radius: number) => {
    for (const id of ring1) {
      const comb = fans[half.get(id)!].length - 1;
      const clear =
        Math.abs(unit.get(id)!.x * radius) -
        (centerWidth + sizes.get(id)!.width) / 2;
      if (clear < Math.max(2 * K.endStub + comb * RUN_GAP, gapX(center, id)))
        return false;
    }
    const boxes = [...unit].map(([id, p]) => {
      const s = sizes.get(id)!;
      return {
        id,
        cx: p.x * radius,
        cy: p.y * radius,
        w: s.width,
        h: s.height,
      };
    });
    return boxes.every((a, i) =>
      boxes.every(
        (b, j) =>
          j <= i ||
          Math.abs(a.cx - b.cx) >= (a.w + b.w) / 2 + gapX(a.id, b.id) + 1 ||
          Math.abs(a.cy - b.cy) >= (a.h + b.h) / 2 + SPREAD_GAP + 1,
      ),
    );
  };
  const smallest = (unit: Map<string, ErdPoint>) => {
    let lo = 1;
    let hi = 1;
    while (!fits(unit, hi)) hi *= 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (fits(unit, mid)) hi = mid;
      else lo = mid + 1;
    }
    return hi;
  };
  const spread = fans.right.length > 1 || fans.left.length > 1;
  let best: { unit: Map<string, ErdPoint>; radius: number } | undefined;
  for (const deg of spread ? FAN_ANGLES : [0]) {
    const unit = unitAt((deg * Math.PI) / 180);
    const radius = smallest(unit);
    if (!best || radius < best.radius) best = { unit, radius };
  }
  // Each ring position is the centre of the card's footprint (card plus loop room), the box the
  // spacing above kept apart.
  for (const [id, p] of best!.unit) {
    const f = sizes.get(id)!;
    place.at.set(id, {
      x: Math.round(p.x * best!.radius - f.width / 2),
      y: Math.round(p.y * best!.radius - f.height / 2),
    });
  }
  starRoutes(model, place, half);
  return place;
}

/**
 * E7: the star's routes. A relation between the centre and a ring-1 card leaves the centre on
 * that card's half and enters the card on the side facing the centre, as an orthogonal route of
 * at most two bends: out along its row, one vertical run, in along the card's row. On each side
 * the vertical runs form a comb in the corridor between the centre and its fan: a rising route
 * turns the sooner the higher it reaches, a falling one the sooner the lower it reaches, so no
 * two cross. Every other relation is routed as in `stress` (`straightRoute`).
 */
function starRoutes(
  model: ErdModel,
  place: Placement,
  half: ReadonlyMap<string, ErdSide>,
) {
  const center = place.center!;
  const ringSide = (rel: ModelRelation): ErdSide | undefined => {
    if (rel.self) return undefined;
    if (rel.source === center) return half.get(rel.target);
    if (rel.target === center) return half.get(rel.source);
    return undefined;
  };
  const sides = new Map<string, [ErdSide, ErdSide]>();
  for (const rel of model.relations) {
    if (rel.self) continue;
    const side = ringSide(rel);
    const back: ErdSide = side === "right" ? "left" : "right";
    sides.set(
      rel.id,
      side
        ? rel.source === center
          ? [side, back]
          : [back, side]
        : avoidLoops(
            model,
            rel,
            sidesFor(
              cardRect(model, rel.source, place.at.get(rel.source)!),
              cardRect(model, rel.target, place.at.get(rel.target)!),
            ),
          ),
    );
  }
  spreadEnds(model.relations, withSelf(model.relations, sides));
  const ends = (rel: ModelRelation) => {
    const [sourceSide, targetSide] = sides.get(rel.id)!;
    const a = endPoint(
      model,
      rel.source,
      place.at.get(rel.source)!,
      sourceSide,
      rel.sourceY,
    );
    const b = endPoint(
      model,
      rel.target,
      place.at.get(rel.target)!,
      targetSide,
      rel.targetY,
    );
    return { sourceSide, targetSide, a, b };
  };
  // The comb: per side of the centre, in the corridor out to the nearest fan card's footprint.
  const foot = footprint(model, center, place.at.get(center)!);
  const runs = new Map<string, number>();
  for (const side of ["right", "left"] as const) {
    const group = model.relations.filter((rel) => ringSide(rel) === side);
    if (!group.length) continue;
    const edge = side === "right" ? foot.x + foot.width : foot.x;
    let corridor = Infinity;
    const legs = group.map((rel) => {
      const other = rel.source === center ? rel.target : rel.source;
      const f = footprint(model, other, place.at.get(other)!);
      corridor = Math.min(
        corridor,
        side === "right" ? f.x - edge : edge - (f.x + f.width),
      );
      const { a, b } = ends(rel);
      const [inner, outer] = rel.source === center ? [a, b] : [b, a];
      return { id: rel.id, from: inner.y, to: outer.y };
    });
    const rising = legs
      .filter((l) => l.to < l.from)
      .sort((p, q) => p.to - q.to);
    const falling = legs
      .filter((l) => l.to > l.from)
      .sort((p, q) => q.to - p.to);
    const teeth = Math.max(rising.length, falling.length);
    const room = corridor - 2 * K.endStub;
    const gap =
      teeth > 1 ? Math.min(2 * RUN_GAP, Math.floor(room / (teeth - 1))) : 0;
    const first = K.endStub + Math.round((room - (teeth - 1) * gap) / 2);
    for (const list of [rising, falling])
      list.forEach((l, k) =>
        runs.set(l.id, edge + outward(side) * (first + k * gap)),
      );
  }
  for (const rel of model.relations) {
    if (rel.self) continue;
    const { sourceSide, targetSide, a, b } = ends(rel);
    const x = runs.get(rel.id);
    place.routes.set(rel.id, {
      points:
        x !== undefined
          ? simplify([a, { x, y: a.y }, { x, y: b.y }, b])
          : straightRoute(a, sourceSide, b, targetSide),
      sourceSide,
      targetSide,
    });
  }
  drawSelfLoops(model, place);
  finishRoutes(model, place);
}

// ── Straight routes and labels ───────────────────────────────────────────────────────

function straightRoutes(model: ErdModel, place: Placement) {
  const sides = new Map<string, [ErdSide, ErdSide]>();
  for (const rel of model.relations) {
    if (rel.self) continue;
    sides.set(
      rel.id,
      avoidLoops(
        model,
        rel,
        sidesFor(
          cardRect(model, rel.source, place.at.get(rel.source)!),
          cardRect(model, rel.target, place.at.get(rel.target)!),
        ),
      ),
    );
  }
  spreadEnds(model.relations, withSelf(model.relations, sides));
  for (const rel of model.relations) {
    if (rel.self) continue;
    const sa = place.at.get(rel.source)!;
    const ta = place.at.get(rel.target)!;
    const [sourceSide, targetSide] = sides.get(rel.id)!;
    place.routes.set(rel.id, {
      points: straightRoute(
        endPoint(model, rel.source, sa, sourceSide, rel.sourceY),
        sourceSide,
        endPoint(model, rel.target, ta, targetSide, rel.targetY),
        targetSide,
      ),
      sourceSide,
      targetSide,
    });
  }
  drawSelfLoops(model, place);
  finishRoutes(model, place);
}

/** What routes and labels keep out of: cards, frames' header strips, loops, placed labels. */
function repairScene(model: ErdModel, place: Placement): RepairScene {
  const loops: Array<RepairScene["loops"][number]> = [];
  const labels: Array<RepairScene["labels"][number]> = [];
  for (const rel of model.relations) {
    const route = place.routes.get(rel.id);
    if (!route) continue;
    const pill =
      route.label && rel.label
        ? { ...route.label, width: rel.label.width, height: rel.label.height }
        : undefined;
    if (pill) labels.push({ id: rel.id, rect: pill });
    if (!rel.self) continue;
    const xs = [
      ...route.points.map((p) => p.x),
      ...(pill ? [pill.x, pill.x + pill.width] : []),
    ];
    const ys = [
      ...route.points.map((p) => p.y),
      ...(pill ? [pill.y, pill.y + pill.height] : []),
    ];
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    loops.push({
      id: rel.id,
      owner: rel.source,
      rect: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y },
    });
  }
  return {
    cards: model.cards
      .filter((c) => place.at.has(c.id))
      .map((c) => ({
        id: c.id,
        rect: cardRect(model, c.id, place.at.get(c.id)!),
      })),
    frames: [...place.frames.values()],
    loops,
    labels,
  };
}

/**
 * Refine 1: every route clear of cards, header strips, loops and labels (`repairRoutes`), then
 * every label clear of cards, header strips, loops, other labels and other routes. A label
 * already placed (by ELK, or beside its self loop) stays when it is clear; the rest, and the
 * labels of re-drawn routes, move along their route (`placeLabel`), in relation order.
 * Refine 3: a label on a segment the nudge pass moves rides along with it; a label no longer on
 * its own route (`nearRoute`, `selfLabelPlaced`) is placed again.
 */
export function finishRoutes(model: ErdModel, place: Placement) {
  const scene = repairScene(model, place);
  const routes: RepairRoute[] = [];
  for (const rel of model.relations) {
    const route = place.routes.get(rel.id);
    if (!route) continue;
    routes.push({
      id: rel.id,
      source: rel.source,
      target: rel.target,
      self: rel.self,
      points: route.points,
      sourceSide: route.sourceSide,
      targetSide: route.targetSide,
    });
  }
  const repaired = repairRoutes(routes, scene);
  // The labels of re-drawn routes are placed again below; the rest are obstacles to the nudge,
  // and ride along when their segment moves (refine 3).
  const { labels: kept } = separateRuns(routes, {
    ...scene,
    labels: scene.labels.filter((l) => !repaired.has(l.id)),
  });
  for (const r of routes) {
    const route = place.routes.get(r.id)!;
    route.points = r.points;
    const pill = kept.get(r.id);
    if (pill) route.label = { x: pill.x, y: pill.y };
    else delete route.label;
  }
  const headers = scene.frames.map(headerOf);
  const settled: ErdRect[] = [];
  const zones = routes.flatMap((r) =>
    endZones(r.points, r.sourceSide, r.targetSide),
  );
  // A self relation's label sits in the label column beside all of its card's loops.
  const clear = (rel: ModelRelation, box: ErdRect) =>
    !scene.cards.some((c) => rectsOverlap(box, c.rect)) &&
    !headers.some((h) => rectsOverlap(box, h)) &&
    !zones.some((z) => rectsOverlap(box, z)) &&
    !scene.loops.some(
      (l) =>
        l.id !== rel.id &&
        !(rel.self && l.owner === rel.source) &&
        rectsOverlap(box, l.rect),
    ) &&
    !settled.some((r) => rectsOverlap(box, r)) &&
    !routes.some(
      (r) =>
        r.id !== rel.id &&
        r.points.some(
          (p, i) => i > 0 && segmentEntersRect(r.points[i - 1]!, p, box),
        ),
    );
  // Refine 3: a label stays only on its own route (a self relation's: on its loop or in the
  // label column beside its card's loops), never left behind by a route that moved.
  const onRoute = (rel: ModelRelation, box: ErdRect) => {
    const points = place.routes.get(rel.id)!.points;
    if (!rel.self) return nearRoute(points, box);
    const nest = routes
      .filter((r) => r.self && r.source === rel.source)
      .map((r) => r.points);
    return selfLabelPlaced(points, nest, box);
  };
  const pending: ModelRelation[] = [];
  for (const rel of model.relations) {
    const route = place.routes.get(rel.id);
    if (!rel.label || !route) continue;
    const box = route.label && {
      ...route.label,
      width: rel.label.width,
      height: rel.label.height,
    };
    if (box && onRoute(rel, box) && clear(rel, box)) settled.push(box);
    else pending.push(rel);
  }
  for (const rel of pending) {
    const route = place.routes.get(rel.id)!;
    const { width, height } = rel.label!;
    route.label = placeLabel(route.points, width, height, (box) =>
      clear(rel, box),
    );
    settled.push({ ...route.label, width, height });
  }
}

// ── Assembly ─────────────────────────────────────────────────────────────────────────

/** The ERD layout of a compiled scene: measured, arranged, routed, moved to the origin. */
export async function layoutErdModel(model: ErdModel): Promise<ErdLayout> {
  const place =
    model.arrangement === "stress"
      ? await placeStress(model)
      : model.arrangement === "star"
        ? placeStar(model)
        : await placeLayered(model);
  // Everything drawn, to move the drawing's top-left to (0, 0).
  const rects: ErdRect[] = [];
  for (const card of model.cards) {
    const at = place.at.get(card.id);
    if (at) rects.push(cardRect(model, card.id, at));
  }
  for (const frame of place.frames.values()) rects.push(frame);
  for (const rel of model.relations) {
    const route = place.routes.get(rel.id);
    if (!route) continue;
    for (const p of route.points)
      rects.push({ x: p.x, y: p.y, width: 0, height: 0 });
    if (route.label && rel.label)
      rects.push({
        ...route.label,
        width: rel.label.width,
        height: rel.label.height,
      });
  }
  const minX = rects.length ? Math.min(...rects.map((r) => r.x)) : 0;
  const minY = rects.length ? Math.min(...rects.map((r) => r.y)) : 0;
  const dx = -minX;
  const dy = -minY;
  const width = rects.length
    ? Math.max(...rects.map((r) => r.x + r.width)) + dx
    : 0;
  const height = rects.length
    ? Math.max(...rects.map((r) => r.y + r.height)) + dy
    : 0;

  const schemas: Array<{ id: string } & ErdSchemaGeometry> = [];
  for (const schema of model.schemas) {
    const frame = place.frames.get(schema.id);
    if (!frame) continue;
    const rect = moveRect(frame, dx, dy);
    const titleMax = rect.width - 2 * SCHEMA_TITLE_X;
    schemas.push({
      id: schema.id,
      rect,
      header: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: K.schemaHeaderHeight,
      },
      title: placeText(
        model.measure,
        "title",
        schema.title,
        rect.x + SCHEMA_TITLE_X,
        rect.y + (K.schemaHeaderHeight - ERD_TEXT.title.lineHeight) / 2,
        titleMax,
      ),
    });
  }
  const entities: Array<{ id: string } & ErdEntityGeometry> = [];
  for (const card of model.cards) {
    const at = place.at.get(card.id);
    if (!at) continue;
    entities.push({ id: card.id, ...placeCard(card, at.x + dx, at.y + dy) });
  }
  const relations: Array<{ id: string } & ErdRelationRoute> = [];
  for (const rel of model.relations) {
    const route = place.routes.get(rel.id);
    if (!route) continue;
    const out: { id: string } & ErdRelationRoute = {
      id: rel.id,
      points: route.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
      sourceSide: route.sourceSide,
      targetSide: route.targetSide,
      sourceAnchor: rel.sourceAnchor,
      targetAnchor: rel.targetAnchor,
    };
    if (rel.label && route.label)
      out.label = moveText(
        rel.label.text,
        route.label.x + dx,
        route.label.y + dy,
      );
    relations.push(out);
  }
  return {
    direction: model.direction,
    detail: model.detail,
    arrangement: model.arrangement,
    ...(place.center !== undefined ? { center: place.center } : {}),
    size: { width, height },
    schemas,
    entities,
    relations,
  };
}
