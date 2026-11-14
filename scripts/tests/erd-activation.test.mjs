/**
 * DG-95 E5 — the ERD switch-on's own state and publishing rules:
 *
 * - The view-mode choice (All columns / Keys / Names) is per document and gives way for good the
 *   moment the file's own `detail` changes, also when it later changes back (columns → keys →
 *   columns): a stale choice never returns.
 * - Publishing an ERD keeps its vocabulary (schemas, tables and views in written order, relations
 *   in every form with map ends cleaned), drops notes, private keys and every hint `source`, and
 *   sanitizes to itself.
 * - The source line counts tables, views and relations, leaving out zero parts.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The stores read the hash at load (as documentation-pane.test.mjs stubs it); this file's own
// process, so nothing else sees the stub.
globalThis.window = {
  location: { hash: "#d/shop/model.yaml", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
};
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/erd-activation-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);

// The hints key as the active organization pack spells it (`hints:` when it spells none).
const { keySpelling } = (
  await runnerImport(join(root, "src/spec/dialect/aliases.ts"), {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const HINTS = keySpelling("hints");

const erd = (detail) =>
  [
    'diagram: "2"',
    "kind: erd",
    "title: Shop",
    ...(detail ? [`detail: ${detail}`] : []),
    "entities:",
    "  - { name: customers, columns: [id int pk, name text] }",
    "  - { name: orders, columns: [id int pk, customer_id int fk] }",
    "relations:",
    "  - orders.customer_id -> customers.id",
    "",
  ].join("\n");

const PATH = "shop/model.yaml";
const shown = () => m.shownErdDocument();
const drawnDetail = () =>
  m.effectiveErdDetail(
    m.erdDetailStore.get().choices[PATH],
    m.diagramStore.get().drawn.erd.detail,
  );

test("a choice is per document and drawn over the file's detail", () => {
  m.diagramActions.load(erd("columns"), PATH);
  assert.deepEqual(shown(), { key: PATH, authored: "columns" });
  m.erdDetailActions.set(PATH, "names", "columns");
  assert.equal(drawnDetail(), "names");
  // Choosing the file's own detail clears the choice.
  m.erdDetailActions.set(PATH, "columns", "columns");
  assert.equal(m.erdDetailStore.get().choices[PATH], undefined);
});

test("the file's detail changing drops the choice for good: columns -> keys -> columns", () => {
  m.diagramActions.load(erd("columns"), PATH);
  m.erdDetailActions.set(PATH, "names", "columns");
  assert.equal(drawnDetail(), "names");
  m.diagramActions.load(erd("keys"), PATH);
  assert.equal(drawnDetail(), "keys", "the file wins");
  m.diagramActions.load(erd("columns"), PATH);
  assert.equal(drawnDetail(), "columns", "the stale choice does not return");
  assert.equal(m.erdDetailStore.get().choices[PATH], undefined);
});

test("the detail written away and back (columns default) drops the choice too", () => {
  m.diagramActions.load(erd("keys"), PATH);
  m.erdDetailActions.set(PATH, "names", "keys");
  m.diagramActions.load(erd(undefined), PATH);
  m.diagramActions.load(erd("keys"), PATH);
  assert.equal(drawnDetail(), "keys");
});

// Refine 2: the baseline is kept per document across a compile that is not an ERD.
test("an ERD → architecture → ERD detour cannot revive a stale choice", () => {
  const as = (kind, detail) =>
    erd(detail).replace("kind: erd", `kind: ${kind}`);
  m.diagramActions.load(as("erd", "columns"), PATH);
  m.erdDetailActions.set(PATH, "names", "columns");
  assert.equal(drawnDetail(), "names");
  m.diagramActions.load(as("architecture", "columns"), PATH);
  assert.equal(m.diagramStore.get().drawn.erd, undefined, "not an ERD now");
  m.diagramActions.load(as("architecture", "keys"), PATH);
  m.diagramActions.load(as("erd", "keys"), PATH);
  assert.equal(drawnDetail(), "keys", "the file's new detail");
  m.diagramActions.load(as("erd", "columns"), PATH);
  assert.equal(drawnDetail(), "columns", "no Names");
  assert.equal(m.erdDetailStore.get().choices[PATH], undefined);
});

test("keys seen between two detours still drops the choice: erd columns → arch → erd keys → arch → erd columns", () => {
  const as = (kind, detail) =>
    erd(detail).replace("kind: erd", `kind: ${kind}`);
  m.diagramActions.load(as("erd", "columns"), PATH);
  m.erdDetailActions.set(PATH, "names", "columns");
  m.diagramActions.load(as("architecture", "columns"), PATH);
  m.diagramActions.load(as("erd", "keys"), PATH);
  m.diagramActions.load(as("architecture", "keys"), PATH);
  m.diagramActions.load(as("erd", "columns"), PATH);
  assert.equal(drawnDetail(), "columns", "no Names");
  assert.equal(m.erdDetailStore.get().choices[PATH], undefined);
});

test("a detour whose detail comes back unchanged keeps the choice (the file's detail never moved)", () => {
  const as = (kind, detail) =>
    erd(detail).replace("kind: erd", `kind: ${kind}`);
  m.diagramActions.load(as("erd", "columns"), PATH);
  m.erdDetailActions.set(PATH, "names", "columns");
  m.diagramActions.load(as("architecture", "columns"), PATH);
  m.diagramActions.load(as("erd", "columns"), PATH);
  assert.equal(drawnDetail(), "names");
  m.erdDetailActions.set(PATH, "columns", "columns");
});

test("another document's choice is untouched by this one's edits", () => {
  m.diagramActions.load(erd("columns"), "other.yaml");
  m.erdDetailActions.set("other.yaml", "keys", "columns");
  m.diagramActions.load(erd("columns"), PATH);
  m.diagramActions.load(erd("names"), PATH);
  assert.deepEqual(m.erdDetailStore.get().choices["other.yaml"], {
    detail: "keys",
    over: "columns",
  });
});

const PUBLISH = `# a comment
diagram: "2"
kind: erd
title: Sales
detail: keys
arrangement: star
center: fact_sales
private: true
notes:
  - { id: n1, text: internal only, at: fact_sales }
schemas:
  - { name: sales, title: Sales, owner: someone }
views:
  - name: v_revenue
    schema: sales
    columns: [customer_id int, revenue numeric]
entities:
  - name: fact_sales
    schema: sales
    rows: 1200
    ${HINTS}: { role: fact, source: lib://DataFiles/fact_sales.qvd, synthetic-key: true, extra: 1 }
    metrics: { cost: 3 }
    columns:
      - id int pk
      - { name: Customer ID, type: int, fk: true, pii: true, secret: x }
  - name: dim_customer
    ${HINTS}: { role: dimension, source: "Connection: CRM" }
    columns: [id int pk]
relations:
  - fact_sales.Customer ID -> dim_customer.id
  - fact_sales.id -> dim_customer.id: one-zero-one
  - fact_sales.id -> fact_sales.id: { label: self, hidden: 1 }
  - id: by-map
    from: { entity: v_revenue, column: customer_id }
    to: dim_customer
    cardinality: many-one
    identifying: true
    note: private
`;

test("publishing an ERD keeps its vocabulary, drops notes and every hint source, and sanitizes to itself", () => {
  const out = m.sanitizePublishedText(PUBLISH);
  assert.equal(m.sanitizePublishedText(out), out, "idempotent");
  assert.doesNotMatch(out, /fact_sales\.qvd|Connection: CRM|source/);
  assert.doesNotMatch(out, /internal only|private|metrics|secret|owner|extra/);
  const doc = parse(out);
  assert.equal(doc.kind, "erd");
  assert.equal(doc.detail, "keys");
  assert.equal(doc.arrangement, "star");
  assert.equal(doc.center, "fact_sales");
  assert.equal(doc.notes, undefined);
  // Views were written before entities: that order is the entity order, so it stays.
  assert.deepEqual(
    Object.keys(doc).filter((k) => k === "views" || k === "entities"),
    ["views", "entities"],
  );
  assert.deepEqual(doc.schemas, [{ name: "sales", title: "Sales" }]);
  assert.deepEqual(doc.entities[0][HINTS], {
    role: "fact",
    "synthetic-key": true,
  });
  assert.deepEqual(doc.entities[0].columns[1], {
    name: "Customer ID",
    type: "int",
    fk: true,
    pii: true,
  });
  assert.deepEqual(doc.entities[1][HINTS], { role: "dimension" });
  assert.deepEqual(doc.relations.slice(0, 3), [
    "fact_sales.Customer ID -> dim_customer.id",
    { "fact_sales.id -> dim_customer.id": "one-zero-one" },
    { "fact_sales.id -> fact_sales.id": { label: "self" } },
  ]);
  assert.deepEqual(doc.relations[3], {
    id: "by-map",
    from: { entity: "v_revenue", column: "customer_id" },
    to: "dim_customer",
    cardinality: "many-one",
    identifying: true,
  });
  // The published text compiles to the same ERD scene as the authored one.
  const a = m.checkText(PUBLISH, m.ICON_NAMES);
  const b = m.checkText(out, m.ICON_NAMES);
  assert.deepEqual(
    b.spec.nodes.map((n) => [n.id, n.type, n.data.order]),
    a.spec.nodes.map((n) => [n.id, n.type, n.data.order]),
  );
  assert.deepEqual(
    b.spec.edges.map((e) => [e.id, e.source, e.target]),
    a.spec.edges.map((e) => [e.id, e.source, e.target]),
  );
  assert.deepEqual(b.erd, a.erd);
  // A map end keeps `entity` and `column` only.
  const ends = parse(
    m.sanitizePublishedText(
      'diagram: "2"\nkind: erd\nrelations:\n  - { from: { entity: a, column: x, junk: 1 }, to: { entity: b, junk: 2 } }\n',
    ),
  ).relations[0];
  assert.deepEqual(ends, {
    from: { entity: "a", column: "x" },
    to: { entity: "b" },
  });
});

test("the source line counts tables, views and relations, leaving out zero parts", () => {
  assert.equal(m.erdCountsText(3, 1, 4), "3 tables · 1 view · 4 relations");
  assert.equal(m.erdCountsText(1, 0, 0), "1 table");
  assert.equal(m.erdCountsText(0, 2, 1), "2 views · 1 relation");
  assert.equal(m.erdCountsText(0, 0, 0), "0 tables");
});
