import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import contract from "../managed-contract.mjs";
import { ADMINISTRATION_SCHEMAS } from "../admin-services.mjs";

/**
 * Input schemas of the hosted MCP tools (DG-82). Request fields reuse the
 * normative definitions of `schema/managed-api.v1.json` (and the proposed
 * administration schemas), inlined without contract `$ref`s so every tool
 * schema in `tools/list` is self-contained; repeated fragments of one schema
 * become its own `$defs` when listed (withDefinitions, DG-334). The services still validate their strict
 * request models; these schemas only give an MCP client precise, early
 * errors and must never be looser in a way the service would not refuse.
 */

const schemas = contract.components.schemas;
const REF = "#/components/schemas/";

// Annotation keywords written for API reviewers. They are dropped from
// inlined schemas (validation keywords stay) so `tools/list` stays small;
// each tool argument carries its own short description instead.
const ANNOTATIONS = new Set(["description", "examples"]);

/**
 * Deep copy of the schema `value` with every contract `$ref` replaced by its
 * target and nested annotations dropped. `names` marks a `properties` map,
 * whose keys are argument names rather than keywords.
 */
function inline(value, depth = 0, names = false) {
  if (depth > 16) throw new Error("Contract schema nesting is too deep.");
  if (Array.isArray(value)) return value.map((item) => inline(item, depth + 1));
  if (value === null || typeof value !== "object") return value;
  if (!names && typeof value.$ref === "string") {
    if (!value.$ref.startsWith(REF))
      throw new Error(`Unsupported contract reference: ${value.$ref}`);
    const target = schemas[value.$ref.slice(REF.length)];
    if (!target) throw new Error(`Unknown contract schema: ${value.$ref}`);
    const { $ref: _ref, ...rest } = value;
    return { ...inline(target, depth + 1), ...inline(rest, depth + 1) };
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => names || !ANNOTATIONS.has(key))
      .map(([key, item]) => [
        key,
        inline(item, depth + 1, !names && key === "properties"),
      ]),
  );
}

/** A normative contract schema, inlined, optionally with a new description. */
export function contractSchema(name, description) {
  const schema = inline(schemas[name]);
  return description === undefined ? schema : { ...schema, description };
}

/** One property of a normative request model (`branch` selects a oneOf). */
export function contractField(model, property, { branch, description } = {}) {
  const source =
    branch === undefined ? schemas[model] : schemas[model].oneOf[branch];
  const field = source?.properties?.[property];
  if (!field) throw new Error(`Unknown contract field ${model}.${property}.`);
  const schema = inline(field);
  return description === undefined ? schema : { ...schema, description };
}

/** One property of a proposed administration request model. */
export function administrationField(model, property, description) {
  const field = ADMINISTRATION_SCHEMAS[model]?.properties?.[property];
  if (!field)
    throw new Error(`Unknown administration field ${model}.${property}.`);
  const schema = structuredClone(field);
  return description === undefined ? schema : { ...schema, description };
}

/**
 * Canonical lowercase UUID, as every managed route requires for path
 * parameters (`format: uuid` alone would also accept upper case and URNs).
 * The repeated middle group is written once to keep tools/list small; it
 * accepts exactly the strings of the spelled-out 8-4-4-4-12 form.
 */
export const UUID_PATTERN = "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$";

export const uuid = (description) => ({
  type: "string",
  pattern: UUID_PATTERN,
  maxLength: 36,
  description,
});

/**
 * DG-343: the optional `idempotencyKey` of a create or write tool. A tool
 * that takes one generates a key when it is omitted and answers it (also with
 * an error), so a retry after a lost or timed-out answer can reuse it.
 */
export const idempotencyKeyProperty = () =>
  uuid(
    "Retry key: same arguments replay the first result, others conflict; omitted, one is returned (even on error) to reuse.",
  );

export const uuidOrNull = (description) => ({
  anyOf: [
    { type: "string", pattern: UUID_PATTERN, maxLength: 36 },
    { type: "null" },
  ],
  description,
});

/** A strong ETag exactly as a read returned it, quotes included (If-Match). */
export const etag = (description) => ({
  ...contractSchema("MutationETag"),
  description,
});

export const cursor = {
  type: "string",
  minLength: 1,
  maxLength: 4096,
  description:
    "nextCursor of the previous page; omit for the first page. Expires; on invalid-cursor start again.",
};

export const limit = {
  type: "integer",
  minimum: 1,
  maximum: 100,
  description: "1-100, default 50. With a cursor omit it or repeat it.",
};

/** `{cursor, limit}` properties of every paged listing. */
export const paging = () => ({ cursor, limit });

/**
 * A grant as folder_access_get returns it, so a client can edit that list
 * and send it back: `principal.displayName`, `principal.subjectId` and the
 * grant `id` are accepted and ignored (the server keys grants by principal
 * identity and allocates IDs itself, contract `GrantInput`).
 */
export function grantItem() {
  const principal = contractSchema("GrantInput").properties.principal;
  return {
    type: "object",
    properties: {
      principal: {
        ...principal,
        properties: {
          ...principal.properties,
          displayName: {
            type: "string",
            maxLength: 4096,
            description: "Ignored; display only.",
          },
          subjectId: {
            anyOf: [{ type: "string", maxLength: 4096 }, { type: "null" }],
            description: "Ignored; display only.",
          },
        },
      },
      role: contractSchema("FolderRole"),
      id: {
        type: "string",
        maxLength: 4096,
        description: "Ignored; the server keeps IDs for retained principals.",
      },
    },
    required: ["principal", "role"],
    additionalProperties: false,
  };
}

/** The contract `GrantInput` of an accepted grant item. */
export const toGrantInput = ({ principal, role }) => ({
  principal: {
    type: principal.type,
    objectId: principal.objectId,
    tenantId: principal.tenantId,
  },
  role,
});

/** Tool input object schema. */
export function inputObject(properties, required = [], description) {
  return {
    type: "object",
    ...(description === undefined ? {} : { description }),
    properties,
    required,
    additionalProperties: false,
  };
}

/**
 * Shortest serialized subschema worth a definition: a `{"$ref":"#/$defs/x"}`
 * costs about 25 bytes per use, so smaller fragments stay inline.
 */
export const DEFINITION_MIN_BYTES = 80;
/** Prefix of the only references a listed schema may carry (DG-334). */
export const LOCAL_DEFINITION = "#/$defs/";

// Keywords whose value is one subschema, a list of them, or a map of them
// (JSON Schema 2020-12 applicators). Only these positions are factored, so a
// `properties` map or an `enum` list is never replaced by a reference.
const ONE = [
  "additionalProperties",
  "items",
  "not",
  "if",
  "then",
  "else",
  "contains",
  "propertyNames",
  "unevaluatedItems",
  "unevaluatedProperties",
];
const LIST = ["oneOf", "anyOf", "allOf", "prefixItems"];
const MAP = ["properties", "patternProperties", "dependentSchemas", "$defs"];

const LABELS = {
  items: "Item",
  prefixItems: "Item",
  oneOf: "Option",
  anyOf: "Option",
  allOf: "Part",
};

/**
 * Calls `visit(subschema, label)` for every subschema below `schema`; the
 * label names it after the nearest property (`selections`, `selectionsItem`).
 */
function eachSubschema(schema, visit, label = "") {
  if (schema === null || typeof schema !== "object" || Array.isArray(schema))
    return;
  const child = (keyword) =>
    `${label}${LABELS[keyword] ?? keyword[0].toUpperCase() + keyword.slice(1)}`;
  for (const keyword of ONE)
    if (schema[keyword] && typeof schema[keyword] === "object") {
      visit(schema[keyword], child(keyword));
      eachSubschema(schema[keyword], visit, child(keyword));
    }
  for (const keyword of LIST)
    for (const item of Array.isArray(schema[keyword]) ? schema[keyword] : []) {
      visit(item, child(keyword));
      eachSubschema(item, visit, child(keyword));
    }
  for (const keyword of MAP)
    for (const [key, item] of Object.entries(schema[keyword] ?? {}))
      if (item && typeof item === "object") {
        visit(item, key);
        eachSubschema(item, visit, key);
      }
}

/** A copy of `schema` with every subschema serialized as `text` replaced. */
function replaceSubschema(schema, text, ref) {
  if (schema === null || typeof schema !== "object" || Array.isArray(schema))
    return schema;
  const swap = (item) =>
    item && typeof item === "object" && JSON.stringify(item) === text
      ? { $ref: ref }
      : replaceSubschema(item, text, ref);
  const copy = { ...schema };
  for (const keyword of ONE)
    if (copy[keyword] && typeof copy[keyword] === "object")
      copy[keyword] = swap(copy[keyword]);
  for (const keyword of LIST)
    if (Array.isArray(copy[keyword])) copy[keyword] = copy[keyword].map(swap);
  for (const keyword of MAP)
    if (copy[keyword] && typeof copy[keyword] === "object")
      copy[keyword] = Object.fromEntries(
        Object.entries(copy[keyword]).map(([key, item]) => [key, swap(item)]),
      );
  return copy;
}

/**
 * The schema as `tools/list` serves it (DG-334): every subschema of at least
 * DEFINITION_MIN_BYTES that occurs more than once becomes one entry of the
 * root `$defs`, referenced as `{"$ref": "#/$defs/<name>"}`. Only references
 * inside the same schema are made, so every listed schema stays
 * self-contained; the meaning is unchanged (the same validator accepts the
 * same arguments). Largest fragments first, until no repetition pays.
 * Names come from the property that first holds the fragment.
 */
export function withDefinitions(schema) {
  if (schema === null || typeof schema !== "object") return schema;
  let current = schema;
  const names = new Set(Object.keys(schema.$defs ?? {}));
  for (;;) {
    const seen = new Map();
    eachSubschema(current, (item, key) => {
      if (typeof item.$ref === "string" && Object.keys(item).length === 1)
        return;
      const text = JSON.stringify(item);
      if (text.length < DEFINITION_MIN_BYTES) return;
      const entry = seen.get(text) ?? { count: 0, key };
      entry.count += 1;
      seen.set(text, entry);
    });
    const best = [...seen]
      .filter(
        ([text, { count }]) =>
          count > 1 && (count - 1) * text.length > count * 40,
      )
      .sort(
        (a, b) =>
          b[0].length * (b[1].count - 1) - a[0].length * (a[1].count - 1),
      )[0];
    if (!best) return current;
    const [text, { key }] = best;
    const base = String(key).replace(/[^A-Za-z0-9_]/g, "") || "definition";
    let name = base;
    for (let n = 2; names.has(name); n += 1) name = `${base}${n}`;
    names.add(name);
    const ref = `${LOCAL_DEFINITION}${name}`;
    const replaced = replaceSubschema(current, text, ref);
    current = {
      ...replaced,
      $defs: { ...(replaced.$defs ?? {}), [name]: JSON.parse(text) },
    };
  }
}

// Two compilers. The gate validator stops at the first failure, like the
// services' own request validators (projections.mjs, admin-services.mjs):
// with `allErrors` Ajv would build one error object per invalid array
// element or unknown key, so one authenticated call with a large invalid
// array could hold millions of them. The detailed validator collects every
// failure, but only ever runs on a small request (DETAILED_ISSUE_BYTES) that
// already failed, to name up to five problems at once.
const compilers = [false, true].map((allErrors) => {
  // DG-343: `verbose` keeps the failing value on each error (a reference,
  // not a copy), so an issue can show a short enum value back (below).
  const instance = new Ajv2020({ strict: true, allErrors, verbose: true });
  addFormats(instance);
  instance.addFormat("binary", true);
  return instance;
});

/**
 * Largest request (whole JSON-RPC body) whose failed arguments are validated
 * again with every error collected. Bigger ones report the first problem.
 */
export const DETAILED_ISSUE_BYTES = 8 * 1024;

// The validators of every schema compiled so far, by the schema's text. Ajv
// caches by object identity, and each registry build writes its schemas
// anew: without this map every further build compiled the same schemas again
// (about 0.5 s) and kept them for the life of the process (about 13 MB).
// The schemas come from code, never from a request, so the map stays small.
const compiled = new Map();

/**
 * Compiles one tool input schema (strict; module initialization only), once
 * per schema text: `validate` stops at the first failure; `detailed` collects
 * all of them and must only run on a request of at most DETAILED_ISSUE_BYTES.
 * Equal schemas share their validators: read `errors` right after the call
 * that set it, never after an await.
 */
export function compileInput(schema) {
  const text = JSON.stringify(schema);
  let validators = compiled.get(text);
  if (!validators) {
    validators = {
      validate: compilers[0].compile(schema),
      detailed: compilers[1].compile(schema),
    };
    compiled.set(text, validators);
  }
  return validators;
}

const MAX_ISSUES = 5;
const clip = (text, max = 200) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** Longest submitted string an issue shows back (DG-343). */
const SHOWN_STRING_CHARS = 64;
/** Most allowed values an enum issue lists (DG-343). */
const SHOWN_ALLOWED = 24;

/**
 * DG-343: the submitted value as an issue may show it, else undefined: a
 * number, boolean or null, or a string of at most SHOWN_STRING_CHARS
 * characters (JSON-quoted, so control characters stay escaped). Objects,
 * arrays and longer strings are never shown.
 */
function shownValue(value) {
  if (typeof value === "string")
    return value.length <= SHOWN_STRING_CHARS
      ? JSON.stringify(value)
      : undefined;
  if (
    (typeof value === "number" && Number.isFinite(value)) ||
    typeof value === "boolean" ||
    value === null
  )
    return JSON.stringify(value);
  return undefined;
}

/** The JSON type of a submitted value, as a schema's `type` names it. */
function jsonType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number")
    return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

const NUMBER_LIMITS = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
]);

/**
 * Bounded validation messages: the argument path and the rule that failed.
 * Unknown and missing argument names are echoed (they are the caller's own
 * keys, clipped). DG-343, so a client can correct the call: an enum or const
 * failure lists the allowed values (the schema's, never user data) and shows
 * the submitted value when it is safe to (shownValue); a type failure names
 * the type received; a number limit shows the number. Any other rule (a
 * pattern, a format, a length) never shows the submitted value.
 */
export function validationIssues(errors = []) {
  const issues = [];
  for (const error of errors) {
    if (issues.length >= MAX_ISSUES) break;
    const at = error.instancePath ? error.instancePath : "arguments";
    if (error.keyword === "additionalProperties")
      issues.push(
        clip(
          `${at}: unknown argument "${clip(String(error.params?.additionalProperty), 64)}"`,
        ),
      );
    else if (error.keyword === "required")
      issues.push(
        clip(
          `${at}: missing "${clip(String(error.params?.missingProperty), 64)}"`,
        ),
      );
    else if (error.keyword === "enum" || error.keyword === "const") {
      const allowed =
        error.keyword === "const"
          ? [error.params?.allowedValue]
          : (error.params?.allowedValues ?? []);
      const listed = allowed
        .slice(0, SHOWN_ALLOWED)
        .map((value) => clip(JSON.stringify(value) ?? "null", 64))
        .join(", ");
      const more = allowed.length > SHOWN_ALLOWED ? ", …" : "";
      const got = shownValue(error.data);
      issues.push(
        clip(
          `${at}: ${got === undefined ? "is not" : `${got} is not`} one of the allowed values: ${listed}${more}`,
          400,
        ),
      );
    } else if (error.keyword === "type")
      issues.push(
        clip(
          `${at}: ${error.message ?? "is invalid"}, got ${jsonType(error.data)}`,
        ),
      );
    else if (NUMBER_LIMITS.has(error.keyword) && shownValue(error.data))
      issues.push(
        clip(`${at}: ${error.message ?? "is invalid"}, got ${error.data}`),
      );
    else issues.push(clip(`${at}: ${error.message ?? "is invalid"}`));
  }
  return [...new Set(issues)];
}
