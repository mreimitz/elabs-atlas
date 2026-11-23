/**
 * DG-95 — the ERD vocabulary of a `diagram: "2"`, `kind: erd` file → `ErdSpec`. Structural
 * checks, the column and relation sugar, the split of relation ends and id derivation;
 * cross-references (schemas, relation ends, `center`, duplicate ids, hint consistency, notes and
 * stories) are `validate-erd.ts`'s. Called by `normalizeArch` with its own `check`, so issues and
 * bad-key handling are exactly the architecture vocabulary's; the record readers, the edge sugar
 * and the id loop are the ones the other kinds use (kind-shared.ts). React-free.
 *
 * `hints:` belongs to an entity or a view. On a schema, a column or a relation it is
 * `not-for-element` (on the key) and is not read, so the entry's check does not also report it.
 * DG-354: the active pack may spell the key otherwise (`dialect.aliases.keys`, aliases.ts); the
 * key is read as written, issues name it as written, and the pack's issue code and message
 * words (`issueCodes`, `labels`) are applied when the issue is made.
 */
import {
  ERD_COLUMN_DEF,
  ERD_ENTITY_DEF,
  ERD_HINTS_DEF,
  ERD_RELATION_DEF,
  ERD_SCHEMA_DEF,
} from "./definitions";
import {
  ACTIVE_DIALECT_ALIASES,
  dialectLabel,
  keyAliasesOf,
  reportedIssueCode,
  writtenKey,
  type DialectAliases,
} from "./aliases";
import { ERD_RELATION_RE } from "./ids";
import { issue, type ArchIssue, type ArchIssueCode } from "./issues";
import {
  checkEdge,
  checkId,
  deriveEdgeIds,
  deriveIds,
  isRecord,
  pick,
  readProtocol,
  readRef,
  readSugarList,
  slugBase,
  type KindContext,
  type Rec,
  readExpand,
} from "./kind-shared";
import { nearestName } from "./nearest-name";
import { indexPath, joinPath } from "./source-map";
import {
  DEFAULT_ERD_ARRANGEMENT,
  DEFAULT_ERD_CARDINALITY,
  DEFAULT_ERD_DETAIL,
  ERD_ARRANGEMENTS,
  ERD_CARDINALITY_PAIRS,
  ERD_COLUMN_FLAGS,
  ERD_DETAILS,
  ERD_HINT_KEYS,
  type ErdArrangement,
  type ErdCardinality,
  type ErdColumnFlag,
  type ErdColumnSpec,
  type ErdDetail,
  type ErdEndSpec,
  type ErdEntitySpec,
  type ErdEntityType,
  type ErdHintsSpec,
  type ErdRelationSpec,
  type ErdSchemaSpec,
  type ErdSpec,
  type ErdHintRole,
} from "./types";

/** `normalizeArch`'s checker context (kind-shared.ts) and the pack's dialect aliases. */
export type ErdContext = KindContext & { aliases?: DialectAliases };

// The cardinality form is shown unquoted: `- "a -> b: many-one"` is one YAML string.
const RELATION_SUGAR_HINT =
  'write "orders.customer_id -> customers.id" (entity.column or an entity alone on each side, by id or name), with an optional cardinality after a colon (… -> customers.id: many-one, unquoted)';
const COLUMN_SUGAR = "<name> [<type>] [pk] [fk] [nullable] [pii]";
/** `<from>-<to>`: each end one of one, many, zero-one, zero-many (the split is unique). */
const CARDINALITY_RE =
  /^(zero-one|zero-many|one|many)-(zero-one|zero-many|one|many)$/;

const FLAGS: ReadonlySet<string> = new Set(ERD_COLUMN_FLAGS);

/** "a schema", "an entity": the element with its article. */
const a = (word: string) => `${/^[aeiou]/.test(word) ? "an" : "a"} ${word}`;

/** `raw` is the whole root mapping; rejected root keys are never read here. */
export function normalizeErd(raw: Rec, ctx: ErdContext): ErdSpec {
  const { check, issues, map } = ctx;
  const aliases = ctx.aliases ?? ACTIVE_DIALECT_ALIASES;
  const label = (key: string) => dialectLabel(key, aliases);
  /** The entity's hints key as written: `hints` or the pack's spelling of it. */
  const hintsKeyOf = (rec: Rec) => writtenKey(rec, "hints", aliases);
  const list = (rec: Rec, key: string): readonly unknown[] =>
    Array.isArray(rec[key]) ? (rec[key] as unknown[]) : [];
  const badId = (id: string, path: string) => checkId(issues, id, path);
  const readId = (rec: Rec, found: Set<string>, path: string) => {
    const id = pick<string>(rec, "id", found);
    if (id !== undefined) badId(id, joinPath(path, "id"));
    return { path, id: id ?? "", idWritten: id !== undefined };
  };
  /** `rec` without its hints, reported `not-for-element` when written (an entity's only). */
  const withoutHints = (rec: Rec, path: string, what: string): Rec => {
    let out = rec;
    for (const key of ["hints", ...keyAliasesOf("hints", aliases)]) {
      if (!Object.hasOwn(rec, key)) continue;
      issues.push(
        issue(
          "not-for-element",
          joinPath(path, key),
          `${label("hints")} belong to an entity or a view, not ${a(what)}; remove "${key}" here.`,
        ),
      );
      const { [key]: _hints, ...rest } = out;
      out = rest;
    }
    return out;
  };

  // Schemas: groups of entities, drawn as frames.
  const schemas: ErdSchemaSpec[] = [];
  list(raw, "schemas").forEach((entry, i) => {
    const path = indexPath("schemas", i);
    if (!isRecord(entry)) return; // already reported by the root definition
    const rec = withoutHints(entry, path, "schema");
    const found = check(ERD_SCHEMA_DEF, rec, path);
    const name = pick<string>(rec, "name", found);
    const title = pick<string>(rec, "title", found);
    const description = pick<string>(rec, "description", found);
    schemas.push({
      ...readId(rec, found, path),
      ...(name !== undefined && { name }),
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
    });
  });

  // Tables and views: `entities` and `views` in the order their root keys are written.
  const entities: ErdEntitySpec[] = [];
  for (const key of Object.keys(raw)) {
    if (key !== "entities" && key !== "views") continue;
    const entityType: ErdEntityType = key === "views" ? "view" : "table";
    list(raw, key).forEach((entry, i) => {
      const path = indexPath(key, i);
      if (!isRecord(entry)) return;
      entities.push(readEntity(entry, path, entityType));
    });
  }

  function readEntity(
    entry: Rec,
    path: string,
    entityType: ErdEntityType,
  ): ErdEntitySpec {
    const found = check(ERD_ENTITY_DEF, entry, path);
    const name = pick<string>(entry, "name", found);
    const title = pick<string>(entry, "title", found);
    const ref = readRef(ctx, entry, found, path); // DG-115
    const schema = pick<string>(entry, "schema", found);
    const description = pick<string>(entry, "description", found);
    const rows = pick<number>(entry, "rows", found);
    const hintsKey = hintsKeyOf(entry);
    const hints =
      hintsKey !== undefined &&
      !found.has(hintsKey) &&
      isRecord(entry[hintsKey])
        ? readHints(entry[hintsKey], joinPath(path, hintsKey))
        : undefined;
    return {
      ...readId(entry, found, path),
      entityType,
      ...(name !== undefined && { name }),
      ...(title !== undefined && { title }),
      ...readExpand(entry, found), // DG-116
      ...(ref !== undefined && {
        ref,
        unwritten: title === undefined ? (["title"] as const) : [],
      }),
      ...(schema !== undefined && { schema }),
      ...(description !== undefined && { description }),
      ...(rows !== undefined && { rows }),
      ...(hints !== undefined && { hints }),
      columns: readColumns(list(entry, "columns"), path, entityType),
    };
  }

  /** The hints as written; an unknown key is `bad-hint` (on the key), a bad role `not-in-enum`. */
  function readHints(rec: Rec, path: string): ErdHintsSpec | undefined {
    const from = issues.length;
    const found = check(ERD_HINTS_DEF, rec, path);
    for (let i = from; i < issues.length; i++) {
      const hit = issues[i] as ArchIssue;
      const key = hit.path.startsWith(`${path}.`)
        ? hit.path.slice(path.length + 1)
        : undefined;
      if (key === undefined) continue;
      if (hit.code === "unknown-prop") {
        const near = nearestName(key, ERD_HINT_KEYS);
        issues[i] = {
          ...issue(
            "bad-hint",
            hit.path,
            `"${key}" is not a ${label("hint")}; write role, source, synthetic-key, link-table or data-island.` +
              (near ? ` Did you mean "${near}"?` : ""),
          ),
          // The code the pack's clients know (`dialect.aliases.issueCodes`); the severity is the
          // canonical code's, and index.ts anchors it by its canonical code.
          code: reportedIssueCode("bad-hint", aliases) as ArchIssueCode,
          ...(near !== undefined && { suggestion: near }),
        };
      } else if (
        hit.code === "not-in-enum" &&
        key === "role" &&
        typeof rec.role === "string"
      ) {
        const near = nearestName(rec.role, ["fact", "dimension"]);
        if (near)
          issues[i] = {
            ...hit,
            message: `${hit.message} Did you mean "${near}"?`,
            suggestion: near,
          };
      }
    }
    const flag = (key: string) => pick<boolean>(rec, key, found) === true;
    const role = pick<ErdHintRole>(rec, "role", found);
    const source = pick<string>(rec, "source", found);
    const hints: Omit<ErdHintsSpec, "path"> = {
      ...(role !== undefined && { role }),
      ...(source !== undefined && { source }),
      ...(flag("synthetic-key") && { syntheticKey: true as const }),
      ...(flag("link-table") && { linkTable: true as const }),
      ...(flag("data-island") && { dataIsland: true as const }),
    };
    return Object.keys(hints).length > 0 ? { path, ...hints } : undefined;
  }

  function readColumns(
    items: readonly unknown[],
    entityPath: string,
    entityType: ErdEntityType,
  ): ErdColumnSpec[] {
    const out: ErdColumnSpec[] = [];
    const seen = new Set<string>();
    items.forEach((item, j) => {
      const path = indexPath(joinPath(entityPath, "columns"), j);
      let column: ErdColumnSpec | undefined;
      let namePath = path;
      if (typeof item === "string") column = readColumnSugar(item, path);
      else if (isRecord(item)) {
        const rec = withoutHints(item, path, "column");
        const found = check(ERD_COLUMN_DEF, rec, path);
        const name = pick<string>(rec, "name", found);
        if (name === undefined) return; // reported by the column definition
        namePath = joinPath(path, "name");
        const type = pick<string>(rec, "type", found);
        const description = pick<string>(rec, "description", found);
        const flag = (key: ErdColumnFlag) =>
          pick<boolean>(rec, key, found) === true;
        column = {
          path,
          form: "object",
          name,
          ...(type !== undefined && { type }),
          ...(flag("pk") && { pk: true as const }),
          ...(flag("fk") && { fk: true as const }),
          ...(flag("nullable") && { nullable: true as const }),
          ...(flag("pii") && { pii: true as const }),
          ...(description !== undefined && { description }),
        };
      }
      if (!column) return; // a value of another type was reported by the entity definition
      if (seen.has(column.name)) {
        issues.push(
          issue(
            "duplicate-column",
            namePath,
            `"${column.name}" is already a column of this ${entityType}; a column name is written once per entity.`,
          ),
        );
        return;
      }
      seen.add(column.name);
      out.push(column);
    });
    return out;
  }

  /** `<name> [<type>] [pk] [fk] [nullable] [pii]`: flags anywhere after the name, one type. */
  function readColumnSugar(
    text: string,
    path: string,
  ): ErdColumnSpec | undefined {
    const [name, ...rest] = text.trim().split(/\s+/);
    if (!name) {
      issues.push(
        issue(
          "bad-column",
          path,
          `An empty column; write ${COLUMN_SUGAR}, or a mapping with name.`,
        ),
      );
      return undefined;
    }
    let type: string | undefined;
    const flags = new Set<string>();
    const extra: string[] = [];
    for (const token of rest) {
      if (FLAGS.has(token)) flags.add(token);
      else if (type === undefined) type = token;
      else extra.push(token);
    }
    if (extra.length > 0)
      issues.push(
        issue(
          "bad-column",
          path,
          `"${text}" has more than a name, a type and flags: "${extra.join(" ")}" is not read (the type is "${type}"). Flags are pk, fk, nullable and pii; a name or type with spaces needs the mapping form (name: …, type: …).`,
        ),
      );
    return {
      path,
      form: "string",
      name,
      ...(type !== undefined && { type }),
      ...(flags.has("pk") && { pk: true as const }),
      ...(flags.has("fk") && { fk: true as const }),
      ...(flags.has("nullable") && { nullable: true as const }),
      ...(flags.has("pii") && { pii: true as const }),
    };
  }

  // Relations: `- a.x -> b.y`, `- a.x -> b.y: many-one | { …keys }`, or `- { from, to, … }`.
  // Read first so their authored ids are known when entity and schema ids are derived.
  const relationItems = list(raw, "relations");
  const read: {
    path: string;
    form: ErdRelationSpec["form"];
    rec: Rec;
    found: Set<string>;
  }[] = [];
  for (const entry of readSugarList(relationItems, "relations", ctx, {
    pattern: ERD_RELATION_RE,
    fields: ERD_RELATION_DEF.fields,
    code: "bad-relation",
    notSugar: (text) => `"${text}" is not a relation; ${RELATION_SUGAR_HINT}.`,
    noun: "relation",
    labelOf: "relation with its cardinality",
  })) {
    let rec = entry.rec;
    // The shorthand's scalar value is the cardinality (the sugar reader reads it as a label).
    if (entry.form === "shorthand") {
      const index = Number(/\[(\d+)\]$/.exec(entry.path)?.[1]);
      const item = relationItems[index];
      const value = isRecord(item) ? Object.values(item)[0] : undefined;
      if (!isRecord(value) && "label" in rec) {
        const { label, ...ends } = rec;
        rec = { ...ends, cardinality: label };
        const range = map.values.get(joinPath(entry.path, "label"));
        if (range) map.values.set(joinPath(entry.path, "cardinality"), range);
      }
    }
    rec = withoutHints(rec, entry.path, "relation");
    const found = checkEdge(ctx, ERD_RELATION_DEF, rec, entry.path);
    read.push({ path: entry.path, form: entry.form, rec, found });
  }
  const relationIds = read.flatMap(({ rec, found, path }) => {
    const id = pick<string>(rec, "id", found);
    if (id !== undefined) badId(id, joinPath(path, "id"));
    return id !== undefined ? [id] : [];
  });

  // One id space: schemas, tables and views, relations. Entity ids are derived first, so writing
  // a schema never renames an entity (relation ends name entities by id); then schema ids; no
  // derived id takes an authored one.
  const authored = [
    ...schemas.filter((s) => s.idWritten).map((s) => s.id),
    ...relationIds,
  ];
  const taken = deriveIds(
    entities,
    (e) => e,
    (e) => slugBase(e.name ?? "", "entity", "entity"),
    authored,
  );
  for (const id of deriveIds(
    schemas,
    (s) => s,
    (s) => slugBase(s.name ?? "", "schema", "schema"),
    taken,
  ))
    taken.add(id);
  // What a string end's entity part may be: an entity id or, when no id matches, its name.
  const entityKeys = new Set([
    ...entities.map((e) => e.id),
    ...entities.flatMap((e) => (e.name !== undefined ? [e.name] : [])),
  ]);

  /** One end: a string split at the longest entity id or name before a ".", or `{ entity, column? }`. */
  const readEnd = (value: unknown, path: string): ErdEndSpec | undefined => {
    if (isRecord(value)) {
      const entity = typeof value.entity === "string" ? value.entity : "";
      if (!entity) return undefined; // reported by the relation definition
      const column =
        typeof value.column === "string" && value.column
          ? value.column
          : undefined;
      return {
        path,
        entity,
        ...(column !== undefined && { column }),
        mapped: true,
      };
    }
    if (typeof value !== "string") return undefined;
    const text = value.trim();
    let cut = -1;
    if (!entityKeys.has(text)) {
      for (let i = text.indexOf("."); i >= 0; i = text.indexOf(".", i + 1))
        if (entityKeys.has(text.slice(0, i))) cut = i;
      if (cut < 0) cut = text.indexOf(".");
    }
    const entity = cut < 0 ? text : text.slice(0, cut);
    const column = cut < 0 ? undefined : text.slice(cut + 1);
    // Record the parts' offsets, so an issue lands on the entity or the column written.
    const range = map.values.get(path);
    if (range) {
      const quote = map.text[range[0]];
      const lead = value.length - value.trimStart().length;
      const start = range[0] + (quote === '"' || quote === "'" ? 1 : 0) + lead;
      map.values.set(joinPath(path, "entity"), [start, start + entity.length]);
      if (column !== undefined)
        map.values.set(joinPath(path, "column"), [
          start + entity.length + 1,
          start + text.length,
        ]);
    }
    return { path, entity, ...(column !== undefined && { column }) };
  };
  const written = (end: ErdEndSpec) =>
    end.column !== undefined ? `${end.entity}.${end.column}` : end.entity;

  const relations: ErdRelationSpec[] = [];
  for (const { path, form, rec, found } of read) {
    if (found.has("from") || found.has("to")) continue; // reported by the definition
    const from = readEnd(rec.from, joinPath(path, "from"));
    const to = readEnd(rec.to, joinPath(path, "to"));
    if (!from || !to) continue;
    const cardinality = cardinalityOf(
      pick<string>(rec, "cardinality", found),
      joinPath(path, "cardinality"),
    );
    const id = pick<string>(rec, "id", found);
    const label = pick<string>(rec, "label", found);
    const description = pick<string>(rec, "description", found);
    relations.push({
      ...readProtocol(rec, found, path, issues),
      path,
      form,
      id: id ?? "",
      idWritten: id !== undefined,
      from,
      to,
      fromCardinality: cardinality.from,
      toCardinality: cardinality.to,
      ...(pick<boolean>(rec, "identifying", found) === true && {
        identifying: true as const,
      }),
      ...(label !== undefined && { label }),
      ...(description !== undefined && { description }),
    });
  }
  // Derived relation ids `<from>-><to>` over the ends as written step around every id.
  const holders = relations.map((r) => ({
    id: r.id,
    idWritten: r.idWritten,
    from: written(r.from),
    to: written(r.to),
  }));
  deriveEdgeIds(holders, taken);
  holders.forEach((h, i) => ((relations[i] as ErdRelationSpec).id = h.id));

  /** `<from>-<to>`; a value that is not one is `bad-relation` and reads as the default. */
  function cardinalityOf(
    value: string | undefined,
    path: string,
  ): { from: ErdCardinality; to: ErdCardinality } {
    if (value === undefined) return DEFAULT_ERD_CARDINALITY;
    const m = CARDINALITY_RE.exec(value.trim());
    if (m) return { from: m[1] as ErdCardinality, to: m[2] as ErdCardinality };
    const near = nearestName(value.trim(), ERD_CARDINALITY_PAIRS);
    issues.push({
      ...issue(
        "bad-relation",
        path,
        `"${value}" is not a cardinality: write <from>-<to>, each one, many, zero-one or zero-many (many-one: many rows on the from side, one on the to side).` +
          (near ? ` Did you mean "${near}"?` : ""),
      ),
      ...(near !== undefined && { suggestion: near }),
    });
    return DEFAULT_ERD_CARDINALITY;
  }

  const enumOf = <T extends string>(
    key: string,
    values: readonly T[],
    fallback: T,
  ): T =>
    typeof raw[key] === "string" &&
    (values as readonly string[]).includes(raw[key])
      ? (raw[key] as T)
      : fallback;
  const detail: ErdDetail = enumOf("detail", ERD_DETAILS, DEFAULT_ERD_DETAIL);
  const arrangement: ErdArrangement = enumOf(
    "arrangement",
    ERD_ARRANGEMENTS,
    DEFAULT_ERD_ARRANGEMENT,
  );
  const center =
    typeof raw.center === "string" && raw.center !== ""
      ? raw.center
      : undefined;

  return {
    schemas,
    entities,
    relations,
    detail,
    arrangement,
    ...(center !== undefined && { center }),
  };
}
