/**
 * DG-172: `art:` on marketecture tiles and architecture nodes. Covers normalisation and
 * validation (a well-formed `design/<slug>` or `ws/<id>` passes, anything else is `unknown-art`),
 * the compiled node and tile, the published manifest and the generated schemas, plus the mark
 * falling back to the icon when no drawing is available.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagram } = await load("server-surface.ts");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const { isArtReference } = await load("spec/dialect/art.ts");
const { ArchMark } = await load("nodes/arch-mark.tsx");
const { artUrl } = await load("illustration/inline/art-source.ts");

const WS = "00000000-0000-4000-8000-000000000001";
const arch = (art) => `diagram: "1"
title: Art
nodes:
  - { id: a, title: A${art === undefined ? "" : `, art: ${art}`} }
  - { id: b, title: B, icon: lucide/database }
flows:
  - { from: a, to: b }
`;
const market = (art) => `diagram: "2"
kind: marketecture
title: Art
regions:
  - type: row
    children:
      - { label: Cloud${art === undefined ? "" : `, art: ${art}`}, icon: lucide/cloud }
      - Plain
`;
const issues = (text) =>
  checkDiagram(text).issues.map((i) => ({ code: i.code, path: i.path }));
const unknownArt = (text) =>
  issues(text).filter((i) => i.code === "unknown-art");

test("the reference shape: design/<slug> and ws/<id> only", () => {
  for (const ok of ["design/data-lines", "design/hub", `ws/${WS}`])
    assert.equal(isArtReference(ok), true, ok);
  for (const bad of [
    "",
    "design/",
    "design/Up",
    "http://x/y.svg",
    "../a.svg",
    "ws/",
    "lucide/box",
    7,
  ])
    assert.equal(isArtReference(bad), false, String(bad));
  assert.equal(artUrl("design/data-lines"), "/icons/design/data-lines.svg");
  assert.ok(artUrl(`ws/${WS}`)?.includes(WS));
  assert.equal(artUrl("nonsense"), null);
});

test("an architecture node takes art and compiles it onto the node data", () => {
  for (const art of ["design/data-lines", `ws/${WS}`]) {
    const checked = checkDiagram(arch(art));
    assert.deepEqual(unknownArt(arch(art)), [], art);
    assert.equal(
      checked.issues.filter((i) => i.severity === "error").length,
      0,
    );
    assert.equal(checked.spec.nodes[0].data.art, art);
  }
  const without = checkDiagram(arch());
  assert.equal("art" in without.spec.nodes[0].data, false);
  assert.equal(without.spec.nodes[1].data.icon, "lucide/database");
});

test("an unknown art value is diagnosed on the value and does not stop the diagram", () => {
  for (const bad of [
    "nonsense",
    "design/Not_A_Slug",
    "https://evil.example/a.svg",
  ]) {
    const found = unknownArt(arch(`"${bad}"`));
    assert.equal(found.length, 1, bad);
    assert.match(found[0].path, /nodes\[0\]\.art/);
  }
  const checked = checkDiagram(arch('"nonsense"'));
  assert.equal(
    checked.issues.some((i) => i.severity === "error"),
    false,
  );
  assert.equal(checked.spec.nodes.length, 2);
});

test("a marketecture tile takes art and keeps its icon as the fallback", () => {
  const text = market("design/hub");
  assert.deepEqual(unknownArt(text), []);
  const tile = JSON.stringify(checkDiagram(text).spec);
  assert.ok(tile.includes('"art":"design/hub"'));
  assert.ok(tile.includes("lucide/cloud"));
  const bad = unknownArt(market('"nonsense"'));
  assert.equal(bad.length, 1);
  assert.match(bad[0].path, /art$/);
  assert.equal(
    JSON.stringify(checkDiagram(market()).spec).includes('"art"'),
    false,
  );
});

test("the published manifest keeps art on nodes and tiles", () => {
  assert.match(sanitizePublishedText(arch("design/hub")), /art: design\/hub/);
  assert.match(
    sanitizePublishedText(market(`ws/${WS}`)),
    new RegExp(`art: ws/${WS}`),
  );
});

test("the generated schemas declare art", () => {
  for (const file of ["arch-diagram.v1", "arch-diagram.v2"]) {
    const text = readFileSync(`${root}schema/${file}.schema.json`, "utf8");
    assert.ok(text.includes('"art"'), file);
  }
});

test("a mark draws the icon until an art drawing is available", () => {
  const html = renderToStaticMarkup(
    h(ArchMark, {
      icon: "lucide/cloud",
      art: "design/hub",
      size: 20,
      elementId: "a",
    }),
  );
  assert.match(html, /data-slot="arch-mark"/);
  assert.match(html, /<svg/, "the icon is the fallback");
  assert.equal(html.includes("data-atlas-illustration"), false);
});

// DG-171: the catalog's Illustration Primitives folder is the one catalog folder `art:` names.
const PRIMITIVE = "catalog/illustration-primitives/layer-pile";
const figure = (art) => `diagram: "2"
kind: illustration
projection: flat
title: Art
elements:
  - { id: sales, type: tile, label: Sales, icon: lucide/cloud, art: ${art}, at: [64, 64] }
`;

test("DG-171: art names an Illustration Primitive by its catalog reference", () => {
  assert.equal(isArtReference(PRIMITIVE), true);
  assert.equal(
    artUrl(PRIMITIVE),
    "/icons/illustration-primitives/layer-pile.svg",
  );
  assert.equal(
    artUrl("catalog/illustration-primitives/hexagon-hub"),
    "/icons/illustration-primitives/hexagon-hub.svg",
  );
  for (const bad of [
    "catalog/aws/compute/lambda",
    "catalog/aws/lambda",
    "catalog/design/streak-light",
    "catalog/illustration-primitives/",
    "catalog/illustration-primitives/Layer",
    "catalog/illustration-primitives/a/b",
    "catalog/illustration-primitives/../aws/lambda",
    "illustration-primitives/layer-pile",
  ]) {
    assert.equal(isArtReference(bad), false, bad);
    assert.equal(artUrl(bad), null, bad);
  }
});

test("DG-171: a primitive validates with no diagnostic on a tile, a node and an illustration tile", () => {
  assert.deepEqual(issues(market(PRIMITIVE)), []);
  const tile = JSON.stringify(checkDiagram(market(PRIMITIVE)).spec);
  assert.ok(tile.includes(`"art":"${PRIMITIVE}"`));
  assert.deepEqual(unknownArt(arch(PRIMITIVE)), []);
  assert.equal(checkDiagram(arch(PRIMITIVE)).spec.nodes[0].data.art, PRIMITIVE);
  assert.deepEqual(unknownArt(figure(PRIMITIVE)), []);
  assert.ok(sanitizePublishedText(market(PRIMITIVE)).includes(PRIMITIVE));
});

test("DG-171: another catalog folder is still unknown-art, on every kind that takes art", () => {
  const other = "catalog/aws/compute/lambda";
  for (const [kind, text] of [
    ["marketecture", market(other)],
    ["architecture", arch(other)],
    ["illustration", figure(other)],
  ]) {
    const found = unknownArt(text);
    assert.equal(found.length, 1, kind);
    assert.ok(found[0].path.endsWith("art"), kind);
  }
});

test("DG-171: the generated schemas and the diagnostic name the primitives' form", () => {
  const form = "catalog/illustration-primitives/<slug>";
  for (const file of ["arch-diagram.v1", "arch-diagram.v2"]) {
    const text = readFileSync(`${root}schema/${file}.schema.json`, "utf8");
    assert.ok(text.includes(form), file);
  }
  const [found] = checkDiagram(market('"nonsense"')).issues.filter(
    (i) => i.code === "unknown-art",
  );
  assert.ok(found.message.includes(form), found.message);
});
