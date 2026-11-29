// A neutral pack check: the catalog merge takes the icon sets it gives no vendor entries from
// the pack's `picker` sets (DG-352), not from an organization's set name. The neutral pack has
// none, so every icon set is a shelf; a set passed in as shelfless is skipped.
import assert from "node:assert/strict";
import { test } from "node:test";
import { core } from "@atlas/pack-test-kit";

const { mergeCatalog } = await core("catalog-core");

const input = (extra = {}) => ({
  index: {},
  iconNames: new Set(["acme-generic/apps", "aws/s3"]),
  vendors: new Map(),
  parts: new Map(),
  hierarchyText: null,
  ...extra,
});
const names = (catalog) =>
  [...(catalog.entries?.values?.() ?? catalog.entries ?? [])].map(
    (entry) => entry.name,
  );

test("without picker sets every icon set gets vendor entries", () => {
  assert.deepEqual(names(mergeCatalog(input())).sort(), [
    "acme-generic/apps",
    "aws/s3",
  ]);
});

test("a shelfless icon set's icons get no vendor entry", () => {
  assert.deepEqual(
    names(mergeCatalog(input({ shelflessIconSets: ["acme-generic"] }))),
    ["aws/s3"],
  );
});
