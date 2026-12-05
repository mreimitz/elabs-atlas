// How the pack test kit compiles a schema (kit-internal; a check reaches it through
// test-kit/validation.mjs `validator`, the core's hosted UI tests through
// scripts/tests/helpers/managed-ui-fixtures.mjs `managedValidator`), so both compile the hosted
// API contract the same way: Ajv for draft 2020-12, the contract's `components.schemas` as
// `$defs`, its formats checked (`binary` accepted as any string).
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const CONTRACT_REFERENCE = "#/components/schemas/";

/** The contract's `components.schemas`, every `#/components/schemas/` reference as `#/$defs/`. */
export const managedApiDefinitions = (contract) =>
  JSON.parse(
    JSON.stringify(contract.components?.schemas ?? {}).replaceAll(
      CONTRACT_REFERENCE,
      "#/$defs/",
    ),
  );

/** A fresh Ajv: every error reported unless `allErrors` is false; the contract's formats with `formats`. */
export function schemaAjv({
  strict = true,
  allErrors = true,
  formats = false,
}) {
  const ajv = new Ajv2020({ strict, allErrors });
  if (formats) {
    addFormats(ajv);
    ajv.addFormat("binary", true);
  }
  return ajv;
}

/** The URI fragment of JSON Pointer `pointer`: its tokens, percent-encoded where a URI needs it. */
const fragment = (pointer) =>
  pointer
    .split("/")
    .map((token) =>
      token.replace(/[^A-Za-z0-9\-._~!$&'()*+,;=:@]/gu, (c) =>
        encodeURIComponent(c),
      ),
    )
    .join("/");

/**
 * The subschemas of `schema`, held by one Ajv (`options` as `schemaAjv`) under its own `$id`,
 * else under URI `id`: `at(pointer)` compiles the subschema at JSON Pointer `pointer`
 * (`/$defs/name`, `/properties/stage/anyOf/1`) as a `$ref` to `<that URI>#pointer`, so its
 * references resolve against the whole schema. It returns Ajv's validation function, with its
 * `errors`.
 */
export function schemaCompiler(schema, { id, ...options }) {
  const ajv = schemaAjv(options);
  const uri = typeof schema.$id === "string" ? schema.$id : id;
  ajv.addSchema(uri === schema.$id ? schema : { ...schema, $id: uri });
  return {
    at: (pointer) => ajv.compile({ $ref: `${uri}#${fragment(pointer)}` }),
  };
}

/** `schemaCompiler` over the hosted API contract's definitions (`/$defs/<name>`), formats checked. */
export const managedApiCompiler = (
  contract,
  { id, strict = true, allErrors = true },
) =>
  schemaCompiler(
    { $defs: managedApiDefinitions(contract) },
    { id, strict, allErrors, formats: true },
  );

/** The value at JSON Pointer `pointer` of `document`, or undefined when there is none. */
export function atPointer(document, pointer) {
  if (pointer === "") return document;
  let node = document;
  for (const raw of pointer.slice(1).split("/")) {
    const token = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    if (
      node === null ||
      typeof node !== "object" ||
      !Object.hasOwn(node, token)
    )
      return undefined;
    node = node[token];
  }
  return node;
}

/** `name` as one JSON Pointer token. */
export const pointerToken = (name) =>
  String(name).replaceAll("~", "~0").replaceAll("/", "~1");
