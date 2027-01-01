import { isMap, isScalar, parseDocument } from "yaml";
import neutralSchemaJson from "../../schema/arch-diagram.v1.schema.json";
import {
  DEFAULT_DIAGRAM_KIND,
  DIAGRAM_KINDS,
  isDiagramKind,
  KIND_DESCRIPTION,
  KIND_DIALECT_DESCRIPTION,
  KIND_DIALECT_VALUES,
  KIND_DIALECT_VERSION,
  NOT_FOR_KIND,
  OWN_KEYS,
  DEFAULT_STEP_TYPE,
  TYPE_OWNED_KEYS,
  type DiagramKind,
} from "../spec/dialect/types";
import {
  marketectureSchemas,
  processSchemas,
  sequenceSchemas,
  treeSchemas,
  erdSchemas,
} from "../spec/dialect/schema";
import { illustrationSchemas } from "../spec/dialect/illustration-schema"; // DG-174
import { spellSchema } from "../spec/dialect/aliases"; // DG-354
import type { YamlPath } from "./yaml-context";

// DG-354: the checked-in v1 file is the neutral spelling; completions offer the active pack's.
const schemaJson = spellSchema(neutralSchemaJson);

export type Schema = {
  $ref?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  enum?: (string | number | boolean)[];
  type?: string;
  description?: string;
  additionalProperties?: Schema | boolean;
  $defs?: Record<string, Schema>;
  then?: Schema;
  else?: Schema;
  patternProperties?: Record<string, Schema>;
};
// DG-92: the sequence vocabulary's $defs join the v1 ones (no v1 key refers to them), so a
// sequence file's branch resolves its references here; the v1 completions are unchanged.
const SEQUENCE = sequenceSchemas() as {
  properties: Record<string, Schema>;
  defs: Record<string, Schema>;
};
// DG-93: the marketecture vocabulary's $defs join the same way.
const MARKETECTURE = marketectureSchemas() as {
  properties: Record<string, Schema>;
  defs: Record<string, Schema>;
};
// DG-94: the process vocabulary's $defs join the same way.
const PROCESS = processSchemas() as {
  properties: Record<string, Schema>;
  defs: Record<string, Schema>;
  auto: Record<string, Schema>;
};
// DG-96: the tree vocabulary's $defs join the same way.
const TREE = treeSchemas() as {
  properties: Record<string, Schema>;
  defs: Record<string, Schema>;
};
// DG-95: the ERD vocabulary's $defs join the same way.
const ERD = erdSchemas() as {
  properties: Record<string, Schema>;
  defs: Record<string, Schema>;
};
// DG-174: the illustration vocabulary's $defs join the same way.
const ILLUSTRATION = illustrationSchemas() as {
  properties: Record<string, Schema>;
  defs: Record<string, Schema>;
};
const ROOT: Schema = {
  ...(schemaJson as Schema),
  $defs: {
    ...(schemaJson as Schema).$defs,
    ...SEQUENCE.defs,
    ...MARKETECTURE.defs,
    ...PROCESS.defs,
    ...TREE.defs,
    ...ERD.defs,
    ...ILLUSTRATION.defs,
  },
};
/** Each kind's own root properties, as `$ref`s into the joined `$defs`. */
const KIND_PROPERTIES: Partial<Record<DiagramKind, Record<string, Schema>>> = {
  sequence: SEQUENCE.properties, // DG-92
  marketecture: MARKETECTURE.properties, // DG-93
  process: PROCESS.properties, // DG-94
  tree: TREE.properties, // DG-96
  erd: ERD.properties, // DG-95
  illustration: ILLUSTRATION.properties, // DG-174
};
/** DG-94 P4c: what replaces a kind's own properties without `layout: manual` (a process step's `position`). */
const KIND_AUTO_PROPERTIES: Partial<
  Record<DiagramKind, Record<string, Schema>>
> = {
  process: PROCESS.auto,
};
/**
 * The values value completion offers for the variants at one path: a schema's enum, or `true` and
 * `false` for a boolean. A boolean variant beside a string one (a label that also reads a number
 * or boolean as written) offers nothing: the field is text, not a flag.
 */
export function suggestedValues(
  schemas: readonly Schema[],
): { value: string | number | boolean; description?: string }[] {
  const text = schemas.some((schema) => schema.type === "string");
  return schemas.flatMap((schema) =>
    (
      schema.enum ?? (schema.type === "boolean" && !text ? [true, false] : [])
    ).map((value) => ({ value, description: schema.description })),
  );
}

function variants(schema: Schema): Schema[] {
  if (schema.$ref)
    return variants(ROOT.$defs?.[schema.$ref.split("/").at(-1)!] ?? {});
  return [schema, ...(schema.anyOf ?? schema.oneOf ?? []).flatMap(variants)];
}
/**
 * DG-91 — the root of `kind`'s dialect v2 branch: the v1 root keys plus `kind`, minus the keys
 * that kind rejects (NOT_FOR_KIND), with the v2 `diagram:` values. Derived here from the v1 file
 * and the dialect table rather than imported from arch-diagram.v2.schema.json, which the
 * managed image's build context does not carry; a unit test keeps the two in step.
 */
export function kindRootSchema(kind: DiagramKind): Schema {
  const rejected = new Set(NOT_FOR_KIND[kind]);
  const properties: Record<string, Schema> = {
    ...ROOT.properties,
    diagram: {
      enum: [...KIND_DIALECT_VALUES],
      description: KIND_DIALECT_DESCRIPTION,
    },
    kind: { enum: [...DIAGRAM_KINDS], description: KIND_DESCRIPTION },
  };
  for (const key of rejected) delete properties[key];
  Object.assign(properties, KIND_PROPERTIES[kind]);
  return { ...ROOT, properties };
}

/**
 * Where the type-owned key tables (`TYPE_OWNED_KEYS`, src/spec/dialect/types.ts) apply, per kind:
 * inside such an entry the editor offers only the keys of the entry's own type. `fallback` is the
 * type of an entry that writes none.
 */
const TYPE_OWNED_AT: readonly {
  kind: DiagramKind;
  /** Whether `path` addresses one entry whose `type` owns keys. */
  at(path: YamlPath): boolean;
  owner: Readonly<Record<string, string>>;
  fallback?: string;
}[] = [
  // DG-92: `else` on an alt, `and` on a par, neither on another type (owner decision 2026-10-04).
  {
    kind: "sequence",
    at: (path) => path.at(-2) === "fragments",
    owner: TYPE_OWNED_KEYS.fragment,
  },
  // DG-93: `columns` on a grid, `connector` on a row (a top-level region or a region child).
  {
    kind: "marketecture",
    at: (path) =>
      typeof path.at(-1) === "number" &&
      (path.at(-2) === "regions" || path.at(-2) === "children"),
    owner: TYPE_OWNED_KEYS.region,
  },
  // DG-94: `gateway` on a gateway, `expand` on a subprocess, `at` on an annotation.
  {
    kind: "process",
    at: (path) => path.length === 2 && path[0] === "steps",
    owner: TYPE_OWNED_KEYS.step,
    fallback: DEFAULT_STEP_TYPE,
  },
];

const BRAND_LINE: Schema = {
  enum: ["on", "off"],
  description:
    "off allows custom colours in a box's fill and titleFill. on, the same as no line, keeps to the theme's fill names.",
};

export function schemasAt(path: YamlPath, text = ""): Schema[] {
  const doc = parseDocument(text);
  const root = doc.contents;
  const layout: unknown = isMap(root) ? root.get("layout", true) : undefined;
  const branch =
    isScalar(layout) && layout.value === "manual" ? ROOT.then : ROOT.else;
  // DG-91: a `diagram: "2"` file completes from its kind branch (architecture when unwritten or
  // unknown); a v0/v1 file keeps the v1 schema exactly, so `kind` is never offered there.
  const diagram: unknown = isMap(root) ? root.get("diagram", true) : undefined;
  const v2 =
    isScalar(diagram) && String(diagram.value) === KIND_DIALECT_VERSION;
  const written: unknown = isMap(root) ? root.get("kind", true) : undefined;
  const kind =
    isScalar(written) && isDiagramKind(written.value)
      ? written.value
      : DEFAULT_DIAGRAM_KIND;
  const base = v2 ? kindRootSchema(kind) : ROOT;
  // The architecture position rule (`branch`) shapes zones and nodes; a key the kind reads in its
  // own shape (OWN_KEYS: a tree's `nodes`) keeps the kind's schema, under layout: manual too.
  const properties = { ...base.properties, ...branch?.properties };
  // DG-610: every version reads `brand`; the generated schema takes it as a pattern, which is
  // not completed.
  properties.brand = BRAND_LINE;
  if (v2) {
    for (const key of OWN_KEYS[kind]) {
      const mine = base.properties?.[key];
      if (mine) properties[key] = mine;
    }
    for (const key of NOT_FOR_KIND[kind]) delete properties[key];
    if (branch === ROOT.else)
      Object.assign(properties, KIND_AUTO_PROPERTIES[kind]);
  }
  let found = variants({ ...base, properties });
  for (const part of path)
    found = found.flatMap((schema) => {
      const next =
        typeof part === "number"
          ? schema.items
          : (schema.properties?.[part] ??
            Object.entries(schema.patternProperties ?? {}).find(([pattern]) =>
              new RegExp(pattern).test(part),
            )?.[1] ??
            (typeof schema.additionalProperties === "object"
              ? schema.additionalProperties
              : undefined));
      return next ? variants(next) : [];
    });
  const owned = v2
    ? TYPE_OWNED_AT.find((rule) => rule.kind === kind && rule.at(path))
    : undefined;
  if (owned) {
    const node = doc.getIn(path, true);
    const value: unknown = isMap(node) ? node.get("type") : undefined;
    const type = typeof value === "string" ? value : owned.fallback;
    found = found.map((schema) =>
      schema.properties
        ? {
            ...schema,
            properties: Object.fromEntries(
              Object.entries(schema.properties).filter(
                ([key]) =>
                  !Object.hasOwn(owned.owner, key) || owned.owner[key] === type,
              ),
            ),
          }
        : schema,
    );
  }
  if (v2 && kind === "tree" && path.length === 2 && path[0] === "nodes")
    found = found.map((schema) =>
      schema.properties
        ? {
            ...schema,
            properties: Object.fromEntries(
              Object.entries(schema.properties).filter(
                ([key]) => !["protocol", "protocolRef", "secure"].includes(key),
              ),
            ),
          }
        : schema,
    );
  return found;
}
