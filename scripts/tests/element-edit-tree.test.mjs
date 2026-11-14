/**
 * DG-286 M3 — the element edit modal on a tree diagram (`src/state/element-edit.ts` with
 * `src/spec/dialect/tree-element-edit.ts`), against the real diagram store and undo history: a
 * node and a cross link open in the modal, a parent link does not (it is the tree's shape); a
 * root offers no label for a line from a parent; a retitle keeps a string entry a string, any
 * other key turns it into a map; a change that would move a derived id writes the current id
 * instead (§11.4); a cross link's ends are never written; a delete takes the subtree, the cross
 * links touching it and the notes on it; Save and delete are one undo step each.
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
const { modeStore } = await server.ssrLoadModule("/src/shell/mode-store.ts");
const { lensStore } = await server.ssrLoadModule("/src/shell/lens-store.ts");

const path = "tree/edit-modal.yaml";
const SOURCE = `# Release, as drawn for the edit modal tests.
diagram: "2"
kind: tree
title: Release
nodes:
  - title: Ship # the root
    children:
      - title: Build
        children: [Compile, Package]
      - Test
      - title: Check # first check
        children:
          - Lint
      - Check
      - id: publish
        title: Publish
        linkLabel: then
cross:
  - test -> publish: gates
  - package -> check-2
notes:
  - at: lint
    text: Strict rules
`;

const compiled = (text = api.diagramStore.get().text) => api.compileText(text);
/** The canvas id of the edge drawn for the dialect path `p`. */
const edgeAt = (c, p) => {
  const at = Object.entries(c.origin).find(
    ([key, value]) => key.startsWith("edges[") && value === p,
  );
  assert.ok(at, `${p} is drawn`);
  return c.spec.edges[Number(/\d+/.exec(at[0])[0])].id;
};
/** The canvas id of the edge drawn from `parent` to `child` (a parent link). */
const parentLink = (c, child) => {
  const index = c.spec.edges.findIndex(
    (edge, i) =>
      edge.target === child &&
      !String(c.origin[`edges[${i}]`] ?? "").startsWith("cross"),
  );
  assert.ok(index >= 0, `the line into ${child} is drawn`);
  return c.spec.edges[index].id;
};

function changedLines(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) out.push([a[i], b[i]]);
  }
  return out;
}

const open = (id, text = SOURCE) =>
  api.openEditSession(text, compiled(text), { kind: "element", id });
const staged = (session, values, text = SOURCE) =>
  api.stagedText(text, compiled(text), session, {
    ...session.values,
    ...values,
  });
const errors = (text) =>
  compiled(text).issues.filter((issue) => issue.severity === "error");
const ids = (text) =>
  compiled(text)
    .ast.tree.nodes.map((node) => node.id)
    .sort();

beforeEach(() => {
  window.location.hash = api.toHash({ kind: "doc", path });
  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  api.diagramActions.load(SOURCE, path);
});

api.installHistory();

test("the source compiles clean as a tree", () => {
  const c = compiled(SOURCE);
  assert.deepEqual(errors(SOURCE), []);
  assert.equal(api.drawnKind(c), "tree");
  assert.equal(api.diagramEditable(c), true);
  assert.deepEqual(ids(SOURCE), [
    "build",
    "check",
    "check-2",
    "compile",
    "lint",
    "package",
    "publish",
    "ship",
    "test",
  ]);
});

test("a node and a cross link open with their own fields; a parent link does not", () => {
  const c = compiled(SOURCE);
  const rootNode = open("ship");
  assert.equal(rootNode.kind, "treeNode");
  assert.equal(api.kindLabel(rootNode), "Node");
  assert.equal(rootNode.values.title, "Ship");
  assert.ok(
    rootNode.omit?.has("linkLabel"),
    "a root has no line from a parent",
  );
  assert.ok(
    !api
      .tabFields("treeNode", "content", rootNode.values, rootNode.omit)
      .some((field) => field.key === "linkLabel"),
  );

  const child = open("publish");
  assert.equal(child.kind, "treeNode");
  assert.equal(child.values.linkLabel, "then");
  assert.ok(
    api
      .tabFields("treeNode", "content", child.values, child.omit)
      .some((field) => field.key === "linkLabel"),
    "a child offers the label on its line from its parent",
  );
  assert.equal(open("test").values.title, "Test", "a string entry opens");
  assert.equal(
    open("compile").values.title,
    "Compile",
    "a flow-list entry opens",
  );
  // A title read as written (§11.1): a number opens as its text, and an unchanged one is kept.
  const year = SOURCE.replace("      - Test\n", "      - 2024\n      - Test\n");
  assert.deepEqual(errors(year), []);
  const numbered = open("node-2024", year);
  assert.equal(numbered.values.title, "2024");
  assert.equal(
    staged(numbered, { description: "Year" }, year).includes("title: 2024"),
    true,
  );

  const cross = open(edgeAt(c, "cross[0]"));
  assert.equal(cross.kind, "cross");
  assert.equal(api.kindLabel(cross), "Cross link");
  assert.equal(cross.values.label, "gates");
  assert.deepEqual([cross.written.from, cross.written.to], ["test", "publish"]);

  assert.equal(
    api.editableEntry(c, parentLink(c, "test")),
    null,
    "a parent link is the tree's shape, not an element of its own",
  );
});

test("a retitle keeps a string entry a string; another key makes it a map", () => {
  // The derived id stays `test`: the entry stays a plain title.
  assert.deepEqual(
    changedLines(SOURCE, staged(open("test"), { title: "TEST" })),
    [["      - Test", "      - TEST"]],
  );
  // A new id would break the cross link from test: the entry keeps its id written.
  const retitled = staged(open("test"), { title: "QA" });
  assert.deepEqual(changedLines(SOURCE, retitled), [
    ["      - Test", "      - { title: QA, id: test }"],
  ]);
  assert.deepEqual(
    errors(retitled),
    [],
    "the cross link from test still resolves",
  );

  const described = staged(open("test"), { description: "All suites" });
  assert.deepEqual(errors(described), []);
  assert.ok(ids(described).includes("test"));
  assert.equal(
    compiled(described).ast.tree.nodes.find((n) => n.id === "test").description,
    "All suites",
  );
  assert.doesNotMatch(described, /- Test\n/);

  // A map entry changes only its own line, comments kept; a derived id is written.
  const shipped = staged(open("ship"), { title: "Ship it" });
  assert.match(shipped, /- title: Ship it # the root\n/);
  assert.deepEqual(errors(shipped), []);
  assert.ok(ids(shipped).includes("ship"), "the root keeps the id ship");
});

test("a title change that would hand a node another's id writes the ids", () => {
  // Retitling the first Check moves the repeat: check-2 would become check.
  const text = staged(open("check"), { title: "Review" });
  assert.deepEqual(
    errors(text),
    [],
    "the cross link to check-2 still resolves",
  );
  assert.deepEqual(ids(text), ids(SOURCE));
  assert.match(text, /title: Review # first check/);
});

test("a cross link: the label stays the short form; its ends are never written", () => {
  const c = compiled(SOURCE);
  const short = open(edgeAt(c, "cross[0]"));
  assert.deepEqual(changedLines(SOURCE, staged(short, { label: "unblocks" })), [
    ["  - test -> publish: gates", "  - test -> publish: unblocks"],
  ]);
  const plain = open(edgeAt(c, "cross[1]"));
  assert.deepEqual(changedLines(SOURCE, staged(plain, { label: "feeds" })), [
    ["  - package -> check-2", "  - package -> check-2: feeds"],
  ]);
});

test("Save on a node is one undo step", () => {
  const session = open("publish");
  assert.deepEqual(
    api.saveEditSession(session, { ...session.values, linkLabel: "last" }),
    { kind: "saved" },
  );
  assert.match(api.diagramStore.get().text, /linkLabel: last\n/);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a node takes its subtree, the cross links touching it and its notes", () => {
  const c = compiled(SOURCE);
  const consequences = api.deleteConsequences(c, "build", SOURCE);
  assert.deepEqual(consequences, { nested: 2, connections: 1, notes: 0 });
  assert.equal(
    api.deleteDescription(consequences),
    "2 elements inside it and 1 connection to it are deleted too. You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, "build"), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /Build|Compile|Package|package -> check-2/);
  assert.match(text, /test -> publish: gates/);
  assert.match(text, /title: Check # first check/);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting the first Check keeps the repeat's id and drops the note on Lint", () => {
  const c = compiled(SOURCE);
  const consequences = api.deleteConsequences(c, "check", SOURCE);
  assert.deepEqual(consequences, { nested: 1, connections: 0, notes: 1 });
  assert.equal(api.deleteEditTarget(c, "check"), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /first check|Lint|Strict rules/);
  assert.ok(
    ids(text).includes("check-2"),
    "the second Check keeps check-2, so the cross link to it still resolves",
  );
  assert.match(text, /package -> check-2/);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a node from a flow list of titles, and a cross link alone", () => {
  const c = compiled(SOURCE);
  assert.equal(api.deleteEditTarget(c, "compile"), true);
  let text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /Compile/);
  assert.match(text, /Package/);
  assert.ok(ids(text).includes("package"));
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);

  const cross = edgeAt(c, "cross[0]");
  assert.equal(
    api.deleteDescription(api.deleteConsequences(c, cross, SOURCE)),
    "You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, cross), true);
  text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /test -> publish/);
  assert.match(text, /- Test\n/);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("the previews compile: a node alone, a cross link in its tree", () => {
  const c = compiled(SOURCE);
  for (const id of ["ship", "test", "publish", edgeAt(c, "cross[0]")]) {
    const session = open(id);
    const source = api.previewText(SOURCE, c, session, {
      ...session.values,
      title: "Changed",
    });
    assert.ok(source, `${id} has a preview`);
    const drawn = api.compileText(source);
    assert.ok(drawn.ast && drawn.spec, source);
    assert.equal(api.drawnKind(drawn), "tree", source);
    assert.deepEqual(
      drawn.issues.filter((issue) => issue.severity === "error"),
      [],
      source,
    );
  }
});
