/**
 * DG-202: the icon browser's model (owner decisions 2026-10-27). A catalog search ranks name-start
 * and alias matches first, so "s3" finds Amazon Simple Storage Service (alias S3) first in the
 * bundled catalog, in the reference picker's Icons view, the source completion and the explorer's
 * vendor search alike. A tile inserts the same directive as the picker's list row. Recent holds
 * the catalog entries a person inserted, newest first, per account.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  },
};

const m = (
  await runnerImport(
    `${root}scripts/tests/helpers/catalog-icon-browser-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
const search = m;
const { BUNDLED_CATALOG } = m;
const model = m;
const recent = m;
const icons = m;
const items = m;
const accounts = m;
const explorer = m;

const S3 = "aws/storage/simple-storage-service";
const catalog = BUNDLED_CATALOG.entries;
const pickable = model.pickableCatalogEntries(catalog);

test("ranks: the name or an alias starting with the query, then a word of the name, then anywhere", () => {
  const entry = {
    label: "Amazon Simple Storage Service",
    name: "aws/simple-storage-service",
    aliases: ["S3"],
    tags: ["objects"],
  };
  assert.equal(search.iconMatchRank(entry, ""), 0);
  assert.equal(search.iconMatchRank(entry, "amaz"), 0);
  assert.equal(search.iconMatchRank(entry, " s3 "), 0, "alias, any case");
  assert.equal(search.iconMatchRank(entry, "stor"), 1, "a word of the name");
  assert.equal(search.iconMatchRank(entry, "torage"), 2, "inside the name");
  assert.equal(search.iconMatchRank(entry, "object"), 2, "a tag");
  assert.equal(search.iconMatchRank(entry, "glacier"), null);
  const ranked = search.rankIconMatches(
    [
      { label: "Beta storage", name: "x/b" },
      { label: "Restore", name: "x/r" },
      { label: "Storage", name: "x/s" },
      { label: "Another storage", name: "x/a" },
    ],
    "stor",
  );
  assert.deepEqual(
    ranked.map((item) => item.name),
    ["x/s", "x/b", "x/a", "x/r"],
    "rank first, then the order given",
  );
});

test('"s3" puts Amazon Simple Storage Service first in the bundled catalog', () => {
  const entry = catalog.find((e) => e.name === S3);
  assert.ok(entry, "the bundled catalog has the entry");
  assert.ok(entry.aliases.includes("S3"), "the catalog data carries the alias");
  const found = search.rankIconMatches(pickable, "s3");
  assert.equal(found[0]?.name, S3);
  assert.ok(found.length > 1, "other S3 entries follow");
});

test("the source completion's catalog candidates are ranked the same way", async () => {
  const reads = { client: {}, catalog: async () => catalog };
  const found = await items.loadCandidates(
    reads,
    "catalog",
    "s3",
    new AbortController().signal,
  );
  assert.equal(found[0]?.ref, `catalog/${S3}`);
});

test("a tile inserts the same directive as the picker's list row", () => {
  const entry = catalog.find((e) => e.name === S3);
  const rows = model.catalogTree(catalog).flatMap(function leaves(node) {
    return node.children ? node.children.flatMap(leaves) : [node];
  });
  const row = rows.find((node) => node.pick?.name === S3);
  assert.ok(row, "the list offers the entry");
  const tile = model.catalogPick(entry);
  const line = (pick) =>
    model.directiveLine(model.directiveFor(pick, model.defaultForm(pick)));
  assert.equal(line(tile), line(row.pick));
  assert.equal(line(tile), `::catalog{ref="catalog/${S3}"}`);
});

test("the Icons view: Recent first in the order used, both narrowed by vendor and search", () => {
  const entries = [...pickable].sort((a, b) => a.label.localeCompare(b.label));
  const used = [S3, "acme/insight", "aws/lambda", "gone/nowhere"];
  const all = icons.iconSections(entries, used, "all", "");
  assert.deepEqual(
    all.map((section) => section.id),
    ["recent", "all"],
  );
  const known = new Set(entries.map((e) => e.name));
  assert.deepEqual(
    all[0].entries.map((e) => e.name),
    used.filter((name) => known.has(name)),
  );
  const aws = icons.iconSections(entries, used, "aws", "s3");
  assert.deepEqual(
    aws[0].entries.map((e) => e.name),
    [S3],
  );
  assert.equal(aws[1].entries[0]?.name, S3);
  assert.ok(aws[1].entries.every((e) => e.vendor === "aws"));
  assert.ok(!icons.iconVendors(entries).includes("lucide"));
});

test("recent icons: inserted catalog entries, newest first, per account, capped", () => {
  accounts.setStorageAccount(null);
  recent.rememberIcon(S3);
  assert.deepEqual(recent.recentIcons(), [], "nothing without an account");
  accounts.setStorageAccount({ tenantId: "t1", id: "a" });
  recent.rememberIcon(S3);
  recent.rememberIcon("aws/lambda");
  recent.rememberIcon(S3);
  recent.rememberIcon("Not A Name");
  assert.deepEqual(recent.recentIcons(), [S3, "aws/lambda"]);
  accounts.setStorageAccount({ tenantId: "t1", id: "b" });
  assert.deepEqual(recent.recentIcons(), [], "another account's list");
  for (let i = 0; i < 20; i += 1) recent.rememberIcon(`v/icon-${i}`);
  assert.equal(recent.recentIcons().length, recent.RECENT_ICONS_LIMIT);
  assert.equal(recent.recentIcons()[0], "v/icon-19");
  assert.equal(
    recent.insertedIcon({
      name: "catalog",
      attributes: { ref: `catalog/${S3}` },
    }),
    S3,
  );
  assert.equal(
    recent.insertedIcon({ name: "diagram", attributes: { ref: "ws:x" } }),
    null,
  );
  accounts.setStorageAccount(null);
});

test("the explorer's vendor search covers the vendor's folders, best match first", () => {
  const listing = {
    roots: BUNDLED_CATALOG.roots ?? [],
    labels: {},
    folders: {},
    entries: new Map(catalog.map((e) => [e.name, e])),
    loaded: true,
    error: null,
  };
  assert.equal(explorer.catalogIconVendor(listing, "aws"), "aws");
  assert.equal(explorer.catalogIconVendor(listing, null), null);
  assert.equal(explorer.catalogIconVendor(listing, "design"), null);
  const found = explorer.catalogVendorSearch(listing, "aws", "s3");
  assert.equal(found[0]?.id, S3);
  assert.ok(found.every((item) => item.entry.vendor === "aws"));
  assert.equal(found[0].kind, "catalog-entry");
});
