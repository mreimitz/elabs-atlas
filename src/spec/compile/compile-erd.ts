import { planKindFrames } from "../compose/frames";
import type { FrameInputs } from "../compose/frame-types";
import type { ComponentTable } from "../compose/resolver";
import { protocolData, PROTOCOL_FLOW_FIELDS } from "../dialect/protocol";
/**
 * DG-95 — `compileErd(ast)`: a `kind: erd` AST → the ERD scene (FlowSpec v1 with `erd/schema`
 * and `erd/entity` nodes and `erd/relation` edges; contract in src/spec/flow-spec/erd.ts), which
 * the `erd` layout family (src/layout/families/erd-layered.ts) reads unchanged. Total: never
 * throws, and skips what the dialect stage already reported (an entry with an authored id already
 * used; a relation with an unknown entity or column), so one mistake is reported once. What is
 * drawn comes from `resolveErd` (validate-erd.ts), the same resolver the validator reports from.
 * React-free.
 *
 * The canvas uses it only once `IMPLEMENTED_KINDS` includes "erd" (the switch is `compilesAsErd`
 * in src/spec/check-text.ts, flipped by the switch-on step); until then an erd file compiles
 * through `compileArch` from its shared keys.
 */
import type { ArchIssue } from "../dialect/issues";
import {
  DEFAULT_ERD_ARRANGEMENT,
  DEFAULT_ERD_DETAIL,
  type ArchDiagram,
  type ErdColumnSpec,
  type ErdHintsSpec,
  type ErdSpec,
} from "../dialect/types";
import { resolveErd } from "../dialect/validate-erd";
import {
  ERD_ENTITY_TYPE,
  ERD_PORTS,
  ERD_RELATION_TYPE,
  ERD_SCHEMA_TYPE,
  type ErdColumn,
  type ErdCompileView,
  type ErdEntityData,
  type ErdHints,
  type ErdRelationData,
  type ErdSchemaData,
} from "../flow-spec/erd";
import {
  FLOW_SPEC_VERSION,
  type FlowFieldDefinition,
  type FlowSpec,
  type FlowSpecDefinition,
  type FlowSpecDefinitions,
  type FlowSpecEdge,
  type FlowSpecNode,
} from "../flow-spec/types";

export interface ErdCompileResult {
  issues: readonly ArchIssue[];
  spec: FlowSpec;
  view: ErdCompileView;
  /** FlowSpec path prefix (`nodes[3]`, `edges[0]`) → dialect path (`entities[1]`, `relations[0]`). */
  origin: Record<string, string>;
}

const EMPTY: ErdSpec = {
  schemas: [],
  entities: [],
  relations: [],
  detail: DEFAULT_ERD_DETAIL,
  arrangement: DEFAULT_ERD_ARRANGEMENT,
};

/** Drops keys whose value is `undefined`, so `data` holds only what the text said. */
function compact<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value))
    if (value[key] === undefined) delete value[key];
  return value;
}

function column(spec: ErdColumnSpec, linked: boolean): ErdColumn {
  return compact({
    name: spec.name,
    type: spec.type,
    pk: spec.pk,
    fk: spec.fk,
    nullable: spec.nullable,
    pii: spec.pii,
    description: spec.description,
    linked: linked ? (true as const) : undefined,
  });
}

function hintsOf(read: ErdHintsSpec | undefined): ErdHints | undefined {
  if (!read) return undefined;
  return compact({
    syntheticKey: read.syntheticKey,
    linkTable: read.linkTable,
    dataIsland: read.dataIsland,
    role: read.role,
    source: read.source,
  });
}

export function compileErd(
  ast: ArchDiagram,
  components?: ComponentTable,
  inputs?: FrameInputs, // DG-116
): ErdCompileResult {
  const plan = planKindFrames(ast, components, inputs);
  const erd = ast.erd ?? EMPTY;
  const resolved = resolveErd(erd);
  const nodes: FlowSpecNode[] = [];
  const edges: FlowSpecEdge[] = [];
  const origin: Record<string, string> = {};

  // A column is linked when a drawn relation names it at either end.
  const linked = new Set<string>();
  for (const r of resolved.relations) {
    if (r.fromColumn !== undefined)
      linked.add(`${r.from}\u0000${r.fromColumn}`);
    if (r.toColumn !== undefined) linked.add(`${r.to}\u0000${r.toColumn}`);
  }

  resolved.schemas.forEach((spec, order) => {
    const data: ErdSchemaData = compact({
      title: spec.title ?? spec.name ?? spec.id,
      description: spec.description,
      order,
    });
    origin[`nodes[${nodes.length}]`] = spec.path;
    nodes.push({ id: spec.id, type: ERD_SCHEMA_TYPE, data });
  });
  for (const { spec, order, schema } of resolved.entities) {
    const data: ErdEntityData = compact({
      title: spec.title ?? spec.name ?? spec.id,
      entityType: spec.entityType,
      schema,
      columns: spec.columns.map((c) =>
        column(c, linked.has(`${spec.id}\u0000${c.name}`)),
      ),
      description: spec.description,
      ref: spec.ref, // DG-115
      catalogEntry: spec.catalogEntry,
      frame: plan.frames.get(spec.id),
      rows: spec.rows,
      hints: hintsOf(spec.hints),
      order,
    });
    origin[`nodes[${nodes.length}]`] = spec.path;
    // No FlowSpec `parent`: the family builds schemas around their entities from `data.schema`.
    nodes.push({ id: spec.id, type: ERD_ENTITY_TYPE, data });
  }

  for (const r of resolved.relations) {
    const { spec } = r;
    const data: ErdRelationData = compact({
      ...protocolData(spec),
      fromColumn: r.fromColumn,
      toColumn: r.toColumn,
      fromCardinality: spec.fromCardinality,
      toCardinality: spec.toCardinality,
      identifying: spec.identifying,
      label: spec.label,
      description: spec.description,
      order: r.order,
    });
    origin[`edges[${edges.length}]`] = spec.path;
    edges.push({
      id: spec.id,
      source: r.from,
      target: r.to,
      sourcePort: "out",
      targetPort: "in",
      type: ERD_RELATION_TYPE,
      data,
    });
  }

  const view: ErdCompileView = compact({
    layout: ast.layout,
    direction: ast.direction,
    detail: erd.detail,
    arrangement: erd.arrangement,
    center: resolved.center,
    schemas: resolved.schemas.map((s) => s.id),
    theme: ast.theme,
  });
  const spec: FlowSpec = compact({
    flow: FLOW_SPEC_VERSION as typeof FLOW_SPEC_VERSION,
    kind: ast.kind,
    title: ast.title,
    description: ast.description,
    documentation: ast.documentation,
    // `elk` means "laid out by the app": an ERD carries no position, under manual too.
    layout: { engine: "elk" as const, direction: ast.direction },
    nodes,
    edges,
  });
  return { issues: plan.issues, spec, view, origin };
}

// ── FlowSpec definitions (the pure half of a future ERD registry) ─────────────────────

const fields = (
  entries: Record<string, FlowFieldDefinition>,
): Readonly<Record<string, FlowFieldDefinition>> => entries;

const DEFINITIONS: FlowSpecDefinition[] = [
  {
    id: ERD_SCHEMA_TYPE,
    kind: "node",
    label: "Schema",
    fields: fields({
      title: { kind: "string", required: true },
      description: { kind: "string" },
      order: { kind: "number", required: true },
    }),
  },
  {
    id: ERD_ENTITY_TYPE,
    kind: "node",
    label: "Entity",
    // `columns` (a list of column records) has no field kind; the dialect checked it.
    fields: fields({
      title: { kind: "string", required: true },
      entityType: { kind: "string", required: true },
      schema: { kind: "string" },
      description: { kind: "string" },
      ref: { kind: "string" }, // DG-115
      frame: { kind: "object" }, // DG-116
      catalogEntry: { kind: "string" },
      rows: { kind: "number" },
      hints: { kind: "object" },
      order: { kind: "number", required: true },
    }),
    targets: ERD_PORTS,
  },
  {
    id: ERD_RELATION_TYPE,
    kind: "edge",
    label: "Relation",
    fields: fields({
      ...PROTOCOL_FLOW_FIELDS,
      fromColumn: { kind: "string" },
      toColumn: { kind: "string" },
      fromCardinality: { kind: "string", required: true },
      toCardinality: { kind: "string", required: true },
      identifying: { kind: "boolean" },
      label: { kind: "string" },
      description: { kind: "string" },
      order: { kind: "number", required: true },
    }),
  },
];

/** For `validateFlowSpec` / `toReactFlow` on an ERD scene. */
export const ERD_DEFINITIONS: FlowSpecDefinitions = new Map(
  DEFINITIONS.map((d) => [d.id, d]),
);
