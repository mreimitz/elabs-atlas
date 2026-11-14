/**
 * DG-136 step 4: the client asset-kind registry and the listing helpers that read it. The kind
 * list is compared with the API contract (not the server registry); a Document lists with the
 * diagrams and is labelled "Document"; what diagrams, components and catalog entries produce is
 * pinned unchanged. Pure modules only: no browser, no request.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const kinds = await load("src/managed/asset-kinds.ts");
const collections = await load("src/managed/library-collections.ts");
const landing = await load("src/managed/managed-landing.ts");
const browse = await load("src/home/browser-model.ts");
const results = await load("src/home/browser-results.tsx");
const profileFolder = await load("src/managed/profile/profile-folder.ts");

const contract = JSON.parse(
  await readFile(`${root}schema/managed-api.v1.json`, "utf8"),
);
const contractKinds = contract.components.schemas.Document.properties.kind.enum;

const FOLDERS = [
  { id: "pr", name: "Personal" },
  // DG-297: Personal has no fixed folders; folders named like the old ones are ordinary.
  { id: "pd", name: "Diagrams", parentId: "pr" },
  { id: "pc", name: "Components", parentId: "pr" },
  { id: "pub", name: "Public", slot: "public-root" },
  // DG-298: the former Public Components is an ordinary folder under Assets.
  { id: "puba", name: "Assets", slot: "public-assets", parentId: "pub" },
  { id: "pubc", name: "Components", parentId: "puba" },
  { id: "pt", name: "Templates", slot: "public-templates", parentId: "pub" },
  { id: "cat", name: "Catalog", slot: "catalog-root", parentId: null },
];

test("the registry covers exactly the contract's document kinds", () => {
  assert.deepEqual([...kinds.ASSET_KIND_IDS].sort(), [...contractKinds].sort());
  for (const id of contractKinds) assert.equal(kinds.ASSET_KINDS[id].id, id);
  assert.ok(Object.isFrozen(kinds.ASSET_KINDS));
  assert.ok(Object.isFrozen(kinds.ASSET_KINDS.doc));
});

test("labels, plurals, facts and icons per kind", () => {
  const label = (k) => kinds.kindLabel(k);
  assert.deepEqual(
    ["diagram", "component", "catalog-entry", "doc", "image"].map(label),
    ["Diagram", "Component", "Catalog entry", "Document", "Image"],
  );
  assert.deepEqual(
    ["diagram", "component", "catalog-entry", "doc", "image"].map(
      kinds.kindPlural,
    ),
    ["Diagrams", "Components", "Catalog entries", "Documents", "Images"],
  );
  // DG-221: the Presentation kinds (the story kinds since DG-287), listed where they are stored.
  assert.deepEqual(["story", "story-template"].map(label), [
    "Story",
    "Story template",
  ]);
  assert.deepEqual(["story", "story-template"].map(kinds.kindPlural), [
    "Stories",
    "Story templates",
  ]);
  // DG-260: a project's profile, listed as its folder's page.
  assert.equal(label("project"), "Project");
  assert.equal(kinds.kindPlural("project"), "Projects");
  const opens = new Set(["diagram", "component"]);
  assert.deepEqual(
    contractKinds.map((k) => kinds.opensInDiagramEditor(k)),
    contractKinds.map((k) => opens.has(k)),
  );
  assert.deepEqual(
    contractKinds.map((k) => kinds.isCatalogKind(k)),
    contractKinds.map((k) => k === "catalog-entry"),
  );
  assert.equal(kinds.opensInDiagramEditor("project"), false);
  assert.equal(kinds.isCatalogKind("project"), false);
  for (const other of ["diagram", "doc", "image", "story"])
    assert.notEqual(kinds.kindListIcon("project"), kinds.kindListIcon(other));
  assert.notEqual(kinds.kindListIcon("story"), kinds.kindListIcon("diagram"));
  assert.notEqual(kinds.kindListIcon("story"), kinds.kindListIcon("doc"));
  assert.notEqual(
    kinds.kindListIcon("story-template"),
    kinds.kindListIcon("story"),
  );
  // DG-145: an Image asset has its own glyph, in lists too.
  assert.notEqual(kinds.kindListIcon("image"), kinds.kindListIcon("diagram"));
  assert.notEqual(kinds.kindListIcon("image"), kinds.kindListIcon("doc"));
  assert.equal(kinds.kindIcon("image"), kinds.kindListIcon("image"));
  // DG-286 (acceptance check 15): every kind lists with its own icon, the one it shows
  // everywhere else; a Document still differs from a diagram.
  for (const k of kinds.ASSET_KIND_IDS)
    assert.equal(kinds.kindListIcon(k), kinds.kindIcon(k), k);
  assert.deepEqual(
    [
      kinds.kindListIcon("diagram").displayName,
      kinds.kindListIcon("component").displayName,
    ],
    ["FileBox", "Boxes"],
  );
  const shared = kinds.kindListIcon("diagram");
  assert.notEqual(kinds.kindListIcon("doc"), shared);
  assert.notEqual(kinds.kindIcon("doc"), kinds.kindIcon("diagram"));
  assert.notEqual(kinds.kindIcon("component"), kinds.kindIcon("diagram"));
});

test("a document belongs to the diagrams collection, never components or catalog", () => {
  const kind = (doc) => collections.hostedCollectionKind(doc, FOLDERS);
  assert.equal(kind({ kind: "doc", folderId: "pd" }), "diagram");
  assert.equal(kind({ kind: "doc", folderId: "pr" }), "diagram");
  assert.equal(kind({ kind: "doc", folderId: "pt" }), "template");
  assert.equal(kind({ kind: "doc", folderId: "pc" }), "diagram");
  assert.equal(kind({ kind: "doc", folderId: "pub" }), "diagram");
  // Pinned for the other kinds.
  assert.equal(kind({ kind: "diagram", folderId: "pd" }), "diagram");
  // DG-298: the kind decides, never a folder: a diagram in a folder named Components, in
  // Personal or under Public Assets, is a diagram.
  assert.equal(kind({ kind: "diagram", folderId: "pc" }), "diagram");
  assert.equal(kind({ kind: "diagram", folderId: "pubc" }), "diagram");
  assert.equal(kind({ kind: "component", folderId: "pubc" }), "component");
  assert.equal(kind({ kind: "component", folderId: "pd" }), "component");
  assert.equal(kind({ kind: "component", folderId: "pc" }), "component");
  assert.equal(kind({ kind: "diagram", folderId: "pt" }), "template");
  assert.equal(kind({ kind: "catalog-entry", folderId: "cat" }), null);
});

test("search hits mark a document and leave other hits unchanged", () => {
  const documents = [
    { id: "a", title: "Alpha", kind: "diagram", folderId: "pd" },
    { id: "b", title: "Alpha notes", kind: "doc", folderId: "pd" },
  ];
  const hits = collections.searchManaged("alpha", {
    folders: FOLDERS,
    documents,
    catalog: [],
  });
  assert.deepEqual(hits, [
    { kind: "document", id: "a", label: "Alpha", detail: "Diagrams" },
    {
      kind: "document",
      documentKind: "doc",
      id: "b",
      label: "Alpha notes",
      detail: "Diagrams",
    },
  ]);
});

test("recents keep a document and label it", () => {
  const recent = [
    { id: "d", kind: "doc", openedAt: 30 },
    { id: "g", kind: "diagram", openedAt: 20 },
    { id: "c", kind: "component", openedAt: 10 },
    { id: "k", kind: "catalog-entry", openedAt: 40 },
  ];
  assert.deepEqual(
    landing.managedRecents(recent).map((r) => r.id),
    ["d", "g", "c"],
  );
  assert.deepEqual(
    landing.managedRecents(recent, "diagram").map((r) => r.id),
    ["g"],
  );
  assert.deepEqual(
    landing.managedRecents(recent, "component").map((r) => r.id),
    ["c"],
  );
  const shown = landing.managedLanding(recent, "all", 8);
  assert.deepEqual(
    shown.shown.map((r) => [r.id, kinds.kindLabel(r.kind)]),
    [
      ["d", "Document"],
      ["g", "Diagram"],
      ["c", "Component"],
    ],
  );
});

test("Home browse items label a document and leave other items unchanged", () => {
  const documents = {
    pd: {
      items: [
        { id: "g", title: "Graph", kind: "diagram", folderId: "pd" },
        { id: "d", title: "Notes", kind: "doc", folderId: "pd" },
      ],
    },
    pc: {
      items: [{ id: "c", title: "Part", kind: "component", folderId: "pc" }],
    },
  };
  const items = browse.hostedBrowseItems({
    documents,
    folders: FOLDERS,
    personalRootId: "pr",
  });
  assert.deepEqual(
    items.map((i) => [i.title, i.kind, i.file.kind, "assetKind" in i]),
    [
      ["Graph", "diagram", "diagram", false],
      ["Notes", "diagram", "diagram", true],
      ["Part", "component", "component", false],
    ],
  );
  assert.deepEqual(
    items.map((i) => results.kindLabel(i)),
    ["Diagram", "Document", "Component · Draft"],
  );
  assert.deepEqual(items.map(browse.isDocumentItem), [false, true, false]);
});

test("DG-256: a product file lists as Product in Home results and server search, never drawn as a diagram", () => {
  assert.deepEqual(
    ["doc", "image", "product", "diagram", "component", "project"].map(
      browse.itemAssetKindOf,
    ),
    ["doc", "image", "product", null, null, null],
  );
  const documents = {
    pd: {
      items: [
        { id: "g", title: "Graph", kind: "diagram", folderId: "pd" },
        { id: "p", title: "Cloud", kind: "product", folderId: "pd" },
      ],
    },
  };
  const items = browse.hostedBrowseItems({
    documents,
    folders: FOLDERS,
    personalRootId: "pr",
  });
  assert.deepEqual(
    items.map((i) => [i.title, i.assetKind ?? null, results.kindLabel(i)]),
    [
      ["Graph", null, "Diagram"],
      ["Cloud", "product", "Product"],
    ],
  );
  assert.deepEqual(items.map(browse.isDocumentItem), [false, true]);
  assert.equal(browse.itemAssetKind(items[1]), "product");
  // A server hit whose folder is not loaded still says it is a product.
  const hits = collections.searchManaged("cloud", {
    folders: FOLDERS,
    documents: [],
    catalog: [],
    serverHits: [
      {
        id: "p",
        title: "Cloud",
        kind: "product",
        folderId: "elsewhere",
        source: "head",
        titleMatch: true,
      },
    ],
  });
  assert.equal(hits[0].documentKind, "product");
});

test("DG-256: a project or product folder opens its file's page; any other folder opens as a folder", () => {
  const page = (profile) => profileFolder.profilePageOf({ profile });
  assert.equal(page({ kind: "product", documentId: "p1" }), "p1");
  assert.equal(page({ kind: "project", documentId: "j1" }), "j1");
  assert.equal(page(undefined), null);
  assert.equal(page(null), null);
});
