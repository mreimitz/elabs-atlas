// DG-236 — `artifacts` and `replicas` on architecture nodes, and the cross-zone flow tone:
// validation, compiled data, the node frame geometry (chips, badge, growth, no overlap), the
// drawn markup, the legend, the size estimate, the flow stroke by zone, the generated schema,
// the spec guide, the viewer's key list and the Deployment starter.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const api = await load("server-surface.ts");
const { ArchNodeLayout } = await load("nodes/service-node.tsx");
const frames = await load("nodes/arch-deployment.ts");
const { archNodeClass } = await load("nodes/arch-node-variants.ts");
const { estimateNodeSize } = await load("layout/node-size-estimate.ts");
const { resolveLineStyle, flowStroke, FOCAL_STROKE, MUTED_STROKE } = await load(
  "edges/edge-style.ts",
);
const { buildLegendForKind } = await load("chrome/build-legend.ts");

const two = [
  { name: "order-api", version: "5.2.0" },
  { name: "otel-collector", version: "0.96.0" },
];
const doc = (node = "") => `diagram: "1"
title: Deploy
zones:
  - id: z
    title: Zone
    owner: customer
    children:
      - id: a
        title: A
${node}`;
const issuesOf = (text) => api.checkDiagram(text).issues;
const dataOf = (text, id) =>
  api.checkDiagram(text).spec.nodes.find((n) => n.id === id).data;

test("artifacts and replicas validate and compile only when written", () => {
  const text = doc(`        replicas: 3
        artifacts:
          - { name: order-api, version: 5.2.0 }
          - { name: otel-collector, version: "0.96.0" }
`);
  assert.deepEqual(issuesOf(text), []);
  const data = dataOf(text, "a");
  assert.equal(data.replicas, 3);
  assert.deepEqual(data.artifacts, [
    { name: "order-api", version: "5.2.0" },
    { name: "otel-collector", version: "0.96.0" },
  ]);
  const plain = dataOf(doc(), "a");
  assert.equal("artifacts" in plain, false);
  assert.equal("replicas" in plain, false);
});

test("a bad replicas or artifact is reported on its key", () => {
  for (const [node, key] of [
    ["        replicas: 0\n", "replicas"],
    ["        replicas: many\n", "replicas"],
    ["        artifacts:\n          - { name: api }\n", "artifacts"],
    ["        artifacts: api\n", "artifacts"],
  ]) {
    const errors = issuesOf(doc(node)).filter((i) => i.severity === "error");
    assert.ok(
      errors.some((i) => i.path.includes(key)),
      `${node} -> ${JSON.stringify(errors)}`,
    );
  }
});

test("a note draws neither key", () => {
  const text = `diagram: "1"
nodes:
  - { id: n, type: note, text: Hi, replicas: 2, artifacts: [{ name: a, version: "1" }] }
`;
  const data = dataOf(text, "n");
  assert.equal("artifacts" in data, false);
  assert.equal("replicas" in data, false);
});

test("a reference node keeps the keys it writes", () => {
  const text = `diagram: "1"
nodes:
  - { id: s, ref: catalog/acme/analytics/cloud, replicas: 2, artifacts: [{ name: a, version: "1" }] }
`;
  const data = dataOf(text, "s");
  assert.equal(data.replicas, 2);
  assert.equal(data.artifacts.length, 1);
});

for (const variant of ["icon", "card"]) {
  test(`${variant}: two artifacts and replicas 3 draw two chips and an x3 badge, the node grows, nothing overlaps`, () => {
    const base = { title: "Order API", subtitle: "Service" };
    const plain = frames.deploymentFrame(variant, base);
    const full = frames.deploymentFrame(variant, {
      ...base,
      artifacts: two,
      replicas: 3,
    });
    assert.equal(full.chips.length, 2);
    assert.ok(full.badge);
    assert.ok(full.height >= plain.height + 2 * frames.CHIP_HEIGHT + 8);
    assert.equal(
      full.chips[1].y - (full.chips[0].y + full.chips[0].height),
      8,
      "chips stack with an 8 px gap",
    );
    for (const chip of full.chips) {
      assert.ok(chip.x >= 0 && chip.x + chip.width <= full.width);
      assert.ok(chip.y + chip.height <= full.height);
      assert.equal(frames.rectsOverlap(chip, full.mark), false);
      assert.equal(frames.rectsOverlap(chip, full.title), false);
      assert.ok(chip.y >= full.title.y + full.title.height);
      assert.ok(chip.nameRoom > 0, "the name has room beside the version");
    }
    assert.equal(frames.rectsOverlap(full.badge, full.mark), false);
    assert.equal(frames.rectsOverlap(full.badge, full.title), false);
    for (const chip of full.chips)
      assert.equal(frames.rectsOverlap(full.badge, chip), false);
    // top-right corner: the badge's right edge is past the node's, its top above it.
    assert.ok(full.badge.x + full.badge.width > full.width - 1);
    assert.ok(full.badge.y < 0);
    assert.equal(frames.replicaLabel(3), "x3");
  });
}

test("the icon look widens with artifacts, the card keeps its width", () => {
  assert.equal(frames.deployedNodeWidth("icon", {}), 128);
  assert.equal(frames.deployedNodeWidth("icon", { artifacts: two }), 192);
  assert.equal(frames.deployedNodeWidth("card", { artifacts: two }), 240);
  const wide = archNodeClass(
    { variant: "icon", kind: "service" },
    { artifacts: two },
  );
  assert.match(wide, /\bw-48\b/);
  assert.doesNotMatch(wide, /\bw-32\b/);
  const plain = archNodeClass({ variant: "icon", kind: "service" }, {});
  assert.match(plain, /\bw-32\b/);
});

const html = (variant, data) =>
  renderToStaticMarkup(
    createElement(ArchNodeLayout, {
      kind: "service",
      variant,
      data: { title: "T", ...data },
      tone: "neutral",
      emphasis: "default",
    }),
  );

test("the node draws the chips (name, then version) and the badge in both looks", () => {
  for (const variant of ["icon", "card"]) {
    const out = html(variant, { artifacts: two, replicas: 3 });
    assert.equal(out.split('data-slot="arch-node-artifact"').length - 1, 2);
    assert.ok(out.indexOf("order-api") < out.indexOf("5.2.0"));
    assert.ok(out.includes(">x3<"));
    assert.ok(out.includes("3 replicas"));
    assert.ok(out.includes("-top-2"));
    assert.doesNotMatch(out, /#[0-9a-fA-F]{3,8}\b|rgb\(/, "token colours only");
    const bare = html(variant, {});
    assert.equal(bare.includes("arch-node-artifact"), false);
    assert.equal(bare.includes("arch-node-replicas"), false);
  }
});

test("the layout estimate grows by the chip stack and is unchanged without artifacts", () => {
  const base = { id: "n", type: "arch/service", data: { title: "API" } };
  const with2 = { ...base, data: { title: "API", artifacts: two } };
  assert.deepEqual(estimateNodeSize(base), { width: 114, height: 72 });
  const grown = estimateNodeSize(with2);
  assert.equal(grown.height, 72 + frames.artifactsExtraHeight(2));
  assert.equal(frames.artifactsExtraHeight(2), 2 * 24 + 8 + 8);
  assert.ok(grown.width >= 192);
});

test("the legend lists the chip and the badge only when drawn", () => {
  const node = (data) => ({ id: "n", type: "arch/service", data });
  const symbols = (nodes) =>
    buildLegendForKind("architecture", nodes, [], "auto").symbols.map(
      (s) => s.id,
    );
  assert.deepEqual(symbols([node({ title: "A" })]), ["component"]);
  assert.deepEqual(
    symbols([node({ title: "A", artifacts: two, replicas: 2 })]),
    ["component", "artifact", "replicas"],
  );
  assert.deepEqual(symbols([node({ title: "A", replicas: 2 })]), [
    "component",
    "replicas",
  ]);
});

const flowDoc = `diagram: "1"
title: Tone
zones:
  - id: a
    owner: customer
    title: A
    children:
      - { id: a1, title: A1 }
      - { id: a2, title: A2 }
      - id: inner
        kind: generic
        title: Inner
        children:
          - { id: a3, title: A3 }
  - id: b
    owner: saas
    title: B
    children:
      - { id: b1, title: B1 }
nodes:
  - { id: out1, title: O1 }
  - { id: out2, title: O2 }
flows:
  - a1 -> b1
  - a1 -> a2
  - a1 -> a3
  - a1 -> out1
  - out1 -> out2
  - { from: a1, to: b1, kind: control }
  - { from: a1, to: a2, kind: control }
  - a -> b
`;

test("a flow across top-level zones is cross, inside one is inner, outside every zone is plain", () => {
  const r = api.checkDiagram(flowDoc);
  assert.deepEqual(
    r.issues.filter((i) => i.severity === "error"),
    [],
  );
  const tones = r.spec.edges.map((e) => `${e.id}:${e.data.zoneTone ?? "-"}`);
  assert.deepEqual(tones, [
    "a1->b1:cross",
    "a1->a2:inner",
    "a1->a3:inner",
    "a1->out1:cross",
    "out1->out2:-",
    "a1->b1#2:cross",
    "a1->a2#2:inner",
    "a->b:cross",
  ]);
});

// DG-242 (owner decision 2026-10-25): the blue cross-zone `--link` tone and the inner
// `--muted-foreground` tone are removed. Where a flow's ends lie no longer changes its colour:
// every kind keeps the one flow gray across zones, inside one and outside every zone.
test("the zone tone no longer paints: every kind is the one flow gray wherever its ends lie, and control stays dotted", () => {
  for (const kind of ["data", "request", "access", "control", "network"])
    for (const zoneTone of ["cross", "inner", undefined]) {
      assert.equal(
        flowStroke(kind, { zoneTone }),
        "var(--flow-edge)",
        `${kind} ${zoneTone}`,
      );
      assert.notEqual(flowStroke(kind, { zoneTone }), "var(--link)");
    }
  assert.equal(resolveLineStyle("control", undefined), "dotted");
});

test("a focal flow stays accent and a muted one stays muted wherever its ends lie", () => {
  assert.equal(
    flowStroke("data", { zoneTone: "cross", focal: true }),
    FOCAL_STROKE,
  );
  assert.equal(
    flowStroke("data", { zoneTone: "inner", focal: true }),
    FOCAL_STROKE,
  );
  assert.equal(
    flowStroke("request", { zoneTone: "cross", muted: true }),
    MUTED_STROKE,
  );
  assert.equal(flowStroke("data", { zoneTone: "cross" }), "var(--flow-edge)");
});

test("the schema, the spec guide and the viewer's key list document both keys", () => {
  const schema = JSON.parse(
    readFileSync(`${root}schema/arch-diagram.v1.schema.json`, "utf8"),
  );
  const node = Object.values(schema.$defs).find(
    (d) => d?.properties?.artifacts && d?.properties?.replicas,
  );
  assert.ok(node, "a node definition with both keys");
  assert.equal(node.properties.artifacts.type, "array");
  assert.match(node.properties.artifacts.description, /name, version/);
  assert.equal(node.properties.replicas.type, "integer");
  return import("../../server/managed/mcp/dialect-guide.mjs").then(
    ({ DEPLOYMENT_RULES }) => {
      const rules = DEPLOYMENT_RULES.join("\n");
      assert.match(rules, /artifacts, a list of \{ name, version \}/);
      assert.match(rules, /replicas, a whole number/);
      const manifest = readFileSync(`${root}src/viewer/manifest.ts`, "utf8");
      assert.match(manifest, /\bartifacts replicas\b/);
    },
  );
});

test("the Deployment starter compiles clean and shows chips, badges and both tones", () => {
  const text = readFileSync(
    `${root}workspace/starters/architecture/deployment.yaml`,
    "utf8",
  );
  const r = api.checkDiagram(text);
  assert.deepEqual(r.issues, []);
  const nodes = new Map(r.spec.nodes.map((n) => [n.id, n]));
  assert.equal(nodes.get("api").data.replicas, 3);
  assert.equal(nodes.get("api").data.artifacts.length, 2);
  const tones = new Map(r.spec.edges.map((e) => [e.id, e.data.zoneTone]));
  assert.equal(tones.get("gateway->api"), "cross");
  assert.equal(tones.get("api->worker"), "inner");
});
