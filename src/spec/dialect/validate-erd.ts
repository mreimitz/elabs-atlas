/**
 * DG-95 — cross-reference checks of an erd file, and the one resolver of its references.
 * `resolveErd` decides which schemas, entities and relations are drawn, the schema each entity
 * sits in, the entity and column each relation end names, and the star's centre; `validateArch`
 * reports its issues and `compileErd` reads its result, so the validator and the compiler can
 * never disagree. Structural checks (the column and relation sugar, cardinalities, `hints` keys,
 * derived ids) are `normalize-erd.ts`'s. Pure and React-free.
 */
import { issue, type ArchIssue } from "./issues";
import { nearestName } from "./nearest-name";
import { joinPath } from "./source-map";
import type {
  ArchDiagram,
  ErdColumnSpec,
  ErdEndSpec,
  ErdEntitySpec,
  ErdRelationSpec,
  ErdSchemaSpec,
  ErdSpec,
} from "./types";

/** An entity (table or view) that is drawn. */
export interface ResolvedEntity {
  spec: ErdEntitySpec;
  /** 0-based position among the drawn entities, in authored order (dense: no gaps). */
  order: number;
  /** The drawn schema it sits in; absent when it names none or an unknown one (reported). */
  schema?: string;
}

/** A relation that is drawn: both ends name a drawn entity and, when they name one, its column. */
export interface ResolvedRelation {
  spec: ErdRelationSpec;
  /** 0-based position among the drawn relations, in authored order (dense: no gaps). */
  order: number;
  /** Entity ids (an end written with a name resolved to its entity's id). */
  from: string;
  to: string;
  fromColumn?: string;
  toColumn?: string;
}

export interface ResolvedErd {
  /** The first schema of each id, in authored order. */
  schemas: ErdSchemaSpec[];
  entities: ResolvedEntity[];
  relations: ResolvedRelation[];
  /**
   * Only with `arrangement: star`: the entity the authored `center` names (by id or name), else the
   * first drawn entity whose `hints.role` is `fact`; absent otherwise.
   */
  center?: string;
  issues: ArchIssue[];
}

const duplicate = (path: string, id: string) =>
  issue(
    "duplicate-id",
    joinPath(path, "id"),
    `The id "${id}" is used twice; ids must be unique.`,
  );

/** `message` plus the nearest of `names` as a "Did you mean" and quick fix. */
function withHint(
  at: ArchIssue,
  wrong: string,
  names: Iterable<string>,
): ArchIssue {
  const near = nearestName(wrong, names);
  return near
    ? {
        ...at,
        message: `${at.message} Did you mean "${near}"?`,
        suggestion: near,
      }
    : at;
}

export function resolveErd(erd: ErdSpec): ResolvedErd {
  const issues: ArchIssue[] = [];
  // One id space. Entities keep their id first (relation ends name them), then schemas, then
  // relations; a derived id never clashes (normalize steps it around every authored one), so
  // only two authored ids can, and the later one in this order is not drawn.
  const used = new Set<string>();
  const keep = <T extends { path: string; id: string }>(items: readonly T[]) =>
    items.filter((item) => {
      if (used.has(item.id)) {
        issues.push(duplicate(item.path, item.id));
        return false;
      }
      used.add(item.id);
      return true;
    });
  const drawnEntities = keep(erd.entities);
  const schemas = keep(erd.schemas);
  const schemaIds = new Set(schemas.map((s) => s.id));
  const schemaByName = new Map<string, string>();
  for (const s of schemas)
    if (s.name !== undefined && !schemaByName.has(s.name))
      schemaByName.set(s.name, s.id);

  const entities: ResolvedEntity[] = drawnEntities.map((spec, order) => {
    if (spec.schema === undefined) return { spec, order };
    const schema = schemaIds.has(spec.schema)
      ? spec.schema
      : schemaByName.get(spec.schema);
    if (schema !== undefined) return { spec, order, schema };
    issues.push(
      withHint(
        issue(
          "unknown-schema",
          joinPath(spec.path, "schema"),
          schemas.length === 0
            ? `No schema has the id or name "${spec.schema}"; this file declares no schemas.`
            : `No schema has the id or name "${spec.schema}".`,
        ),
        spec.schema,
        schemaIds,
      ),
    );
    return { spec, order };
  });
  const byId = new Map(entities.map((e) => [e.spec.id, e]));
  const byName = new Map<string, ResolvedEntity>();
  for (const e of entities)
    if (e.spec.name !== undefined && !byName.has(e.spec.name))
      byName.set(e.spec.name, e);
  /** An entity by id or, when no id matches, by name (the first entity of that name). */
  const entityOf = (key: string) => byId.get(key) ?? byName.get(key);

  /** The entity and column an end names, or undefined after reporting what it does not. */
  const resolveEnd = (
    end: ErdEndSpec,
  ): { entity: ResolvedEntity; column?: ErdColumnSpec } | undefined => {
    const entity = entityOf(end.entity);
    if (!entity) {
      issues.push(
        withHint(
          issue(
            "unknown-entity",
            joinPath(end.path, "entity"),
            `No entity or view has the id or name "${end.entity}".`,
          ),
          end.entity,
          byId.keys(),
        ),
      );
      return undefined;
    }
    if (end.column === undefined) return { entity };
    const column = entity.spec.columns.find((c) => c.name === end.column);
    if (!column) {
      issues.push(
        withHint(
          issue(
            "unknown-column",
            joinPath(end.path, "column"),
            `"${entity.spec.id}" has no column "${end.column}".`,
          ),
          end.column,
          entity.spec.columns.map((c) => c.name),
        ),
      );
      return undefined;
    }
    return { entity, column };
  };

  const relations: ResolvedRelation[] = [];
  for (const spec of keep(erd.relations)) {
    const from = resolveEnd(spec.from);
    const to = resolveEnd(spec.to);
    if (!from || !to) continue;
    relations.push({
      spec,
      order: relations.length,
      from: from.entity.spec.id,
      to: to.entity.spec.id,
      ...(from.column && { fromColumn: from.column.name }),
      ...(to.column && { toColumn: to.column.name }),
    });
  }

  // A data island is associated with no other table: one with drawn relations is a warning.
  const related = new Map<string, number>();
  for (const r of relations)
    for (const id of new Set([r.from, r.to]))
      related.set(id, (related.get(id) ?? 0) + 1);
  for (const { spec } of entities) {
    const count = related.get(spec.id) ?? 0;
    if (spec.hints?.dataIsland && count > 0)
      issues.push(
        issue(
          "data-island-related",
          joinPath(spec.hints.path, "data-island"),
          `"${spec.id}" is marked as a data island but has ${count === 1 ? "a relation" : `${count} relations`}; a data island is associated with no other table. Remove the hint or the relations.`,
        ),
      );
  }

  // The star's centre: authored (an entity id), else the first fact table.
  let center: string | undefined;
  if (erd.center !== undefined) {
    if (erd.arrangement !== "star")
      issues.push(
        issue(
          "center-ignored",
          "center",
          `center places an entity in the middle of a star; this diagram is arranged ${erd.arrangement}. Write arrangement: star, or remove center.`,
        ),
      );
    const named = entityOf(erd.center);
    if (!named)
      issues.push(
        withHint(
          issue(
            "unknown-entity",
            "center",
            `No entity or view has the id or name "${erd.center}".`,
          ),
          erd.center,
          byId.keys(),
        ),
      );
    else center = named.spec.id;
  }
  if (erd.arrangement !== "star") center = undefined;
  else center ??= entities.find((e) => e.spec.hints?.role === "fact")?.spec.id;

  return {
    schemas,
    entities,
    relations,
    ...(center !== undefined && { center }),
    issues,
  };
}

/** Ids, notes and story targets of an erd AST, plus `resolveErd`. */
export function validateErd(ast: ArchDiagram, erd: ErdSpec): ArchIssue[] {
  const resolved = resolveErd(erd);
  const out: ArchIssue[] = [...resolved.issues];

  // Notes and callouts attach to an entity or a schema; a story names those and relations.
  const attachable = new Set([
    ...resolved.entities.map((e) => e.spec.id),
    ...resolved.schemas.map((s) => s.id),
  ]);
  const targets = new Set([
    ...attachable,
    ...resolved.relations.map((r) => r.spec.id),
  ]);
  ast.notes.forEach((note) => {
    if (!attachable.has(note.at))
      out.push(
        issue(
          "unknown-note-target",
          joinPath(note.path, "at"),
          `No entity, view or schema has the id "${note.at}".`,
        ),
      );
  });
  for (const step of ast.story?.steps ?? []) {
    step.targets.forEach((target, j) => {
      if (!targets.has(target))
        out.push(
          issue(
            "unknown-story-target",
            `${joinPath(step.path, "targets")}[${j}]`,
            `No entity, view, schema or relation has the id "${target}"; an erd story targets their ids.`,
          ),
        );
    });
    for (const callout of step.callouts)
      if (!attachable.has(callout.at))
        out.push(
          issue(
            "unknown-story-target",
            joinPath(callout.path, "at"),
            `No entity, view or schema has the id "${callout.at}".`,
          ),
        );
  }
  return out;
}
