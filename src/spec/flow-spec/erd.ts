import type { CompiledFrame } from "../compose/frame-types";
import type { ProtocolFields } from "../dialect/protocol";
/**
 * DG-95 — the entity-relationship scene contract: what `compileErd` (E1,
 * src/spec/compile/compile-erd.ts) produces, what the ERD layout family (E2,
 * src/layout/families/erd-layered.ts) lays out and what the ERD renderers (E3, src/nodes/erd/,
 * src/edges/erd-relation-edge.tsx) draw. Types and type-key constants only; React-free and
 * dependency-free. The geometry the family attaches is in `erd-layout.ts`.
 *
 * The scene is a FlowSpec v1 whose nodes are `erd/schema` and `erd/entity` and whose edges are
 * `erd/relation`. Conventions:
 *
 * - **Ids.** A node's id is its dialect id: the authored `id`, else the id derived from its name
 *   (docs/dialect-v2.md §10). Schemas, entities (tables and views) and relations share one id
 *   space, so a story or note can name any of them by its scene id. A relation's id is its
 *   authored `id`, else `<from>-><to>` over the written ends (`orders.customer_id->customers.id`),
 *   with `#2`, `#3` for repeats. No two scene ids are ever equal.
 * - **Order.** Nodes are emitted schemas first, then entities (tables and views in authored
 *   order, interleaved as written); edges are relations in authored order. Every node and edge
 *   carries `order`: its dense 0-based position among the scene's nodes (edges) of the same type.
 *   Entries the dialect dropped leave no gap, so the `order`s of one type are exactly 0 … n − 1.
 * - **No containment.** No scene node has a FlowSpec `parent`. An entity's schema is data
 *   (`ErdEntityData.schema`); the family builds schemas as compound nodes around their entities
 *   and the renderer draws a schema frame behind them. An entity without a schema sits at the top
 *   level.
 * - **Columns.** Every entity carries its columns in authored order. A column is `linked` when it
 *   is the `fromColumn` or `toColumn` of at least one relation in the scene; only linked columns
 *   need anchors. In `keys` detail a column is shown when it is `pk`, `fk` or `linked`, so every
 *   column-level relation end has a visible row in `columns` and `keys` detail; in `names` detail
 *   no rows are shown and every end anchors on the entity header.
 * - **Relations.** An `erd/relation` edge's source is the `from` entity and its target the `to`
 *   entity (by convention the foreign-key side is `from`). An end names a column
 *   (`fromColumn` / `toColumn`) or, when written as a bare entity, none: it then anchors on the
 *   header. A self relation (from = to) is allowed. Both cardinalities are always set (the
 *   dialect's default is `many` → `one`). The ports are nominal (`ERD_PORTS`): the family picks
 *   the real side (left or right) of each end and writes the route; renderers draw from the
 *   route, never from handles. A relation the dialect reported (an unknown entity or column, an
 *   authored id already used) is not in the scene.
 * - **Model hints.** `hints` on an entity carries the hints as authored (or as an import wrote
 *   them); nothing is inferred from the graph.
 *
 * What the layout needs: the entity nodes (`schema`, `columns` with `pk`/`fk`/`linked`,
 * `entityType`, `title`, `hints`, `order`), the relation edges (`fromColumn`, `toColumn`,
 * `order`), the schema nodes (`title`, `order`) and the view options in `ErdCompileView`
 * (`direction`, `detail`, `arrangement`, `center`), which the canvas may override (the view-mode
 * switch overrides `detail`).
 *
 * What the renderers need: on an entity, `title`, `entityType` (table or view icon), `schema`
 * (written in the subtitle), `rows` (approximate row count, written compactly), `description`
 * (tooltip and details card), `hints` (role, hint chips, synthetic-key styling) and per column
 * `name`, `type`, `pk`, `fk`, `nullable`, `pii`, `description`; on a relation, the two
 * cardinalities (the end marks), `identifying` (a heavier line), `label` and `description`.
 * Nothing reads this scene yet: drawing is switched off until the family, the renderers and the
 * switch land.
 *
 * The scene carries no positions, under `layout: manual` too; the FlowSpec's `layout.engine` is
 * always `elk` ("laid out by the app").
 */
import type {
  Direction,
  ErdArrangement,
  ErdCardinality,
  ErdDetail,
  ErdEntityType,
  LayoutMode,
  ErdHintRole,
} from "../dialect/types";

// ── React Flow type keys ─────────────────────────────────────────────────────────────

export const ERD_SCHEMA_TYPE = "erd/schema";
export const ERD_ENTITY_TYPE = "erd/entity";
export const ERD_RELATION_TYPE = "erd/relation";
export const ERD_TYPE_KEYS = {
  schema: ERD_SCHEMA_TYPE,
  entity: ERD_ENTITY_TYPE,
  relation: ERD_RELATION_TYPE,
} as const;

/**
 * Port names on an `erd/entity` node; every relation names both. Nominal: the family chooses
 * the real side and row of each end. Schemas have none. Entity renderers draw invisible,
 * non-connectable handles named `out` and `in` so React Flow creates every edge without warnings.
 */
export const ERD_PORTS = {
  out: { direction: "output", side: "right" },
  in: { direction: "input", side: "left" },
} as const;
export type ErdPortName = keyof typeof ERD_PORTS;

// ── Vocabulary enums (defined with the dialect in src/spec/dialect/types.ts by DG-95 E1 and
//    re-exported here; the names and values are the contract) ─────────────────────────────

export {
  ERD_ARRANGEMENTS,
  ERD_CARDINALITIES,
  ERD_DETAILS,
  ERD_ENTITY_TYPES,
  ERD_HINT_ROLES,
} from "../dialect/types";
export type {
  ErdArrangement,
  ErdCardinality,
  ErdDetail,
  ErdEntityType,
  ErdHintRole,
};

// ── Node and edge data ───────────────────────────────────────────────────────────────

/** One column of an entity, as authored (flags present only when true). */
export type ErdColumn = {
  name: string;
  /** The type as the source spells it (`uuid`, `numeric(12,2)`, `text`). Absent: not written. */
  type?: string;
  pk?: true;
  fk?: true;
  nullable?: true;
  /** Personal data. Drawn as a glyph with an accessible word, never colour alone. */
  pii?: true;
  description?: string;
  /** Computed: the column is the `fromColumn` or `toColumn` of at least one scene relation. */
  linked?: true;
};

/** Model hints on an entity (all optional; present only when authored or imported). */
export type ErdHints = {
  /** A synthetic key table the source model built from fields shared by several tables. */
  syntheticKey?: true;
  /** A link table that resolves several fact tables' shared keys. */
  linkTable?: true;
  /** A table associated with no other table. */
  dataIsland?: true;
  role?: ErdHintRole;
  /** Where the table loads from: a QVD path or a connection name, as written. */
  source?: string;
};

/** `data` of an `erd/schema` node: one group of entities. */
export type ErdSchemaData = {
  /** Header text: authored `title`, else the schema's name. */
  title: string;
  description?: string;
  /** Dense 0-based position among the schema nodes, in authored order. */
  order: number;
};

/** `data` of an `erd/entity` node: one table or view. */
export type ErdEntityData = {
  /** DG-116: the referenced diagram of another kind, drawn read-only in a frame inside. */
  frame?: CompiledFrame;
  /** Header text: authored `title`, else the entity's name. */
  title: string;
  entityType: ErdEntityType;
  /** Schema node id. Absent: the entity sits at the top level. */
  schema?: string;
  /** Every column, in authored order. May be empty. */
  columns: ErdColumn[];
  description?: string;
  /** DG-115: `catalog/…` (its card) or `ws/…` (a diagram it opens read-only), as authored. */
  ref?: string;
  /** DG-115: the catalog entry the `catalog/` ref names, for the card. */
  catalogEntry?: string;
  /** Approximate row count, for scale (an import writes the table's row count). */
  rows?: number;
  hints?: ErdHints;
  /** Dense 0-based position among the entity nodes, in authored order. */
  order: number;
};

/** `data` of an `erd/relation` edge (source = the `from` entity, target = the `to` entity). */
export type ErdRelationData = ProtocolFields & {
  /** The `from` end's column. Absent: the end names the entity only and anchors on its header. */
  fromColumn?: string;
  /** The `to` end's column, by the same rule. */
  toColumn?: string;
  /** How many `from` rows take part (the mark drawn at the source end). */
  fromCardinality: ErdCardinality;
  /** How many `to` rows take part (the mark drawn at the target end). */
  toCardinality: ErdCardinality;
  /** The child cannot exist without the parent (drawn with a heavier line). */
  identifying?: true;
  /** Text at the middle of the line. */
  label?: string;
  description?: string;
  /** Dense 0-based position among the relation edges, in authored order. */
  order: number;
};

/** What `compileErd` returns beside the FlowSpec. */
export interface ErdCompileView {
  /** `layout:` as written. The scene carries no positions under either value. */
  layout: LayoutMode;
  /** The layered flow axis: authored `direction`, else LR. Equals `spec.layout.direction`. */
  direction: Direction;
  /** Authored `detail`, else `columns`. The canvas's view-mode switch overrides it. */
  detail: ErdDetail;
  /** Authored `arrangement`, else `layered`. */
  arrangement: ErdArrangement;
  /**
   * Only with `arrangement: star`: the entity at the centre — authored `center`, else the first
   * entity whose `hints.role` is `fact`. Absent: the family takes the entity with the most
   * relations (ties: lowest `order`).
   */
  center?: string;
  /** Schema node ids in order (empty: no schemas). */
  schemas: string[];
  theme?: string;
}
