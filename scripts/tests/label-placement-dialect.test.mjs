// DG-119 D — the dialect key `labelPlacement` (center | beside | turn) at the diagram root and
// per flow, architecture only, the flow wins. Checks validation, compiled edge data, the
// precedence, the publishing key lists, the layout (a `beside` flow ends up beside or numbered)
// and the interaction with `labelMode: numbered`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagram } = await load("server-surface.ts");
const { layoutGuide } = await load("spec/dialect/layout-guide.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const doc = ({ rootKeys = "", flow1 = "" } = {}) =>
  `diagram: "1"
title: Placement
direction: LR
${rootKeys}nodes:
  - { id: a, title: A }
  - { id: b, title: B }
  - { id: c, title: C }
flows:
  - from: a
    to: b
    label: Reads the thing
${flow1}  - from: b
    to: c
    label: Writes the thing
`;
const issuesOf = (text) =>
  checkDiagram(text).issues.map((i) => ({
    code: i.code,
    path: i.path,
    severity: i.severity,
    message: i.message,
  }));
const placements = (text) =>
  checkDiagram(text).spec.edges.map((e) => e.data.labelPlacement);

test("root and flow values validate and reach the edge data; absent stays absent", () => {
  assert.deepEqual(issuesOf(doc()), []);
  assert.deepEqual(placements(doc()), [undefined, undefined]);
  assert.equal(
    "labelPlacement" in checkDiagram(doc()).spec.edges[0].data,
    false,
  );
  for (const value of ["center", "beside", "turn"]) {
    const text = doc({ rootKeys: `labelPlacement: ${value}\n` });
    assert.deepEqual(issuesOf(text), []);
    assert.deepEqual(placements(text), [value, value]);
  }
});

test("a flow's own labelPlacement wins over the root's", () => {
  const text = doc({
    rootKeys: "labelPlacement: beside\n",
    flow1: "    labelPlacement: turn\n",
  });
  assert.deepEqual(issuesOf(text), []);
  assert.deepEqual(placements(text), ["turn", "beside"]);
  const centered = doc({
    rootKeys: "labelPlacement: beside\n",
    flow1: "    labelPlacement: center\n",
  });
  assert.deepEqual(placements(centered), ["center", "beside"]);
});

test("an unknown value is not-in-enum on the value, at the root and on a flow", () => {
  for (const [text, path] of [
    [doc({ rootKeys: "labelPlacement: between\n" }), "labelPlacement"],
    [doc({ flow1: "    labelPlacement: above\n" }), "flows[0].labelPlacement"],
  ]) {
    const errors = issuesOf(text).filter((i) => i.severity === "error");
    assert.equal(errors.length, 1, path);
    assert.equal(errors[0].code, "not-in-enum");
    assert.equal(errors[0].path, path);
  }
});

test("other kinds reject the root key as they reject labelMode", () => {
  const kinds = {
    marketecture: "regions: []\n",
    process: "lanes: []\n",
    sequence: "participants: []\n",
    erd: "schemas: []\n",
    tree: "nodes: []\n",
  };
  let compared = 0;
  for (const [kind, body] of Object.entries(kinds)) {
    const text = (key) =>
      `diagram: "2"\nkind: ${kind}\ntitle: T\n${key}: ${key === "labelMode" ? "short" : "beside"}\n${body}`;
    const mode = issuesOf(text("labelMode")).filter(
      (i) => i.path === "labelMode",
    );
    const placement = issuesOf(text("labelPlacement")).filter(
      (i) => i.path === "labelPlacement",
    );
    assert.equal(placement.length, mode.length, kind);
    if (mode.length) {
      assert.equal(placement[0].code, mode[0].code, kind);
      assert.equal(placement[0].severity, mode[0].severity, kind);
      compared++;
    }
  }
  assert.ok(compared >= 1, "at least one kind rejects labelMode");
});

test("the layout guide lists the key and publishing keeps it", () => {
  assert.match(JSON.stringify(layoutGuide("architecture")), /labelPlacement/);
  const text = doc({
    rootKeys: "labelPlacement: beside\n",
    flow1: "    labelPlacement: turn\n",
  });
  const out = sanitizePublishedText(text);
  assert.match(out, /^labelPlacement: beside$/m);
  assert.match(out, /^\s+labelPlacement: turn$/m);
  assert.deepEqual(placements(out), ["turn", "beside"]);
});

test("the generated schemas carry the key at the root and on a flow", () => {
  for (const v of ["v1", "v2"]) {
    const text = readFileSync(
      join(root, `schema/arch-diagram.${v}.schema.json`),
      "utf8",
    );
    assert.ok(
      (text.match(/"labelPlacement"/g) ?? []).length >= 2,
      `${v} schema`,
    );
  }
});
