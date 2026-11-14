import type { Edge, Node } from "../../compat/flow";
import { CALM_FRAME } from "../../edges/calm-ink";
import {
  ERD_ENTITY_TYPE,
  ERD_RELATION_TYPE,
  ERD_SCHEMA_TYPE,
  type ErdCardinality,
  type ErdColumn,
  type ErdEntityData,
  type ErdRelationData,
  type ErdSchemaData,
} from "../../spec/flow-spec/erd";
import type {
  ErdEntityGeometry,
  ErdRelationRoute,
  ErdSchemaGeometry,
} from "../../spec/flow-spec/erd-layout";

/**
 * DG-95 E3 — what the ERD renderers draw from: the compiled `Erd*Data` plus the geometry the
 * layout family attaches (src/spec/flow-spec/erd-layout.ts). Every coordinate inside `geometry`
 * and `route` is absolute flow pixels; a node renderer subtracts its own corner (`geometry.rect`)
 * to draw in node-local space.
 *
 * `decorateErdGraph` is the one place a scene becomes interactive React Flow objects: accessible
 * names, inert schema frames, the accent colour of each schema, focusable relations. The
 * scene-to-React-Flow step and the dev gallery both call it.
 */
export type ErdEntityNodeData = ErdEntityData & {
  geometry: ErdEntityGeometry;
  /** Set by `decorateErdGraph`: the schema's accent colour (a CSS colour reference). */
  accent?: string;
  /** Set by `decorateErdGraph`: the schema's title, for the accessible name. */
  schemaTitle?: string;
} & Record<string, unknown>;
export type ErdSchemaNodeData = ErdSchemaData & {
  geometry: ErdSchemaGeometry;
} & Record<string, unknown>;
export type ErdRelationEdgeData = ErdRelationData & {
  route: ErdRelationRoute;
  /** Set by `decorateErdGraph`: the relation in words (the edge's accessible name). */
  name?: string;
} & Record<string, unknown>;

export type ErdEntityNode = Node<ErdEntityNodeData, "erd/entity">;
export type ErdSchemaNode = Node<ErdSchemaNodeData, "erd/schema">;
export type ErdRelationEdge = Edge<ErdRelationEdgeData, "erd/relation">;

// ── Words ────────────────────────────────────────────────────────────────────────────

/** Model hint chips: the chip's words (the chip text itself comes from the layout). */
export const HINT_WORDS = {
  "synthetic-key": "Synthetic key",
  "link-table": "Link table",
  "data-island": "Data island",
} as const;

/** The words of a cardinality, for names and tooltips. */
export const CARDINALITY_WORDS: Record<ErdCardinality, string> = {
  one: "one",
  many: "many",
  "zero-one": "zero or one",
  "zero-many": "zero or many",
};

/** Compact row count: 950 → "950", 12 400 → "12.4k", 3 200 000 → "3.2M". */
export function formatRows(rows: number): string {
  const n = Math.max(0, Math.round(rows));
  const compact = (value: number, unit: string) => {
    const text = value >= 100 ? value.toFixed(0) : value.toFixed(1);
    return `${text.replace(/\.0$/, "")}${unit}`;
  };
  if (n < 1000) return String(n);
  if (n < 999_500) return compact(n / 1000, "k");
  if (n < 999_500_000) return compact(n / 1_000_000, "M");
  return compact(n / 1_000_000_000, "B");
}

/** Every key role carried by a column; a primary key can also be a foreign key. */
export function keyWord(column: Pick<ErdColumn, "pk" | "fk">) {
  return column.pk && column.fk
    ? "primary and foreign key"
    : column.pk
      ? "primary key"
      : column.fk
        ? "foreign key"
        : undefined;
}

const joinWords = (words: string[]) => words.filter(Boolean).join(", ");

/**
 * "Table customers in schema sales, 8 columns, primary key id": the entity node's accessible
 * name. A view says "View"; model hints and role follow the keys.
 */
export function entityAriaLabel(data: {
  title: string;
  entityType: "table" | "view";
  schemaTitle?: string;
  columns: readonly ErdColumn[];
  hints?: ErdEntityData["hints"];
}): string {
  const kind = data.entityType === "view" ? "View" : "Table";
  const n = data.columns.length;
  const pks = data.columns.filter((c) => c.pk).map((c) => c.name);
  const hints = data.hints;
  return joinWords([
    `${kind} ${data.title}${data.schemaTitle ? ` in schema ${data.schemaTitle}` : ""}`,
    `${n} ${n === 1 ? "column" : "columns"}`,
    pks.length ? `primary key ${pks.join(", ")}` : "",
    hints?.role ? `${hints.role} table` : "",
    hints?.syntheticKey ? HINT_WORDS["synthetic-key"].toLowerCase() : "",
    hints?.linkTable ? HINT_WORDS["link-table"].toLowerCase() : "",
    hints?.dataIsland ? HINT_WORDS["data-island"].toLowerCase() : "",
  ]);
}

/**
 * "orders.customer_id to customers.id, many to one": the relation edge's accessible name. An
 * end that names no column is just the entity ("orders to customers, many to one").
 */
export function relationAriaLabel(
  from: string,
  to: string,
  data: Pick<
    ErdRelationData,
    | "fromColumn"
    | "toColumn"
    | "fromCardinality"
    | "toCardinality"
    | "identifying"
    | "label"
  >,
): string {
  const end = (entity: string, column?: string) =>
    column ? `${entity}.${column}` : entity;
  return (
    joinWords([
      `${end(from, data.fromColumn)} to ${end(to, data.toColumn)}`,
      `${CARDINALITY_WORDS[data.fromCardinality]} to ${CARDINALITY_WORDS[data.toCardinality]}`,
      data.identifying ? "identifying" : "",
    ]) + (data.label ? `: ${data.label}` : "")
  );
}

// ── Paint ────────────────────────────────────────────────────────────────────────────

/**
 * DG-244: a schema's accent strip (its header and each member entity's top strip) is the calm
 * frame neutral, the same for every schema: the dialect lets no author colour a schema, so a
 * categorical chart hue here was default colour. Which schema a table is in is said by the frame
 * drawn behind it, its title, and the entity's name ("… in schema Sales"), never by colour.
 */
export const SCHEMA_ACCENT = CALM_FRAME;

/** An entity outside every schema: the neutral border token. */
export const NO_SCHEMA_ACCENT = CALM_FRAME;

// ── Interactivity ────────────────────────────────────────────────────────────────────

/** Stacking, bottom to top: schema frames (-1), entities (0), edges (1; labels at 1000). */
export const ERD_Z = { schema: -1, entity: 0, edge: 1 } as const;

/**
 * The canvas shell names every node from `data.title` unless `ariaLabel` is set, and React Flow
 * renders `aria-label` before spreading `domAttributes`, so a nameless backdrop needs an
 * explicit `undefined` `aria-label` there (the same device the process bands use).
 */
type BandDomAttributes = NonNullable<Node["domAttributes"]> & {
  "aria-label": undefined;
};
const BAND_DOM_ATTRIBUTES: BandDomAttributes = {
  "aria-label": undefined,
  "aria-roledescription": undefined,
  "aria-describedby": undefined,
};

export const ERD_NODE_DEFAULTS = {
  schema: {
    draggable: false,
    selectable: false,
    focusable: false,
    ariaRole: "presentation",
    domAttributes: BAND_DOM_ATTRIBUTES,
    zIndex: ERD_Z.schema,
  },
  entity: { draggable: false, zIndex: ERD_Z.entity },
} as const;

export const ERD_EDGE_DEFAULTS = {
  zIndex: ERD_Z.edge,
  focusable: true,
} as const;

/**
 * Sets every node's and edge's `ariaLabel`, `selectable`, `focusable`, `draggable` and `zIndex`,
 * makes the schema frames inert, and gives each entity its schema's accent and title. Other
 * types pass through. Pure: returns new objects. Nodes and edges must already carry their
 * geometry and route.
 */
export function decorateErdGraph(
  nodes: readonly Node[],
  edges: readonly Edge[],
): { nodes: Node[]; edges: Edge[] } {
  const schemas = new Map(
    nodes
      .filter((n) => n.type === ERD_SCHEMA_TYPE)
      .map((n) => [n.id, n.data as unknown as ErdSchemaData]),
  );
  const titles = new Map(
    nodes
      .filter((n) => n.type === ERD_ENTITY_TYPE)
      .map((n) => [n.id, (n.data as unknown as ErdEntityData).title]),
  );
  const outNodes = nodes.map((node): Node => {
    if (node.type === ERD_SCHEMA_TYPE) {
      const { ariaLabel: dropped, ...rest } = node;
      void dropped;
      return {
        ...rest,
        ...ERD_NODE_DEFAULTS.schema,
        style: { ...node.style, pointerEvents: "none" },
      };
    }
    if (node.type === ERD_ENTITY_TYPE) {
      const data = node.data as unknown as ErdEntityData;
      const schema = data.schema ? schemas.get(data.schema) : undefined;
      const schemaTitle = schema?.title;
      return {
        ...node,
        ...ERD_NODE_DEFAULTS.entity,
        data: {
          ...node.data,
          accent: schema ? SCHEMA_ACCENT : NO_SCHEMA_ACCENT,
          schemaTitle,
        },
        ariaLabel: entityAriaLabel({ ...data, schemaTitle }),
      };
    }
    return node;
  });
  const outEdges = edges.map((edge): Edge => {
    if (edge.type !== ERD_RELATION_TYPE) return edge;
    const name = relationAriaLabel(
      titles.get(edge.source) ?? edge.source,
      titles.get(edge.target) ?? edge.target,
      (edge.data ?? {}) as unknown as ErdRelationData,
    );
    return {
      ...edge,
      ...ERD_EDGE_DEFAULTS,
      data: { ...edge.data, name },
      ariaLabel: name,
    };
  });
  return { nodes: outNodes, edges: outEdges };
}

/**
 * A column type as the layout fitted it: when the column is nullable and the text ends in "?",
 * the "?" is split off so it can carry its own title and word. Text without a trailing "?" (a
 * non-nullable column, or a type written without one) is returned untouched, never extended.
 */
export function splitNullable(
  text: string,
  columnNullable: boolean,
): { base: string; nullable: boolean } {
  return columnNullable && text.endsWith("?")
    ? { base: text.slice(0, -1), nullable: true }
    : { base: text, nullable: false };
}
