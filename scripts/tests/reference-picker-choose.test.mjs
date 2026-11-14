/**
 * DG-260: the reference picker's choose-only mode (`src/managed/reference-picker/model.ts`).
 * A choose rule names the kinds a field takes and, for a "below the folder" field (RS-23 §2),
 * the folder it is locked to: the locked picker lists only that folder's sub-tree (read folder
 * by folder), searches its own tree by title, and offers no other area; an unlocked one shows
 * the side bar's areas (`picker-tree.ts`, owner report 2026-11-06) with the rule's kinds only and
 * filters search hits the same way. Without a rule every list is as DG-160 built it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("src/managed/reference-picker/model.ts");
const pickRules = await load("src/managed/project/project-pick.ts");

const PROJECT = uuid(1);
const SUB = uuid(2);
const DEEP = uuid(3);
const OTHER = uuid(4);
const LOGO = uuid(10);
const SHOT = uuid(11);
const ABOUT = uuid(12);
const ELSEWHERE = uuid(13);
const DIAGRAM = uuid(14);
const SELF = uuid(15);

const folder = (id, name, parentId = null) => ({
  id,
  parentId,
  name,
  accessMode: "inherited",
  ownerIds: [],
  policyRevision: "1",
});
const doc = (id, title, kind, folderId) => ({
  id,
  folderId,
  title,
  kind,
  visibility: "shared",
  ownerId: "me",
  headRevisionId: uuid(50),
  publicationId: null,
  lineage: null,
  deletedAt: null,
  version: "1",
});

const FOLDERS = [
  folder(OTHER, "Elsewhere"),
  folder(PROJECT, "Atlas", OTHER),
  folder(SUB, "Screenshots", PROJECT),
  folder(DEEP, "Old", SUB),
];
const DOCUMENTS = [
  doc(LOGO, "Logo", "image", PROJECT),
  doc(SHOT, "Home screen", "image", SUB),
  doc(ABOUT, "About Atlas", "doc", PROJECT),
  doc(ELSEWHERE, "A picture elsewhere", "image", OTHER),
  doc(DIAGRAM, "Overview", "diagram", PROJECT),
  doc(SELF, "atlas.project.yaml", "project", PROJECT),
];

const labels = (nodes) =>
  nodes.map((node) =>
    node.children ? [node.label, labels(node.children)] : node.label,
  );

test("the sub-tree of a folder is the folder and every folder below it, root first", () => {
  assert.deepEqual(model.subtreeFolderIds(FOLDERS, PROJECT), [
    PROJECT,
    SUB,
    DEEP,
  ]);
  assert.deepEqual(model.subtreeFolderIds(FOLDERS, DEEP), [DEEP]);
  // A folder the list does not hold is still its own sub-tree.
  assert.deepEqual(model.subtreeFolderIds([], PROJECT), [PROJECT]);
  // A cycle in the parent links ends the walk.
  const cycle = [folder(SUB, "A", DEEP), folder(DEEP, "B", SUB)];
  assert.deepEqual(model.subtreeFolderIds(cycle, SUB), [SUB, DEEP]);
});

test("a locked tree holds only the folder's sub-tree and the rule's kinds", () => {
  const images = model.scopedTree(FOLDERS, DOCUMENTS, PROJECT, ["image"]);
  assert.deepEqual(labels(images), [
    ["Screenshots", [["Old", []], "Home screen"]],
    "Logo",
  ]);
  const docs = model.scopedTree(FOLDERS, DOCUMENTS, PROJECT, ["doc"]);
  assert.deepEqual(labels(docs), [
    ["Screenshots", [["Old", []]]],
    "About Atlas",
  ]);
  const leaf = images[1];
  assert.deepEqual(leaf.pick, {
    source: "ws",
    documentId: LOGO,
    title: "Logo",
    kind: "image",
  });
  assert.equal(leaf.detail, "Image");
});

test("the default lists still leave images out (DG-160 unchanged); a project is a part since DG-261", () => {
  const tree = model.mineTree(FOLDERS, DOCUMENTS);
  const flat = JSON.stringify(labels(tree));
  assert.ok(flat.includes("Overview"));
  assert.ok(flat.includes("About Atlas"));
  assert.ok(!flat.includes("Logo"));
  // DG-261: `::project{ref}` embeds a project's card, so the picker offers project files.
  assert.ok(flat.includes("atlas.project.yaml"));
  const recent = [
    { id: LOGO, kind: "image", title: "Logo" },
    { id: DIAGRAM, kind: "diagram", title: "Overview" },
  ];
  assert.deepEqual(
    model.recentSection(recent, null).nodes.map((node) => node.label),
    ["Overview"],
  );
  assert.deepEqual(
    model.recentSection(recent, null, ["image"]).nodes.map((n) => n.label),
    ["Logo"],
  );
});

test("DG-257: in a product's locked tree a sub-product's documents are shown but not offered", () => {
  // `Screenshots` is a sub-product (a product folder below the root); `Old` lies inside it.
  const product = (f) => ({
    ...f,
    product: {
      documentId: uuid(70),
      name: f.name,
      slug: "screenshots",
      iconDocumentId: null,
      summary: null,
    },
  });
  const folders = FOLDERS.map((f) => (f.id === SUB ? product(f) : f));
  const deepShot = uuid(16);
  const documents = [...DOCUMENTS, doc(deepShot, "Old shot", "image", DEEP)];
  const tree = model.scopedTree(folders, documents, PROJECT, ["image"]);
  assert.deepEqual(labels(tree), [
    ["Screenshots", [["Old", ["Old shot"]], "Home screen"]],
    "Logo",
  ]);
  const [sub, logo] = tree;
  assert.equal(logo.disabled, undefined, "the product's own asset is offered");
  assert.equal(sub.disabled, undefined, "the sub-product folder still opens");
  assert.equal(sub.children[0].disabled, undefined);
  assert.equal(sub.children[0].children[0].disabled, true, "deeper too");
  assert.equal(sub.children[1].disabled, true);
  // Its search offers only what may be chosen.
  assert.deepEqual(
    model.matchingPicks(tree, "o").map((pick) => pick.documentId),
    [LOGO],
  );
  // The root being a product folder itself changes nothing; nor does a project's tree.
  const rooted = folders.map((f) => (f.id === PROJECT ? product(f) : f));
  assert.equal(
    model.scopedTree(rooted, documents, PROJECT, ["image"])[1].disabled,
    undefined,
  );
  assert.ok(
    JSON.stringify(
      model.scopedTree(FOLDERS, documents, PROJECT, ["image"]),
    ).includes('"disabled"') === false,
  );
});

test("a locked picker loads only its folder list; an unlocked one reads none (the side bar's areas)", () => {
  assert.deepEqual(
    model.chooseLists({
      kinds: ["image"],
      scope: { folderId: PROJECT, label: "Project folder" },
    }),
    ["mine"],
  );
  assert.deepEqual(model.chooseLists({ kinds: ["doc"] }), []);
});

function fakeClient() {
  const calls = [];
  const page = (items) => Promise.resolve({ items, nextCursor: null });
  return {
    calls,
    client: {
      listFolders: () => {
        calls.push("folders");
        return page(FOLDERS);
      },
      listDocuments: ({ view, folderId }) => {
        calls.push(`${view}:${folderId ?? "all"}`);
        // The server answers a folder's documents; the fake keeps `mine` empty.
        return page(
          view === "shared-drafts"
            ? DOCUMENTS.filter(
                (document) => !folderId || document.folderId === folderId,
              )
            : [],
        );
      },
      listLibrary: () => {
        calls.push("library");
        return page([
          {
            id: ELSEWHERE,
            title: "A picture elsewhere",
            kind: "image",
            owner: { id: "x", displayName: "Jana" },
            publicationId: uuid(60),
          },
          {
            id: DIAGRAM,
            title: "Overview",
            kind: "diagram",
            owner: { id: "x", displayName: "Jana" },
            publicationId: uuid(61),
          },
        ]);
      },
      searchDocuments: () => page([]),
    },
  };
}

async function loadLists(rule) {
  const fake = fakeClient();
  const reads = { client: fake.client, catalog: async () => [] };
  const got = {};
  await model.loadPickerLists(
    reads,
    new AbortController().signal,
    (id, list) => {
      got[id] = list;
    },
    { lists: model.chooseLists(rule), choose: rule },
  );
  return { got, calls: fake.calls };
}

test("a locked picker reads the folder list, then each sub-tree folder's documents", async () => {
  const rule = {
    kinds: ["image"],
    scope: { folderId: PROJECT, label: "Project folder" },
  };
  const { got, calls } = await loadLists(rule);
  assert.deepEqual(Object.keys(got), ["mine"]);
  assert.equal(got.mine.status, "ready");
  assert.equal(got.mine.section.label, "Project folder");
  assert.deepEqual(labels(got.mine.section.nodes), [
    ["Screenshots", [["Old", []], "Home screen"]],
    "Logo",
  ]);
  assert.ok(!calls.includes("library"));
  assert.ok(!calls.includes("shared-drafts:all"));
  for (const id of [PROJECT, SUB, DEEP]) {
    assert.ok(calls.includes(`mine:${id}`));
    assert.ok(calls.includes(`shared-drafts:${id}`));
  }
  assert.ok(!calls.includes(`shared-drafts:${OTHER}`));
});

test("an unlocked picker shows the side bar's areas with the rule's kinds only; folders always show", async () => {
  // Owner report 2026-11-06: the picker's tree is the side bar's tree.
  const tree = await load("src/managed/reference-picker/picker-tree.ts");
  const ROOT = uuid(20);
  const personalRoot = folder(ROOT, "Personal");
  const known = [
    personalRoot,
    folder(PROJECT, "Atlas", ROOT),
    folder(SUB, "Screenshots", PROJECT),
  ];
  const ready = (items) => ({
    status: "ready",
    error: null,
    items,
    cursors: { mine: null, "shared-drafts": null, library: null },
  });
  const nav = {
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: personalRoot,
        folders: known.slice(1),
        cursor: null,
        createFolder: async () => personalRoot,
      },
    },
    shared: {
      status: "ready",
      error: null,
      folders: [],
      cursor: null,
      arrangement: [],
      documents: [],
    },
    public: { status: "ready", error: null, area: null },
    catalog: { status: "ready", error: null, area: null },
    documents: {
      [ROOT]: ready([
        doc(ELSEWHERE, "A picture elsewhere", "image", ROOT),
        doc(DIAGRAM, "Overview", "diagram", ROOT),
      ]),
      [PROJECT]: ready([
        doc(LOGO, "Logo", "image", PROJECT),
        doc(ABOUT, "About Atlas", "doc", PROJECT),
      ]),
      // Screenshots has not loaded yet: it says so, as the side bar does.
    },
  };
  const sections = tree.navSections(nav, { kinds: ["image"], known });
  assert.deepEqual(
    sections.map((section) => [section.id, section.label]),
    [
      ["personal", "Personal"],
      ["shared", "Shared with me"],
      ["public", "Public"],
      ["catalog", "Catalog"],
    ],
  );
  assert.deepEqual(labels(sections[0].nodes), [
    ["Atlas", [["Screenshots", ["Loading…"]], "Logo"]],
    "A picture elsewhere",
  ]);
  // The diagram kind lists the diagram and every folder, with no image.
  const diagrams = tree.navSections(nav, { kinds: ["diagram"], known });
  assert.deepEqual(labels(diagrams[0].nodes), [
    ["Atlas", [["Screenshots", ["Loading…"]]]],
    "Overview",
  ]);
});

test("a locked picker's search matches titles in its own tree, each document once", () => {
  const nodes = model.scopedTree(FOLDERS, DOCUMENTS, PROJECT, ["image"]);
  assert.deepEqual(
    model.matchingPicks(nodes, "  SCREEN ").map((pick) => pick.documentId),
    [SHOT],
  );
  assert.deepEqual(
    model.matchingPicks(nodes, "o").map((pick) => pick.documentId),
    [SHOT, LOGO],
  );
  assert.deepEqual(model.matchingPicks(nodes, "nothing like it"), []);
});

test("search hits keep the rule's kinds, never the edited document, inside the scope when given", () => {
  const hits = [
    { id: LOGO, title: "Logo", kind: "image", folderId: PROJECT },
    { id: ELSEWHERE, title: "Elsewhere", kind: "image", folderId: OTHER },
    { id: DIAGRAM, title: "Overview", kind: "diagram", folderId: PROJECT },
    { id: SELF, title: "Self", kind: "image", folderId: PROJECT },
    { id: SHOT, title: "Unreadable folder", kind: "image", folderId: null },
    { id: LOGO, title: "Logo again", kind: "image", folderId: PROJECT },
  ];
  const rule = { kinds: ["image"] };
  assert.deepEqual(
    model.choosableHits(hits, rule, SELF).map((pick) => pick.documentId),
    [LOGO, ELSEWHERE, SHOT],
  );
  assert.deepEqual(
    model
      .choosableHits(hits, rule, SELF, new Set([PROJECT, SUB]))
      .map((pick) => pick.documentId),
    [LOGO],
  );
});

test("an unlocked choose search goes through the full-text search, one page, filtered", async () => {
  const asked = [];
  const reads = {
    client: {
      searchDocuments: async (query) => {
        asked.push(query);
        return {
          items: [
            {
              id: ABOUT,
              title: "About Atlas",
              kind: "doc",
              folderId: PROJECT,
              source: "head",
              titleMatch: true,
              titleRanges: [],
              matches: [],
            },
            {
              id: DIAGRAM,
              title: "Overview",
              kind: "diagram",
              folderId: PROJECT,
              source: "head",
              titleMatch: false,
              titleRanges: [],
              matches: [],
            },
          ],
          nextCursor: "more",
        };
      },
    },
    catalog: () => [],
  };
  const found = await model.chooseSearch(
    reads,
    { kinds: ["doc"] },
    "atlas",
    new AbortController().signal,
    null,
  );
  assert.deepEqual(found, [
    { source: "ws", documentId: ABOUT, title: "About Atlas", kind: "doc" },
  ]);
  assert.equal(asked.length, 1);
  assert.deepEqual(
    await model.chooseSearch(
      reads,
      { kinds: ["doc"] },
      "   ",
      new AbortController().signal,
      null,
    ),
    [],
  );
  assert.equal(asked.length, 1);
});

test("a project's fields: logo, gallery, About and Releases locked to its folder; products and related anywhere", () => {
  const request = (field) => pickRules.projectPickRequest(field, PROJECT);
  for (const field of ["image", "gallery", "about", "releases"])
    assert.deepEqual(request(field).scope, {
      folderId: PROJECT,
      label: "Project folder",
    });
  for (const field of ["products", "related"])
    assert.equal(request(field).scope, undefined);
  assert.deepEqual(request("image").kinds, ["image"]);
  assert.deepEqual(request("gallery").kinds, ["image"]);
  assert.deepEqual(request("about").kinds, ["doc"]);
  assert.deepEqual(request("releases").kinds, ["doc"]);
  assert.deepEqual(request("products").kinds, ["product"]);
  // Related: any kind but catalog entries and story templates (RS-23 §1);
  // DG-256 adds the product kind.
  assert.deepEqual(request("related").kinds, [
    "diagram",
    "component",
    "doc",
    "image",
    "story",
    "project",
    "product",
  ]);
  assert.equal(request("gallery").title, "Choose a picture");
});
