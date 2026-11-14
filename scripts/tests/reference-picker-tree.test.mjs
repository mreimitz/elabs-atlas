/**
 * DG-160 (UI alignment 2026-10-19): the reference picker draws its parts with the shared brand
 * `Tree`. Each section is a top-level row that opens to its rows, scoped by section so a part
 * listed twice has one id per row; the document being edited is never offered; an empty section
 * opens to one disabled row. The search results are a flat tree, one row per part. The hosted
 * walk finds rows by `data-tree-id` and reads `aria-expanded` on the same treeitem element; the
 * rendered tree is checked for both here.
 *
 * Owner report 2026-11-06 ("why can i not simply have the same tree like i normally see on the
 * left nav bar to pick from"): the sections below Recent are the side bar's areas, built from the
 * side bar's navigation state (`picker-tree.ts`): Personal, Shared with me, Public and Catalog in
 * its order, its folder nesting, a Shared folder's owner with their avatar, its Loading, Try again
 * and Load more rows, a project or product as one item.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/reference-picker-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const A = uuid(31);
const SELF = uuid(32);
const PERSONAL = uuid(40);
const F1 = uuid(41);
const SHARED = uuid(42);
const PUBLIC = uuid(43);
const PRODUCTS = uuid(44);
const LINKED = uuid(45);
const UNLINKED = uuid(46);
const SUBPRODUCT = uuid(47);
const LINKED_FILE = uuid(55);
const UNLINKED_FILE = uuid(56);
const SUBPRODUCT_FILE = uuid(57);

const folder = (id, name, parentId = null, extra = {}) => ({
  id,
  parentId,
  name,
  accessMode: "inherited",
  ownerIds: [],
  policyRevision: "1",
  ...extra,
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
const product = (id, name, parentId, documentId, catalog) =>
  folder(id, name, parentId, {
    profile: {
      kind: "product",
      documentId,
      name,
      slug: null,
      iconDocumentId: null,
      iconCatalog: null,
      stage: null,
      type: null,
    },
    product: {
      documentId,
      name,
      slug: null,
      iconDocumentId: null,
      iconCatalog: null,
      summary: null,
      catalog,
    },
  });

const NO_MORE = { mine: null, "shared-drafts": null, library: null };
const listed = (items, cursors = NO_MORE) => ({
  status: "ready",
  error: null,
  items,
  cursors,
});

const personalRoot = folder(PERSONAL, "Personal");
const publicRoot = folder(PUBLIC, "Public", null, { slot: "public-root" });
const sharedFolder = folder(SHARED, "Deployment designs", uuid(90), {
  ownerDisplay: "Bea Berg",
  owner: { id: "o1", displayName: "Bea Berg" },
  ownerIds: ["o1"],
});
const KNOWN = [
  personalRoot,
  folder(F1, "Deals", PERSONAL),
  sharedFolder,
  publicRoot,
  folder(PRODUCTS, "Products", PUBLIC, { slot: "public-products" }),
  product(LINKED, "Analytics", PRODUCTS, LINKED_FILE, "catalog/acme/sense"),
  product(UNLINKED, "Stitch", PRODUCTS, UNLINKED_FILE, null),
  product(SUBPRODUCT, "Stitch Cloud", UNLINKED, SUBPRODUCT_FILE, null),
];

function area(rootFolder) {
  return {
    status: "ready",
    root: rootFolder,
    folders: [],
    cursor: null,
    createFolder: async () => rootFolder,
  };
}

/** The side bar's state: Personal and Public ready, Shared with one folder, Catalog loading. */
function nav(overrides = {}) {
  return {
    personal: { status: "ready", error: null, area: area(personalRoot) },
    shared: {
      status: "ready",
      error: null,
      folders: [sharedFolder],
      cursor: null,
      arrangement: [],
      documents: [],
    },
    public: { status: "ready", error: null, area: area(publicRoot) },
    catalog: { status: "loading", error: null, area: null },
    documents: {
      [PERSONAL]: listed([doc(SELF, "This document", "diagram", PERSONAL)]),
      [F1]: listed([
        doc(A, "Halo check", "diagram", F1),
        doc(uuid(33), "Notes", "doc", F1),
      ]),
      [PUBLIC]: listed([]),
      [PRODUCTS]: listed([]),
    },
    ...overrides,
  };
}

const KINDS = ["diagram", "component", "product"];

function sections(state = nav(), options = {}) {
  return ui.navSections(state, { kinds: KINDS, known: KNOWN, ...options });
}

function ids(nodes) {
  return nodes.flatMap((node) => [node.id, ...ids(node.children ?? [])]);
}

const find = (nodes, id) => {
  for (const node of nodes) {
    if (node.id === id) return node;
    const below = find(node.children ?? [], id);
    if (below) return below;
  }
  return null;
};

const labels = (nodes) =>
  nodes.map((node) =>
    node.children ? [node.label, labels(node.children)] : node.label,
  );

/** The opening tag of the element carrying `data-tree-id="<id>"`. */
function rowTag(html, id) {
  const tag = html.match(new RegExp(`<[^>]*data-tree-id="${id}"[^>]*>`));
  assert.ok(tag, `a row ${id} is drawn`);
  return tag[0];
}

test("the picker's areas are the side bar's: its order, names and folder nesting", () => {
  const shown = sections();
  assert.deepEqual(
    shown.map((section) => [section.id, section.label]),
    [
      ["personal", "Personal"],
      ["shared", "Shared with me"],
      ["public", "Public"],
      ["catalog", "Catalog"],
    ],
  );
  // Folders always show; a document of another kind does not (Notes is a doc).
  assert.deepEqual(labels(shown[0].nodes), [
    ["Deals", ["Halo check"]],
    "This document",
  ]);
  assert.deepEqual(labels(shown[2].nodes), [
    ["Products", ["Analytics", ["Stitch", ["Stitch Cloud"]]]],
  ]);
  assert.deepEqual(labels(shown[3].nodes), ["Loading…"]);
});

test("a product folder is one item: its file is the pick, with its catalog entry", () => {
  const publicNodes = sections()[2].nodes;
  const linked = find(publicNodes, `folder:${LINKED}`);
  assert.deepEqual(linked.pick, {
    source: "ws",
    documentId: LINKED_FILE,
    title: "Analytics",
    kind: "product",
    catalog: "catalog/acme/sense",
  });
  assert.equal(linked.children, undefined, "a product lists no documents");
  // A picker that offers no product shows the folder without a pick.
  const diagrams = ui.navSections(nav(), { kinds: ["diagram"], known: KNOWN });
  const plain = find(diagrams[2].nodes, `folder:${LINKED}`);
  assert.equal(plain.pick, undefined);
  assert.equal(plain.disabled, true, "nothing in it to choose");
});

test("in the identity tree an unlinked product is shown, disabled, with the reason", () => {
  const bound = ui.boundProducts([], KNOWN);
  const publicNodes = ui.identityTree(sections()[2].nodes, bound);
  const { nodes, picks } = ui.sectionRows(
    [{ id: "public", label: "Public", nodes: publicNodes }],
    null,
  );
  const products = `public/folder:${PRODUCTS}`;
  assert.ok(
    picks.has(`public/folder:${LINKED}`),
    "a linked product is offered",
  );
  assert.equal(
    ui.referenceOfPick(picks.get(`public/folder:${LINKED}`)),
    "catalog/acme/sense",
  );
  assert.ok(!picks.has(`public/folder:${UNLINKED}`));
  assert.ok(!picks.has(`public/folder:${SUBPRODUCT}`));
  const html = renderToStaticMarkup(
    h(ui.Tree, {
      nodes,
      selectionMode: "single",
      selectedIds: [],
      expandedIds: ["section:public", products, `public/folder:${UNLINKED}`],
    }),
  );
  const cloud = rowTag(html, `public/folder:${SUBPRODUCT}`);
  assert.match(cloud, /aria-disabled="true"/);
  assert.ok(
    html.includes(`(${ui.PRODUCT_NOT_LINKED})`),
    "the reason is read with the row's name",
  );
});

test("a Shared folder reads as in the side bar: where it lives, its owner with their avatar", () => {
  const shared = sections()[1].nodes;
  const row = find(shared, `folder:${SHARED}`);
  assert.equal(row.label, "Deployment designs");
  assert.match(row.hint, /Bea Berg/);
  assert.deepEqual(row.owner, {
    subjectId: "o1",
    name: "Bea Berg",
    personal: false,
  });
  const { nodes } = ui.sectionRows(
    [{ id: "shared", label: "Shared with me", nodes: shared }],
    null,
  );
  const html = renderToStaticMarkup(
    h(ui.Tree, {
      nodes,
      selectionMode: "single",
      selectedIds: [],
      expandedIds: ["section:shared"],
    }),
  );
  // Owner rule 2026-10-27: a person shows with their avatar.
  assert.match(html, /data-slot="tree-item-accessory"[\s\S]*BB/);
});

test("the side bar's Loading, Try again and Load more rows; folder rows name their folder", () => {
  const state = nav({
    personal: {
      status: "ready",
      error: null,
      area: { ...area(personalRoot), cursor: "next" },
    },
    shared: {
      status: "error",
      error: "Server unavailable",
      folders: [],
      cursor: null,
      arrangement: [],
      documents: [],
    },
    documents: {
      [PERSONAL]: listed([], { ...NO_MORE, mine: "2" }),
      [F1]: {
        status: "error",
        error: "Timed out",
        items: [],
        cursors: NO_MORE,
      },
    },
  });
  const [personal, shared, publicArea] = sections(state);
  assert.deepEqual(find(personal.nodes, `retry:${F1}`).action, {
    kind: "retry-documents",
    folderId: F1,
  });
  assert.deepEqual(find(personal.nodes, `more:${PERSONAL}`).action, {
    kind: "more-documents",
    folderId: PERSONAL,
  });
  assert.deepEqual(find(personal.nodes, "more:personal").action, {
    kind: "more-folders",
    area: "personal",
  });
  assert.deepEqual(shared.nodes.at(-1).action, {
    kind: "retry-area",
    area: "shared",
  });
  // A folder whose documents have not loaded says so; a loaded one does not.
  assert.equal(find(publicArea.nodes, `loading:${PRODUCTS}`).label, "Loading…");
  assert.equal(find(sections()[2].nodes, `loading:${PRODUCTS}`), null);
  const rows = ui.sectionRows(
    [{ id: "personal", label: "Personal", nodes: personal.nodes }],
    null,
  );
  assert.equal(rows.folders.get(`personal/folder:${F1}`), F1);
  assert.deepEqual(rows.actions.get(`personal/retry:${F1}`), {
    kind: "retry-documents",
    folderId: F1,
  });
  // The open row's folder: a folder row's own, an area row's root.
  assert.equal(ui.openFolderId(`personal/folder:${F1}`, {}), F1);
  assert.equal(
    ui.openFolderId("section:personal", { personal: PERSONAL }),
    PERSONAL,
  );
  assert.equal(ui.openFolderId("section:recent", {}), null);
  assert.equal(ui.openFolderId(`personal/ws:${A}`, {}), null);
});

test("sections are top-level rows; their rows are scoped and unique", () => {
  const { nodes, picks } = ui.sectionRows(sections(), SELF);
  assert.deepEqual(
    nodes.map((node) => node.id),
    ["section:personal", "section:shared", "section:public", "section:catalog"],
  );
  const all = ids(nodes);
  assert.equal(new Set(all).size, all.length, "every row id is unique");
  assert.ok(all.includes(`personal/folder:${F1}`));
  assert.ok(all.includes(`personal/ws:${A}`));
  assert.equal(picks.get(`personal/ws:${A}`).documentId, A);
  assert.equal(
    picks.has(`personal/folder:${F1}`),
    false,
    "a folder is no part",
  );
  // One part twice in one section keeps one id per row.
  const twice = ui.sectionRows(
    [
      {
        id: "personal",
        label: "Personal",
        nodes: [
          { id: `ws:${A}`, label: "Halo", pick: picks.get(`personal/ws:${A}`) },
          { id: `ws:${A}`, label: "Halo", pick: picks.get(`personal/ws:${A}`) },
        ],
      },
    ],
    null,
  );
  assert.deepEqual(
    twice.nodes[0].children.map((row) => row.id),
    [`personal/ws:${A}`, `personal/ws:${A}~2`],
  );
});

test("the document being edited is never offered; an empty section says so", () => {
  const { nodes } = ui.sectionRows(
    [...sections(), { id: "recent", label: "Recent", nodes: [] }],
    SELF,
  );
  assert.ok(!ids(nodes).some((id) => id.includes(SELF)));
  const recent = nodes.find((node) => node.id === "section:recent");
  assert.deepEqual(recent.children, [
    {
      id: "section:recent/empty",
      label: ui.PICKER_LABELS.empty,
      disabled: true,
    },
  ]);
});

test("DG-257: a disabled part row is drawn disabled and picks nothing", () => {
  const { nodes, picks } = ui.sectionRows(
    [
      {
        id: "mine",
        label: "Product folder",
        nodes: [
          {
            id: `ws:${A}`,
            label: "Halo check",
            detail: "Image",
            disabled: true,
            pick: { source: "ws", documentId: A, title: "Halo", kind: "image" },
          },
        ],
      },
    ],
    SELF,
  );
  const [row] = nodes[0].children;
  assert.equal(row.id, `mine/ws:${A}`);
  assert.equal(row.disabled, true);
  assert.equal(picks.has(row.id), false);
});

test("the brand tree carries data-tree-id and aria-expanded on each treeitem", () => {
  const { nodes } = ui.sectionRows(sections(), SELF);
  const html = renderToStaticMarkup(
    h(ui.Tree, {
      "aria-label": ui.PICKER_LABELS.tree,
      "data-slot": "reference-tree",
      nodes,
      selectionMode: "single",
      selectedIds: [`personal/ws:${A}`],
      expandedIds: ["section:personal", `personal/folder:${F1}`],
    }),
  );
  assert.match(
    html,
    /role="tree"[^>]*data-slot="reference-tree"|data-slot="reference-tree"[^>]*role="tree"/,
  );
  const personal = rowTag(html, "section:personal");
  assert.match(personal, /role="treeitem"/);
  assert.match(personal, /aria-expanded="true"/);
  assert.match(rowTag(html, `personal/folder:${F1}`), /aria-expanded="true"/);
  assert.match(rowTag(html, "section:public"), /aria-expanded="false"/);
  assert.equal(
    html.includes(`public/folder:${PRODUCTS}`),
    false,
    "closed rows are not drawn",
  );
  const part = rowTag(html, `personal/ws:${A}`);
  assert.match(part, /role="treeitem"/);
  assert.match(part, /aria-selected="true"/);
  assert.doesNotMatch(part, /aria-expanded/);
  assert.match(html, /data-slot="tree-item-accessory"[^>]*>(<[^>]*>)*Diagram</);
});

test("search results are a flat tree, one row per part; a refused part is shown, not offered", () => {
  const diagram = {
    source: "ws",
    documentId: A,
    title: "Halo check",
    kind: "diagram",
  };
  const lambda = {
    source: "catalog",
    ref: "catalog/aws/lambda",
    title: "Lambda",
    name: "aws/lambda",
  };
  const stitch = {
    source: "ws",
    documentId: UNLINKED_FILE,
    title: "Stitch",
    kind: "product",
    catalog: null,
  };
  const { nodes, picks } = ui.resultRows(
    [diagram, lambda, diagram, stitch],
    ui.identityRefusal,
  );
  assert.deepEqual(
    nodes.map((node) => node.id),
    [`ws:${A}`, "catalog:catalog/aws/lambda", `ws:${UNLINKED_FILE}`],
  );
  assert.ok(nodes.every((node) => node.children === undefined));
  assert.equal(picks.get("catalog:catalog/aws/lambda"), lambda);
  assert.equal(picks.has(`ws:${UNLINKED_FILE}`), false);
  assert.equal(nodes[2].disabled, true);
  const html = renderToStaticMarkup(
    h(ui.Tree, { nodes, selectionMode: "single", selectedIds: [] }),
  );
  assert.match(html, />diagram</);
  assert.match(html, />aws\/lambda</);
  assert.ok(html.includes(ui.PRODUCT_NOT_LINKED));
});
