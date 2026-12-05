// The pack test kit's validation (test-kit/validation.mjs, DG-529): the schemas are the core's
// own, the validators compile them on the kit's Ajv with the core tests' settings, and
// `validate` returns each core validator's result unchanged. A pack's own spelled schema is
// exercised with a temporary pack in a builder-shaped tree
// (scripts/tests/pack-test-kit-node.test.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import * as kit from "../../test-kit/index.mjs";
import { managedValidator } from "./helpers/managed-ui-fixtures.mjs";
import {
  TEMPLATE_SCHEMA,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import { validateTheme } from "../../server/managed/theme.mjs";
import { validateDocumentDesign } from "../../server/managed/document-design.mjs";
import { validateStory } from "../../server/managed/story-validation.mjs";
import { validateWaitingScreen } from "../../server/managed/story-waiting.mjs";
import { validateImageUpload } from "../../server/managed/asset-validation.mjs";
import { checkDesignPublication } from "../../server/managed/design-versions.mjs";
import managedContract from "../../server/managed/managed-contract.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const json = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));

const refusal = (pattern) => (error) =>
  error instanceof kit.PackTestKitError && pattern.test(error.message);

test("schema: the core's schemas, a fresh copy each call", async () => {
  assert.deepEqual(
    await kit.schema("arch-diagram.v1"),
    json("schema/arch-diagram.v1.schema.json"),
  );
  assert.deepEqual(
    await kit.schema("arch-diagram.v2", { id: "neutral" }),
    json("schema/arch-diagram.v2.schema.json"),
  );
  assert.deepEqual(
    await kit.schema("story-template.v1"),
    json("schema/story-template.v1.json"),
  );
  assert.deepEqual(await kit.schema("story-template.v1"), TEMPLATE_SCHEMA);
  const stage = await kit.schema("stage-contract");
  assert.deepEqual(stage, {
    $schema: TEMPLATE_SCHEMA.$schema,
    ...TEMPLATE_SCHEMA.properties.stage,
    $defs: TEMPLATE_SCHEMA.$defs,
  });
  assert.deepEqual(await kit.schema("managed-api"), managedContract);
  const copy = await kit.schema("story-template.v1");
  copy.title = "changed";
  assert.notEqual((await kit.schema("story-template.v1")).title, "changed");
  await assert.rejects(
    kit.schema("nope"),
    refusal(/schema "nope" is not published \(published: arch-diagram\.v1/),
  );
  await assert.rejects(
    kit.schema("managed-api", { id: "other" }),
    refusal(
      /reads the pack this process loaded \("neutral"\).*ATLAS_PACK=other/,
    ),
  );
});

test("validator: the schema compiled strict with every error, as the core tests compile it", async () => {
  const direct = (schema, strict = true) =>
    new Ajv2020({ strict, allErrors: true }).compile(schema);
  const cases = [
    ["arch-diagram.v2", {}, json("schema/arch-diagram.v2.schema.json"), {}],
    ["story-template.v1", {}, TEMPLATE_SCHEMA, { name: 1 }],
    [
      "arch-diagram.v1",
      { strict: false },
      json("schema/arch-diagram.v1.schema.json"),
      {},
    ],
  ];
  for (const [name, options, schema, value] of cases) {
    const check = await kit.validator(name, options);
    const expected = direct(schema, options.strict ?? true);
    const result = check(value);
    assert.equal(result.valid, expected(value), name);
    assert.deepEqual(result.errors, expected.errors ?? [], name);
    assert.ok(result.errors.length > 0, `${name}: the errors reported`);
  }
  // allErrors: an empty v2 diagram misses several required keys, and all are reported.
  const v2 = (await kit.validator("arch-diagram.v2"))({});
  assert.ok(v2.errors.length > 1, "arch-diagram.v2: every error reported");
  const stage = await kit.validator("stage-contract");
  assert.deepEqual(stage({ transition: "fade" }), { valid: true, errors: [] });
  const wrong = stage({ surround: 1, bogus: true });
  assert.equal(wrong.valid, false);
  assert.ok(wrong.errors.some((e) => e.keyword === "additionalProperties"));
});

/** Ajv's errors without `schemaPath`, whose base names the URI the schema was compiled under. */
const located = (errors) =>
  (errors ?? []).map(({ schemaPath: _schemaPath, ...error }) => error);

/** The hosted API contract's definitions as the core tests compile them, every error reported. */
function contractDefinitions(allErrors) {
  const ajv = new Ajv2020({ strict: true, allErrors });
  addFormats(ajv);
  ajv.addFormat("binary", true);
  const $defs = JSON.parse(
    JSON.stringify(managedContract.components.schemas).replaceAll(
      "#/components/schemas/",
      "#/$defs/",
    ),
  );
  return (name) => ajv.compile({ $defs, $ref: `#/$defs/${name}` });
}

const SAMPLES = [{}, { id: "x" }, [], null, "x", 1];

test("validator: managed-api validates one definition, every error as a direct compile reports it", async () => {
  await assert.rejects(
    kit.validator("managed-api"),
    refusal(/validator\("managed-api"\) needs \{ definition \}/),
  );
  await assert.rejects(
    kit.validator("managed-api", { definition: "NoSuchSchema" }),
    refusal(/schema "managed-api" has no definition "NoSuchSchema"/),
  );
  const direct = contractDefinitions(true);
  for (const name of Object.keys(managedContract.components.schemas)) {
    const check = await kit.validator("managed-api", { definition: name });
    const expected = direct(name);
    for (const value of SAMPLES) {
      const result = check(value);
      assert.equal(result.valid, expected(value), name);
      assert.deepEqual(
        located(result.errors),
        located(expected.errors),
        `${name}: every error, as the direct compile`,
      );
    }
  }
  const check = await kit.validator("arch-diagram.v2", {
    definition: Object.keys(
      json("schema/arch-diagram.v2.schema.json").$defs,
    )[0],
  });
  assert.equal(typeof check({}).valid, "boolean");
});

/** Every `anyOf`/`oneOf` of `schema`: `[pointer, branches]`. */
function alternatives(schema, pointer = "", out = []) {
  if (schema === null || typeof schema !== "object") return out;
  for (const [key, value] of Object.entries(schema)) {
    const at = `${pointer}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
    if ((key === "anyOf" || key === "oneOf") && Array.isArray(value))
      out.push([at, value]);
    alternatives(value, at, out);
  }
  return out;
}

test("validator: { pointer } validates the subschema there, its references resolved against the whole schema", async () => {
  // The first edition's idiom: the schema added under a key, a branch fetched by pointer.
  const template = new Ajv2020({ strict: true, allErrors: true });
  template.addSchema(TEMPLATE_SCHEMA, "template");
  const branches = alternatives(TEMPLATE_SCHEMA);
  assert.ok(branches.length > 0, "the template schema has alternatives");
  let distinct = 0;
  for (const [at, list] of branches)
    for (let index = 0; index < list.length; index++) {
      const pointer = `${at}/${index}`;
      const check = await kit.validator("story-template.v1", { pointer });
      const expected = template.getSchema(`template#${pointer}`);
      for (const value of SAMPLES) {
        const result = check(value);
        assert.equal(result.valid, expected(value), `${pointer} ${value}`);
        assert.deepEqual(
          located(result.errors),
          located(expected.errors),
          pointer,
        );
        // The whole schema answers differently: the pointer is honoured.
        if (result.valid !== template.getSchema("template")(value)) distinct++;
      }
    }
  assert.ok(distinct > 0, "a branch accepts what the whole schema refuses");
  // A diagram schema's top-level branch by pointer.
  const v2 = json("schema/arch-diagram.v2.schema.json");
  const [[top, list]] = alternatives(v2);
  const direct = new Ajv2020({ strict: true, allErrors: true });
  direct.addSchema(v2, "v2");
  const branch = await kit.validator("arch-diagram.v2", {
    pointer: `${top}/${list.length - 1}`,
  });
  for (const value of SAMPLES)
    assert.equal(
      branch(value).valid,
      direct.getSchema(`v2#${top}/${list.length - 1}`)(value),
    );
  // `definition` is the pointer to `$defs/<definition>`; managed-api's pointer names the
  // contract's place below /components/schemas/.
  const [first] = Object.keys(v2.$defs);
  const byName = await kit.validator("arch-diagram.v2", { definition: first });
  const byPointer = await kit.validator("arch-diagram.v2", {
    pointer: `/$defs/${first}`,
  });
  const [name] = Object.keys(managedContract.components.schemas);
  const managedName = await kit.validator("managed-api", { definition: name });
  const managedPointer = await kit.validator("managed-api", {
    pointer: `/components/schemas/${name}`,
  });
  for (const value of SAMPLES) {
    assert.deepEqual(byPointer(value), byName(value));
    assert.deepEqual(managedPointer(value), managedName(value));
  }
  // A pointer that is no JSON Pointer, leads nowhere or to no schema, or comes with a definition.
  for (const [options, pattern] of [
    [{ pointer: "properties" }, /pointer "properties" is not a JSON Pointer/],
    [{ pointer: 3 }, /pointer 3 is not a JSON Pointer/],
    [{ pointer: "/nope/0" }, /has no schema at pointer "\/nope\/0"/],
    [{ pointer: "/title" }, /has no schema at pointer "\/title"/],
    [
      { pointer: `/$defs/${first}`, definition: first },
      /takes \{ definition \} or \{ pointer \}, not both/,
    ],
  ])
    await assert.rejects(
      kit.validator("story-template.v1", options),
      refusal(pattern),
      JSON.stringify(options),
    );
  await assert.rejects(
    kit.validator("managed-api", { pointer: "/paths" }),
    refusal(/pointer "\/paths" is not below \/components\/schemas\//),
  );
});

test("managedValidator: the hosted UI fixtures compile the contract through the kit, unchanged", async () => {
  // The same answers and errors as before (strict, formats, Ajv's first error only) ...
  const direct = contractDefinitions(false);
  for (const name of Object.keys(managedContract.components.schemas)) {
    const check = managedValidator(name);
    assert.equal(managedValidator(name), check, `${name}: compiled once`);
    const expected = direct(name);
    for (const value of SAMPLES) {
      assert.equal(check(value), expected(value), name);
      assert.deepEqual(located(check.errors), located(expected.errors), name);
    }
  }
  // ... from the kit's own compilation, so the fixtures and the kit cannot drift apart.
  const source = readFileSync(
    join(root, "scripts/tests/helpers/managed-ui-fixtures.mjs"),
    "utf8",
  );
  assert.match(
    source,
    /import \{ managedApiCompiler \} from "\.\.\/\.\.\/\.\.\/test-kit\/validation\/compile\.mjs";/,
  );
  assert.doesNotMatch(source, /from "ajv/, "no Ajv of its own");
  // In behaviour too: an error the fixtures' validator reports is one the kit's validator reports
  // for the same value, schema path included once the kit's schema URI reads as the fixtures'.
  // Only the kit's compiler gives those paths: it holds the contract under that URI and compiles
  // a `$ref` to `<URI>#/$defs/<name>`, so a path outside an inlined part names the URI (a compile
  // of its own names none, and the paths would differ).
  const kitUri = "urn:atlas:pack-test-kit:schema#";
  const fixturesUri = "urn:atlas:managed-ui-test#";
  const asFixtures = (error) =>
    JSON.stringify({
      ...error,
      schemaPath: error.schemaPath.startsWith(kitUri)
        ? fixturesUri + error.schemaPath.slice(kitUri.length)
        : error.schemaPath,
    });
  let compared = 0;
  let underUri = 0;
  for (const name of Object.keys(managedContract.components.schemas)) {
    const kitCheck = await kit.validator("managed-api", { definition: name });
    const check = managedValidator(name);
    for (const value of SAMPLES) {
      if (check(value)) continue;
      const [first] = check.errors;
      assert.ok(
        first.schemaPath.startsWith(`${fixturesUri}/$defs/`) ||
          first.schemaPath.startsWith("#/"),
        `${name}: ${first.schemaPath}`,
      );
      if (first.schemaPath.startsWith(fixturesUri)) underUri++;
      assert.ok(
        kitCheck(value).errors.map(asFixtures).includes(asFixtures(first)),
        `${name}: ${JSON.stringify(first)} is one of the kit's errors`,
      );
      compared++;
    }
  }
  assert.ok(
    compared > 0 && underUri > 0,
    `${compared} errors, ${underUri} under the URI`,
  );
});

test("validate: each core validator's own result, unchanged", async () => {
  const story = "# not a story\n";
  const image = {
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    declaredType: "image/png",
  };
  const cases = [
    ["theme", { name: 1 }, validateTheme({ name: 1 })],
    ["document-design", {}, validateDocumentDesign({})],
    ["story", story, validateStory(story)],
    ["waiting-screen", { source: 1 }, validateWaitingScreen({ source: 1 })],
    ["image-upload", image, validateImageUpload(image)],
    [
      "design-publication",
      { kind: "theme", previous: null, next: {} },
      checkDesignPublication("theme", null, {}),
    ],
    ["template-manifest", { name: 1 }, validateTemplate({ name: 1 })],
  ];
  for (const [kind, value, expected] of cases)
    assert.deepEqual(await kit.validate(kind, value), expected, kind);
  const lookup = () => null;
  assert.deepEqual(
    await kit.validate("theme", { extends: "x" }, { lookup }),
    validateTheme({ extends: "x" }, { lookup }),
  );
  await assert.rejects(
    kit.validate("nope", {}),
    refusal(
      /validation "nope" is not published \(published: theme, document-design/,
    ),
  );
  await assert.rejects(
    kit.validate("theme", {}, { id: "other" }),
    refusal(/validate\("theme"\) reads the pack this process loaded/),
  );
});
