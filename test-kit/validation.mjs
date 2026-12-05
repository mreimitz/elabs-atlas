// The pack test kit's validation (docs/organization-pack.md, "The pack test kit",
// "Validation"): the schemas the core ships and its validators, on the kit's own JSON Schema
// validator (Ajv, draft 2020-12). `validate` calls the core's own validation and returns its
// result unchanged; none re-implements a rule.
//
// The arch-diagram and story schemas take any pack `id`. `managed-api` and `validate` read the
// pack the process loaded (ATLAS_PACK) once per process: they refuse any other `id`, naming the
// pack the check has to run with.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PackTestKitError, named } from "./errors.mjs";
import { loadPack } from "./core.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

const at = (path) => import(pathToFileURL(join(root, path)).href);

/** The pack `id` (or the active pack) when it is the active pack; any other is refused. */
async function activeOnly(call, id) {
  const active = (await loadPack()).id;
  if (id !== undefined && id !== active)
    throw new PackTestKitError(
      `${call} reads the pack this process loaded ("${active}") and cannot read pack "${id}"; run the check with ATLAS_PACK=${id}`,
    );
}

/** A diagram file schema as pack `id` ships it: its own spelled copy, else the base file. */
async function diagramSchema(file, { id }) {
  const pack = await loadPack({ id });
  const own = pack.manifest.dialect?.schemas?.[file];
  const path = own ? join(pack.directory, own) : join(root, "schema", file);
  if (!existsSync(path))
    throw new PackTestKitError(
      `schema() needs ${own ? `pack/${pack.id}/${own}` : `schema/${file}`}, which this tree does not carry`,
    );
  return JSON.parse(readFileSync(path, "utf8"));
}

const templateSchema = async () =>
  structuredClone(
    (await at("server/managed/story-template.mjs")).TEMPLATE_SCHEMA,
  );

/** The schema names `schema` gives, each to its (fresh) schema. */
const SCHEMAS = Object.freeze({
  "arch-diagram.v1": (options) =>
    diagramSchema("arch-diagram.v1.schema.json", options),
  "arch-diagram.v2": (options) =>
    diagramSchema("arch-diagram.v2.schema.json", options),
  // schema/story-template.v1.json is generated from this module's schema (one source).
  "story-template.v1": () => templateSchema(),
  // The story design's `stage` (audience surround and transition), with the definitions it
  // refers to.
  "stage-contract": async () => {
    const template = await templateSchema();
    return {
      $schema: template.$schema,
      ...template.properties.stage,
      $defs: template.$defs,
    };
  },
  // The hosted API contract with the active pack's values (server/managed/managed-contract.mjs).
  "managed-api": async ({ id }) => {
    await activeOnly(`schema("managed-api")`, id);
    return structuredClone(
      (await at("server/managed/managed-contract.mjs")).default,
    );
  },
});

/**
 * `schema(name, { id? })`: a schema the core ships, a fresh copy on every call:
 * `arch-diagram.v1`, `arch-diagram.v2` (both as pack `id` ships them), `story-template.v1`,
 * `stage-contract`, `managed-api`.
 */
export async function schema(name, { id } = {}) {
  return named(SCHEMAS, "schema", name)({ id });
}

/** The URI the kit's Ajv holds a schema under while it compiles a part of it. */
const SCHEMA_ID = "urn:atlas:pack-test-kit:schema";
const CONTRACT_SCHEMAS = "/components/schemas/";

/** Options `validator` reads: a pointer is "" or starts with "/", never with a definition. */
function validatorPart(name, { definition, pointer }) {
  if (definition !== undefined && pointer !== undefined)
    throw new PackTestKitError(
      `validator("${name}") takes { definition } or { pointer }, not both`,
    );
  if (
    pointer !== undefined &&
    (typeof pointer !== "string" ||
      (pointer !== "" && !pointer.startsWith("/")))
  )
    throw new PackTestKitError(
      `validator("${name}"): pointer ${JSON.stringify(pointer)} is not a JSON Pointer ("" or "/…", as "/properties/stage/anyOf/1")`,
    );
  if (definition !== undefined && typeof definition !== "string")
    throw new PackTestKitError(
      `validator("${name}"): definition must be a name of the schema's $defs`,
    );
}

/**
 * `validator(name, { id?, strict?, definition?, pointer? })`: a validator for schema `name`,
 * `(value) => ({ valid, errors })` (`errors` Ajv's, empty when valid), compiled with every error
 * reported and `strict` (default true). `pointer` (a JSON Pointer into the schema, as
 * `/properties/stage/anyOf/1`) validates against the subschema there, its references resolved
 * against the whole schema; `definition` is the pointer `/$defs/<definition>`. `managed-api`
 * needs one: a name of its `components.schemas`, or a pointer below `/components/schemas/`.
 */
export async function validator(
  name,
  { id, strict = true, definition, pointer } = {},
) {
  const value = await schema(name, { id });
  validatorPart(name, { definition, pointer });
  const compile = await import("./validation/compile.mjs");
  const managed = name === "managed-api";
  if (managed && definition === undefined && pointer === undefined)
    throw new PackTestKitError(
      `validator("managed-api") needs { definition }, a name of its components.schemas, or a { pointer } below ${CONTRACT_SCHEMAS}`,
    );
  let part;
  if (definition !== undefined) {
    const defs = managed ? value.components?.schemas : value.$defs;
    if (!Object.hasOwn(defs ?? {}, definition))
      throw new PackTestKitError(
        `schema "${name}" has no definition "${definition}"`,
      );
    part = `/$defs/${compile.pointerToken(definition)}`;
  } else if (pointer !== undefined) {
    if (managed && !pointer.startsWith(CONTRACT_SCHEMAS))
      throw new PackTestKitError(
        `validator("managed-api"): pointer "${pointer}" is not below ${CONTRACT_SCHEMAS}`,
      );
    const target = compile.atPointer(value, pointer);
    if (
      target === null ||
      (typeof target !== "object" && typeof target !== "boolean")
    )
      throw new PackTestKitError(
        `schema "${name}" has no schema at pointer "${pointer}"`,
      );
    part = managed
      ? `/$defs/${pointer.slice(CONTRACT_SCHEMAS.length)}`
      : pointer;
  }
  const check =
    part === undefined
      ? compile.schemaAjv({ strict }).compile(value)
      : (managed
          ? compile.managedApiCompiler(value, { id: SCHEMA_ID, strict })
          : compile.schemaCompiler(value, { id: SCHEMA_ID, strict })
        ).at(part);
  return (input) => {
    const valid = check(input);
    return { valid, errors: valid ? [] : [...(check.errors ?? [])] };
  };
}

/** The value kinds `validate` checks, each to the core's own validation. */
const VALIDATIONS = Object.freeze({
  theme: async (value, options) =>
    (await at("server/managed/theme.mjs")).validateTheme(value, options),
  "document-design": async (value) =>
    (await at("server/managed/document-design.mjs")).validateDocumentDesign(
      value,
    ),
  story: async (value, options) =>
    (await at("server/managed/story-validation.mjs")).validateStory(
      value,
      options,
    ),
  "waiting-screen": async (value) =>
    (await at("server/managed/story-waiting.mjs")).validateWaitingScreen(value),
  "image-upload": async (value) =>
    (await at("server/managed/asset-validation.mjs")).validateImageUpload(
      value,
    ),
  "design-publication": async ({ kind, previous, next } = {}) =>
    (await at("server/managed/design-versions.mjs")).checkDesignPublication(
      kind,
      previous,
      next,
    ),
  "template-manifest": async (value) =>
    (await at("server/managed/story-template.mjs")).validateTemplate(value),
});

/**
 * `validate(kind, value, { id?, ...options })`: the core's own validation of `value`, its result
 * unchanged. `theme` (`{ lookup? }`) and `story` (the story text; `{ contract?, resolver?,
 * purpose?, defaultTemplate? }`) take the remaining options; `design-publication` takes
 * `{ kind, previous, next }`. Active pack only.
 */
export async function validate(kind, value, { id, ...options } = {}) {
  const check = named(VALIDATIONS, "validation", kind);
  await activeOnly(`validate("${kind}")`, id);
  return check(value, options);
}
