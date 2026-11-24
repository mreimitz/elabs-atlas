/**
 * DG-95 E4b - the erd starters and the model import, checked through the real dialect and the
 * real erd layout. These checks moved here from the local MCP `diagram_create` tests when
 * DG-113 removed the local MCP tools; the hosted `diagram_create` bytes are checked in
 * `managed-mcp-authoring.test.mjs`.
 *
 * - Every shipped erd starter (metadata stripped, as `diagram_create` writes it) is valid,
 *   compiles clean and lays out with no geometry issue in every detail level.
 * - The star starter puts the fact at the centre with every dimension on ring 1.
 * - The banking fixture, mapped by the model import, is a valid erd with its hints.
 * - Every relation of an import resolves to the intended entity and column.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { erdFromTablesAndKeys } from "../../server/tables-and-keys-erd.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const startersDir = path.join(root, "workspace/starters/erd");
const server = await ssrTestServer(root);
after(() => server.close());
const m = {
  ...(await server.ssrLoadModule(
    path.join(root, "scripts/tests/fixtures/erd-entry.ts"),
  )),
  ...(await server.ssrLoadModule(
    path.join(root, "scripts/tests/fixtures/erd-layout-entry.ts"),
  )),
};

const IDS = ["blank", "data-model", "star"];
const META = /^# starter-(label|summary):.*\n/gm;
const banking = JSON.parse(
  fs.readFileSync(
    path.join(root, "scripts/tests/fixtures/banking-model.json"),
    "utf8",
  ),
);
const check = (text) => m.checkArchYaml(text, m.ICON_NAMES);
const notDrawn = (issues) =>
  issues.filter((i) => i.code !== "kind-not-implemented");
/** A starter's text as `diagram_create` writes it: the starter metadata removed. */
const starterText = (id) =>
  fs
    .readFileSync(path.join(startersDir, `${id}.yaml`), "utf8")
    .replace(META, "");

for (const id of IDS) {
  test(`starter ${id}: valid, compiles clean, lays out with no geometry issue`, async () => {
    const { ast, issues } = check(starterText(id));
    assert.deepEqual(notDrawn(issues), []);
    const { spec, view } = m.compileErd(ast);
    for (const detail of ["columns", "keys", "names"]) {
      const { erd } = await m.layoutErd(spec.nodes, spec.edges, {
        detail,
        arrangement: view.arrangement,
        ...(view.center !== undefined && { center: view.center }),
      });
      assert.deepEqual(
        m.checkErdGeometry(erd, spec).map((i) => `${i.code} ${i.id}`),
        [],
        `${id} ${detail}`,
      );
    }
  });
}

test("the star starter puts the fact at the centre with every dimension on ring 1", async () => {
  const { spec, view } = m.compileErd(check(starterText("star")).ast);
  assert.equal(view.arrangement, "star");
  assert.equal(view.center, "fact-sales");
  const options = {
    detail: "keys",
    arrangement: "star",
    center: view.center,
  };
  const { erd } = await m.layoutErd(spec.nodes, spec.edges, options);
  assert.equal(erd.center, "fact-sales");
  const room = m.buildErdModel(spec, { detail: "keys" }).loopRoom;
  const foot = (e) => ({
    x: e.rect.x + (e.rect.width + (room.get(e.id) ?? 0)) / 2,
    y: e.rect.y + e.rect.height / 2,
  });
  const c = foot(erd.entities.find((e) => e.id === "fact-sales"));
  const dims = erd.entities.filter((e) => e.id.startsWith("dim-"));
  assert.equal(dims.length, 5);
  const distances = dims.map((e) =>
    Math.hypot(foot(e).x - c.x, foot(e).y - c.y),
  );
  for (const d of distances)
    assert.ok(Math.abs(d - distances[0]) <= 1.5, `${d}`);
  assert.equal(erd.entities.length, 6);
});

test("the banking fixture maps to a valid erd with its summary hints", () => {
  const mapped = erdFromTablesAndKeys(banking, { appId: "app-1" });
  const { issues } = check(mapped.text);
  assert.deepEqual(notDrawn(issues), []);
  assert.ok(mapped.summary.syntheticKeys >= 1, "synthetic key");
  assert.ok(mapped.summary.linkTables >= 1, "link table");
  assert.ok(mapped.summary.dataIslands >= 1, "data island");
  for (const hint of [
    "synthetic-key: true",
    "link-table: true",
    "data-island: true",
  ])
    assert.ok(mapped.text.includes(hint), hint);
});

test("every relation of an import resolves to the intended entity and column through the real dialect", () => {
  const names = (n) => ({ qName: n });
  const model = {
    qtr: [
      { qName: "a", qFields: [names("k"), names("Order ID")] },
      { qName: "b", qFields: [names("k"), names("Order ID")] },
      { qName: "a.k", qFields: [names("z"), names("k")] },
      { qName: "a-k", qFields: [names("k")] },
    ],
  };
  const { text } = erdFromTablesAndKeys(model);
  const { ast, issues } = check(text);
  assert.deepEqual(notDrawn(issues), []);
  const { spec } = m.compileErd(ast);
  const mapped = parse(text);
  const idOf = Object.fromEntries(
    spec.nodes
      .filter((n) => n.type === "erd/entity")
      .map((n) => [n.data.title, n.id]),
  );
  // Each emitted relation, sugar or map form, names a field both ends hold.
  assert.equal(spec.edges.length, mapped.relations.length);
  for (const edge of spec.edges) {
    const field = edge.data.fromColumn;
    assert.equal(edge.data.toColumn, field);
    const holders = model.qtr.filter((t) =>
      t.qFields.some((f) => f.qName === field),
    );
    const ends = [edge.source, edge.target].map((id) =>
      Object.keys(idOf).find((n) => idOf[n] === id),
    );
    for (const end of ends)
      assert.ok(
        holders.some((t) => t.qName === end),
        `${end}.${field}`,
      );
  }
});
