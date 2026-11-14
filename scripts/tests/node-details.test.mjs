import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  module: {
    resolveNodeDetails,
    catalogNameOfNode,
    componentPathOf,
    safeHref,
    detailKind,
  },
} = await runnerImport(`${root}/src/interaction/node-details.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});
const entry = {
  name: "aws/glue",
  vendor: "aws",
  slug: "glue",
  label: "AWS Glue",
  icon: "aws/glue",
  description: "Catalog description",
  docs: "https://example.org/catalog",
  docsUnverified: true,
  tags: [],
  aliases: [],
  curated: false,
};
const node = (data = {}, type = "arch/service") => ({
  id: "node",
  type,
  position: { x: 0, y: 0 },
  data: { title: "Customer ingestion", ...data },
});

test("catalog identity survives display icon overrides and excludes generic/composite icons", () => {
  assert.equal(
    catalogNameOfNode(node({ catalogEntry: "aws/glue", icon: "aws/lambda" })),
    "aws/glue",
  );
  assert.equal(catalogNameOfNode(node({ icon: "aws/glue" })), "aws/glue");
  assert.equal(catalogNameOfNode(node({ icon: "lucide/box" })), undefined);
  assert.equal(
    catalogNameOfNode(node({ icon: "aws/glue" }, "arch/composite")),
    undefined,
  );
});
test("own description/docs then legacy href then live catalog; provenance matches selected docs", () => {
  const inherited = resolveNodeDetails(node(), entry);
  assert.equal(inherited.description, entry.description);
  assert.equal(inherited.docs, entry.docs);
  assert.equal(inherited.docsUnverified, true);
  assert.deepEqual(inherited.catalog, { vendor: "aws", entry: "glue" });
  const own = resolveNodeDetails(
    node({
      description: "Our words",
      docs: "https://example.org/own",
      href: "https://example.org/legacy",
    }),
    entry,
  );
  assert.equal(own.description, "Our words");
  assert.equal(own.docs, "https://example.org/own");
  assert.equal(own.docsUnverified, false);
  assert.equal(
    resolveNodeDetails(
      node({ docs: "javascript:alert(1)", href: "http://example.org/legacy" }),
      entry,
    ).docs,
    "http://example.org/legacy",
  );
});
test("part details inherit missing metadata from their source icon but keep their own catalog identity", () => {
  const part = {
    ...entry,
    name: "acme/gateway-direct",
    vendor: "acme",
    slug: "gateway-direct",
    label: "Direct gateway",
    part: {},
    description: undefined,
    docs: undefined,
    docsUnverified: undefined,
  };
  const details = resolveNodeDetails(node(), part, entry);
  assert.equal(details.description, entry.description);
  assert.equal(details.docs, entry.docs);
  assert.equal(details.docsUnverified, true);
  assert.deepEqual(details.catalog, {
    vendor: "acme",
    entry: "gateway-direct",
  });
});
test("header keeps diagram name, differing product name, provider and explicit statuses", () => {
  for (const status of ["ok", "degraded", "down", "planned"])
    assert.equal(
      resolveNodeDetails(node({ status, provider: "AWS" }), entry).status,
      status,
    );
  const details = resolveNodeDetails(node({ provider: "AWS" }), entry);
  assert.equal(details.eyebrow, "AWS · Service");
  assert.equal(details.name, "Customer ingestion");
  assert.equal(details.product, "AWS Glue");
  assert.equal(
    resolveNodeDetails(node({ title: "AWS Glue", status: "invented" }), entry)
      .product,
    undefined,
  );
  assert.equal(
    resolveNodeDetails(node({ status: "invented" })).status,
    undefined,
  );
});
test("only normalized nonbroken diagram paths link; composites get details while zones/notes do not", () => {
  const details = resolveNodeDetails(
    node(
      { component: "components/Team diagram.yaml", pending: true },
      "arch/composite",
    ),
  );
  assert.equal(details.eyebrow, "Diagram reference");
  assert.equal(details.componentPath, "components/Team diagram.yaml");
  assert.equal(details.icon, "lucide/layers");
  for (const component of [
    "../secret.yaml",
    "/tmp/file.yaml",
    "ws/components/x",
    "javascript:alert(1)",
    "components/x.yml",
    "components/x.yaml&present",
  ])
    assert.equal(componentPathOf({ component }), undefined);
  assert.equal(
    componentPathOf({ component: "components/x.yaml", broken: true }),
    undefined,
  );
  for (const type of ["arch/note", "arch/zone", "unknown"])
    assert.equal(resolveNodeDetails(node({}, type)), undefined);
});
test("untrusted protocols never become links", () => {
  for (const url of [
    "javascript:alert(1)",
    "data:text/html,test",
    "file:///private/a",
    "//example.org",
    "/local",
    "not a url",
    null,
    12,
  ])
    assert.equal(safeHref(url), undefined);
  assert.equal(
    safeHref("https://example.org/path?q=a#b"),
    "https://example.org/path?q=a#b",
  );
});

test("explicit empty metadata clears inherited description and docs", () => {
  const details = resolveNodeDetails(
    node({ description: "", docs: "", href: "https://example.org/legacy" }),
    entry,
  );
  assert.equal(details.description, "");
  assert.equal(details.docs, undefined);
  assert.equal(details.docsUnverified, false);
});

const DRILL = {
  component: "refs/order-flow.yaml",
  componentKind: "process",
  componentTitle: "Order flow",
  componentDescription: "Orders from cart to invoice.",
};

for (const [type, kind, eyebrow, icon] of [
  ["seq/participant", "participant", "Participant", "lucide/box"],
  ["mk/tile", "tile", "Tile", "lucide/box"],
  ["mk/region", "region", "Region", "lucide/layout-dashboard"],
  ["proc/step", "step", "Step", "lucide/workflow"],
  ["tree/node", "tree-node", "Tree node", "lucide/folder-tree"],
  // DG-115 (owner 2026-10-27): lanes and ERD tables take the same card.
  ["proc/lane", "lane", "Lane", "lucide/users"],
  ["erd/entity", "table", "Table", "lucide/table"],
])
  test(`DG-114: a ${kind} with a description, catalog item or diagram gets a card`, () => {
    const described = node(
      { title: "Intake", description: "Takes orders." },
      type,
    );
    assert.equal(detailKind(described), kind);
    const d = resolveNodeDetails(described);
    assert.equal(d.name, "Intake");
    assert.equal(d.eyebrow, eyebrow);
    assert.equal(d.icon, icon);
    assert.equal(d.description, "Takes orders.");
    assert.equal(d.componentPath, undefined);

    const drilled = resolveNodeDetails(
      node({ title: "Intake", ...DRILL }, type),
    );
    assert.equal(drilled.subtitle, "Process: Order flow");
    assert.equal(drilled.icon, "lucide/workflow");
    assert.equal(drilled.description, "Orders from cart to invoice.");
    assert.equal(drilled.componentPath, "refs/order-flow.yaml");

    const catalogued = node(
      { title: "Intake", catalogEntry: "aws/glue" },
      type,
    );
    assert.equal(detailKind(catalogued), kind);
    assert.equal(catalogNameOfNode(catalogued), "aws/glue");

    assert.equal(
      detailKind(node({ title: "Plain" }, type)),
      undefined,
      "nothing to show, no card",
    );
  });

test("DG-114: a lane-grid element goes by its label and icon", () => {
  const tile = node(
    {
      title: undefined,
      laneGrid: { item: "tile", label: "Warehouse", icon: "lucide/database" },
      catalogEntry: "snowflake/warehouse",
    },
    "mk/tile",
  );
  const d = resolveNodeDetails(tile);
  assert.equal(d.name, "Warehouse");
  assert.equal(d.icon, "lucide/database");
});

test("DG-114: inherited object keys are not element kinds", () => {
  for (const type of ["toString", "constructor", "hasOwnProperty"]) {
    const n = node({ title: "X", description: "Has details" }, type);
    assert.equal(detailKind(n), undefined, type);
    assert.equal(resolveNodeDetails(n), undefined, type);
  }
});

test("DG-147: a node's own section link replaces every web link, the catalog's included", () => {
  const id = "0b6f1c2e-6d44-4f7e-9a51-1f3c2b7d9e10";
  for (const [docs, section] of [
    [`ws/${id}#section:setup`, { documentId: id, section: "setup" }],
    [
      `ws/${id}#part:notes/a/section:setup`,
      { documentId: id, part: "notes/a", section: "setup" },
    ],
  ]) {
    for (const type of ["arch/service", "seq/participant"]) {
      const details = resolveNodeDetails(
        node({ docs, href: "https://example.org/legacy" }, type),
        entry,
      );
      assert.deepEqual(details.docsSection, section, `${type} ${docs}`);
      assert.equal(details.docs, undefined, "no Open docs, own or catalog");
      assert.equal(details.docsUnverified, false);
      assert.equal(details.description, entry.description);
    }
    assert.equal(
      detailKind(node({ title: "Plain", docs }, "seq/participant")),
      "participant",
      "a section link alone gives an element a card",
    );
  }
});

test("DG-147: web, empty and other ws/ docs values keep their cards exactly", () => {
  const id = "0b6f1c2e-6d44-4f7e-9a51-1f3c2b7d9e10";
  const own = resolveNodeDetails(
    node({ docs: "https://example.org/own" }),
    entry,
  );
  assert.equal(own.docs, "https://example.org/own");
  assert.equal(own.docsSection, undefined);
  const cleared = resolveNodeDetails(node({ docs: "" }), entry);
  assert.equal(cleared.docs, undefined);
  assert.equal(cleared.docsUnverified, false);
  assert.equal(cleared.docsSection, undefined);
  for (const docs of [
    `ws/${id}`,
    `ws/${id}#part:notes/a`,
    `ws/${id}#step:2`,
    `ws/${id}#section:Upper`,
    "ws/components/old.yaml",
  ]) {
    const details = resolveNodeDetails(node({ docs }), entry);
    assert.equal(details.docsSection, undefined, docs);
    assert.equal(details.docs, entry.docs, `${docs}: the catalog's, as today`);
    assert.equal(details.docsUnverified, true, docs);
  }
});
test("DG-115: a protocol entry placed as a service node says Protocol; other services keep Service", () => {
  const protocol = { ...entry, tags: ["protocol", "web"], kind: "service" };
  assert.equal(resolveNodeDetails(node(), protocol).eyebrow, "Protocol");
  assert.equal(
    resolveNodeDetails(node({ provider: "IETF" }), protocol).eyebrow,
    "IETF · Protocol",
  );
  assert.equal(resolveNodeDetails(node(), entry).eyebrow, "Service");
  // An authored type keeps its own kind's word.
  assert.equal(
    resolveNodeDetails(node({}, "arch/datastore"), protocol).eyebrow,
    "Data store",
  );
  assert.equal(detailKind(node()), "service");
});

test("DG-115: an ERD table's card shows its catalog icon, which the table itself never draws", () => {
  const table = node(
    { title: "Orders", catalogEntry: "aws/glue", entityType: "table" },
    "erd/entity",
  );
  const d = resolveNodeDetails(table, entry);
  assert.equal(d.eyebrow, "Table");
  assert.equal(d.icon, "aws/glue");
  assert.equal(d.description, entry.description);
  assert.deepEqual(d.catalog, { vendor: "aws", entry: "glue" });
  // Without an entry the kind's own mark stands.
  assert.equal(
    resolveNodeDetails(node({ description: "Rows" }, "erd/entity")).icon,
    "lucide/table",
  );
});
