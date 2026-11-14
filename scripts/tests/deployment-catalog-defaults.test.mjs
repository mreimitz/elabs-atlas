// DG-240 — a catalog part's default `artifacts` and `replicas`: both catalog readers keep a valid
// value and report an invalid one, a referencing node inherits what it does not write and its
// own key wins, the inspector never writes an empty replicas, and the managed checks (snapshot,
// response guard) and the published view's catalog accept the same shape.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { HASH, renderSnapshot } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const api = await load("src/server-surface.ts");
const bundled = await load("src/catalog/catalog-merge.ts");
const { NODE_DEF } = await load("src/spec/dialect/definitions.ts");
const { entryFormPatch } = await load("src/spec/dialect/form-spec.ts");
const guards = await load("src/managed/guards.ts");
const { publicCatalogEntry } = await load("src/viewer/manifest.ts");
const local = await import("../../server/catalog-core.mjs");
const { validCatalogSnapshotEntry } =
  await import("../../server/managed/catalog-snapshot.mjs");

const PARTS = `api:
  name: Order API
  icon: lucide/server
  kind: service
  artifacts:
    - { name: order-api, version: 5.2.0 }
    - { name: otel-collector, version: "0.96.0" }
  replicas: 3
bad:
  name: Bad
  icon: lucide/server
  kind: service
  artifacts: [{ name: order-api }]
  replicas: 2.5
`;
const input = {
  index: {},
  iconNames: new Set(["lucide/server"]),
  vendors: {},
  parts: { generic: PARTS },
};
const merged = bundled.mergeCatalog(input);
const entryOf = (catalog, slug) =>
  catalog.entries.find((entry) => entry.name === `generic/${slug}`);
const API_ARTIFACTS = [
  { name: "order-api", version: "5.2.0" },
  { name: "otel-collector", version: "0.96.0" },
];

test("both catalog readers keep a part's artifacts and replicas and report invalid ones", () => {
  const disk = local.mergeCatalog({
    ...input,
    vendors: new Map(),
    parts: new Map(Object.entries(input.parts)),
    hierarchyText: null,
  });
  for (const catalog of [merged, disk]) {
    const api_ = entryOf(catalog, "api");
    assert.deepEqual(api_.part.artifacts, API_ARTIFACTS);
    assert.equal(api_.part.replicas, 3);
    const bad = entryOf(catalog, "bad");
    assert.ok(bad, "an invalid default leaves the entry usable");
    assert.equal(bad.part?.artifacts, undefined);
    assert.equal(bad.part?.replicas, undefined);
    const problems = catalog.problems.join("\n");
    assert.match(
      problems,
      /"bad" has invalid artifacts; .*The artifacts are ignored/,
    );
    assert.match(
      problems,
      /"bad" has an invalid replicas; .*The replicas are ignored/,
    );
  }
  const codes = merged.diagnostics.map((d) => d.code);
  assert.ok(codes.includes("catalog-artifacts-invalid"), codes.join());
  assert.ok(codes.includes("catalog-replicas-invalid"), codes.join());
  assert.deepEqual(
    entryOf(merged, "api").part,
    entryOf(disk, "api").part,
    "local and bundled readers agree",
  );
});

const doc = (extra = "") => `diagram: "1"
nodes:
  - id: a
    ref: catalog/generic/api
${extra}`;
const dataOf = (text) => {
  const checked = api.checkDiagram(text, merged.entries);
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  return checked.spec.nodes.find((node) => node.id === "a").data;
};

test("a node referencing the part inherits its artifacts and replicas", () => {
  const data = dataOf(doc());
  assert.deepEqual(data.artifacts, API_ARTIFACTS);
  assert.equal(data.replicas, 3);
});

test("the node's own artifacts and replicas win, and artifacts: [] draws none", () => {
  const own = dataOf(
    doc(`    replicas: 5
    artifacts: [{ name: mine, version: "1" }]
`),
  );
  assert.deepEqual(own.artifacts, [{ name: "mine", version: "1" }]);
  assert.equal(own.replicas, 5);
  const empty = dataOf(doc("    artifacts: []\n"));
  assert.ok(!empty.artifacts?.length, "an explicit empty list overrides");
  assert.equal(empty.replicas, 3, "the unwritten replicas is still inherited");
});

test("emptying an inherited replicas in the inspector removes the key, never writes an empty value", () => {
  const supplied = new Set(["replicas", "badges"]);
  assert.deepEqual(
    entryFormPatch(NODE_DEF, { replicas: 3 }, { replicas: "" }, supplied),
    { replicas: undefined },
  );
  // A list keeps its written empty override.
  assert.deepEqual(
    entryFormPatch(NODE_DEF, { badges: ["x"] }, { badges: [] }, supplied),
    { badges: [] },
  );
});

const entry = (part) => ({
  name: "generic/api",
  vendor: "generic",
  slug: "api",
  label: "Order API",
  tags: [],
  aliases: [],
  icon: "lucide/server",
  curated: false,
  part,
});
const GOOD = [
  { artifacts: API_ARTIFACTS, replicas: 3 },
  { subtitle: "s", badges: ["b"], replicas: 999 },
  { artifacts: [{ name: "a", version: "1" }] },
];
const BAD = [
  { artifacts: [] },
  {
    artifacts: Array.from({ length: 9 }, () => ({ name: "a", version: "1" })),
  },
  { artifacts: [{ name: "a" }] },
  { artifacts: [{ name: "", version: "1" }] },
  { artifacts: [{ name: "a", version: 1 }] },
  { artifacts: [{ name: "a", version: "1", extra: "x" }] },
  { replicas: 0 },
  { replicas: 1000 },
  { replicas: 2.5 },
  { replicas: "3" },
  { other: 1 },
];
const snapshotOf = (part) =>
  renderSnapshot(undefined, {
    catalog: [
      {
        reference: "catalog/generic/api",
        requestedReferences: ["catalog/generic/api"],
        catalogEntry: entry(part),
        metadataHash: HASH,
        adapterVersion: "atlas-catalog-v1",
        iconIndexHash: HASH,
      },
    ],
  });

test("the stored snapshot check and the response guard accept the same part shape", () => {
  for (const part of GOOD) {
    assert.equal(
      validCatalogSnapshotEntry(entry(part)),
      true,
      JSON.stringify(part),
    );
    assert.doesNotThrow(
      () => guards.parseRenderSnapshot(snapshotOf(part)),
      JSON.stringify(part),
    );
  }
  for (const part of BAD) {
    assert.equal(
      validCatalogSnapshotEntry(entry(part)),
      false,
      JSON.stringify(part),
    );
    assert.throws(
      () => guards.parseRenderSnapshot(snapshotOf(part)),
      undefined,
      JSON.stringify(part),
    );
  }
});

test("the published view's catalog keeps a part's artifacts and replicas", () => {
  const published = publicCatalogEntry(entryOf(merged, "api"));
  assert.deepEqual(published.part.artifacts, API_ARTIFACTS);
  assert.equal(published.part.replicas, 3);
});
