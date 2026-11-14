/**
 * DG-192: what the ⌘K palette lists — its groups in a fixed order, at most five rows each until
 * "Show all", one row per item however many sources name it, the actions the query reaches, and
 * where the title holds the typed words.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const model = (
  await runnerImport(`${root}/src/shell/palette-model.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const doc = (id, group, title, extra = {}) => ({ id, group, title, ...extra });
const titles = (group) => group.rows.map((row) => row.entry.title);

test("groups keep their fixed order and empty groups are left out", () => {
  const groups = model.paletteGroups(
    [
      doc("t1", "comments", "Comment by Eve on Orders"),
      doc("c1", "catalog", "Orders queue"),
      doc("f1", "folders", "Orders team"),
      doc("d1", "diagrams", "Orders flow"),
      doc("m1", "documents", "Orders notes"),
      doc("a1", "actions", "New diagram"),
    ],
    "",
  );
  assert.deepEqual(
    groups.map((group) => group.id),
    ["actions", "diagrams", "documents", "folders", "catalog", "comments"],
  );
  // DG-216: comment threads list last.
  assert.deepEqual(model.PALETTE_GROUPS, [
    "actions",
    "diagrams",
    "documents",
    "stories",
    "projects",
    "images",
    "components",
    "products",
    "folders",
    "catalog",
    "comments",
  ]);
});

test("a group shows five rows, counts the rest for Show all, and shows all once expanded", () => {
  const entries = Array.from({ length: 8 }, (_, i) =>
    doc(`d${i}`, "diagrams", `Payments ${i}`),
  );
  const [cut] = model.paletteGroups(entries, "payments");
  assert.equal(model.PALETTE_GROUP_LIMIT, 5);
  assert.deepEqual(titles(cut), [
    "Payments 0",
    "Payments 1",
    "Payments 2",
    "Payments 3",
    "Payments 4",
  ]);
  assert.equal(cut.hidden, 3);
  const [all] = model.paletteGroups(entries, "payments", new Set(["diagrams"]));
  assert.equal(all.rows.length, 8);
  assert.equal(all.hidden, 0);
  // Exactly five: no Show all row.
  const [five] = model.paletteGroups(entries.slice(0, 5), "");
  assert.equal(five.hidden, 0);
});

test("an item named by a tab, a recent and a search hit is one row, the first one listed", () => {
  const groups = model.paletteGroups(
    [
      doc("doc:1", "diagrams", "Lakehouse"),
      doc("doc:2", "diagrams", "Lake notes"),
      doc("doc:1", "diagrams", "Lakehouse (stale)"),
      doc("doc:1", "diagrams", "Lakehouse", { matched: true }),
    ],
    "lake",
  );
  assert.deepEqual(titles(groups[0]), ["Lakehouse", "Lake notes"]);
  // A duplicate that does not pass the filter does not hold the id: the passing one is listed.
  const [late] = model.paletteGroups(
    [
      doc("doc:3", "diagrams", "Unrelated"),
      doc("doc:3", "diagrams", "Unrelated", { matched: true }),
    ],
    "orders",
  );
  assert.deepEqual(titles(late), ["Unrelated"]);
});

test("actions filter with the query: 'new d' lists New diagram and New document", () => {
  const actions = [
    doc("action:new-diagram", "actions", "New diagram", {
      keywords: ["create"],
    }),
    doc("action:new-document", "actions", "New document", {
      keywords: ["create", "markdown"],
    }),
    doc("action:new-folder", "actions", "New folder", { keywords: ["create"] }),
    doc("action:settings", "actions", "Settings", {
      keywords: ["preferences"],
    }),
    doc("action:theme", "actions", "Switch theme", {
      keywords: ["dark", "light"],
    }),
  ];
  const [group] = model.paletteGroups(actions, "new d");
  assert.deepEqual(titles(group), ["New diagram", "New document"]);
  assert.deepEqual(titles(model.paletteGroups(actions, "dark")[0]), [
    "Switch theme",
  ]);
  assert.deepEqual(model.paletteGroups(actions, "zzz"), []);
});

test("the title's matched words are highlighted, merged and in order", () => {
  assert.deepEqual(model.titleRanges("New diagram", ["new", "d"]), [
    { start: 0, end: 3 },
    { start: 4, end: 5 },
  ]);
  assert.deepEqual(model.titleRanges("Orders queue", ["der", "orders"]), [
    { start: 0, end: 6 },
  ]);
  assert.deepEqual(model.titleRanges("Lakehouse", ["zzz"]), []);
  // A longer word matches inside a word, as the sidebar's search did; a short one only at a start.
  assert.deepEqual(model.titleRanges("Lakehouse", ["house"]), [
    { start: 4, end: 9 },
  ]);
  assert.deepEqual(model.titleRanges("New folder", ["d"]), []);
  const [group] = model.paletteGroups(
    [doc("d", "diagrams", "Payments platform")],
    "plat",
  );
  assert.deepEqual(group.rows[0].ranges, [{ start: 9, end: 13 }]);
});

test("DG-256: a product's file lists in Products, after Components and before Folders", () => {
  assert.equal(model.documentGroup("product"), "products");
  assert.equal(model.documentGroup("project"), "projects");
  const groups = model.paletteGroups(
    [
      doc("f1", "folders", "Orders product"),
      doc("p1", "products", "Orders product"),
    ],
    "orders",
  );
  assert.deepEqual(
    groups.map((group) => group.id),
    ["products", "folders"],
  );
});

test("documents group by kind; folders read top-down", () => {
  assert.equal(model.documentGroup("doc"), "documents");
  assert.equal(model.documentGroup("story"), "stories");
  assert.equal(model.documentGroup("image"), "images");
  assert.equal(model.documentGroup("component"), "components");
  assert.equal(model.documentGroup("architecture", true), "components");
  assert.equal(model.documentGroup("architecture"), "diagrams");
  assert.equal(model.documentGroup(undefined), "diagrams");
  assert.equal(model.documentGroup("catalog-entry"), "catalog");
  const folders = [
    { id: "a", parentId: null, name: "Personal" },
    { id: "b", parentId: "a", name: "Diagrams" },
    { id: "c", parentId: "b", name: "Payments" },
  ];
  assert.deepEqual(model.folderTrail("c", folders), [
    "Personal",
    "Diagrams",
    "Payments",
  ]);
  assert.deepEqual(model.folderTrail(null, folders), []);
});

// An asset must be discoverable under the same kind the library and editor name.
test("distinct asset kinds keep their own result sections rather than masquerading as Documents", () => {
  const kinds = ["doc", "story", "project", "image", "product", "component"];
  const entries = kinds.map((kind) =>
    doc(kind, model.documentGroup(kind), `Plan ${kind}`),
  );
  assert.deepEqual(
    model.paletteGroups(entries, "plan").map((group) => ({
      id: group.id,
      assets: group.rows.map((r) => r.entry.id),
    })),
    [
      { id: "documents", assets: ["doc"] },
      { id: "stories", assets: ["story"] },
      { id: "projects", assets: ["project"] },
      { id: "images", assets: ["image"] },
      { id: "components", assets: ["component"] },
      { id: "products", assets: ["product"] },
    ],
  );
});
