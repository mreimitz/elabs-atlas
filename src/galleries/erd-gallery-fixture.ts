import type { Edge, Node } from "../compat/flow";
import { estimateTextWidth } from "../layout/text-measure";
import { decorateErdGraph } from "../nodes/erd/erd-data";
import {
  ERD_ENTITY_TYPE,
  ERD_RELATION_TYPE,
  ERD_SCHEMA_TYPE,
  type ErdCardinality,
  type ErdColumn,
  type ErdDetail,
  type ErdEntityData,
  type ErdHints,
} from "../spec/flow-spec/erd";
import {
  ERD_METRICS as M,
  type ErdEntityGeometry,
  type ErdHintChip,
  type ErdPoint,
  type ErdRect,
  type ErdRelationRoute,
  type ErdRowGeometry,
  type ErdSide,
  type ErdText,
} from "../spec/flow-spec/erd-layout";
import { formatRows, HINT_WORDS } from "../nodes/erd/erd-data";

/**
 * DG-95 E3 — the `#dev/erd` gallery's hand-built drawings, in the shape the ERD layout family
 * (E2) attaches (src/spec/flow-spec/erd-layout.ts): node positions and sizes from
 * `geometry.rect`, `data.geometry`, `data.route`, all absolute pixels. It is NOT a layout
 * algorithm: the helpers below do just the arithmetic that keeps the fixtures consistent (card
 * heights from `ERD_METRICS`, text fitted with `estimateTextWidth`, one bus per relation). Nodes
 * and edges then go through `decorateErdGraph`, the same call the real scene will make.
 *
 * Scenes: `columns`, `keys` and `names` are one 5-table model at the three details (ends anchor
 * on the header in `names`); `cardinalities` shows all four cardinalities at both ends on the
 * left and the right side, an identifying relation and a self relation; `hints` shows two
 * schemas, a view, fact and dimension subtitles, a synthetic key, a link table, a data island
 * and shortened long names.
 */

type Column = Omit<ErdColumn, "linked">;
type EntitySpec = {
  id: string;
  title: string;
  entityType?: "table" | "view";
  schema?: string;
  /** Grid column and the card's top edge. */
  col: number;
  y: number;
  columns: Column[];
  rows?: number;
  hints?: ErdHints;
  description?: string;
  /** Set a width other than the content's. */
  width?: number;
};
type RelationSpec = {
  id: string;
  from: string;
  to: string;
  fromColumn?: string;
  toColumn?: string;
  fromCardinality: ErdCardinality;
  toCardinality: ErdCardinality;
  identifying?: true;
  label?: string;
  description?: string;
};
type SceneSpec = {
  detail: ErdDetail;
  schemas?: Array<{ id: string; title: string }>;
  entities: EntitySpec[];
  relations: RelationSpec[];
};
export type ErdGalleryFixture = { nodes: Node[]; edges: Edge[] };

const COLUMN_GAP = 104;
const ORIGIN = { x: 32, y: 56 };
const SELF_BUS = 32;

const rect = (
  x: number,
  y: number,
  width: number,
  height: number,
): ErdRect => ({
  x,
  y,
  width,
  height,
});

// ── Text ─────────────────────────────────────────────────────────────────────────────

/** Estimated width of `text` in `fontSize` px (monospace: 0.6 em a glyph; proportional: 0.58). */
const widthOf = (text: string, fontSize: number, mono = false) =>
  estimateTextWidth(text, fontSize * (mono ? 0.6 : 0.58), mono);

/** `text` shortened with "…" until it fits `max` px. */
function fit(
  text: string,
  max: number,
  fontSize: number,
  mono = false,
): string {
  if (widthOf(text, fontSize, mono) <= max) return text;
  let cut = text;
  while (cut.length > 1 && widthOf(`${cut}…`, fontSize, mono) > max) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

const line = (
  text: string,
  box: ErdRect,
  fontSize: number,
  mono = false,
): ErdText => ({ text: fit(text, box.width, fontSize, mono), box, fontSize });

// ── Entities ─────────────────────────────────────────────────────────────────────────

type Placed = {
  spec: EntitySpec;
  data: ErdEntityData;
  geometry: ErdEntityGeometry;
  /** Vertical middle of a column's row, or of the header when the row is not shown. */
  anchorY(column?: string): number;
};

function shownColumns(columns: ErdColumn[], detail: ErdDetail): ErdColumn[] {
  if (detail === "columns") return columns;
  if (detail === "keys") return columns.filter((c) => c.pk || c.fk || c.linked);
  return [];
}

const typeText = (c: Column) =>
  c.type === undefined ? undefined : `${c.type}${c.nullable ? "?" : ""}`;

function contentWidth(spec: EntitySpec, shown: ErdColumn[]): number {
  const title = widthOf(spec.title, M.titleFontSize) + M.glyphSize + M.gap * 3;
  const rows = shown.map(
    (c) =>
      M.paddingX * 2 +
      M.glyphSize +
      M.gap +
      widthOf(c.name, M.rowFontSize, true) +
      M.gap +
      (c.pii ? M.glyphSize + M.gap : 0) +
      (typeText(c) ? widthOf(typeText(c)!, M.rowFontSize, true) : 0),
  );
  return Math.min(
    M.maxWidth,
    Math.max(M.minWidth, M.paddingX * 2 + title, ...rows),
  );
}

function subtitleOf(spec: EntitySpec, schemaTitle?: string): string {
  return [
    schemaTitle,
    spec.entityType === "view" ? "view" : undefined,
    spec.rows !== undefined ? `${formatRows(spec.rows)} rows` : undefined,
    spec.hints?.role,
  ]
    .filter(Boolean)
    .join(" · ");
}

function placeEntity(
  spec: EntitySpec,
  x: number,
  detail: ErdDetail,
  linked: Set<string>,
  schemaTitle: string | undefined,
  order: number,
): Placed {
  const columns: ErdColumn[] = spec.columns.map((c) => ({
    ...c,
    ...(linked.has(`${spec.id}.${c.name}`) ? { linked: true as const } : {}),
  }));
  const shown = shownColumns(columns, detail);
  const hidden = columns.length - shown.length;
  const width = spec.width ?? contentWidth(spec, shown);
  const y = spec.y;
  const header = rect(x, y + M.accentHeight, width, M.headerHeight);
  const rowsTop = header.y + header.height + M.rowsPaddingY;
  const rowsHeight = shown.length
    ? shown.length * M.rowHeight + M.rowsPaddingY * 2
    : 0;
  const footerText =
    detail === "names"
      ? `${columns.length} ${columns.length === 1 ? "column" : "columns"}`
      : hidden > 0
        ? `+ ${hidden} more ${hidden === 1 ? "column" : "columns"}`
        : undefined;
  const footerTop = header.y + header.height + rowsHeight;
  const height =
    M.accentHeight +
    M.headerHeight +
    rowsHeight +
    (footerText ? M.footerHeight : 0);
  const card = rect(x, y, width, height);

  const subtitleString = subtitleOf(spec, schemaTitle);
  // Header: icon, title, subtitle, chips (right-aligned in the title row).
  const icon = rect(
    x + M.paddingX,
    header.y + (subtitleString ? 6 : 14),
    16,
    16,
  );
  const textX = icon.x + icon.width + M.gap;
  const chipTexts = (
    [
      spec.hints?.syntheticKey ? "synthetic-key" : undefined,
      spec.hints?.linkTable ? "link-table" : undefined,
      spec.hints?.dataIsland ? "data-island" : undefined,
    ] as const
  ).filter((h) => h !== undefined);
  let chipRight = x + width - M.paddingX;
  const hints: ErdHintChip[] = [];
  for (const hint of [...chipTexts].reverse()) {
    const w = widthOf(HINT_WORDS[hint], M.metaFontSize) + 10;
    const chipRect = rect(
      chipRight - w,
      header.y + (subtitleString ? 6 : 14),
      w,
      16,
    );
    chipRight -= w + 4;
    hints.unshift({
      hint,
      rect: chipRect,
      text: line(
        HINT_WORDS[hint],
        rect(chipRect.x + 5, chipRect.y, w - 10, 16),
        M.metaFontSize,
      ),
    });
  }
  const titleRight = hints.length ? chipRight - 2 : x + width - M.paddingX;
  const title = line(
    spec.title,
    rect(
      textX,
      header.y + (subtitleString ? 5 : 13),
      Math.max(8, titleRight - textX),
      18,
    ),
    M.titleFontSize,
  );
  const subtitle = subtitleString
    ? line(
        subtitleString,
        rect(textX, header.y + 24, x + width - M.paddingX - textX, 16),
        M.metaFontSize,
      )
    : undefined;

  const rows: ErdRowGeometry[] = shown.map((c, i) => {
    const top = rowsTop + i * M.rowHeight;
    const type = typeText(c);
    const typeW = type ? widthOf(type, M.rowFontSize, true) : 0;
    const typeBox = type
      ? rect(x + width - M.paddingX - typeW, top + 4, typeW, 16)
      : undefined;
    const piiBox = c.pii
      ? rect(
          (typeBox ? typeBox.x - M.gap : x + width - M.paddingX) - M.glyphSize,
          top + (M.rowHeight - M.glyphSize) / 2,
          M.glyphSize,
          M.glyphSize,
        )
      : undefined;
    const nameX = x + M.paddingX + M.glyphSize + M.gap;
    const nameRight = (piiBox ?? typeBox)?.x ?? x + width - M.paddingX;
    return {
      column: c.name,
      rect: rect(x, top, width, M.rowHeight),
      ...(c.pk || c.fk
        ? {
            key: rect(
              x + M.paddingX,
              top + (M.rowHeight - M.glyphSize) / 2,
              M.glyphSize,
              M.glyphSize,
            ),
          }
        : {}),
      name: line(
        c.name,
        rect(nameX, top + 4, Math.max(8, nameRight - M.gap - nameX), 16),
        M.rowFontSize,
        true,
      ),
      ...(piiBox ? { pii: piiBox } : {}),
      ...(type && typeBox
        ? { type: { text: type, box: typeBox, fontSize: M.rowFontSize } }
        : {}),
    };
  });

  const geometry: ErdEntityGeometry = {
    rect: card,
    accent: rect(x, y, width, M.accentHeight),
    header,
    icon,
    title,
    ...(subtitle ? { subtitle } : {}),
    hints,
    rows,
    ...(footerText
      ? {
          footer: {
            rect: rect(x, footerTop, width, M.footerHeight),
            text: line(
              footerText,
              rect(x + M.paddingX, footerTop + 3, width - M.paddingX * 2, 16),
              M.metaFontSize,
            ),
          },
        }
      : {}),
  };
  const data: ErdEntityData = {
    title: spec.title,
    entityType: spec.entityType ?? "table",
    ...(spec.schema ? { schema: spec.schema } : {}),
    columns,
    ...(spec.description ? { description: spec.description } : {}),
    ...(spec.rows !== undefined ? { rows: spec.rows } : {}),
    ...(spec.hints ? { hints: spec.hints } : {}),
    order,
  };
  return {
    spec,
    data,
    geometry,
    anchorY(column) {
      const row = rows.find((r) => r.column === column);
      return row
        ? row.rect.y + row.rect.height / 2
        : header.y + header.height / 2;
    },
  };
}

// ── Relations ────────────────────────────────────────────────────────────────────────

function route(
  from: Placed,
  to: Placed,
  rel: RelationSpec,
  busOffset: number,
  label: string | undefined,
): ErdRelationRoute {
  const a = from.geometry.rect;
  const b = to.geometry.rect;
  let y0 = from.anchorY(rel.fromColumn);
  let y1 = to.anchorY(rel.toColumn);
  if (from === to && y0 === y1) {
    // A same-anchor self relation: the ends sit `selfSplit` above and below the anchor middle.
    y0 -= M.selfSplit;
    y1 += M.selfSplit;
  }
  let sourceSide: ErdSide;
  let targetSide: ErdSide;
  let points: ErdPoint[];
  if (from === to || (a.x < b.x + b.width && b.x < a.x + a.width)) {
    // Same card or same column: both ends on the right, one bus outside the wider card.
    sourceSide = targetSide = "right";
    const right = Math.max(a.x + a.width, b.x + b.width);
    const bus = right + SELF_BUS + Math.max(0, busOffset);
    points = [
      { x: a.x + a.width, y: y0 },
      { x: bus, y: y0 },
      { x: bus, y: y1 },
      { x: b.x + b.width, y: y1 },
    ];
  } else if (a.x + a.width <= b.x) {
    sourceSide = "right";
    targetSide = "left";
    const bus = Math.round((a.x + a.width + b.x) / 2) + busOffset;
    points = [
      { x: a.x + a.width, y: y0 },
      ...(y0 === y1
        ? []
        : [
            { x: bus, y: y0 },
            { x: bus, y: y1 },
          ]),
      { x: b.x, y: y1 },
    ];
  } else {
    sourceSide = "left";
    targetSide = "right";
    const bus = Math.round((b.x + b.width + a.x) / 2) + busOffset;
    points = [
      { x: a.x, y: y0 },
      ...(y0 === y1
        ? []
        : [
            { x: bus, y: y0 },
            { x: bus, y: y1 },
          ]),
      { x: b.x + b.width, y: y1 },
    ];
  }
  // The label rides the middle of the longest segment (the bus when there is one).
  let at = { x: points[0]!.x, y: points[0]!.y };
  let best = -1;
  points.slice(1).forEach((p, i) => {
    const q = points[i]!;
    const len = Math.hypot(p.x - q.x, p.y - q.y);
    if (len > best) {
      best = len;
      at = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    }
  });
  const labelW = label ? widthOf(label, M.metaFontSize, true) + 8 : 0;
  return {
    points,
    sourceSide,
    targetSide,
    sourceAnchor: rel.fromColumn
      ? { kind: "row", column: rel.fromColumn }
      : { kind: "header" },
    targetAnchor: rel.toColumn
      ? { kind: "row", column: rel.toColumn }
      : { kind: "header" },
    ...(label
      ? {
          label: {
            text: label,
            box: rect(Math.round(at.x - labelW / 2), at.y - 8, labelW, 16),
            fontSize: M.metaFontSize,
          },
        }
      : {}),
  };
}

// ── Label placement ──────────────────────────────────────────────────────────────────

type Box = { x: number; y: number; width: number; height: number };

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

/** The end zones of a route (src/spec/flow-spec/erd-layout.ts, `ErdRelationRoute.label`). */
function endZones(r: ErdRelationRoute): Box[] {
  const ends = [
    { p: r.points[0]!, side: r.sourceSide },
    { p: r.points[r.points.length - 1]!, side: r.targetSide },
  ];
  return ends.map(({ p, side }) => ({
    x: side === "left" ? p.x - M.endStub : p.x,
    y: p.y - M.endZoneHalf,
    width: M.endStub,
    height: 2 * M.endZoneHalf,
  }));
}

/**
 * Moves each label to the nearest spot on its route that is clear of every route's end zones,
 * of the cards, and of the labels placed before it. A label that already sits clear stays.
 */
function placeLabels(routes: ErdRelationRoute[], cards: Box[]): void {
  const zones = routes.flatMap(endZones);
  const taken: Box[] = [];
  for (const r of routes) {
    const label = r.label;
    if (!label) continue;
    const { width, height } = label.box;
    const clear = (box: Box) =>
      !zones.some((z) => overlaps(box, z)) &&
      !cards.some((c) => overlaps(box, c)) &&
      !taken.some((t) => overlaps(box, t));
    const home = label.box;
    let best: Box | undefined = clear(home) ? home : undefined;
    if (!best) {
      let bestDistance = Infinity;
      r.points.slice(1).forEach((p, i) => {
        const q = r.points[i]!;
        const length = Math.hypot(p.x - q.x, p.y - q.y);
        for (let d = 0; d <= length; d += 2) {
          const t = length === 0 ? 0 : d / length;
          const cx = q.x + (p.x - q.x) * t;
          const cy = q.y + (p.y - q.y) * t;
          const box = rect(
            Math.round(cx - width / 2),
            cy - height / 2,
            width,
            height,
          );
          const distance = Math.hypot(
            box.x + width / 2 - (home.x + width / 2),
            box.y - home.y,
          );
          if (distance < bestDistance && clear(box)) {
            best = box;
            bestDistance = distance;
          }
        }
      });
    }
    if (best) label.box = best;
    taken.push(label.box);
  }
}

// ── Scene ────────────────────────────────────────────────────────────────────────────

function buildScene(spec: SceneSpec): ErdGalleryFixture {
  const detail = spec.detail;
  const linked = new Set<string>();
  for (const r of spec.relations) {
    if (r.fromColumn) linked.add(`${r.from}.${r.fromColumn}`);
    if (r.toColumn) linked.add(`${r.to}.${r.toColumn}`);
  }
  const schemaTitle = new Map((spec.schemas ?? []).map((s) => [s.id, s.title]));
  // Column x: each grid column is as wide as its widest card.
  const widths = new Map<number, number>();
  const probe = spec.entities.map((e) => {
    const columns: ErdColumn[] = e.columns.map((c) => ({
      ...c,
      ...(linked.has(`${e.id}.${c.name}`) ? { linked: true as const } : {}),
    }));
    return {
      e,
      w: e.width ?? contentWidth(e, shownColumns(columns, detail)),
    };
  });
  for (const { e, w } of probe)
    widths.set(e.col, Math.max(widths.get(e.col) ?? 0, w));
  const colX = new Map<number, number>();
  let x = ORIGIN.x;
  for (const col of [...widths.keys()].sort((p, q) => p - q)) {
    colX.set(col, x);
    x += widths.get(col)! + COLUMN_GAP;
  }
  const placed = new Map<string, Placed>();
  spec.entities.forEach((e, i) =>
    placed.set(
      e.id,
      placeEntity(
        { ...e, y: e.y + ORIGIN.y },
        colX.get(e.col)!,
        detail,
        linked,
        e.schema ? schemaTitle.get(e.schema) : undefined,
        i,
      ),
    ),
  );

  const nodes: Node[] = [];
  (spec.schemas ?? []).forEach((s, order) => {
    const members = [...placed.values()].filter((p) => p.spec.schema === s.id);
    if (members.length === 0) return;
    const left = Math.min(...members.map((p) => p.geometry.rect.x));
    const right = Math.max(
      ...members.map((p) => p.geometry.rect.x + p.geometry.rect.width),
    );
    const top = Math.min(...members.map((p) => p.geometry.rect.y));
    const bottom = Math.max(
      ...members.map((p) => p.geometry.rect.y + p.geometry.rect.height),
    );
    const frame = rect(
      left - M.schemaPadding,
      top - M.schemaPadding - M.schemaHeaderHeight,
      right - left + M.schemaPadding * 2,
      bottom - top + M.schemaPadding * 2 + M.schemaHeaderHeight,
    );
    const header = rect(frame.x, frame.y, frame.width, M.schemaHeaderHeight);
    nodes.push({
      id: s.id,
      type: ERD_SCHEMA_TYPE,
      position: { x: frame.x, y: frame.y },
      width: frame.width,
      height: frame.height,
      data: {
        title: s.title,
        order,
        geometry: {
          rect: frame,
          header,
          title: line(
            s.title,
            rect(
              header.x + M.paddingX,
              header.y + 6,
              header.width - M.paddingX * 2,
              16,
            ),
            M.titleFontSize,
          ),
        },
      },
    });
  });
  for (const p of placed.values()) {
    nodes.push({
      id: p.spec.id,
      type: ERD_ENTITY_TYPE,
      position: { x: p.geometry.rect.x, y: p.geometry.rect.y },
      width: p.geometry.rect.width,
      height: p.geometry.rect.height,
      data: { ...p.data, geometry: p.geometry },
    });
  }
  const buses = new Map<string, number>();
  const edges: Edge[] = spec.relations.map((rel, order) => {
    const from = placed.get(rel.from)!;
    const to = placed.get(rel.to)!;
    const key = [from.geometry.rect.x, to.geometry.rect.x].sort().join("|");
    const n = buses.get(key) ?? 0;
    buses.set(key, n + 1);
    const offset = ((n % 5) - 2) * 8;
    return {
      id: rel.id,
      type: ERD_RELATION_TYPE,
      source: rel.from,
      target: rel.to,
      data: {
        ...(rel.fromColumn ? { fromColumn: rel.fromColumn } : {}),
        ...(rel.toColumn ? { toColumn: rel.toColumn } : {}),
        fromCardinality: rel.fromCardinality,
        toCardinality: rel.toCardinality,
        ...(rel.identifying ? { identifying: true } : {}),
        ...(rel.label ? { label: rel.label } : {}),
        ...(rel.description ? { description: rel.description } : {}),
        order,
        route: route(from, to, rel, offset, rel.label),
      },
    };
  });
  placeLabels(
    edges.map((e) => (e.data as { route: ErdRelationRoute }).route),
    [...placed.values()].map((p) => p.geometry.rect),
  );
  return decorateErdGraph(nodes, edges);
}

// ── The scenes ───────────────────────────────────────────────────────────────────────

const id = (name = "id"): Column => ({ name, type: "uuid", pk: true });

const SHOP: Omit<SceneSpec, "detail"> = {
  entities: [
    {
      id: "customers",
      title: "customers",
      col: 0,
      y: 0,
      rows: 12_400,
      columns: [
        id(),
        { name: "name", type: "text" },
        { name: "email", type: "text", pii: true },
        { name: "phone", type: "text", pii: true, nullable: true },
        { name: "created_at", type: "timestamptz" },
      ],
    },
    {
      id: "orders",
      title: "orders",
      col: 1,
      y: 24,
      rows: 86_000,
      columns: [
        id(),
        { name: "customer_id", type: "uuid", fk: true },
        { name: "status", type: "text" },
        { name: "total", type: "numeric(12,2)" },
        { name: "placed_at", type: "timestamptz" },
        { name: "note", type: "text", nullable: true },
      ],
    },
    {
      id: "order_items",
      title: "order_items",
      col: 2,
      y: 150,
      rows: 310_000,
      columns: [
        { name: "order_id", type: "uuid", pk: true, fk: true },
        { name: "product_id", type: "uuid", pk: true, fk: true },
        { name: "quantity", type: "int" },
        { name: "unit_price", type: "numeric(12,2)" },
      ],
    },
    {
      id: "products",
      title: "products",
      col: 3,
      y: 40,
      rows: 950,
      columns: [
        id(),
        { name: "sku", type: "text" },
        { name: "name", type: "text" },
        { name: "price", type: "numeric(12,2)" },
        { name: "category_id", type: "uuid", fk: true, nullable: true },
      ],
    },
    {
      id: "categories",
      title: "categories",
      col: 4,
      y: 120,
      rows: 40,
      columns: [id(), { name: "name", type: "text" }],
    },
  ],
  relations: [
    {
      id: "orders.customer_id->customers.id",
      from: "orders",
      to: "customers",
      fromColumn: "customer_id",
      toColumn: "id",
      fromCardinality: "many",
      toCardinality: "one",
      label: "places",
    },
    {
      id: "order_items.order_id->orders.id",
      from: "order_items",
      to: "orders",
      fromColumn: "order_id",
      toColumn: "id",
      fromCardinality: "many",
      toCardinality: "one",
      identifying: true,
    },
    {
      id: "order_items.product_id->products.id",
      from: "order_items",
      to: "products",
      fromColumn: "product_id",
      toColumn: "id",
      fromCardinality: "many",
      toCardinality: "one",
      identifying: true,
    },
    {
      id: "products.category_id->categories.id",
      from: "products",
      to: "categories",
      fromColumn: "category_id",
      toColumn: "id",
      fromCardinality: "many",
      toCardinality: "zero-one",
    },
  ],
};

const CARDS = ["one", "many", "zero-one", "zero-many"] as const;

/** Four rows of A → B and C → B, so every cardinality is drawn at both ends on both sides. */
function cardinalityScene(): SceneSpec {
  const small = (
    name: string,
    col: number,
    row: number,
    withFk: boolean,
  ): EntitySpec => ({
    id: name,
    title: name,
    col,
    y: row * 112,
    columns: withFk ? [id(), { name: "b_id", type: "uuid", fk: true }] : [id()],
    width: 168,
  });
  const entities: EntitySpec[] = [];
  const relations: RelationSpec[] = [];
  CARDS.forEach((c, i) => {
    const other = CARDS[3 - i]!;
    entities.push(small(`a${i + 1}`, 0, i, true));
    entities.push(small(`b${i + 1}`, 1, i, false));
    entities.push(small(`c${i + 1}`, 2, i, true));
    relations.push({
      id: `a${i + 1}->b${i + 1}`,
      from: `a${i + 1}`,
      to: `b${i + 1}`,
      fromColumn: "b_id",
      toColumn: "id",
      fromCardinality: c,
      toCardinality: other,
      identifying: i === 2 ? true : undefined,
      label: i === 0 ? "owns" : undefined,
    });
    relations.push({
      id: `c${i + 1}->b${i + 1}`,
      from: `c${i + 1}`,
      to: `b${i + 1}`,
      fromColumn: "b_id",
      toColumn: "id",
      fromCardinality: other,
      toCardinality: c,
    });
  });
  entities.push({
    id: "employees",
    title: "employees",
    col: 0,
    y: 4 * 112 + 8,
    width: 200,
    columns: [
      id(),
      { name: "name", type: "text" },
      { name: "title", type: "text" },
      { name: "manager_id", type: "uuid", fk: true, nullable: true },
    ],
  });
  relations.push({
    id: "employees.manager_id->employees.id",
    from: "employees",
    to: "employees",
    fromColumn: "manager_id",
    toColumn: "id",
    fromCardinality: "zero-many",
    toCardinality: "zero-one",
    label: "manages",
  });
  return { detail: "columns", entities, relations };
}

const HINTS: SceneSpec = {
  detail: "columns",
  schemas: [
    { id: "sales", title: "Sales model" },
    { id: "reporting", title: "Reporting" },
  ],
  entities: [
    {
      id: "Sales",
      title: "Sales",
      width: 248,
      schema: "sales",
      col: 1,
      y: 0,
      rows: 3_200_000,
      hints: { role: "fact", source: "lib://QVD/sales.qvd" },
      columns: [
        { name: "OrderID", type: "int", pk: true },
        { name: "CustomerID", type: "int", fk: true },
        { name: "$Syn 1", type: "text", fk: true },
        { name: "Amount", type: "money" },
        { name: "Email", type: "text", pii: true, nullable: true },
      ],
    },
    {
      id: "Customer",
      title: "Customer",
      width: 248,
      schema: "sales",
      col: 0,
      y: 0,
      rows: 48_000,
      hints: { role: "dimension" },
      columns: [
        { name: "CustomerID", type: "int", pk: true },
        { name: "Name", type: "text" },
      ],
    },
    {
      id: "$Syn 1 Table",
      title: "$Syn 1 Table",
      width: 248,
      schema: "sales",
      col: 2,
      y: 0,
      hints: { syntheticKey: true },
      columns: [
        { name: "$Syn 1", type: "text", pk: true },
        { name: "Year", type: "int" },
        { name: "Region", type: "text" },
      ],
    },
    {
      id: "LinkTable",
      title: "LinkTable",
      width: 248,
      schema: "sales",
      col: 1,
      y: 190,
      rows: 540_000,
      hints: { linkTable: true },
      columns: [
        { name: "OrderID", type: "int", fk: true },
        { name: "BudgetKey", type: "text" },
      ],
    },
    {
      id: "Orphan",
      title: "Orphan",
      width: 248,
      schema: "sales",
      col: 0,
      y: 190,
      rows: 120,
      hints: { dataIsland: true },
      columns: [{ name: "Note", type: "text" }],
    },
    {
      id: "v_revenue_by_month",
      title: "v_revenue_by_month",
      entityType: "view",
      width: 248,
      schema: "reporting",
      col: 3,
      y: 0,
      rows: 36,
      columns: [
        { name: "month", type: "date" },
        { name: "revenue", type: "money" },
      ],
    },
    {
      id: "customer_lifetime_value_summary_by_region_and_quarter",
      title: "customer_lifetime_value_summary_by_region_and_quarter",
      schema: "reporting",
      col: 3,
      y: 130,
      width: M.maxWidth,
      columns: [
        {
          name: "customer_lifetime_value_in_local_currency",
          type: "numeric(18,4)",
          pk: true,
        },
        { name: "region", type: "text" },
      ],
    },
  ],
  relations: [
    {
      id: "Sales.CustomerID->Customer.CustomerID",
      from: "Sales",
      to: "Customer",
      fromColumn: "CustomerID",
      toColumn: "CustomerID",
      fromCardinality: "many",
      toCardinality: "one",
    },
    {
      id: "Sales.$Syn 1->$Syn 1 Table.$Syn 1",
      from: "Sales",
      to: "$Syn 1 Table",
      fromColumn: "$Syn 1",
      toColumn: "$Syn 1",
      fromCardinality: "many",
      toCardinality: "one",
    },
    {
      id: "LinkTable.OrderID->Sales.OrderID",
      from: "LinkTable",
      to: "Sales",
      fromColumn: "OrderID",
      toColumn: "OrderID",
      fromCardinality: "many",
      toCardinality: "one",
    },
  ],
};

const shop = (detail: ErdDetail) =>
  buildScene({
    ...SHOP,
    detail,
    relations:
      detail === "names"
        ? [
            ...SHOP.relations,
            // Header to header: the two ends are split by `selfSplit`.
            {
              id: "categories->categories",
              from: "categories",
              to: "categories",
              fromCardinality: "many",
              toCardinality: "zero-one",
            },
          ]
        : SHOP.relations,
  });

/** The gallery's scenes, built once when the module loads (development builds only). */
export const erdGalleryFixtures = {
  columns: shop("columns"),
  keys: shop("keys"),
  names: shop("names"),
  cardinalities: buildScene(cardinalityScene()),
  hints: buildScene(HINTS),
} satisfies Record<string, ErdGalleryFixture>;

export type ErdGalleryKey = keyof typeof erdGalleryFixtures;
