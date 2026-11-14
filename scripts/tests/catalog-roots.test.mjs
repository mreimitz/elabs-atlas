// Catalog roots: the display-only top level of `.folders.yaml` (a vendor, Generic, Vendors).
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import { layeredCatalogTexts } from "../../server/pack-catalog-files.mjs";
import {
  catalogRoots,
  validateHierarchy,
} from "../../server/catalog-hierarchy.mjs";

const base = { version: 1, folders: {}, entries: {} };

test("listed vendor roots come first and the group root holds every other vendor", () => {
  const roots = catalogRoots(
    {
      roots: [
        { id: "acme" },
        { id: "generic", label: "Generic" },
        { id: "vendors", label: "Vendors", group: true },
      ],
      labels: { acme: "Acme", aws: "AWS", azure: "Microsoft Azure" },
    },
    ["snowflake", "aws", "generic", "acme", "azure"],
  );
  assert.deepEqual(
    roots.map(({ id, label, group }) => ({ id, label, group })),
    [
      { id: "acme", label: "Acme", group: false },
      { id: "generic", label: "Generic", group: false },
      { id: "vendors", label: "Vendors", group: true },
    ],
  );
  // Sorted by display label: "AWS" < "Microsoft Azure" < "snowflake".
  assert.deepEqual(roots[2].vendors, ["aws", "azure", "snowflake"]);
});

test("without roots the vendors stay flat; a group id that is a vendor shows as that vendor", () => {
  assert.deepEqual(
    catalogRoots({}, ["b", "a"]).map((r) => [r.id, r.group]),
    [
      ["a", false],
      ["b", false],
    ],
  );
  const roots = catalogRoots({ roots: [{ id: "aws", group: true }] }, [
    "aws",
    "gcp",
  ]);
  assert.deepEqual(
    roots.map((r) => [r.id, r.group, r.vendors]),
    [
      ["aws", false, ["aws"]],
      ["gcp", false, ["gcp"]],
    ],
  );
  // A listed root with no entries is not shown.
  assert.deepEqual(
    catalogRoots({ roots: [{ id: "missing" }] }, ["aws"]).map((r) => r.id),
    ["aws"],
  );
});

test("roots and labels are validated", () => {
  const bad = [
    { roots: {} },
    { roots: [{ id: "Bad" }] },
    { roots: [{ id: "lucide" }] },
    { roots: [{ id: "a" }, { id: "a" }] },
    {
      roots: [
        { id: "a", group: true },
        { id: "b", group: true },
      ],
    },
    { roots: [{ id: "a", label: "x/y" }] },
    { roots: [{ id: "a", group: "yes" }] },
    { labels: [] },
    { labels: { aws: "" } },
    { labels: { "a/b": "AB" } },
  ];
  for (const extra of bad)
    assert.throws(
      () => validateHierarchy({ ...base, ...extra }),
      JSON.stringify(extra),
    );
  assert.doesNotThrow(() =>
    validateHierarchy({
      ...base,
      roots: [{ id: "acme" }, { id: "vendors", label: "Vendors", group: true }],
      labels: { aws: "AWS" },
    }),
  );
});

test("the shipped catalog puts Generic, then every third-party vendor under Vendors", async () => {
  const hierarchy = validateHierarchy(
    // DG-347: the shipped layout is catalog/.folders.yaml with the active pack's layout over it.
    parse((await layeredCatalogTexts()).hierarchy),
  );
  const roots = catalogRoots(hierarchy, ["generic", "aws", "snowflake"]);
  assert.deepEqual(
    roots.map((r) => r.id),
    ["generic", "vendors"],
  );
  assert.deepEqual(roots[1].vendors, ["aws", "snowflake"]);
  // Every protocol sits under generic/protocols.
  for (const [name, folder] of Object.entries(hierarchy.entries))
    if (folder.startsWith("generic/protocols"))
      assert.ok(name.startsWith("generic/"), name);
  assert.ok(hierarchy.folders["generic/protocols"]);
});
