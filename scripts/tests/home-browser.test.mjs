/** Run from apps/diagram: node --test scripts/tests/home-browser.test.mjs */
import assert from "node:assert/strict";
import { test } from "node:test";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const plugins = [
  {
    name: "browser-model-test-stores",
    enforce: "pre",
    resolveId(id) {
      if (id.endsWith("catalog-service")) return "\0test-catalog-service";
    },
    load(id) {
      if (id === "\0test-catalog-service")
        return "export const useCatalog=()=>({entries:new Map(),loaded:true,problems:[]})";
    },
  },
];
async function imported(path) {
  return (
    await runnerImport(`${root}/src/${path}`, {
      root,
      configFile: false,
      logLevel: "silent",
      plugins,
    })
  ).module;
}
const model = await imported("home/browser-model.ts");
const history = await imported("home/browser-history.ts");
const state = await imported("home/browser-state.ts");
const shapes = await imported("workspace/diagram-shape.ts");
const fields = await imported("spec/search-fields.ts");

function file(path, title, kind = "diagram") {
  return { path, title, kind, mtime: 100, size: 200, hasThumb: false };
}
/**
 * Document items as the browser lists them. DG-113 slice 7b removed the local tree that built
 * these; hosted documents reach the browser in the same shape.
 */
function documents(files) {
  return files.map((entry) => ({
    id: `workspace:${entry.path}`,
    source: "workspace",
    kind: entry.path.startsWith("templates/") ? "template" : entry.kind,
    title: entry.title,
    description: "",
    path: entry.path,
    folder: entry.path.includes("/")
      ? entry.path.slice(0, entry.path.lastIndexOf("/"))
      : "",
    mtime: entry.mtime,
    file: entry,
  }));
}
function catalog(name, label, more = {}) {
  const [vendor, slug] = name.split("/");
  return {
    name,
    vendor,
    slug,
    label,
    icon: name,
    aliases: [],
    tags: [],
    curated: true,
    ...more,
  };
}
function view(patch = {}) {
  return { ...state.DEFAULT_BROWSER_STATE, ...patch };
}

test("recents keep their order and drop malformed timestamps; corrupt storage is safe", () => {
  assert.deepEqual(history.parseOpenedHistory("broken json"), []);
  const raw = JSON.stringify([
    { id: "catalog:aws/lambda", openedAt: 123 },
    { id: "workspace:bad.yaml", openedAt: "yesterday" },
  ]);
  assert.deepEqual(
    history.parseOpenedHistory(raw).map((item) => item.id),
    ["catalog:aws/lambda"],
  );
});

test("recent contains opened existing workspace documents only: no catalog entries, no templates", () => {
  const items = [
    ...documents([
      file("a.yaml", "A"),
      file("b.yaml", "B"),
      file("templates/blank.yaml", "Blank"),
    ]),
    ...model.catalogBrowseItems([catalog("aws/lambda", "Lambda")]),
  ];
  const opened = [
    { id: "catalog:aws/lambda", openedAt: 200 },
    { id: "workspace:templates/blank.yaml", openedAt: 180 },
    { id: "workspace:gone.yaml", openedAt: 150 },
    { id: "workspace:b.yaml", openedAt: 120 },
    { id: "workspace:a.yaml", openedAt: null },
  ];
  const result = model.browseResults(items, view(), opened);
  assert.deepEqual(
    result.items.map((hit) => hit.item.id),
    ["workspace:b.yaml", "workspace:a.yaml"],
  );
  assert.equal(result.items[0].openedAt, 120);
  assert.equal(result.items[1].openedAt, null);
  assert.equal(result.total, 2);
});

test("accent, catalog alias/capability/description use AND words with explanations", () => {
  const items = [
    ...documents([file("customers/cafe.yaml", "Café Integration")]),
    ...model.catalogBrowseItems([
      catalog("aws/lambda", "Lambda", {
        aliases: ["Cloud Function"],
        capability: "Compute",
        description: "Event-driven execution",
      }),
    ]),
  ];
  assert.equal(
    model.searchBrowseItems(items, "cafe")[0].item.id,
    "workspace:customers/cafe.yaml",
  );
  assert.equal(
    model.searchBrowseItems(items, "cafe.yaml")[0].item.id,
    "workspace:customers/cafe.yaml",
  );
  assert.equal(
    model.searchBrowseItems(items, "cloud compute")[0].match.reasons.length,
    2,
  );
  assert.equal(
    model.searchBrowseItems(items, "compute execution")[0].item.id,
    "catalog:aws/lambda",
  );
  assert.equal(
    model.searchBrowseItems(items, "catalog/aws/lambda")[0].item.id,
    "catalog:aws/lambda",
  );
  assert.equal(model.searchBrowseItems(items, "cloud missing").length, 0);
});

test("1,000 mixed items page at 48, with scoped folders and catalog facets", () => {
  const files = Array.from({ length: 500 }, (_, n) =>
    file(`customers/team-${n % 10}/diagram-${n}.yaml`, `Diagram ${n}`),
  );
  files.push(file("components/shared.yaml", "Shared", "component"));
  files.push(file("templates/start.yaml", "Starter"));
  const entries = Array.from({ length: 500 }, (_, n) =>
    catalog(`vendor/item-${n}`, `Product ${n}`, {
      kind: n % 2 ? "service" : "database",
      tags: n % 2 ? ["serverless"] : ["storage"],
    }),
  );
  const items = [...documents(files), ...model.catalogBrowseItems(entries)];
  assert.equal(items.length, 1002);
  const diagrams = model.browseResults(
    items,
    view({ collection: "diagrams" }),
    [],
    ["customers", "components", "templates"],
  );
  assert.equal(diagrams.total, 500);
  assert.equal(diagrams.items.length, 48);
  const oversizedPage = model.browseResults(
    items,
    view({ collection: "catalog", page: 999 }),
    [],
  );
  assert.equal(oversizedPage.page, 11);
  assert.equal(oversizedPage.pageCount, 11);
  assert.equal(oversizedPage.items.length, 20);
  assert.deepEqual(diagrams.folders, ["customers"]);
  const nestedFolders = model.browseResults(
    items,
    view({ collection: "diagrams", folder: "customers" }),
    [],
  );
  assert.deepEqual(
    nestedFolders.folders,
    Array.from({ length: 10 }, (_, n) => `customers/team-${n}`),
  );
  const folder = model.browseResults(
    items,
    view({ collection: "diagrams", folder: "customers/team-1" }),
    [],
  );
  assert.equal(folder.total, 50);
  const catalogResult = model.browseResults(
    items,
    view({
      collection: "catalog",
      catalogKind: "service",
      tag: "serverless",
      page: 2,
    }),
    [],
  );
  assert.equal(catalogResult.total, 250);
  assert.equal(catalogResult.items.length, 48);
  assert.equal(catalogResult.workspaceCount, 0);
  assert.equal(catalogResult.catalogCount, 250);
  const warmStart = performance.now();
  const searched = model.browseResults(items, view({ query: "diagram" }), []);
  const warmMs = performance.now() - warmStart;
  assert.equal(searched.total, 500);
  assert.equal(searched.items.length, 48);
  assert.ok(warmMs < 200, `warm 1,002-item search took ${warmMs.toFixed(1)}ms`);
  console.log(`Warm browseResults (1,002 items): ${warmMs.toFixed(1)}ms`);
});

test("DG-477: a folder's documents list A to Z as the server pages them: numbers by value, case ignored", () => {
  const titles = [
    "Order 10",
    "order 2",
    "Order 1",
    "beta",
    "Alpha",
    "Doc 12",
    "doc 3",
  ];
  const items = documents(
    titles.map((title, n) => file(`team/doc-${n}.yaml`, title)),
  );
  const listed = model.browseResults(
    items,
    view({ collection: "diagrams", folder: "team", sort: "name" }),
    [],
  );
  assert.deepEqual(
    listed.items.map((hit) => hit.item.title),
    ["Alpha", "beta", "doc 3", "Doc 12", "Order 1", "order 2", "Order 10"],
  );
  const byModified = model.browseResults(
    documents(
      ["Order 10", "order 2"].map((title, n) =>
        file(`team/same-${n}.yaml`, title),
      ),
    ),
    view({ collection: "diagrams", folder: "team", sort: "modified" }),
    [],
  );
  assert.deepEqual(
    byModified.items.map((hit) => hit.item.title),
    ["order 2", "Order 10"],
    "equal modified times fall back to the same A to Z order",
  );
});

test("browser params restore collection, scope, sort, facets and page; layout stays local", () => {
  const expected = view({
    collection: "catalog",
    query: "café",
    vendor: "aws",
    catalogKind: "service",
    tag: "analytics",
    curated: true,
    sort: "name",
    page: 3,
  });
  const actual = state.parseBrowserParams(
    `#home${state.browserParams(expected)}`,
  );
  assert.deepEqual(actual, expected);
  assert.equal(state.parseBrowserParams("#catalog/aws").vendor, "aws");
  assert.equal(state.parseBrowserParams("#icons/aws").vendor, "aws");
  assert.equal(state.parseBrowserParams("#icons/aws").collection, "catalog");
  assert.equal(
    state.parseBrowserParams("#home&page=NaN&collection=bogus").page,
    1,
  );
});

test("nested catalog folders include descendants and old recents resolve once", () => {
  const entries = [
    catalog("quark/analytics/ai/automl", "Predict", {
      slug: "automl",
      legacyName: "quark/automl",
      folder: "quark/analytics/ai",
      icon: "quark/automl",
    }),
    catalog("quark/integration/automate", "Automate", {
      slug: "automate",
      folder: "quark/integration",
    }),
  ];
  const items = model.catalogBrowseItems(entries);
  for (const folder of ["quark/analytics", "quark/analytics/ai"]) {
    const result = model.browseResults(
      items,
      view({ collection: "catalog", vendor: "quark", folder }),
      [],
      [],
    );
    assert.equal(result.total, 1);
    assert.equal(result.items[0].item.title, "Predict");
  }
  assert.equal(
    model.browseResults(
      items,
      view({ collection: "catalog", vendor: "quark", folder: "quark/empty" }),
      [],
      [],
    ).total,
    0,
  );
  const recent = history.recentBrowseItems(items, [
    { id: "catalog:quark/automl", openedAt: 20 },
    { id: "catalog:quark/analytics/ai/automl", openedAt: 10 },
  ]);
  assert.equal(recent.length, 1);
  assert.equal(recent[0].item.id, "catalog:quark/analytics/ai/automl");
});

test("DG-84: catalog shelves rank vendors by size and curated entries first; curated filters the grid", () => {
  const entries = [
    catalog("aws/zeta", "Zeta", { curated: false, description: "A service" }),
    catalog("aws/alpha", "Alpha", { curated: false }),
    catalog("aws/beta", "Beta", { curated: true }),
    catalog("quark/cloud", "Quark Cloud", { curated: true }),
    catalog("lucide/box", "Box"),
  ];
  const items = model.catalogBrowseItems(entries);
  const shelves = model.catalogShelves(items, 2);
  assert.deepEqual(
    shelves.map((shelf) => [shelf.vendor, shelf.count, shelf.curatedCount]),
    [
      ["aws", 3, 1],
      ["quark", 1, 1],
    ],
  );
  assert.deepEqual(
    shelves[0].top.map((item) => item.id),
    ["catalog:aws/beta", "catalog:aws/zeta"],
  );
  const curated = model.browseResults(
    items,
    view({ collection: "catalog", curated: true }),
    [],
  );
  assert.deepEqual(
    curated.items.map((hit) => hit.item.id),
    ["catalog:aws/beta", "catalog:quark/cloud"],
  );
  assert.equal(
    model.browseResults(items, view({ collection: "catalog" }), []).total,
    4,
  );
});

test("DG-84: shelves follow the catalog display order, then size", () => {
  const items = model.catalogBrowseItems([
    catalog("aws/a", "A"),
    catalog("aws/b", "B"),
    catalog("quark/cloud", "Cloud"),
    catalog("generic/db", "Database"),
    catalog("sap/hana", "HANA"),
  ]);
  assert.deepEqual(
    model
      .catalogShelves(items, 6, ["quark", "generic", "aws", "sap"])
      .map((shelf) => shelf.vendor),
    ["quark", "generic", "aws", "sap"],
  );
  assert.deepEqual(
    model.catalogShelves(items, 6, ["quark"]).map((shelf) => shelf.vendor),
    ["quark", "aws", "generic", "sap"],
  );
});

test("DG-85: a diagram's shape — zones by depth, nodes, flows — tolerantly and bounded", async () => {
  const yaml = `diagram: "1"
title: Shape
zones:
  - id: aws
    kind: cloud-account
    title: AWS account
    children:
      - id: vpc
        kind: vnet
        children:
          - id: rds
            type: datastore
            ref: catalog/aws/databases/rds
      - id: s3
        icon: aws/s3
  - id: snow
    children:
      - id: wh
nodes:
  - id: okta
    icon: lucide/key
  - id: quark
    ref: catalog/quark/analytics/cloud
flows:
  - okta -> quark: SSO
  - rds -> wh
  - { from: s3, to: wh, label: Load }
  - { "quark -> wh": Query }
  - 7
`;
  const entry = { shape: shapes.shapeOfYaml(yaml) };
  assert.deepEqual(
    entry.shape.zones.map((zone) => [
      zone.id,
      zone.depth,
      zone.marks.map((m) => m.id),
    ]),
    [
      ["aws", 0, ["s3"]],
      ["vpc", 1, ["rds"]],
      ["snow", 0, ["wh"]],
    ],
  );
  assert.deepEqual(entry.shape.nodes, [
    { id: "okta", icon: "lucide/key" },
    { id: "quark", ref: "catalog/quark/analytics/cloud" },
  ]);
  assert.equal(entry.shape.zones[1].marks[0].ref, "catalog/aws/databases/rds");
  assert.equal(entry.shape.flows, 4);
  assert.equal(entry.shape.truncated, false);
  // DG-478: each labelled flow, in each of its written forms, is a search box (id `from->to`,
  // title the label); an unlabelled flow and a malformed entry add none.
  assert.deepEqual(
    fields
      .searchFieldsOfText(yaml, "diagram")
      .boxes.filter((box) => box.id.includes("->")),
    [
      { id: "okta->quark", title: "SSO" },
      { id: "s3->wh", title: "Load" },
      { id: "quark->wh", title: "Query" },
    ],
  );

  const many = `zones:\n${Array.from({ length: 14 }, (_, n) => `  - id: z${n}\n    kind: subnet\n    children:\n      - id: n${n}\n`).join("")}flows: 7\n`;
  const capped = shapes.shapeOfYaml(many);
  assert.equal(capped.zones.length, shapes.SHAPE_MAX_ZONES);
  assert.equal(capped.truncated, true);
  assert.equal(capped.flows, 0, "a malformed flows value counts nothing");
  const broken = shapes.shapeOfYaml("zones: [");
  assert.ok(
    broken === undefined || (broken.zones.length === 0 && broken.flows === 0),
    "a broken document yields no shape or an empty one, never a throw",
  );

  const layout = await imported("home/fingerprint-layout.ts");
  const print = layout.fingerprintLayout(entry.shape);
  assert.deepEqual(
    print.plates.map((plate) => [plate.id, plate.tier, plate.marks.length]),
    [
      ["aws", 0, 1],
      ["vpc", 1, 1],
      ["snow", 0, 1],
    ],
  );
  assert.equal(print.ticks, 4);
  assert.equal(print.moreFlows, 0);
  assert.equal(print.empty, false);
  assert.deepEqual(
    layout.fingerprintLayout(entry.shape),
    print,
    "deterministic",
  );
  const wide = layout.fingerprintLayout({
    zones: [],
    nodes: [],
    flows: 30,
    truncated: false,
  });
  assert.equal(wide.ticks, layout.FINGERPRINT_CAPS.ticks);
  assert.equal(wide.moreFlows, 30 - layout.FINGERPRINT_CAPS.ticks);
  assert.equal(wide.empty, true);
});
