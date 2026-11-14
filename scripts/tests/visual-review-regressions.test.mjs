import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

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
const { resolveVisual } = await load("visual/resolve-visual.ts");
const { layoutVisualLens, lensLaneGridDocument } = await load(
  "visual/lens-lane-grid.ts",
);
const { visualGeometryIssues } = await load("visual/check-visual-geometry.ts");
const document = (nodes, visual) =>
  checkArchYaml(
    `diagram: "1"
title: Order platform
zones:
  - { id: public, title: Public gateway, kind: on-prem }
  - { id: warehouse, title: Distribution center, kind: on-prem }
nodes: ${JSON.stringify(nodes)}
flows:
  - customer -> gateway: {kind: access}
  - gateway -> warehouse: {kind: network}
  - gateway -> warehouseNode: {kind: network}
${visual ? `visual: ${JSON.stringify(visual)}` : ""}
`,
    [],
  ).ast;
const nodes = [
  { id: "gateway", title: "API Gateway", parent: "public" },
  { id: "warehouseNode", title: "Warehouse system", parent: "warehouse" },
  { id: "customer", title: "Customer", type: "actor" },
];

test("derived source lanes precede services regardless of YAML node order", () => {
  for (const ordered of [nodes, [...nodes].reverse()]) {
    const ast = document(ordered);
    assert.ok(ast);
    const before = JSON.stringify(ast);
    const { lens, issues } = resolveVisual(ast);
    assert.deepEqual(issues, []);
    assert.equal(lens.lanes[0].role, "sources");
    const layout = layoutVisualLens(lens);
    const customer = layout.boxes.find(({ box }) =>
      box.members.some((m) => m.id === "customer"),
    );
    const gateway = layout.boxes.find(({ box }) =>
      box.members.some((m) => m.id === "gateway"),
    );
    assert.ok(customer.rect.x < gateway.rect.x);
    assert.equal(JSON.stringify(ast), before);
    assert.deepEqual(visualGeometryIssues(lens), []);
  }
});

test("access-only folding retains deployment identity, owner, and boundary connections", () => {
  const { lens } = resolveVisual(document(nodes));
  const aside = lens.boxes.filter((box) => box.aside);
  assert.equal(aside.length, 2);
  assert.deepEqual(
    aside.map((box) => box.members.map((m) => m.id)),
    [["gateway"], ["warehouseNode"]],
  );
  assert.ok(aside[0].title.includes("Public gateway"));
  assert.ok(aside[1].title.includes("Distribution center"));
  assert.ok(aside.every((box) => box.owner === "customer"));
  const boundary = lens.boxes.find((box) => box.boundaryOf === "warehouse");
  assert.ok(boundary);
  assert.ok(lens.flows.some((flow) => flow.to === boundary.id));
});

test("explicit visual lane order survives derivation", () => {
  const { lens } = resolveVisual(
    document(nodes, {
      lanes: [
        {
          id: "services",
          title: "Services first by author",
          role: "customer-managed",
          of: ["public", "warehouse"],
        },
        { id: "people", title: "People", role: "sources" },
      ],
    }),
  );
  assert.deepEqual(
    lens.lanes.slice(0, 2).map((l) => l.id),
    ["services", "people"],
  );
});

test("uncontained participants use neutral boundary context without an ownership warning", () => {
  const { lens } = resolveVisual(document(nodes));
  const tiles = lensLaneGridDocument(lens)
    .root.children.flatMap((region) => region.children ?? [])
    .flatMap((region) => region.children ?? []);
  const customer = tiles.find((tile) => tile.id === "box:customer");
  assert.equal(customer.caption, "Outside boundary");
});

test("request flow crosses separately named deployments in order, with stable cycle handling", () => {
  const ast = checkArchYaml(
    JSON.stringify({
      diagram: "1",
      zones: [
        { id: "edge", title: "Public edge", kind: "trust-boundary" },
        { id: "cloud", title: "Commerce cloud", kind: "cloud-account" },
        { id: "warehouse", title: "Distribution center", kind: "on-prem" },
      ],
      nodes: [
        { id: "api", parent: "cloud" },
        { id: "wms", parent: "warehouse" },
        { id: "gateway", parent: "edge" },
        { id: "customer", type: "actor" },
      ],
      flows: [
        { from: "customer", to: "gateway", kind: "request" },
        { from: "gateway", to: "api", kind: "request" },
        { from: "api", to: "wms", kind: "request" },
      ],
    }),
    [],
  ).ast;
  assert.ok(ast);
  const { lens } = resolveVisual(ast);
  assert.deepEqual(
    lens.lanes.map((l) => l.title),
    ["Sources", "Public edge", "Commerce cloud", "Distribution center"],
  );
  assert.deepEqual(visualGeometryIssues(lens), []);
  const cycleAst = {
    ...ast,
    flows: [...ast.flows, { ...ast.flows[1], from: "api", to: "gateway" }],
  };
  const cycle = resolveVisual(cycleAst).lens;
  assert.equal(cycle.lanes[0].role, "sources");
  assert.equal(cycle.lanes.at(-1).title, "Distribution center");
  assert.deepEqual(cycle, resolveVisual(cycleAst).lens);
});
