/**
 * DG-200 — the Explorer's catalog list: "Catalog columns in the Explorer list: Name, Entries,
 * Vendor, Kind", and "The Explorer at Public › Catalog shows an entry count for every vendor row".
 * The count is every entry filed in the folder or below it; an entry row has no count, and the
 * list swaps its Owner, Created, Updated and Status columns for these only where it lists the
 * catalog (other folders keep theirs).
 */
// First: the client-only stores render with their client snapshot.
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage ??= {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/explorer-keys-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const entry = (vendor, slug, folder) => ({
  name: `${vendor}/${slug}`,
  vendor,
  slug,
  folder,
  label: slug,
  tags: [],
  aliases: [],
  icon: `${vendor}/${slug}`,
  curated: true,
});

const catalog = {
  roots: [{ id: "acme" }, { id: "aws" }, { id: "azure" }],
  labels: { acme: "Acme", aws: "AWS", azure: "Azure" },
  folders: { "aws/storage": "Storage" },
  entries: new Map(
    [
      entry("acme", "insight"),
      entry("aws", "s3", "aws/storage"),
      entry("aws", "ebs", "aws/storage"),
      entry("aws", "lambda"),
    ].map((e) => [e.name, e]),
  ),
  loaded: true,
  error: null,
};

const vendorRow = (id) => ({
  kind: "catalog-folder",
  id,
  catalog: { id, name: id, vendor: id },
});

test("every vendor row has an entry count and its vendor's name", () => {
  const rows = Object.fromEntries(
    ["acme", "aws"].map((id) => [
      id,
      ui.catalogRowFacts(catalog, vendorRow(id)),
    ]),
  );
  assert.deepEqual(rows.acme, { entries: 1, vendor: "Acme" });
  // Entries in the vendor's folders count too.
  assert.deepEqual(rows.aws, { entries: 3, vendor: "AWS" });
  // A vendor with no entry has a count, 0, not a dash.
  assert.equal(ui.catalogRowFacts(catalog, vendorRow("azure")).entries, 0);
});

test("the Catalog lists its vendors and no Document artwork folder (owner decision 2026-11-19)", () => {
  // Document artwork lives only in Design › Artwork; the Catalog no longer mirrors it.
  const ids = ui.catalogVendorItems(catalog).map((item) => item.id);
  assert.deepEqual(ids, ["acme", "aws"]);
  assert.ok(!ids.includes("design"));
});

test("a catalog folder counts the entries at and below it; an entry has none", () => {
  const folder = {
    kind: "catalog-folder",
    id: "aws/storage",
    catalog: { id: "aws/storage", name: "Storage", vendor: "aws" },
  };
  assert.deepEqual(ui.catalogRowFacts(catalog, folder), {
    entries: 2,
    vendor: "AWS",
  });
  const item = {
    kind: "catalog-entry",
    id: "aws/s3",
    entry: catalog.entries.get("aws/s3"),
  };
  assert.deepEqual(ui.catalogRowFacts(catalog, item), {
    entries: null,
    vendor: "AWS",
  });
});

test("other items have no catalog facts, so other folders keep their columns", () => {
  assert.equal(
    ui.catalogRowFacts(catalog, { kind: "folder", id: "f", folder: {} }),
    null,
  );
});

test("the list draws Entries and Vendor headers only for a catalog listing", () => {
  const source = readFileSync(
    `${root}src/explorer/explorer-browser.tsx`,
    "utf8",
  );
  assert.match(source, /catalogRow \? \(/);
  assert.match(source, /EXPLORER_LABELS\.entriesColumn/);
  assert.match(source, /data-slot="catalog-entries"/);
  // The other folders' columns stay under the non-catalog branch.
  assert.match(source, /sortKey="owner"/);
});
