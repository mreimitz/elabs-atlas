/**
 * DG-286 M4 — changing an element's identity in the edit modal (`src/state/element-edit.ts`,
 * concept §7.3 and §7.4), against the real diagram store, catalog and undo history: Change…
 * compares only the values the person wrote that the new reference also supplies; a ticked row
 * keeps the value, an unticked one removes it so the reference supplies it; with nothing to
 * compare the change applies directly; Remove makes the element custom and keeps the title and
 * icon it was drawn with; a workspace diagram is written as `ws/<document id>` (the hosted save
 * pins it); an element whose id follows from its ref keeps its id; all of it is staged until
 * Save, which is one undo step. The identity picker offers catalog entries, diagrams,
 * components and products, a product by its catalog entry (`src/managed/reference-picker/model.ts`).
 */
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
globalThis.Element = class Element {};
const head = { appendChild() {}, insertBefore() {}, firstChild: null };
globalThis.document = {
  head,
  documentElement: {
    getAttribute: () => null,
    setAttribute() {},
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, contains: () => false },
  },
  hidden: false,
  getElementsByTagName: () => [head],
  createElement: () => ({ appendChild() {} }),
  createTextNode: () => ({}),
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  getElementById: () => null,
};
const server = await ssrTestServer(root);
after(() => server.close());
const api = {
  ...(await server.ssrLoadModule("/src/state/history.ts")),
  ...(await server.ssrLoadModule("/src/state/diagram-store.ts")),
  ...(await server.ssrLoadModule("/src/state/compile-text.ts")),
  ...(await server.ssrLoadModule("/src/state/element-edit.ts")),
  ...(await server.ssrLoadModule("/src/routes/use-hash.ts")),
};
const { UNSET } = await server.ssrLoadModule("/src/spec/dialect/form-spec.ts");
const { currentDocumentCatalog } = await server.ssrLoadModule(
  "/src/state/document-catalog.ts",
);
const picker = await server.ssrLoadModule(
  "/src/managed/reference-picker/model.ts",
);
const { modeStore } = await server.ssrLoadModule("/src/shell/mode-store.ts");
const { lensStore } = await server.ssrLoadModule("/src/shell/lens-store.ts");

const path = "arch/identity.yaml";
const SOURCE = `# A small system, as drawn for the identity tests.
diagram: "1"
title: Shop
nodes:
  - id: db
    ref: catalog/aws/rds
    title: Orders store # the main database
    subtitle: eu-west-1
  - id: fn
    ref: catalog/aws/lambda
  - id: web
    title: Web shop
    icon: lucide/globe
flows:
  - web -> db
`;

beforeEach(() => {
  window.location.hash = api.toHash({ kind: "doc", path });
  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  api.diagramActions.load(SOURCE, path);
});

api.installHistory();

/** The catalog entry a `catalog/…` ref names, and what it supplies to a node. */
function supplies(kind, ref, text = SOURCE) {
  const catalog = currentDocumentCatalog(text);
  const entry = catalog.get(ref.slice("catalog/".length));
  assert.ok(entry, `the catalog has ${ref}`);
  return api.catalogSupplies(kind, entry, catalog);
}

function open(id) {
  const { compiledText, compiled } = api.diagramStore.get();
  const site = api.editableEntry(compiled, id);
  const catalog = currentDocumentCatalog(compiledText);
  const entry = site?.catalogEntry ? catalog.get(site.catalogEntry) : null;
  const supplied = entry
    ? api.catalogSupplies(site.kind, entry, catalog)
    : undefined;
  const session = api.openEditSession(
    compiledText,
    compiled,
    { kind: "element", id },
    supplied,
  );
  assert.ok(session, `${id} opens`);
  return { session, supplied };
}

function staged(session, staged) {
  const { compiledText, compiled } = api.diagramStore.get();
  return api.stagedText(compiledText, compiled, session, staged);
}

test("the written reference is a staged value: opening and saving unchanged writes nothing", () => {
  const { session } = open("db");
  assert.equal(session.values.ref, "catalog/aws/rds");
  assert.equal(api.isDirty(session, session.values), false);
  assert.equal(staged(session, session.values), SOURCE);
});

test("Change…: the comparison lists only what the person wrote that the new reference supplies", () => {
  const { session } = open("db");
  const theirs = supplies("node", "catalog/aws/lambda");
  const rows = api.identityRows(session, session.values, theirs);
  // The title is written and the entry supplies one; the subtitle is written but a vendor entry
  // supplies none; the icon is not written (the old reference supplies it).
  assert.deepEqual(
    rows.map((row) => row.key),
    ["title"],
  );
  assert.equal(rows[0].mine, "Orders store");
  assert.equal(rows[0].theirs, theirs.title);
  assert.equal(rows[0].label, "Title");
});

test("a ticked row keeps the value: only the ref line changes, the comment stays", () => {
  const { session } = open("db");
  const theirs = supplies("node", "catalog/aws/lambda");
  const next = api.stageIdentity(session, session.values, {
    ref: "catalog/aws/lambda",
    supplied: theirs,
    drop: [],
  });
  assert.equal(api.isDirty(next.session, next.staged), true);
  const text = staged(next.session, next.staged);
  assert.equal(
    text,
    SOURCE.replace("ref: catalog/aws/rds", "ref: catalog/aws/lambda"),
  );
});

test("an unticked row removes the value, so the new reference supplies it; one undo restores the text", () => {
  const { session } = open("db");
  const theirs = supplies("node", "catalog/aws/lambda");
  const next = api.stageIdentity(session, session.values, {
    ref: "catalog/aws/lambda",
    supplied: theirs,
    drop: ["title"],
  });
  assert.equal(next.staged.title, UNSET);
  // The field now shows the new reference's title as inherited.
  assert.ok(next.session.inherited.has("title"));
  assert.ok(next.session.referenceSupplied.has("title"));
  assert.equal(api.saveEditSession(next.session, next.staged).kind, "saved");
  const text = api.diagramStore.get().text;
  assert.equal(
    text,
    SOURCE.replace("ref: catalog/aws/rds", "ref: catalog/aws/lambda").replace(
      "    title: Orders store # the main database\n",
      "",
    ),
  );
  const drawn = api.compileText(text).ast.nodes.find((n) => n.id === "db");
  assert.equal(drawn.title, theirs.title);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("with nothing to compare (a custom element written with no overlapping value) there are no rows", () => {
  const { session } = open("fn");
  // fn writes nothing but its ref: any new reference applies directly.
  assert.deepEqual(
    api.identityRows(
      session,
      session.values,
      supplies("node", "catalog/aws/rds"),
    ),
    [],
  );
});

test("a workspace diagram is written as ws/<document id> and supplies a node its title", () => {
  const { session } = open("web");
  const pick = {
    source: "ws",
    documentId: "doc-123",
    title: "Checkout",
    kind: "component",
  };
  const ref = picker.referenceOfPick(pick);
  assert.equal(ref, "ws/doc-123");
  const theirs = api.workspaceSupplies("node", pick.title);
  assert.deepEqual(theirs, { title: "Checkout" });
  const rows = api.identityRows(session, session.values, theirs);
  assert.deepEqual(
    rows.map((row) => [row.key, row.mine, row.theirs]),
    [["title", "Web shop", "Checkout"]],
  );
  const next = api.stageIdentity(session, session.values, {
    ref,
    supplied: theirs,
    drop: [],
  });
  const text = staged(next.session, next.staged);
  const lines = text.split("\n");
  const at = lines.indexOf("  - id: web");
  assert.ok(
    lines.slice(at, at + 5).includes("    ref: ws/doc-123"),
    `the ref is written on web:\n${text}`,
  );
  // Nothing else changed: the text without the new line is the source.
  assert.equal(
    lines.filter((line) => line !== "    ref: ws/doc-123").join("\n"),
    SOURCE,
  );
  // Every other kind's ws/ ref is a drill-in that supplies nothing.
  assert.deepEqual(api.workspaceSupplies("participant", "Checkout"), {});
});

test("Remove makes the element custom and keeps the title and icon it was drawn with", () => {
  const { session, supplied } = open("fn");
  assert.ok(
    supplied?.title && supplied?.icon,
    "lambda supplies a title and icon",
  );
  const next = api.stageIdentity(session, session.values, {
    ref: null,
    supplied: {},
    drop: [],
    previous: supplied,
  });
  assert.equal(next.staged.ref, UNSET);
  assert.equal(next.session.inherited.size, 0);
  assert.equal(next.session.referenceSupplied.size, 0);
  const text = staged(next.session, next.staged);
  const drawn = api.compileText(text).ast.nodes.find((n) => n.id === "fn");
  assert.equal(drawn.ref, undefined);
  assert.equal(drawn.title, supplied.title);
  assert.equal(drawn.icon, supplied.icon);
  assert.ok(!text.includes("catalog/aws/lambda"), text);
  // The other nodes are untouched.
  assert.ok(text.includes("ref: catalog/aws/rds"));
});

test("Remove keeps a value the person wrote and does not stage over it", () => {
  const { session, supplied } = open("db");
  const next = api.stageIdentity(session, session.values, {
    ref: null,
    supplied: {},
    drop: [],
    previous: supplied,
  });
  assert.equal(next.staged.title, "Orders store");
  const text = staged(next.session, next.staged);
  assert.ok(text.includes("    title: Orders store # the main database\n"));
  assert.ok(!text.includes("ref: catalog/aws/rds"));
});

test("a tree node whose id follows from its ref keeps that id when its reference changes", () => {
  const tree = `diagram: "2"
kind: tree
title: Platform
nodes:
  - title: Platform
    children:
      - ref: catalog/aws/rds
      - title: Billing
`;
  const treePath = "tree/identity.yaml";
  window.location.hash = api.toHash({ kind: "doc", path: treePath });
  modeStore.set({ modes: { ...modeStore.get().modes, [treePath]: "edit" } });
  api.diagramActions.load(tree, treePath);
  const { compiled } = api.diagramStore.get();
  const site = api.editableEntry(compiled, "rds");
  assert.ok(site, "the tree node's id is derived from its ref (rds)");
  assert.equal(site.kind, "treeNode");
  const { session } = open("rds");
  const next = api.stageIdentity(session, session.values, {
    ref: "catalog/aws/lambda",
    supplied: supplies("treeNode", "catalog/aws/lambda", tree),
    drop: [],
  });
  const text = staged(next.session, next.staged);
  assert.ok(text.includes("ref: catalog/aws/lambda"), text);
  const after = api.compileText(text);
  assert.ok(
    api.editableEntry(after, "rds"),
    `the node is still rds after the change:\n${text}`,
  );
});

test("a step takes a workspace reference only as a subprocess; other kinds always", () => {
  assert.equal(api.takesWorkspaceReference("step", { type: "task" }), false);
  assert.equal(
    api.takesWorkspaceReference("step", { type: "subprocess" }),
    true,
  );
  assert.equal(api.takesWorkspaceReference("node", {}), true);
  assert.equal(api.takesWorkspaceReference("tile", {}), true);
  assert.equal(api.takesWorkspaceReference("flow", {}), false);
});

test("the identity picker offers catalog entries, diagrams, components and products, never documents", () => {
  const ws = (kind) => ({ source: "ws", documentId: "x", title: "X", kind });
  const entry = {
    source: "catalog",
    ref: "catalog/aws/rds",
    title: "RDS",
    name: "aws/rds",
  };
  assert.equal(picker.identityOffers(entry, false), true);
  assert.equal(picker.identityOffers(ws("diagram"), true), true);
  assert.equal(picker.identityOffers(ws("component"), true), true);
  // Owner report 2026-11-06: a product is offered, named by its catalog entry.
  assert.equal(picker.identityOffers(ws("product"), true), true);
  assert.equal(picker.identityOffers(ws("diagram"), false), false);
  assert.equal(picker.identityOffers(ws("product"), false), false);
  for (const kind of ["doc", "project", "image", "story"])
    assert.equal(picker.identityOffers(ws(kind), true), false, kind);
  assert.equal(picker.referenceOfPick(entry), "catalog/aws/rds");
  assert.deepEqual(
    [...picker.IDENTITY_RULE.kinds],
    ["diagram", "component", "product"],
  );
});

test("a product chosen as an element's identity writes its catalog entry; an unlinked one is refused", () => {
  const bound = {
    source: "ws",
    documentId: "prod-1",
    title: "Acme Insight",
    kind: "product",
    catalog: "catalog/acme/insight",
  };
  // The element's ref is the product's entry, never a `ws/` reference to the product file.
  assert.equal(picker.referenceOfPick(bound), "catalog/acme/insight");
  assert.deepEqual(picker.identityChoice(bound), {
    source: "catalog",
    ref: "catalog/acme/insight",
    title: "Acme Insight",
    name: "acme/insight",
  });
  assert.equal(picker.identityRefusal(bound), null);
  const unbound = { ...bound, documentId: "prod-2", catalog: null };
  assert.equal(
    picker.identityRefusal(unbound),
    "Not linked to a catalog entry yet",
  );
  // The picker learns a product's entry from its folder or from the catalog.
  const known = picker.boundProducts(
    [
      {
        name: "acme/pipeline",
        product: { documentId: "prod-3", name: "Pipeline" },
      },
    ],
    [
      {
        profile: { kind: "product", documentId: "prod-1" },
        product: { catalog: "catalog/acme/insight" },
      },
      { profile: { kind: "product", documentId: "prod-2" } },
    ],
  );
  assert.deepEqual(Object.fromEntries(known), {
    "prod-1": "catalog/acme/insight",
    "prod-3": "catalog/acme/pipeline",
  });
  const tree = picker.identityTree(
    [
      { id: "ws:prod-2", label: "Unlinked", pick: { ...unbound } },
      {
        id: "ws:prod-3",
        label: "Pipeline",
        pick: { ...unbound, documentId: "prod-3", catalog: undefined },
      },
    ],
    known,
  );
  assert.equal(tree[0].disabled, true);
  assert.equal(tree[0].reason, "Not linked to a catalog entry yet");
  assert.equal(tree[1].disabled, undefined);
  assert.equal(picker.referenceOfPick(tree[1].pick), "catalog/acme/pipeline");
});

test("hosted: a catalog entry the document does not name yet still supplies its values, so Change… compares", async () => {
  // A hosted document's catalog is its pinned dependency snapshot: only the entries it already
  // names (here none). The entry the person just chose is read from the live catalog, as the
  // identity row reads it, so the typed title is still compared (found on the dev server, M7).
  const { putDocumentCatalog } = await server.ssrLoadModule(
    "/src/state/document-catalog.ts",
  );
  const { suppliedByPick } = await server.ssrLoadModule(
    "/src/interaction/element-edit-modal.tsx",
  );
  const custom = SOURCE.replace("    ref: catalog/aws/rds\n", "");
  api.diagramActions.load(custom, path);
  const { session } = open("db");
  const pick = {
    source: "catalog",
    ref: "catalog/aws/lambda",
    title: "AWS Lambda",
    name: "aws/lambda",
  };
  putDocumentCatalog(new Map());
  try {
    assert.equal(currentDocumentCatalog(custom).has("aws/lambda"), false);
    const { supplied, name } = suppliedByPick("node", custom, pick);
    const entry = currentDocumentCatalog().get("aws/lambda");
    assert.equal(entry, undefined, "the hosted document catalog lacks it");
    assert.equal(typeof supplied.title, "string");
    assert.notEqual(name, undefined);
    const rows = api.identityRows(session, session.values, supplied);
    assert.deepEqual(
      rows.map((row) => row.key),
      ["title"],
    );
    assert.equal(rows[0].mine, "Orders store");
  } finally {
    putDocumentCatalog(null);
  }
});
