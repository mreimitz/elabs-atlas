/**
 * DG-95 — the entity-relationship layout contract: the geometry the ERD layout family (E2,
 * src/layout/families/erd-layered.ts) attaches to the compiled ERD scene
 * (src/spec/flow-spec/erd.ts) and the ERD renderers (E3, src/nodes/erd/,
 * src/edges/erd-relation-edge.tsx) draw. Types and shared metrics only; React-free and
 * dependency-free.
 *
 * Conventions used everywhere below:
 * - Coordinates are flow coordinates in CSS pixels at zoom 1, integers. The origin (0, 0) is the
 *   top-left corner of the whole drawing; x grows right, y grows down. Every coordinate is
 *   absolute.
 * - An `ErdRect` is `{ x, y, width, height }` with (x, y) its top-left corner.
 * - Ids are the scene's node and edge ids, so geometry joins to the scene by `id`.
 * - Text is measured and fitted once, by the family, through the shared `src/layout/text-measure.ts`
 *   (the offscreen probe in the browser via the family's `measure`, `estimateTextWidth` in Node;
 *   column types are monospaced, everything else proportional). Every `ErdText.text` is final:
 *   the family has already shortened it with "…" where it would not fit `box`. Renderers draw it
 *   as given, on one line, at `fontSize`; they never re-measure or re-wrap (they still clip to
 *   `box`, so a measurement miss can never spill out of a card).
 * - `ERD_METRICS` are the shared sizes: the family lays out with them and the renderers draw
 *   with them, so a row's text sits where the family put the row's anchor.
 *
 * Entities. An entity is a card: an accent strip on top, a header (kind icon, title, subtitle
 * with schema, view, row count and model role, hint chips), then one row per shown column, then an
 * optional footer ("+ 3 more columns" in `keys` detail, "12 columns" in `names` detail). Which
 * columns are shown follows `ErdDetail` exactly as `erd.ts` defines it. Every entity in a layout
 * is at least `minWidth` and at most `maxWidth` wide; within one layout entity widths may differ.
 *
 * Relation ends. An end anchored on a row meets the entity's left or right border at the row's
 * vertical middle; an end anchored on the header (bare-entity end, or a column whose row is not
 * shown) meets it at the header's vertical middle. The route's first and last segments are
 * horizontal and at least `ERD_METRICS.endStub` long, so the end marks sit on a straight run
 * clear of the border. End marks, read from the border outward along that run (crow's-foot
 * notation): the inner mark is the maximum — a bar for `one` / `zero-one`, a crow's foot (three
 * toes meeting on the line, spread on the border) for `many` / `zero-many`; the outer mark is the
 * minimum — a bar for `one` / `many` (a second bar beside a `one` bar), a ring for `zero-one` /
 * `zero-many`. The renderer draws them from the end point and side; the family only guarantees
 * the straight run. Marks stay legible when zoomed out: below zoom 1 the renderer enlarges them
 * so the crow's foot is at least `ERD_METRICS.markMinScreen` px on screen, never more than
 * `markMaxScale` times base size, never longer than the stub can hold (`endStub`), and at their
 * base size at zoom 1 and above (static export). At that cap the marks, stroke included, stay
 * within `endZoneHalf` above and below the line — the band labels keep clear of.
 *
 * Self relations. Both ends sit on the same side. When both ends have the same anchor (a
 * header-to-header self relation, or any self relation in `names` detail), the source end sits
 * `ERD_METRICS.selfSplit` px above the anchor middle and the target end the same distance below,
 * so the two runs stay apart. Whenever both ends of a relation sit on the same side of the same
 * card, the renderer caps their marks so they stay at least 1 px apart, stroke included (widest
 * state: identifying and selected); at the shipped metrics this draws a self relation's marks
 * slightly below base size (about 0.9×) at every zoom, and the enlargement when zoomed out is
 * bounded by the same cap.
 *
 * Attachment (what the family's `layout()` returns: a `DiagramLayoutResult` with the scene's node
 * and edge ids):
 * - `erd/schema` node: `position` and size from `geometry.rect`; `data` is the compiled
 *   `ErdSchemaData` plus `geometry: ErdSchemaGeometry`; `zIndex: -1`. With `arrangement: star`
 *   the rings scatter a schema's entities, so no frame is drawn: `ErdLayout.schemas` is empty and
 *   every schema node is attached with `hidden: true` (the entity subtitle still names its schema).
 * - `erd/entity` node: `position` and size from `geometry.rect`; `data` plus
 *   `geometry: ErdEntityGeometry`.
 * - `erd/relation` edge: `data` is the compiled `ErdRelationData` plus `route: ErdRelationRoute`.
 * - The whole layout rides on the result as `erd: ErdLayout` (the switch-on adds the optional,
 *   type-only field to `DiagramLayoutResult`; until then the family's result type is
 *   `DiagramLayoutResult & { erd: ErdLayout }`), for export sizing and checks.
 *
 * Renderers subtract their node's `position` to draw in node-local space. The relation renderer
 * draws `route.points` directly in flow coordinates and ignores React Flow's computed endpoints.
 */
import type { ErdArrangement, ErdDetail } from "./erd";

export type ErdPoint = { x: number; y: number };
export type ErdRect = { x: number; y: number; width: number; height: number };
export type ErdSide = "left" | "right";
export type ErdLayoutDirection = "TB" | "LR";

/** Shared sizes (CSS px at zoom 1). The family lays out with these; renderers draw with them. */
export const ERD_METRICS = {
  /** The coloured strip at the top of a card. */
  accentHeight: 4,
  /** The header under the accent strip: title line and subtitle line. */
  headerHeight: 44,
  /** One column row. */
  rowHeight: 24,
  /** The optional footer line under the rows. */
  footerHeight: 22,
  /** Vertical padding above the first row and below the last. */
  rowsPaddingY: 4,
  /** Horizontal padding inside the card. */
  paddingX: 12,
  /** The key glyph column at the left of a row, and the PII glyph. */
  glyphSize: 14,
  /** Gap between a row's glyph, name, PII glyph and type. */
  gap: 8,
  /** DG-116: the expand toggle at the end of the title line of a table with a `ws/` ref. */
  toggleSize: 20,
  minWidth: 168,
  maxWidth: 320,
  titleFontSize: 13,
  /** The app's meta text token size (`text-meta`). */
  metaFontSize: 12,
  rowFontSize: 12,
  /** A schema frame's header strip and its padding around its entities. */
  schemaHeaderHeight: 28,
  schemaPadding: 16,
  /** Minimum length of a route's first and last (horizontal) segment. */
  endStub: 32,
  /** How far an end's marks reach from the border at zoom 1, and half the crow's-foot spread. */
  footLength: 12,
  footSpread: 6,
  /** The least on-screen length of a crow's foot when zoomed out (see "Relation ends"). */
  markMinScreen: 9,
  /** The most an end mark (and its stroke) is ever enlarged when zoomed out. */
  markMaxScale: 2,
  /**
   * Half the height of a route's end zone, where no label may sit: `(footSpread + 2) ×
   * markMaxScale`, 2 being half the widest stroke (identifying and selected).
   */
  endZoneHalf: 16,
  /** How far a same-anchor self relation's two ends sit above and below the anchor middle. */
  selfSplit: 8,
} as const;

/** One line of fitted text. */
export type ErdText = {
  /** Final text, already shortened with "…" when it would not fit `box`. */
  text: string;
  box: ErdRect;
  fontSize: number;
};

export type ErdSchemaGeometry = {
  /** The frame, header included. */
  rect: ErdRect;
  header: ErdRect;
  title: ErdText;
};

/** A model hint chip in an entity's header. */
export type ErdHintChip = {
  hint: "synthetic-key" | "link-table" | "data-island";
  rect: ErdRect;
  text: ErdText;
};

/** One shown column row. */
export type ErdRowGeometry = {
  /** The column's name: joins to `ErdColumn.name`. */
  column: string;
  /** The whole row, card width. */
  rect: ErdRect;
  /** Box for the key glyph (pk before fk), when the column is pk or fk. */
  key?: ErdRect;
  name: ErdText;
  /** Box for the PII glyph, when the column is pii. */
  pii?: ErdRect;
  /** The type, right-aligned, with a trailing "?" when nullable. Absent: no type written. */
  type?: ErdText;
};

export type ErdEntityGeometry = {
  /** The card. */
  rect: ErdRect;
  accent: ErdRect;
  header: ErdRect;
  /** Box for the table or view icon. */
  icon: ErdRect;
  title: ErdText;
  /** Schema · view · row count · model role, whichever apply. Absent: nothing to say. */
  subtitle?: ErdText;
  hints: ErdHintChip[];
  /** Shown rows, top to bottom. Empty in `names` detail. */
  rows: ErdRowGeometry[];
  /** "+ n more columns" (keys) or "n columns" (names). Absent: nothing hidden. */
  footer?: { rect: ErdRect; text: ErdText };
  /** DG-116: the expand toggle of a table with a `ws/` ref, at the end of the title line. */
  toggle?: ErdRect;
  /** DG-116: the frame drawing another kind's diagram, below the last row inside the outline. */
  frame?: ErdRect;
};

/** Where a relation end meets its entity. */
export type ErdAnchor = { kind: "row"; column: string } | { kind: "header" };

export type ErdRelationRoute = {
  /**
   * A polyline from the source entity's border to the target's. The first point lies on the
   * source border at `sourceSide`, at the anchor's vertical middle; the last on the target's at
   * `targetSide`. The first and last segments are horizontal and at least
   * `ERD_METRICS.endStub` long (except where a same-anchor self relation's ends are offset by
   * `selfSplit`, see "Self relations"). With `arrangement: layered` every segment is horizontal
   * or vertical; with `stress` or `star` the part between the two stubs is straight segments at
   * any angle — one where that line is clear, more to go around cards. A route never crosses a
   * card other than at its own two ends, and never crosses a schema frame's header strip. A self
   * relation leaves and re-enters on the same side with at least three segments.
   */
  points: ErdPoint[];
  sourceSide: ErdSide;
  targetSide: ErdSide;
  sourceAnchor: ErdAnchor;
  targetAnchor: ErdAnchor;
  /**
   * The relation's label, clear of cards, other labels, and every route's end zones (where the
   * end marks are drawn, enlarged when zoomed out): from each end point `endStub` out along its
   * stub and `ERD_METRICS.endZoneHalf` above and below it. It sits on its own route or within
   * 4 px of it; a self relation's label may instead sit in the label column beside its loops,
   * level with its own loop.
   */
  label?: ErdText;
};

export type ErdLayout = {
  /** The layered flow axis (ignored by `stress` and `star`, recorded as compiled). */
  direction: ErdLayoutDirection;
  detail: ErdDetail;
  arrangement: ErdArrangement;
  /** Only with `star`: the entity placed at the centre. */
  center?: string;
  /** The whole drawing, schema frames included. */
  size: { width: number; height: number };
  schemas: Array<{ id: string } & ErdSchemaGeometry>;
  entities: Array<{ id: string } & ErdEntityGeometry>;
  relations: Array<{ id: string } & ErdRelationRoute>;
};
