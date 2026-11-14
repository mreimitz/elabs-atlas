// DG-147 step 1 — the dialect rule for a `docs` value under `ws/`: a section link
// (ws/<id>#section:<heading> or ws/<id>#part:<path>/section:<heading>) is quiet; any other
// `ws/` value is one warning, never an error; https, empty and relative values are untouched.
// The same rule is checked through the hosted content engine.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
const work = await mkdtemp(join(tmpdir(), "atlas-docs-link-"));
after(async () => {
  await server.close();
  await rm(work, { recursive: true, force: true });
});
const api = await server.ssrLoadModule(`${root}src/server-surface.ts`);
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);
const adapter = createContentCompatibility({ loadEngine: () => engine });

const UUID = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
const CODE = "docs-section-link";
const quote = (v) => JSON.stringify(v);
/** A zone and a node, both carrying the same docs value (a zone's lives under `zones[0]`). */
const doc = (value) => `diagram: "1"
title: Docs
zones:
  - id: z
    title: Zone
    owner: customer
    docs: ${quote(value)}
    children:
      - id: a
        title: A
        docs: ${quote(value)}
nodes:
  - id: b
    title: B
    docs: ${quote(value)}
`;
const issuesOf = (text) => api.checkDiagram(text).issues;
const codes = (issues) =>
  issues.map((i) => `${i.severity}:${i.code}@${i.path}`);

const EXPECTED_PATHS = [
  "nodes[0].docs",
  "zones[0].children[0].docs",
  "zones[0].docs",
];
const VALID = [
  `ws/${UUID}#section:intro`,
  `ws/${UUID}#part:notes/a/section:intro`,
  `ws/${UUID}#part:outputs/a/section:a-b-2`,
];
const NOT_A_SECTION = [
  `ws/${UUID}`,
  `ws/${UUID}#part:notes/a`,
  `ws/${UUID}#step:x`,
  `ws/${UUID.toUpperCase()}#section:intro`,
  `ws/${UUID}#section:Bad Id`,
  `ws/${UUID}#section:intro trailing`,
  `ws/${UUID}#section:intro`.padEnd(1025, " "), // 1,025 characters
  "ws/components/x.yaml",
];

test("a section link is quiet on a zone and on a node", () => {
  for (const value of VALID)
    assert.deepEqual(codes(issuesOf(doc(value))), [], value);
});

test("any other ws/ docs value is exactly one warning per zone or node, at the docs value", () => {
  for (const value of NOT_A_SECTION) {
    const text = doc(value);
    const issues = issuesOf(text);
    assert.equal(issues.length, 3, value.slice(0, 80));
    for (const i of issues) {
      assert.equal(i.code, CODE, value.slice(0, 80));
      assert.equal(i.severity, "warning");
      assert.ok(i.path.endsWith("docs"), i.path);
      // The range is the docs value as written (quoted), not its key.
      assert.ok(i.range, i.path);
      assert.equal(
        text.slice(...i.range.offset),
        quote(value),
        value.slice(0, 80),
      );
      assert.match(i.message, /ws\/<document id>#section:<heading id>/);
    }
    assert.equal(api.checkDiagram(doc(value)).ok, true);
  }
});

test("the warning sits at each docs path", () => {
  const paths = issuesOf(doc("ws/components/x.yaml")).map((i) => i.path);
  assert.deepEqual([...paths].sort(), EXPECTED_PATHS);
  assert.equal(
    issuesOf(
      'diagram: "1"\ntitle: T\nnodes:\n  - id: b\n    title: B\n    docs: ws/x\n',
    )[0].path,
    "nodes[0].docs",
  );
});

test("https, http, empty and relative docs values give no new issue", () => {
  for (const value of [
    "https://cloud.example.com/docs",
    "http://example.com/x",
    "",
    "docs/readme.md",
    "../x",
    "wsx/not-a-workspace-path",
  ])
    assert.ok(
      !issuesOf(doc(value)).some((i) => i.code === CODE),
      JSON.stringify(value),
    );
  // The codes they gave before this rule: https and relative values are clean.
  for (const value of ["https://cloud.example.com/docs", "docs/readme.md"])
    assert.deepEqual(codes(issuesOf(doc(value))), [], value);
});

test("the hosted content engine gives the same warning and no error", async () => {
  for (const value of NOT_A_SECTION) {
    const result = await adapter.inspectContent({ yamlText: doc(value) });
    const found = result.issues.filter((i) => i.code === CODE);
    assert.equal(found.length, 3, value.slice(0, 80));
    assert.ok(found.every((i) => i.severity === "warning"));
    assert.ok(!result.issues.some((i) => i.severity === "error"), value);
    assert.equal(result.ok, true);
  }
  const quiet = await adapter.inspectContent({ yamlText: doc(VALID[0]) });
  assert.ok(!quiet.issues.some((i) => i.code === CODE));
});
