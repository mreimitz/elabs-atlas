// DG-392: the manifest field table of docs/organization-pack.md and the schema
// schema/organization-pack.v2.json agree on every key. Every field the table names exists in the
// schema, every schema field down to the table's depth is named in the table, and the Required
// column says "yes" exactly for the fields the schema requires along their whole path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PACK_CONTRACT } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const docs = readFileSync(`${root}docs/organization-pack.md`, "utf8");
const schema = JSON.parse(
  readFileSync(
    `${root}schema/organization-pack.v${PACK_CONTRACT.current}.json`,
    "utf8",
  ),
);

const resolve = (node) =>
  node?.$ref ? schema.$defs[node.$ref.split("/").at(-1)] : node;

/** The table's rows as `{ fields: [dotted path], required }`; `.dark` repeats the previous parent. */
export function fieldTable(text) {
  const section = text.slice(
    text.indexOf("## Manifest (`pack.json`)"),
    text.indexOf("## The loader"),
  );
  const rows = section
    .split("\n")
    .filter((line) => line.startsWith("| `"))
    .map((line) => line.split("|").map((cell) => cell.trim()));
  return rows.map(([, field, required]) => {
    const fields = [];
    for (const [, name] of field.matchAll(/`([^`]+)`/g)) {
      if (name.startsWith(".")) {
        const parent = fields.at(-1).split(".").slice(0, -1).join(".");
        fields.push(`${parent}${name}`);
      } else fields.push(name);
    }
    return { fields, required };
  });
}

/** The schema node at a dotted path (`<…>` matches any key), with whether the path is required. */
function lookup(path) {
  let node = schema;
  let required = true;
  for (const part of path.split(".")) {
    node = resolve(node);
    if (/^<[^>]+>$/.test(part)) {
      const any = node?.additionalProperties ?? node?.patternProperties;
      if (node?.properties) return { node, required: false, wildcard: true };
      if (!any || typeof any !== "object") return null;
      node = Object.values(node.patternProperties ?? {})[0] ?? any;
      required = false;
      continue;
    }
    if (!node?.properties || !Object.hasOwn(node.properties, part)) return null;
    required &&= (node.required ?? []).includes(part);
    node = node.properties[part];
  }
  return { node: resolve(node), required };
}

const rows = fieldTable(docs);
const named = rows.flatMap((row) => row.fields);

test("the field table names only fields of the schema, with the schema's Required value", () => {
  assert.ok(rows.length >= 30, `${rows.length} rows`);
  // Contract 2: `atlas` is a required key, and no `deploy` key exists in the schema or the table.
  assert.equal(
    rows.find((row) => row.fields.includes("atlas"))?.required,
    "yes",
    "atlas is a required row",
  );
  assert.ok(schema.required.includes("atlas"), "schema requires atlas");
  assert.ok(!("deploy" in schema.properties), "schema has no deploy property");
  assert.ok(
    !rows.some((row) => row.fields.some((f) => f.split(".")[0] === "deploy")),
    "no deploy row",
  );
  for (const { fields, required } of rows)
    for (const field of fields) {
      const found = lookup(field);
      assert.ok(found, `${field}: not in the schema`);
      assert.equal(
        required,
        found.required ? "yes" : "no",
        `${field}: Required column`,
      );
    }
});

test("every schema field is in the field table: each top-level key and each key of a section", () => {
  const covers = (path) =>
    named.some(
      (field) =>
        field === path ||
        field.startsWith(`${path}.`) ||
        // A `section.<key>` row covers every key of that section.
        (path.split(".").length === 2 &&
          field === `${path.split(".")[0]}.<key>`),
    );
  const missing = [];
  for (const [key, value] of Object.entries(schema.properties)) {
    if (key === "$schema") continue;
    if (!covers(key)) missing.push(key);
    for (const child of Object.keys(resolve(value).properties ?? {}))
      if (!covers(`${key}.${child}`)) missing.push(`${key}.${child}`);
  }
  assert.deepEqual(missing, []);
  assert.deepEqual(
    named.filter((field) => field.startsWith("deploy")),
    [],
    "deploy settings are no part of the pack",
  );
});

test("the table and the schema agree on the required top-level keys and the contract", () => {
  const requiredTop = [
    ...new Set(
      rows
        .filter((row) => row.required === "yes")
        .flatMap((row) => row.fields.map((field) => field.split(".")[0])),
    ),
  ];
  assert.deepEqual(requiredTop.sort(), [...schema.required].sort());
  assert.equal(schema.properties.contract.const, PACK_CONTRACT.current);
  assert.match(docs, /^Schema: `schema\/organization-pack\.v2\.json`/m);
});
