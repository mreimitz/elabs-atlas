/**
 * DG-286 M3 — the element edit modal on a data model (`src/state/element-edit.ts` with
 * `src/spec/dialect/erd-element-edit.ts`), against the real diagram store and undo history: a
 * schema, table, view and relation open in the modal; a table's or schema's keys change in place,
 * comments kept, its name and schema never written; a relation's shorthand value is its
 * cardinality, in each of the three forms, its ends never written; a delete takes a schema's
 * tables, a table's relations and notes and a root `center` naming it, and writes the id a repeat
 * would lose (§10.6); Save and delete are one undo step each.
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
const { modeStore } = await server.ssrLoadModule("/src/shell/mode-store.ts");
const { lensStore } = await server.ssrLoadModule("/src/shell/lens-store.ts");

const path = "erd/edit-modal.yaml";
const SOURCE = `# Orders, as drawn for the edit modal tests.
diagram: "2"
kind: erd
title: Orders
arrangement: star
center: orders
schemas:
  - name: sales
    title: Sales # the front office
entities:
  - name: customers
    schema: sales
    columns:
      - id uuid pk
      - name text
  - name: orders
    schema: sales
    title: Orders # one per checkout
    columns: [id uuid pk, customer_id uuid fk]
  - name: order_lines
    columns: [order_id uuid pk fk, line_no int pk]
  - name: Orders
    columns: [id int]
views:
  - name: active_customers
    columns: [id uuid pk]
relations:
  - orders.customer_id -> customers.id
  - order_lines.order_id -> orders.id: one-many
  - from: active_customers.id
    to: customers.id
    cardinality: one-one
    label: same
  - orders-2.id -> order_lines.order_id: { label: copy }
notes:
  - at: customers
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
/** Every schema, table and view id, by name. */
const ids = (text) => {
  const erd = compiled(text).ast.erd;
  return Object.fromEntries(
    [...erd.schemas, ...erd.entities].map((item) => [item.name, item.id]),
  );
};
const IDS = {
  sales: "sales",
  customers: "customers",
  orders: "orders",
  order_lines: "order-lines",
  Orders: "orders-2",
  active_customers: "active-customers",
};

beforeEach(() => {
  window.location.hash = api.toHash({ kind: "doc", path });
  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  api.diagramActions.load(SOURCE, path);
});

api.installHistory();

test("the source compiles clean as a data model", () => {
  const c = compiled(SOURCE);
  assert.deepEqual(errors(SOURCE), []);
  assert.equal(api.drawnKind(c), "erd");
  assert.equal(api.diagramEditable(c), true);
  assert.deepEqual(ids(SOURCE), IDS);
  assert.equal(c.spec.edges.length, 4, "every relation is drawn");
});

test("a schema, table, view and relation open with their own fields", () => {
  const c = compiled(SOURCE);
  const schema = open("sales");
  assert.equal(schema.kind, "erdSchema");
  assert.equal(api.kindLabel(schema), "Schema");
  assert.equal(schema.values.title, "Sales");
  const table = open("orders");
  assert.equal(table.kind, "table");
  assert.equal(api.kindLabel(table), "Table");
  assert.equal(table.values.title, "Orders");
  assert.deepEqual(
    api.tabFields("table", "content", table.values).map((f) => f.key),
    ["title", "description", "rows"],
    "its name, schema and columns are not offered",
  );
  const view = open("active-customers");
  assert.equal(view.kind, "view");
  assert.equal(api.kindLabel(view), "View");

  const plain = open(edgeAt(c, "relations[0]"));
  assert.equal(plain.kind, "relation");
  assert.equal(api.kindLabel(plain), "Relation");
  assert.equal(plain.values.cardinality, undefined);
  assert.deepEqual(
    [plain.written.from, plain.written.to],
    ["orders.customer_id", "customers.id"],
  );
  assert.equal(
    open(edgeAt(c, "relations[1]")).values.cardinality,
    "one-many",
    "a shorthand's value is its cardinality",
  );
  const mapped = open(edgeAt(c, "relations[2]"));
  assert.equal(mapped.values.cardinality, "one-one");
  assert.equal(mapped.values.label, "same");
  assert.equal(open(edgeAt(c, "relations[3]")).values.label, "copy");

  const cardinality = api.EDIT_FIELDS.relation.find(
    (f) => f.key === "cardinality",
  );
  assert.equal(cardinality.options.length, 16);
  assert.deepEqual(cardinality.options[0], {
    value: "one-one",
    label: "One to one",
  });
  assert.equal(
    cardinality.options.find((o) => o.value === "zero-many-many").label,
    "Zero or many to many",
  );
});

test("a table's and a schema's keys change in place, comments kept", () => {
  assert.deepEqual(
    changedLines(SOURCE, staged(open("orders"), { title: "Checkouts" })),
    [
      [
        "    title: Orders # one per checkout",
        "    title: Checkouts # one per checkout",
      ],
    ],
  );
  const counted = staged(open("customers"), { rows: 1200 });
  assert.deepEqual(errors(counted), []);
  assert.equal(compiled(counted).ast.erd.entities[0].rows, 1200);
  assert.deepEqual(ids(counted), IDS);
  assert.deepEqual(
    changedLines(SOURCE, staged(open("sales"), { title: "Front office" })),
    [
      [
        "    title: Sales # the front office",
        "    title: Front office # the front office",
      ],
    ],
  );
  // Clearing a title draws the name again; the id does not follow it.
  const cleared = staged(open("orders"), { title: "" });
  assert.doesNotMatch(cleared, / {4}title: Orders/);
  assert.deepEqual(ids(cleared), IDS);
  assert.deepEqual(errors(cleared), []);
});

test("a relation: the cardinality is the shorthand's value; its ends are never written", () => {
  const c = compiled(SOURCE);
  const at = (i) => open(edgeAt(c, `relations[${i}]`));
  assert.deepEqual(
    changedLines(SOURCE, staged(at(0), { cardinality: "one-one" })),
    [
      [
        "  - orders.customer_id -> customers.id",
        "  - orders.customer_id -> customers.id: one-one",
      ],
    ],
  );
  assert.deepEqual(
    changedLines(SOURCE, staged(at(1), { cardinality: "many-many" })),
    [
      [
        "  - order_lines.order_id -> orders.id: one-many",
        "  - order_lines.order_id -> orders.id: many-many",
      ],
    ],
  );
  assert.deepEqual(
    changedLines(SOURCE, staged(at(1), { cardinality: UNSET })),
    [
      [
        "  - order_lines.order_id -> orders.id: one-many",
        "  - order_lines.order_id -> orders.id",
      ],
    ],
    "Not set goes back to the plain form (many to one)",
  );
  const labelled = staged(at(1), { label: "has" });
  assert.deepEqual(changedLines(SOURCE, labelled), [
    [
      "  - order_lines.order_id -> orders.id: one-many",
      "  - order_lines.order_id -> orders.id: { label: has, cardinality: one-many }",
    ],
  ]);
  assert.deepEqual(errors(labelled), []);
  const relation = compiled(labelled).ast.erd.relations[1];
  assert.deepEqual(
    [relation.fromCardinality, relation.toCardinality, relation.label],
    ["one", "many", "has"],
  );
  const heavy = staged(at(2), { identifying: true });
  assert.deepEqual(errors(heavy), []);
  assert.equal(compiled(heavy).ast.erd.relations[2].identifying, true);
  assert.match(heavy, /from: active_customers\.id\n {4}to: customers\.id\n/);
  assert.deepEqual(changedLines(SOURCE, staged(at(3), { label: "copied" })), [
    [
      "  - orders-2.id -> order_lines.order_id: { label: copy }",
      "  - orders-2.id -> order_lines.order_id: { label: copied }",
    ],
  ]);
});

test("Save on a table is one undo step", () => {
  const session = open("order-lines");
  assert.deepEqual(
    api.saveEditSession(session, { ...session.values, title: "Lines" }),
    { kind: "saved" },
  );
  const text = api.diagramStore.get().text;
  assert.match(
    text,
    /- name: order_lines\n {4}columns: \[order_id uuid pk fk, line_no int pk\]\n {4}title: Lines\n/,
  );
  assert.deepEqual(ids(text), IDS);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a table takes its relations and the center; the repeat keeps its id", () => {
  const c = compiled(SOURCE);
  const consequences = api.deleteConsequences(c, "orders", SOURCE);
  assert.deepEqual(consequences, { nested: 0, connections: 2, notes: 0 });
  assert.equal(
    api.deleteDescription(consequences),
    "2 connections to it are deleted too. You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, "orders"), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(
    text,
    /center:|name: orders\n|orders\.customer_id|-> orders\.id/,
  );
  const { orders, ...rest } = IDS;
  assert.equal(orders, "orders");
  assert.deepEqual(ids(text), rest, "Orders keeps orders-2");
  assert.match(
    text,
    /- name: Orders\n {4}columns: \[id int\]\n {4}id: orders-2\n/,
  );
  assert.match(text, /orders-2\.id -> order_lines\.order_id/);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a schema takes its tables, their relations and notes", () => {
  const c = compiled(SOURCE);
  const consequences = api.deleteConsequences(c, "sales", SOURCE);
  assert.deepEqual(consequences, { nested: 2, connections: 3, notes: 1 });
  assert.equal(
    api.deleteDescription(consequences),
    "2 elements inside it, 3 connections to it and 1 note on it are deleted too. You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, "sales"), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /schemas:|customers\.id|Strict rules|center:/);
  assert.deepEqual(ids(text), {
    order_lines: "order-lines",
    Orders: "orders-2",
    active_customers: "active-customers",
  });
  assert.match(text, /orders-2\.id -> order_lines\.order_id/);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("a relation is deleted alone", () => {
  const c = compiled(SOURCE);
  const relation = edgeAt(c, "relations[2]");
  assert.equal(
    api.deleteDescription(api.deleteConsequences(c, relation, SOURCE)),
    "You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, relation), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /active_customers\.id|label: same/);
  assert.deepEqual(ids(text), IDS);
  assert.equal(compiled(text).ast.erd.relations.length, 3);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("the previews compile: a table or view alone, a schema and a relation in their model", () => {
  const c = compiled(SOURCE);
  const changes = {
    sales: { title: "Changed" },
    orders: { title: "Changed" },
    "active-customers": { description: "Changed" },
    [edgeAt(c, "relations[1]")]: { label: "Changed" },
  };
  for (const [id, values] of Object.entries(changes)) {
    const session = open(id);
    const source = api.previewText(SOURCE, c, session, {
      ...session.values,
      ...values,
    });
    assert.ok(source, `${id} has a preview`);
    assert.match(source, /Changed/, source);
    const drawn = api.compileText(source);
    assert.ok(drawn.ast && drawn.spec, source);
    assert.equal(api.drawnKind(drawn), "erd", source);
    assert.deepEqual(
      drawn.issues.filter((issue) => issue.severity === "error"),
      [],
      source,
    );
  }
});
