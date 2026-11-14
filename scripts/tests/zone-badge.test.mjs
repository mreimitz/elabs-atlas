// Owner decision 2026-10-21: a zone's header chip is its own `badge:` text, written in the
// YAML. `owner:` keeps the border, fill and legend, and no longer puts a "CUSTOMER MANAGED" or
// "SAAS" chip on the canvas that the text could not switch off.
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
const { ZoneNode } = await load("nodes/zone-node.tsx");
const { zoneHeaderProbe } = await load("layout/zone-header-width.ts");
const { ReactFlow } = await import("@xyflow/react");

const doc = (zone = "") => `diagram: "1"
title: Badge
zones:
  - id: z
    title: Zone
    owner: saas
${zone}    children:
      - id: a
        title: A
`;
const zoneData = (text) =>
  api.checkDiagram(text).spec.nodes.find((n) => n.id === "z").data;

const render = (data) =>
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
          data: { title: "Z", kind: "generic", ...data },
        },
      ],
      edges: [],
    }),
  );
const chip = 'data-slot="arch-zone-badge"';

test("badge is valid on a zone and compiles only when written", () => {
  const text = doc("    badge: Customer managed\n");
  assert.deepEqual(api.checkDiagram(text).issues, []);
  assert.equal(zoneData(text).badge, "Customer managed");
  assert.equal("badge" in zoneData(doc()), false);
  assert.equal("badge" in zoneData(doc('    badge: ""\n')), false);
});

test("a zone without badge shows no owner chip; the owner word stays for screen readers", () => {
  for (const owner of ["customer", "saas", "hosted", "partner"]) {
    const html = render({ owner });
    assert.ok(html.includes("arch-zone"), "the zone must render");
    assert.equal(html.includes(chip), false, owner);
  }
  const saas = render({ owner: "saas" });
  assert.ok(saas.includes('<span class="sr-only">SaaS</span>'));
  assert.equal(saas.split("SaaS").length - 1, 1);
});

test("a written badge is the chip, whatever the owner", () => {
  const html = render({ owner: "saas", badge: "Managed by Acme" });
  assert.equal(html.split(chip).length - 1, 1);
  assert.ok(html.includes(">Managed by Acme<"));
  assert.ok(html.includes('<span class="sr-only">SaaS</span>'));
});

test("the header width probe reserves room for the badge only", () => {
  const words = (data) =>
    zoneHeaderProbe({
      data: { title: "Z", kind: "generic", owner: "saas", ...data },
      collapsed: false,
    })
      .frame.children[0].children[0].children.map((p) => p.children?.[0])
      .filter((w) => typeof w === "string");
  assert.deepEqual(words({}), ["Z"]);
  assert.deepEqual(words({ badge: "Edge" }), ["Z", "Edge"]);
});

test("the schema offers badge on zones and the published viewer keeps it", () => {
  const schema = JSON.parse(
    readFileSync(`${root}schema/arch-diagram.v1.schema.json`, "utf8"),
  );
  assert.match(JSON.stringify(schema), /"badge":\{"type":"string"/);
  const manifest = readFileSync(`${root}src/viewer/manifest.ts`, "utf8");
  assert.match(manifest, /const ZONE_KEYS =\s*"[^"]*\bbadge\b/);
});
