/**
 * DG-492: the pure parts of the reader's Home: a Continue reading row's end state ("Updated
 * since you read it" or the date of the last read) and the Products tiles (top products then
 * their direct sub-products, at most five, none for an empty tree). No React, no network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/src/managed/home/reader-model.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const NOW = new Date(2026, 10, 30, 14, 0, 0);
const item = (over = {}) => ({
  documentId: "d1",
  kind: "doc",
  title: "Runbook",
  folderId: "f1",
  place: "Public/Assets",
  lastAction: "opened",
  at: new Date(2026, 10, 21, 9, 0, 0).toISOString(),
  unseen: false,
  unpublishedChanges: false,
  changedSinceVisit: false,
  owner: { id: "u2", displayName: "Alice" },
  ...over,
});

test("a row changed since the read says so, and nothing else at its end", () => {
  const row = ui.continueReadingRow(item({ changedSinceVisit: true }), NOW);
  assert.equal(row.state, "Updated since you read it");
  assert.equal(row.changed, true);
  assert.equal(row.owner, "Alice");
});

test("an unchanged row ends in the date of the last read", () => {
  const row = ui.continueReadingRow(item(), NOW);
  assert.equal(row.state, "Read Nov 21");
  assert.equal(row.changed, false);
});

test("a row without an owner is the person's own", () => {
  assert.equal(
    ui.continueReadingRow(item({ owner: undefined }), NOW).owner,
    "You",
  );
});

const product = (id, name, children = []) => ({
  folderId: `f-${id}`,
  documentId: id,
  name,
  children: children.map((c) => product(c, c)),
});

test("tiles are the top products then their direct sub-products, in tree order", () => {
  const tree = [
    product("a", "Cloud platform", ["a1", "a2"]),
    {
      folderId: "g",
      name: "Group",
      group: true,
      children: [product("b", "Edge")],
    },
  ];
  assert.deepEqual(
    ui.productTiles(tree).map((t) => [t.documentId, t.place]),
    [
      ["a", "Product"],
      ["a1", "In Cloud platform"],
      ["a2", "In Cloud platform"],
      ["b", "Product"],
    ],
  );
});

test("at most five tiles, the first five in tree order", () => {
  const tree = ["a", "b", "c", "d", "e", "f", "g"].map((id) =>
    product(id, id, [`${id}1`]),
  );
  const ids = ui.productTiles(tree).map((t) => t.documentId);
  assert.deepEqual(ids, ["a", "a1", "b", "b1", "c"]);
});

test("an empty tree gives no tile", () => {
  assert.deepEqual(ui.productTiles([]), []);
});

test("Continue reading draws at most four rows, in the recent read's order", () => {
  const items = ["a", "b", "c", "d", "e", "f"];
  assert.deepEqual(ui.continueReadingRows(items), ["a", "b", "c", "d"]);
  assert.deepEqual(ui.continueReadingRows(["a", "b"]), ["a", "b"]);
});
