// DG-138 step 3 — the `audience` key (internal | customer) on architecture nodes and zones:
// validation, compiled data (only when written), inline expansion, other diagram kinds,
// the generated schema, the viewer's key lists and the Internal mark on the technical canvas.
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
const { ZoneNode } = await load("nodes/zone-node.tsx");
const { ReactFlow } = await import("@xyflow/react");

const doc = ({ zone = "", node = "" } = {}) => `diagram: "1"
title: Audience
zones:
  - id: z
    title: Zone
    owner: customer
${zone}    children:
      - id: a
        title: A
${node}nodes:
  - id: b
    title: B
`;
const issuesOf = (text) => api.checkDiagram(text).issues;
const byId = (text) =>
  new Map(api.checkDiagram(text).spec.nodes.map((n) => [n.id, n]));

test("internal and customer are valid on a node and a zone, and compile only when written", () => {
  for (const value of ["internal", "customer"]) {
    const text = doc({
      zone: `    audience: ${value}\n`,
      node: `        audience: ${value}\n`,
    });
    assert.deepEqual(issuesOf(text), []);
    const nodes = byId(text);
    assert.equal(nodes.get("z").data.audience, value);
    assert.equal(nodes.get("a").data.audience, value);
    assert.equal("audience" in nodes.get("b").data, false);
  }
  const plain = byId(doc());
  assert.equal("audience" in plain.get("z").data, false);
  assert.equal("audience" in plain.get("a").data, false);
});

test("another value is not-in-enum, on a node and on a zone", () => {
  const text = doc({
    zone: "    audience: partner\n",
    node: "        audience: secret\n",
  });
  const codes = issuesOf(text).map((i) => `${i.code} ${i.path}`);
  assert.equal(codes.filter((c) => c.startsWith("not-in-enum")).length, 2);
});

test("other diagram kinds keep reporting audience as an unknown key", () => {
  const sequence = `diagram: "2"
kind: sequence
participants:
  - { id: a, audience: internal }
  - { id: b }
messages:
  - a -> b: hi
`;
  const process = `diagram: "2"
kind: process
steps:
  - { id: s, audience: internal }
`;
  for (const text of [sequence, process]) {
    const found = issuesOf(text).filter((i) => i.path.endsWith("audience"));
    assert.ok(found.length > 0, "audience must be reported");
  }
});

test("an internal node inside an inline-expanded diagram keeps its audience", () => {
  const leaf = `diagram: "1"
title: Leaf
nodes:
  - { id: x, audience: internal }
  - { id: y }
zones:
  - { id: inner, title: Inner, owner: customer, audience: internal }
`;
  const text = `diagram: "1"
nodes:
  - { id: t, ref: ws/leaf, expand: true, audience: internal }
`;
  const files = new Map([["leaf.yaml", { text: leaf, mtime: 1 }]]);
  const result = api.checkText(text, api.ICON_NAMES, { files });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  const nodes = new Map(result.spec.nodes.map((n) => [n.id, n]));
  assert.equal(nodes.get("t").data.audience, "internal");
  assert.equal(nodes.get("t.x").data.audience, "internal");
  assert.equal("audience" in nodes.get("t.y").data, false);
  assert.equal(nodes.get("t.inner").data.audience, "internal");
});

test("the schema and the published viewer keep the key", () => {
  const schema = readFileSync(
    `${root}schema/arch-diagram.v1.schema.json`,
    "utf8",
  );
  assert.match(schema, /"audience"/);
  const manifest = readFileSync(`${root}src/viewer/manifest.ts`, "utf8");
  assert.equal(manifest.match(/\baudience\b/g).length, 2);
});

const layout = (data) =>
  renderToStaticMarkup(
    createElement(ArchNodeLayout, {
      kind: "service",
      variant: "card",
      data: { title: "T", ...data },
      tone: "neutral",
      emphasis: "default",
    }),
  );
const mark = 'data-slot="arch-internal-mark"';

test("the Internal mark shows only on the marked node, first and once", () => {
  assert.equal(layout({}).includes(mark), false);
  assert.equal(
    layout({ audience: "customer", badges: ["x"] }).includes(mark),
    false,
  );
  assert.equal(layout({ badges: ["x"] }).includes("Internal"), false);
  const html = layout({ audience: "internal", badges: ["x", "Internal"] });
  assert.equal(html.split(mark).length - 1, 1);
  assert.equal(html.split(">Internal<").length - 1, 1);
  assert.ok(html.indexOf("Internal") < html.indexOf(">x<"));
  const icon = renderToStaticMarkup(
    createElement(ArchNodeLayout, {
      kind: "service",
      variant: "icon",
      data: { title: "T", audience: "internal" },
      tone: "neutral",
      emphasis: "default",
    }),
  );
  assert.ok(icon.includes(mark));
});

test("the Internal mark shows only on the marked zone", () => {
  const zone = (extra) =>
    renderToStaticMarkup(
      createElement(ReactFlow, {
        width: 800,
        height: 600,
        nodeTypes: { "arch/zone": ZoneNode },
        nodes: [
          {
            id: "z",
            type: "arch/zone",
            position: { x: 0, y: 0 },
            initialWidth: 300,
            initialHeight: 200,
            data: { title: "Z", kind: "generic", owner: "customer", ...extra },
          },
        ],
        edges: [],
      }),
    );
  assert.ok(zone({}).includes("arch-zone"), "the zone must render");
  assert.equal(zone({}).includes(mark), false);
  assert.equal(zone({ audience: "customer" }).includes(mark), false);
  assert.equal(zone({ audience: "internal" }).split(mark).length - 1, 1);
});

test("the header width probe counts the Internal badge before the zone badge, only when internal", async () => {
  const { zoneHeaderProbe } = await load("layout/zone-header-width.ts");
  const content = (extra) => ({
    data: {
      title: "Z",
      subtitle: "S",
      kind: "generic",
      owner: "customer",
      badge: "Customer managed",
      ...extra,
    },
    collapsed: false,
  });
  const chip = (c) => zoneHeaderProbe(c).frame.children[0].children[0].children;
  const words = (c) =>
    chip(c)
      .map((p) => p.children?.[0])
      .filter((w) => typeof w === "string");
  const plain = zoneHeaderProbe(content({}));
  assert.equal(words(content({})).includes("Internal"), false);
  // The badge holds the slot the derived owner word had (owner decision 2026-10-21).
  assert.equal(
    plain.key,
    '["Z","S","Customer managed","generic",false,false,null]',
  );
  assert.deepEqual(
    words(content({ audience: "customer" })),
    words(content({})),
  );
  assert.equal(
    zoneHeaderProbe(content({ audience: "customer" })).key,
    plain.key,
  );
  const marked = content({ audience: "internal" });
  const w = words(marked);
  assert.equal(w.length, words(content({})).length + 1);
  assert.equal(w.indexOf("Internal"), 2);
  assert.notEqual(zoneHeaderProbe(marked).key, plain.key);
});
