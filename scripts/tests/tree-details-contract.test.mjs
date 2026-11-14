import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import Ajv2020 from "ajv/dist/2020.js";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}src/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { checkArchYaml } = await load("spec/dialect/index.ts");
const { compileTree } = await load("spec/compile/compile-tree.ts");
const { schemasAt } = await load("editor/yaml-schema.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const schema = new Ajv2020({ strict: true, allErrors: true }).compile(
  JSON.parse(
    await readFile(`${root}schema/arch-diagram.v2.schema.json`, "utf8"),
  ),
);
const text = (details) =>
  JSON.stringify({
    diagram: "2",
    kind: "tree",
    nodes: [
      {
        id: "root",
        title: "Platform",
        description: "A shared platform.",
        details,
        children: [
          {
            id: "leaf",
            title: "Data",
            details: [{ label: "Owner", value: "Engineering" }],
          },
        ],
      },
    ],
  });
const checked = (source) => checkArchYaml(source, []);

test("tree descriptions and ordered details survive normalization and compilation unchanged", () => {
  const details = [
    { label: "Owner", value: "Data engineering" },
    { label: "Region", value: "CH & EU" },
  ];
  const source = text(details);
  const result = checked(source);
  assert.deepEqual(result.issues, []);
  assert.equal(schema(parse(source)), true);
  assert.deepEqual(result.ast.tree.nodes[0].details, details);
  const nodes = compileTree(result.ast).spec.nodes;
  assert.equal(nodes[0].data.description, "A shared platform.");
  assert.deepEqual(nodes[0].data.details, details);
  assert.deepEqual(nodes[1].data.details, [
    { label: "Owner", value: "Engineering" },
  ]);
  const compact = checked('diagram: "2"\nkind: tree\nnodes: [Plain]\n');
  assert.equal(
    Object.hasOwn(compileTree(compact.ast).spec.nodes[0].data, "details"),
    false,
  );
});

test("details validation rejects malformed rows and bounds count in runtime and schema", () => {
  for (const details of [
    "not a list",
    ["row"],
    [null],
    [{ label: "Owner" }],
    [{ label: 1, value: "Engineering" }],
    [{ label: "Owner", value: false }],
    [{ label: "", value: "Engineering" }],
    Array.from({ length: 9 }, () => ({ label: "Owner", value: "Engineering" })),
  ]) {
    const source = text(details);
    const result = checked(source);
    assert.ok(
      result.issues.some((issue) => issue.path.startsWith("nodes[0].details")),
      JSON.stringify(details),
    );
    assert.equal(schema(parse(source)), false, JSON.stringify(details));
    assert.doesNotThrow(() => compileTree(result.ast));
  }
  const invalid = checked(
    'diagram: "2"\nkind: tree\nnodes:\n  - title: Platform\n    details:\n      - label: Owner\n        value: 123\n',
  );
  assert.ok(invalid.issues.some((issue) => issue.range?.start.line === 7));
  assert.equal(
    schema(
      parse(
        text(Array.from({ length: 8 }, () => ({ label: "L", value: "V" }))),
      ),
    ),
    true,
  );
});

test("nested editor schemas expose details and only its label/value keys", () => {
  const source = text([]);
  for (const path of [
    ["nodes", 0],
    ["nodes", 0, "children", 0],
  ]) {
    assert.ok(
      schemasAt(path, source).some((schema) => schema.properties?.details),
    );
    const keys = schemasAt([...path, "details", 0], source).flatMap((schema) =>
      Object.keys(schema.properties ?? {}),
    );
    assert.deepEqual([...new Set(keys)].sort(), ["label", "value"]);
  }
});

test("publishing preserves details and strips unknown nested fields without fabricating content", () => {
  const source = text([
    {
      label: "Owner",
      value: "Data engineering",
      privateNote: "do not publish",
    },
  ]);
  const published = sanitizePublishedText(source, new Map());
  const node = parse(published).nodes[0];
  assert.deepEqual(node.details, [
    { label: "Owner", value: "Data engineering" },
  ]);
  assert.doesNotMatch(published, /privateNote|do not publish/);
  assert.equal(sanitizePublishedText(published, new Map()), published);
  assert.deepEqual(
    compileTree(checked(published).ast).spec.nodes[0].data.details,
    node.details,
  );
});

test("child connection labels and symbols compile to edges and survive publishing", () => {
  const source = JSON.stringify({
    diagram: "2",
    kind: "tree",
    nodes: [
      {
        id: "parent",
        children: [
          { id: "text", title: "Reporting", linkLabel: "Supports" },
          { id: "symbol", title: "Optional", linkLabel: "◇" },
          { id: "plain", title: "No label" },
        ],
      },
    ],
  });
  const result = checked(source);
  assert.deepEqual(result.issues, []);
  assert.equal(schema(parse(source)), true);
  const compiled = compileTree(result.ast);
  assert.deepEqual(
    compiled.spec.edges.map((edge) => edge.data.label),
    ["Supports", "◇", undefined],
  );
  assert.equal(
    compiled.spec.nodes.find((node) => node.id === "symbol").data.linkLabel,
    "◇",
  );
  assert.equal(Object.hasOwn(compiled.spec.edges[2].data, "label"), false);
  const published = sanitizePublishedText(source, new Map());
  assert.deepEqual(
    compileTree(checked(published).ast).spec.edges,
    compiled.spec.edges,
  );
  assert.equal(sanitizePublishedText(published, new Map()), published);
  assert.ok(
    schemasAt(["nodes", 0, "children", 0], source).some(
      (value) => value.properties?.linkLabel,
    ),
  );
});

test("incoming labels reject root, blank, and non-text values with source locations", () => {
  const root = checked(
    'diagram: "2"\nkind: tree\nnodes:\n  - id: parent\n    linkLabel: Supports\n    children: [Child]\n',
  );
  assert.ok(
    root.issues.some(
      (issue) =>
        issue.code === "bad-node" &&
        issue.path === "nodes[0].linkLabel" &&
        issue.range?.start.line === 5 &&
        issue.message.includes("root"),
    ),
  );
  assert.equal(root.ast.tree.nodes[0].linkLabel, undefined);
  for (const linkLabel of ["", "   ", 42, true, { expression: "a+b" }]) {
    const source = JSON.stringify({
      diagram: "2",
      kind: "tree",
      nodes: [{ title: "Parent", children: [{ title: "Child", linkLabel }] }],
    });
    const result = checked(source);
    assert.ok(
      result.issues.some((issue) => issue.path.endsWith("linkLabel")),
      JSON.stringify(linkLabel),
    );
    assert.equal(schema(parse(source)), false, JSON.stringify(linkLabel));
    assert.equal(compileTree(result.ast).spec.edges[0].data.label, undefined);
  }
});
