/**
 * DG-95 E2 — the ERD family's text measurement and card model: which columns a detail mode
 * shows, where each relation end anchors, and every entity card's local geometry (accent,
 * header, icon, title, subtitle, hint chips, rows, footer) with its text fitted once. Contracts:
 * the scene src/spec/flow-spec/erd.ts, the geometry src/spec/flow-spec/erd-layout.ts. Pure,
 * React-free and deterministic.
 *
 * Text roles and the probe: titles (entity and schema) are set like `text-caption font-semibold`
 * (13 px), row names like `text-meta` (12 px), column types like `font-mono text-meta` (12 px
 * monospaced). Meta text (subtitle, chips, footer, relation labels) is `text-meta` at
 * `ERD_METRICS.metaFontSize` (12 px). Where there is no probe (Node, tests) every
 * width is the shared per-character estimate (`estimateTextWidth`): proportional for every role
 * but `type`, which is monospaced.
 */
import type { measureProbe } from "../measure-probe";
import { estimateTextWidth, probeTextMeasure } from "../text-measure";
import {
  ERD_ENTITY_TYPE,
  ERD_RELATION_TYPE,
  ERD_SCHEMA_TYPE,
  type ErdColumn,
  type ErdDetail,
  type ErdEntityData,
  type ErdRelationData,
  type ErdSchemaData,
} from "../../spec/flow-spec/erd";
import {
  ERD_METRICS,
  type ErdAnchor,
  type ErdEntityGeometry,
  type ErdHintChip,
  type ErdRect,
  type ErdRowGeometry,
  type ErdSide,
  type ErdText,
} from "../../spec/flow-spec/erd-layout";

const K = ERD_METRICS;

// ── Text ─────────────────────────────────────────────────────────────────────────────

/** What a piece of ERD text is set in. */
export type ErdTextRole = "title" | "meta" | "name" | "type";

/** Width of `text` set in `role`, in whole CSS px. */
export type ErdTextMeasure = (role: ErdTextRole, text: string) => number;

/** Font size and line-box height of each role (the line box is the text's `box` height). */
export const ERD_TEXT = {
  title: { fontSize: K.titleFontSize, lineHeight: 18 },
  meta: { fontSize: K.metaFontSize, lineHeight: 14 },
  name: { fontSize: K.rowFontSize, lineHeight: 16 },
  type: { fontSize: K.rowFontSize, lineHeight: 16 },
} as const satisfies Record<
  ErdTextRole,
  { fontSize: number; lineHeight: number }
>;

/**
 * The type utilities each role is probed with; renderers draw with the same classes (meta text
 * at 11 px; see the file header for the scaling).
 */
export const ERD_TEXT_CLASS: Record<ErdTextRole, string> = {
  title: "text-caption font-semibold",
  meta: "text-meta",
  name: "text-meta",
  type: "font-mono text-meta",
};

/** The deterministic estimate (Node, and wherever the probe has no DOM). */
export const estimateErdMeasure: ErdTextMeasure = (role, text) => {
  const size = ERD_TEXT[role].fontSize;
  if (role === "type") return estimateTextWidth(text, size * 0.6, true);
  return estimateTextWidth(text, size * (role === "title" ? 0.58 : 0.55));
};

/** The browser's own widths through the shared probe; the estimate where there is no DOM. */
export function probeErdMeasure(probe: typeof measureProbe): ErdTextMeasure {
  return probeTextMeasure<ErdTextRole>(
    probe,
    "erd",
    (role) => `whitespace-pre ${ERD_TEXT_CLASS[role]}`,
    estimateErdMeasure,
  );
}

const ELLIPSIS = "…";

/**
 * `text` as it fits `max` px in `role`: whole when it fits, else the longest prefix (trailing
 * spaces dropped) followed by "…" that fits, else "…" alone. A `suffix` (a nullable type's "?")
 * is always kept after the text: "varchar(2…?". Returns the final text and width.
 */
export function fitText(
  measure: ErdTextMeasure,
  role: ErdTextRole,
  text: string,
  max: number,
  suffix = "",
): { text: string; width: number } {
  const full = measure(role, text + suffix);
  if (full <= max) return { text: text + suffix, width: full };
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length - 1;
  let best = {
    text: ELLIPSIS + suffix,
    width: measure(role, ELLIPSIS + suffix),
  };
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate =
      chars.slice(0, mid).join("").trimEnd() + ELLIPSIS + suffix;
    const width = measure(role, candidate);
    if (width <= max) {
      best = { text: candidate, width };
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

/** One line of fitted text at (x, y), at most `max` px wide; its box is the fitted width. */
export function placeText(
  measure: ErdTextMeasure,
  role: ErdTextRole,
  text: string,
  x: number,
  y: number,
  max: number,
): ErdText {
  const fitted = fitText(measure, role, text, Math.max(0, max));
  return {
    text: fitted.text,
    box: {
      x,
      y,
      width: Math.min(fitted.width, Math.max(0, max)),
      height: ERD_TEXT[role].lineHeight,
    },
    fontSize: ERD_TEXT[role].fontSize,
  };
}

// ── Scene ────────────────────────────────────────────────────────────────────────────

/** The compiled scene as the family reads it; a `FlowSpec` and a React Flow scene both fit. */
export interface ErdScene {
  nodes: readonly { id: string; type?: string; data?: unknown }[];
  edges: readonly {
    id: string;
    source: string;
    target: string;
    type?: string;
    data?: unknown;
  }[];
}

const orderOf = (data: unknown) => {
  const order = (data as { order?: unknown } | undefined)?.order;
  return typeof order === "number" ? order : Number.MAX_SAFE_INTEGER;
};
const byOrder = <T extends { id: string; data?: unknown }>(
  list: readonly T[],
) =>
  [...list].sort(
    (a, b) =>
      orderOf(a.data) - orderOf(b.data) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

export interface SceneSchema {
  id: string;
  data: ErdSchemaData;
}
export interface SceneEntity {
  id: string;
  data: ErdEntityData;
}
export interface SceneRelation {
  id: string;
  source: string;
  target: string;
  data: ErdRelationData;
}

/** The scene's schemas, entities and relations, each in `order`; relations with unknown ends dropped. */
export function readErdScene(scene: ErdScene): {
  schemas: SceneSchema[];
  entities: SceneEntity[];
  relations: SceneRelation[];
} {
  const schemas = byOrder(
    scene.nodes.filter((n) => n.type === ERD_SCHEMA_TYPE),
  ).map((n) => ({ id: n.id, data: n.data as ErdSchemaData }));
  const entities = byOrder(
    scene.nodes.filter((n) => n.type === ERD_ENTITY_TYPE),
  ).map((n) => ({ id: n.id, data: n.data as ErdEntityData }));
  const known = new Set(entities.map((e) => e.id));
  const relations = byOrder(
    scene.edges.filter(
      (e) =>
        e.type === ERD_RELATION_TYPE &&
        known.has(e.source) &&
        known.has(e.target),
    ),
  ).map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    data: e.data as ErdRelationData,
  }));
  return { schemas, entities, relations };
}

// ── Detail and anchors ───────────────────────────────────────────────────────────────

/** Whether `column` has a row in `detail` (erd.ts: keys = pk, fk or linked; names = none). */
export function columnShown(column: ErdColumn, detail: ErdDetail): boolean {
  if (detail === "columns") return true;
  if (detail === "names") return false;
  return Boolean(column.pk || column.fk || column.linked);
}

/** Where one relation end anchors: its column's row when shown, else the header. */
export function endAnchor(
  entity: ErdEntityData,
  column: string | undefined,
  detail: ErdDetail,
): ErdAnchor {
  if (column === undefined) return { kind: "header" };
  const col = entity.columns.find((c) => c.name === column);
  return col && columnShown(col, detail)
    ? { kind: "row", column }
    : { kind: "header" };
}

// ── Cards ────────────────────────────────────────────────────────────────────────────

/** Header layout inside the card (card-local y). */
const HEADER_TOP = K.accentHeight;
const HEADER_BOTTOM = K.accentHeight + K.headerHeight;
/** The header's vertical middle: where a header anchor meets the border. */
export const HEADER_ANCHOR_Y = HEADER_TOP + K.headerHeight / 2;
const TITLE_Y = HEADER_TOP + 6;
const TITLE_Y_ALONE =
  HEADER_TOP + (K.headerHeight - ERD_TEXT.title.lineHeight) / 2;
const SUBTITLE_Y = HEADER_TOP + 26;
const TEXT_X = K.paddingX + K.glyphSize + K.gap;
const CHIP_PAD_X = 6;
const CHIP_HEIGHT = 16;
/** Least room a row's type keeps when a long name and a long type compete. */
const TYPE_SHARE = 0.4;

const HINT_WORDS = {
  "synthetic-key": "synthetic key",
  "link-table": "link table",
  "data-island": "data island",
} as const;

/** 1234 → "1.2k", 3400000 → "3.4M". */
export function compactCount(value: number): string {
  const units: Array<[number, string]> = [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"],
  ];
  for (const [size, unit] of units) {
    if (Math.abs(value) >= size) {
      const scaled = value / size;
      const text =
        scaled >= 100 ? String(Math.round(scaled)) : scaled.toFixed(1);
      return `${text.replace(/\.0$/, "")}${unit}`;
    }
  }
  return String(Math.round(value));
}

/** "Schema · view · 1.2M rows · fact", whichever apply; undefined when nothing does. */
export function subtitleOf(
  entity: ErdEntityData,
  schemaTitle: string | undefined,
): string | undefined {
  const parts: string[] = [];
  if (schemaTitle) parts.push(schemaTitle);
  if (entity.entityType === "view") parts.push("view");
  if (typeof entity.rows === "number" && Number.isFinite(entity.rows))
    parts.push(
      `${compactCount(entity.rows)} ${entity.rows === 1 ? "row" : "rows"}`,
    );
  if (entity.hints?.role) parts.push(entity.hints.role);
  return parts.length ? parts.join(" · ") : undefined;
}

/** The footer text of a card in `detail` showing `shown` of its columns; undefined: none. */
export function footerOf(
  entity: ErdEntityData,
  detail: ErdDetail,
  shown: number,
): string | undefined {
  const total = entity.columns.length;
  if (detail === "keys" && total > shown) {
    const hidden = total - shown;
    return `+ ${hidden} more ${hidden === 1 ? "column" : "columns"}`;
  }
  if (detail === "names" && total > 0)
    return `${total} ${total === 1 ? "column" : "columns"}`;
  return undefined;
}

/** A measured entity card in card-local coordinates (its rect at (0, 0)). */
export interface ErdCard {
  id: string;
  data: ErdEntityData;
  width: number;
  height: number;
  geometry: ErdEntityGeometry;
  /** Shown column → its row's vertical middle (card-local). */
  rowY: ReadonlyMap<string, number>;
}

const typeText = (column: ErdColumn) =>
  column.type === undefined
    ? undefined
    : `${column.type}${column.nullable ? "?" : ""}`;

/** The card of one entity in `detail`: size, every box and fitted text, row anchors. */
export function buildCard(
  id: string,
  entity: ErdEntityData,
  detail: ErdDetail,
  schemaTitle: string | undefined,
  measure: ErdTextMeasure,
): ErdCard {
  const shown = entity.columns.filter((c) => columnShown(c, detail));
  // Align every row after a key gutter wide enough for both roles. A dual key must not
  // trade away either meaning or overlap the column name.
  const keyWidth = shown.some((c) => c.pk && c.fk)
    ? 2 * K.glyphSize
    : K.glyphSize;
  const rowTextX = TEXT_X + keyWidth - K.glyphSize;
  const subtitle = subtitleOf(entity, schemaTitle);
  const footer = footerOf(entity, detail, shown.length);
  const hints = (
    [
      entity.hints?.syntheticKey ? "synthetic-key" : undefined,
      entity.hints?.linkTable ? "link-table" : undefined,
      entity.hints?.dataIsland ? "data-island" : undefined,
    ] as const
  ).filter((h): h is keyof typeof HINT_WORDS => h !== undefined);
  const chipWidths = hints.map(
    (h) => measure("meta", HINT_WORDS[h]) + 2 * CHIP_PAD_X,
  );
  const chipsWidth = chipWidths.length
    ? chipWidths.reduce((a, b) => a + b, 0) + K.gap * (chipWidths.length - 1)
    : 0;
  // DG-116: a `ws/` ref's expand toggle ends the title line (after the chips).
  const toggleWidth = entity.ref?.startsWith("ws/") ? K.toggleSize + K.gap : 0;

  // Width: the widest line, clamped.
  const needs: number[] = [
    TEXT_X +
      measure("title", entity.title) +
      (chipsWidth ? K.gap + chipsWidth : 0) +
      toggleWidth +
      K.paddingX,
  ];
  if (subtitle) needs.push(TEXT_X + measure("meta", subtitle) + K.paddingX);
  if (footer) needs.push(TEXT_X + measure("meta", footer) + K.paddingX);
  for (const column of shown) {
    const type = typeText(column);
    needs.push(
      rowTextX +
        measure("name", column.name) +
        (column.pii ? K.gap + K.glyphSize : 0) +
        (type ? 2 * K.gap + measure("type", type) : 0) +
        K.paddingX,
    );
  }
  // DG-116: a frame widens the card past the cap when it must; the rows keep their layout.
  const width = Math.max(
    Math.min(K.maxWidth, Math.max(K.minWidth, Math.ceil(Math.max(...needs)))),
    entity.frame ? Math.ceil(entity.frame.width + 2 * K.paddingX) : 0,
  );

  // Header.
  const titleY = subtitle ? TITLE_Y : TITLE_Y_ALONE;
  const chipsX = width - K.paddingX - toggleWidth - chipsWidth;
  const title = placeText(
    measure,
    "title",
    entity.title,
    TEXT_X,
    titleY,
    (chipsWidth ? chipsX - K.gap : width - K.paddingX - toggleWidth) - TEXT_X,
  );
  const chips: ErdHintChip[] = [];
  let chipX = chipsX;
  hints.forEach((hint, i) => {
    const chipW = chipWidths[i]!;
    const chipY = titleY + (ERD_TEXT.title.lineHeight - CHIP_HEIGHT) / 2;
    chips.push({
      hint,
      rect: { x: chipX, y: chipY, width: chipW, height: CHIP_HEIGHT },
      text: placeText(
        measure,
        "meta",
        HINT_WORDS[hint],
        chipX + CHIP_PAD_X,
        chipY + (CHIP_HEIGHT - ERD_TEXT.meta.lineHeight) / 2,
        chipW - 2 * CHIP_PAD_X,
      ),
    });
    chipX += chipW + K.gap;
  });

  // Rows.
  const rowsTop = HEADER_BOTTOM + K.rowsPaddingY;
  const rows: ErdRowGeometry[] = [];
  const rowY = new Map<string, number>();
  shown.forEach((column, i) => {
    const y = rowsTop + i * K.rowHeight;
    const textY = y + (K.rowHeight - ERD_TEXT.name.lineHeight) / 2;
    const glyphY = y + (K.rowHeight - K.glyphSize) / 2;
    const type = typeText(column);
    const available =
      width - rowTextX - K.paddingX - (column.pii ? K.gap + K.glyphSize : 0);
    const nameWidth = measure("name", column.name);
    let typeBudget = 0;
    if (type) {
      const typeWidth = measure("type", type);
      typeBudget = Math.min(
        typeWidth,
        Math.max(
          available - nameWidth - 2 * K.gap,
          Math.floor(available * TYPE_SHARE),
        ),
      );
    }
    const name = placeText(
      measure,
      "name",
      column.name,
      rowTextX,
      textY,
      available - (type ? typeBudget + 2 * K.gap : 0),
    );
    const row: ErdRowGeometry = {
      column: column.name,
      rect: { x: 0, y, width, height: K.rowHeight },
      name,
    };
    if (column.pk || column.fk)
      row.key = {
        x: K.paddingX,
        y: glyphY,
        width: keyWidth,
        height: K.glyphSize,
      };
    if (column.pii)
      row.pii = {
        x: rowTextX + name.box.width + K.gap,
        y: glyphY,
        width: K.glyphSize,
        height: K.glyphSize,
      };
    if (type) {
      // The renderer draws `type.text` as given: a shortened nullable type keeps its "?".
      const fitted = fitText(
        measure,
        "type",
        column.type ?? "",
        typeBudget,
        column.nullable ? "?" : "",
      );
      const typeWidth = Math.min(fitted.width, typeBudget);
      row.type = {
        text: fitted.text,
        box: {
          x: width - K.paddingX - typeWidth,
          y: textY,
          width: typeWidth,
          height: ERD_TEXT.type.lineHeight,
        },
        fontSize: ERD_TEXT.type.fontSize,
      };
    }
    rows.push(row);
    rowY.set(column.name, y + K.rowHeight / 2);
  });
  const rowsBottom = rows.length
    ? rowsTop + rows.length * K.rowHeight + K.rowsPaddingY
    : HEADER_BOTTOM;
  const listBottom = rowsBottom + (footer ? K.footerHeight : 0);
  // DG-116: the frame sits below the last row (and the footer), inside the outline.
  const frame = entity.frame
    ? {
        x: K.paddingX,
        y: listBottom + K.gap,
        width: entity.frame.width,
        height: entity.frame.height,
      }
    : undefined;
  const height = frame ? frame.y + frame.height + K.paddingX : listBottom;

  const geometry: ErdEntityGeometry = {
    rect: { x: 0, y: 0, width, height },
    accent: { x: 0, y: 0, width, height: K.accentHeight },
    header: { x: 0, y: HEADER_TOP, width, height: K.headerHeight },
    icon: {
      x: K.paddingX,
      y: titleY + (ERD_TEXT.title.lineHeight - K.glyphSize) / 2,
      width: K.glyphSize,
      height: K.glyphSize,
    },
    title,
    hints: chips,
    rows,
  };
  if (toggleWidth)
    geometry.toggle = {
      x: width - K.paddingX - K.toggleSize,
      y: titleY + (ERD_TEXT.title.lineHeight - K.toggleSize) / 2,
      width: K.toggleSize,
      height: K.toggleSize,
    };
  if (frame) geometry.frame = frame;
  if (subtitle)
    geometry.subtitle = placeText(
      measure,
      "meta",
      subtitle,
      TEXT_X,
      SUBTITLE_Y,
      width - rowTextX - K.paddingX,
    );
  if (footer)
    geometry.footer = {
      rect: { x: 0, y: rowsBottom, width, height: K.footerHeight },
      text: placeText(
        measure,
        "meta",
        footer,
        TEXT_X,
        rowsBottom + (K.footerHeight - ERD_TEXT.meta.lineHeight) / 2,
        width - rowTextX - K.paddingX,
      ),
    };
  return { id, data: entity, width, height, geometry, rowY };
}

/** The card-local y where `anchor` meets the border. */
export function anchorY(card: ErdCard, anchor: ErdAnchor): number {
  return anchor.kind === "row"
    ? (card.rowY.get(anchor.column) ?? HEADER_ANCHOR_Y)
    : HEADER_ANCHOR_Y;
}

/**
 * Refine 2: where `n` relation ends that share one anchor on one side of a card meet the border,
 * as offsets from the anchor middle in order (relation `order`, the source end before the target
 * end). They sit `2 × selfSplit` apart, so two ends sit `selfSplit` above and below the middle
 * exactly as a same-anchor self relation's do; closer when more would leave the anchor's band
 * (its row, or the header), keeping 2 px inside it. Whole px; one end keeps the middle.
 */
export function anchorSpread(n: number, anchor: ErdAnchor): number[] {
  if (n <= 1) return [0];
  const band = anchor.kind === "row" ? K.rowHeight : K.headerHeight;
  const pitch = Math.min(2 * K.selfSplit, (band - 4) / (n - 1));
  return Array.from(
    { length: n },
    (_, k) => Math.round((k - (n - 1) / 2) * pitch) || 0,
  );
}

/** The group an end belongs to for `anchorSpread`: its entity, side and anchor. */
export const anchorKey = (entity: string, side: ErdSide, anchor: ErdAnchor) =>
  `${entity}\u0000${side}\u0000${anchor.kind === "row" ? `row:${anchor.column}` : "header"}`;

// ── Moving geometry ──────────────────────────────────────────────────────────────────

export const moveRect = (r: ErdRect, dx: number, dy: number): ErdRect => ({
  x: r.x + dx,
  y: r.y + dy,
  width: r.width,
  height: r.height,
});
export const moveText = (t: ErdText, dx: number, dy: number): ErdText => ({
  ...t,
  box: moveRect(t.box, dx, dy),
});

/** The card's geometry with its top-left at (x, y). */
export function placeCard(
  card: ErdCard,
  x: number,
  y: number,
): ErdEntityGeometry {
  const g = card.geometry;
  const out: ErdEntityGeometry = {
    rect: moveRect(g.rect, x, y),
    accent: moveRect(g.accent, x, y),
    header: moveRect(g.header, x, y),
    icon: moveRect(g.icon, x, y),
    title: moveText(g.title, x, y),
    hints: g.hints.map((h) => ({
      hint: h.hint,
      rect: moveRect(h.rect, x, y),
      text: moveText(h.text, x, y),
    })),
    rows: g.rows.map((r) => {
      const row: ErdRowGeometry = {
        column: r.column,
        rect: moveRect(r.rect, x, y),
        name: moveText(r.name, x, y),
      };
      if (r.key) row.key = moveRect(r.key, x, y);
      if (r.pii) row.pii = moveRect(r.pii, x, y);
      if (r.type) row.type = moveText(r.type, x, y);
      return row;
    }),
  };
  if (g.subtitle) out.subtitle = moveText(g.subtitle, x, y);
  if (g.footer)
    out.footer = {
      rect: moveRect(g.footer.rect, x, y),
      text: moveText(g.footer.text, x, y),
    };
  if (g.toggle) out.toggle = moveRect(g.toggle, x, y);
  if (g.frame) out.frame = moveRect(g.frame, x, y);
  return out;
}
