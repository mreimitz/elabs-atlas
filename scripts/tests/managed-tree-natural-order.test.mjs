// GitHub #18 (owner 2026-11-06): "The left side tree should be sorted properly numeric and
// alphabetic." The sidebar tree listed a folder's subfolders and documents in the server's order,
// which pages by id, so "02_Current, 10_MockData, 04_Functional" came out shuffled. Every tree
// now sorts by name in natural order (case-blind, "2" before "10"), keeping the fixed area
// folders first in their fixed order. The server's workspace_tree order is pinned in
// scripts/tests/managed-mcp.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  naturalCompare as serverCompare,
  naturalPathCompare,
} from "../../server/managed/natural-order.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const areas = await load("src/managed/areas.ts");
const collections = await load("src/managed/library-collections.ts");
const sharedTree = await load("src/managed/shared-tree.ts");
const natural = await load("src/spec/natural-order.ts");

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const AT = "2026-11-06T10:00:00.000Z";
const folder = (n, name, slot) => ({
  id: id(n),
  parentId: id(1),
  name,
  accessMode: "inherited",
  ownerIds: [],
  etag: `"f${n}"`,
  ...(slot ? { slot } : {}),
});
const doc = (n, title) => ({
  id: id(100 + n),
  folderId: id(1),
  title,
  kind: "diagram",
});

// The order of the owner's screenshot: the server's (by id), not by name.
const SCREENSHOT = [
  "02_Current_State_Analysis",
  "10_MockData",
  "04_Functional_Requirements",
  "07_Testing_and_QA",
  "09_Appendices",
  "05_Technical_Specifications",
  "06_Data_Requirements",
  "11_Illustrations",
  "08_Change_Management",
  "03_Business_Requirements",
  "01_Project_Governance",
];

test("a folder's subfolders come by name, digits by value, case-blind", () => {
  const listed = SCREENSHOT.map((name, i) => folder(10 + i, name));
  assert.deepEqual(
    areas.fixedFirst(listed).map((f) => f.name),
    [...SCREENSHOT].sort(),
  );
  const mixed = [
    folder(1, "Plan 10"),
    folder(2, "beta"),
    folder(3, "Plan 2"),
    folder(4, "Alpha"),
    folder(5, "_spike"),
  ];
  assert.deepEqual(
    areas.fixedFirst(mixed).map((f) => f.name),
    ["_spike", "Alpha", "beta", "Plan 2", "Plan 10"],
  );
});

test("the fixed area folders keep their fixed order ahead of the named ones", () => {
  const listed = [
    folder(1, "Zoo"),
    folder(2, "Templates", "public-templates"),
    folder(3, "Assets", "public-assets"),
    folder(4, "Archive"),
    folder(5, "Products", "public-products"),
  ];
  assert.deepEqual(
    areas.fixedFirst(listed).map((f) => f.name),
    ["Products", "Assets", "Templates", "Archive", "Zoo"],
  );
});

test("a folder's documents come by title in natural order", () => {
  const listed = [
    doc(1, "qbit-engine-anatomy"),
    doc(2, "QTC Hybrid Architecture"),
    doc(3, "Step 10"),
    doc(4, "hsbc-qbit-open-lakehouse"),
    doc(5, "Step 2"),
  ];
  assert.deepEqual(
    collections.sidebarDocuments({}, listed).map((d) => d.title),
    [
      "hsbc-qbit-open-lakehouse",
      "qbit-engine-anatomy",
      "QTC Hybrid Architecture",
      "Step 2",
      "Step 10",
    ],
  );
  // The listing it was given stays as it was.
  assert.equal(listed[0].title, "qbit-engine-anatomy");
});

test("the person's own Shared with me folders come in natural order", () => {
  const own = (n, name) => ({
    id: id(n),
    parentId: null,
    name,
    createdAt: AT,
    updatedAt: AT,
    etag: `"e${n}"`,
  });
  const built = sharedTree.buildSharedTree(
    [],
    [own(1, "Customer 10"), own(2, "customer 9"), own(3, "Archive")],
  );
  assert.deepEqual(
    built.folders.map((node) => node.folder.name),
    ["Archive", "customer 9", "Customer 10"],
  );
});

test("the browser and the server compare names alike", () => {
  const names = ["b", "A", "a", "10", "9", "x10", "X9", "Été", "ete"];
  assert.deepEqual(
    [...names].sort(natural.naturalCompare),
    [...names].sort(serverCompare),
  );
  // Equal names fall back to code points, so the order does not depend on the input's.
  assert.deepEqual([...names].sort(natural.naturalCompare).slice(0, 2), [
    "9",
    "10",
  ]);
  assert.equal(natural.naturalCompare("Atlas", "atlas") < 0, true);
  // A folder's children follow it before its next sibling, each level in natural order.
  assert.deepEqual(
    ["P/Plan 10", "P/Plan 2/x", "P/Plan 2", "P"].sort(naturalPathCompare),
    ["P", "P/Plan 2", "P/Plan 2/x", "P/Plan 10"],
  );
});
