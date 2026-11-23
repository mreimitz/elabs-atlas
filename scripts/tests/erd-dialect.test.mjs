// DG-95 E1 — the ERD vocabulary: schemas, entities, views, column and relation sugar, table
// hints (under the key the active organization pack spells), derived ids (as the tables-and-keys
// mapper expects), positioned diagnostics, the v2 schema branch, editor completions and
// snippets, the scene compiler and its contract, a 20-table model through the ERD layout family,
// and the single pipeline switch (left off). The mapper's round trip on the organization pack's
// banking model is checked by its own pack check of the same name.
import assert from "node:assert/strict";
import {
  BASE_DIALECT_FIXTURES,
  layeredDialectFixtures,
} from "./helpers/dialect-fixtures.mjs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { parse, stringify } from "yaml";
import { twentyTables } from "./fixtures/erd-scenes.mjs";
import { STAND_IN } from "./fixtures/stand-in-kind.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// ssrLoadModule (one module graph that stays open): the layout family loads elkjs lazily, and
// the switch test flips the very IMPLEMENTED_KINDS array the pipeline reads.
const server = await ssrTestServer(root);
after(() => server.close());
const m = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/erd-entry.ts"),
);
const C = m.erdContract;
// The hints key as the active organization pack spells it (`hints` when it spells none).
const { keySpelling } = await server.ssrLoadModule(
  join(root, "src/spec/dialect/aliases.ts"),
);
const H = keySpelling("hints");
/** The v2 diagram schema in the active pack's spelling (`dialect.schemas`), else `schema/`. */
const pack = loadOrganizationPack({ root });
const spelledV2 =
  pack.manifest.dialect?.schemas?.["arch-diagram.v2.schema.json"];
const V2_SCHEMA = spelledV2
  ? relative(root, join(pack.directory, spelledV2))
  : "schema/arch-diagram.v2.schema.json";
const erd = (body) => `diagram: "2"\nkind: erd\n${body}`;
const label = (i) => `${i.code} @ ${i.range?.start.line}:${i.range?.start.col}`;
const dialect = (text) => m.checkArchYaml(text, m.ICON_NAMES);
/** Issues other than the expected kind-not-implemented, as `code @ line:col`. */
const codes = (text) =>
  dialect(text)
    .issues.filter((i) => i.code !== "kind-not-implemented")
    .map(label);
const compile = (text) => m.compileErd(dialect(text).ast);
const fixturesDir = layeredDialectFixtures();
const fixture = (name) => readFile(join(fixturesDir, name), "utf8");
/** A base fixture (src/spec/dialect/__fixtures__/), whichever pack is active. */
const baseFixture = (name) =>
  readFile(join(BASE_DIALECT_FIXTURES, name), "utf8");
const erdFixtures = async (prefix = "", dir = fixturesDir) =>
  (await readdir(dir)).filter((n) =>
    new RegExp(`^${prefix}.*-erd-.*\\.yaml$`).test(n),
  );
const withoutOrder = ({ order: _o, ...rest }) => rest;

/** Every invariant of the scene contract (src/spec/flow-spec/erd.ts) on one compiled scene. */
function assertContract({ spec, view }, name) {
  assert.deepEqual(m.validateFlowSpec(spec, m.ERD_DEFINITIONS), [], name);
  assert.equal(spec.kind, "erd", name);
  assert.deepEqual(spec.layout, { engine: "elk", direction: view.direction });
  const schemas = spec.nodes.filter((n) => n.type === C.ERD_SCHEMA_TYPE);
  const entities = spec.nodes.filter((n) => n.type === C.ERD_ENTITY_TYPE);
  assert.equal(schemas.length + entities.length, spec.nodes.length, name);
  // Schemas first, then entities; dense order per type; one id space.
  assert.deepEqual(spec.nodes, [...schemas, ...entities], name);
  for (const list of [schemas, entities, spec.edges])
    assert.deepEqual(
      list.map((x) => x.data.order),
      list.map((_, i) => i),
      name,
    );
  const ids = [...spec.nodes, ...spec.edges].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, `${name}: ids unique`);
  assert.deepEqual(
    view.schemas,
    schemas.map((s) => s.id),
  );
  const byId = new Map(entities.map((e) => [e.id, e]));
  const linked = new Set();
  for (const e of spec.edges) {
    assert.equal(e.type, C.ERD_RELATION_TYPE, name);
    assert.equal(e.sourcePort, "out");
    assert.equal(e.targetPort, "in");
    assert.ok(C.ERD_CARDINALITIES.includes(e.data.fromCardinality), name);
    assert.ok(C.ERD_CARDINALITIES.includes(e.data.toCardinality), name);
    for (const [entity, column] of [
      [e.source, e.data.fromColumn],
      [e.target, e.data.toColumn],
    ]) {
      const node = byId.get(entity);
      assert.ok(node, `${name}: ${e.id} end ${entity}`);
      if (column === undefined) continue;
      assert.ok(node.data.columns.some((c) => c.name === column));
      linked.add(`${entity}.${column}`);
    }
  }
  for (const n of spec.nodes) {
    assert.equal(n.parent, undefined, name);
    assert.equal(n.position, undefined, name);
  }
  for (const e of entities) {
    assert.ok(C.ERD_ENTITY_TYPES.includes(e.data.entityType));
    if (e.data.schema !== undefined)
      assert.ok(view.schemas.includes(e.data.schema));
    for (const c of e.data.columns)
      assert.equal(c.linked === true, linked.has(`${e.id}.${c.name}`), name);
  }
  if (view.center !== undefined) {
    assert.equal(view.arrangement, "star");
    assert.ok(byId.has(view.center));
  }
}

test("every erd fixture reports exactly its expected, positioned issues and quick fixes", async () => {
  // The base fixtures (DG-115: valid- and invalid-erd-refs); the active pack's are checked too,
  // and its own count is its pack check's.
  assert.equal((await erdFixtures("", BASE_DIALECT_FIXTURES)).length, 13);
  const names = await erdFixtures();
  for (const name of names) {
    const text = await fixture(name);
    const expected = [...text.matchAll(/^# expect: (.+)$/gm)]
      .map((x) => x[1].trim())
      .sort();
    const r = dialect(text);
    assert.deepEqual(r.issues.map(label).sort(), expected, name);
    for (const i of r.issues) assert.ok(i.range, `${name}: ${i.code} unplaced`);
    for (const [, at, want] of text.matchAll(
      /^# expect-suggestion: (\S+ @ \S+) = (.+)$/gm,
    ))
      assert.equal(
        r.issues.find((i) => label(i) === at)?.suggestion,
        want.trim(),
        `${name}: ${at}`,
      );
    // The pipeline (switched on by E5) never produces a flow-spec issue for them, and compiles
    // each to the ERD scene.
    const checked = m.checkText(text, m.ICON_NAMES);
    assert.deepEqual(
      checked.issues.filter((i) => i.stage === "flow-spec"),
      [],
      name,
    );
    assert.ok(checked.erd, name);
  }
});

test("the scene of every erd fixture follows the contract; valid ones compile with zero issues", async () => {
  for (const name of await erdFixtures()) {
    const text = await fixture(name);
    if (name.startsWith("valid-")) assert.deepEqual(codes(text), [], name);
    assertContract(compile(text), name);
  }
});

test("the spec example: sugar and map forms, defaults, names, views, notes and story", async () => {
  const { spec, view } = compile(await baseFixture("valid-erd-example.yaml"));
  assert.deepEqual(view, {
    layout: "auto",
    direction: "LR",
    detail: "columns",
    arrangement: "layered",
    schemas: ["sales"],
  });
  assert.deepEqual(
    spec.nodes.map((n) => [n.id, n.data.entityType ?? "schema"]),
    [
      ["sales", "schema"],
      ["customers", "table"],
      ["orders", "table"],
      ["order-lines-2", "table"],
      ["sales-facts", "table"],
      ["active-customers", "view"],
    ],
  );
  const edges = Object.fromEntries(spec.edges.map((e) => [e.id, e]));
  assert.deepEqual(Object.keys(edges), [
    "orders.customer_id->customers.id",
    "orders.customer_id->customers.id#2",
    "order-lines",
    "Sales Facts.Customer ID->customers.Customer ID",
    "active_customers.id->customers.id",
  ]);
  // No cardinality: many → one; the pair splits uniquely.
  assert.deepEqual(
    Object.values(edges).map((e) => [
      e.data.fromCardinality,
      e.data.toCardinality,
    ]),
    [
      ["many", "one"],
      ["many", "one"],
      ["zero-many", "one"],
      ["many", "one"],
      ["one", "one"],
    ],
  );
  assert.deepEqual(edges["order-lines"].data, {
    fromColumn: "order_id",
    toColumn: "id",
    fromCardinality: "zero-many",
    toCardinality: "one",
    identifying: true,
    label: "contains",
    description: "An order line belongs to one order.",
    order: 2,
  });
  // An end written by name resolves to the entity's id.
  assert.equal(edges["order-lines"].source, "order-lines-2");
  assert.equal(
    edges["Sales Facts.Customer ID->customers.Customer ID"].source,
    "sales-facts",
  );
  const customers = spec.nodes.find((n) => n.id === "customers").data;
  assert.deepEqual(customers, {
    title: "Customers",
    entityType: "table",
    schema: "sales",
    columns: [
      { name: "id", type: "uuid", pk: true, linked: true },
      {
        name: "Customer Name",
        type: "text",
        nullable: true,
        pii: true,
        description: "As written on the first order.",
      },
      { name: "Customer ID", type: "text", linked: true },
    ],
    description: "Everyone who ever ordered.",
    rows: 120000,
    order: 0,
  });
  // A composite key: two pk columns, allowed.
  const lines = spec.nodes.find((n) => n.id === "order-lines-2").data;
  assert.deepEqual(
    lines.columns.filter((c) => c.pk).map((c) => c.name),
    ["order_id", "line_no"],
  );
});

test("views and tables keep the order their root keys are written in", async () => {
  const { spec } = compile(await fixture("valid-erd-views.yaml"));
  assert.deepEqual(
    spec.nodes.map((n) => [n.id, n.data.entityType, n.data.order]),
    [
      ["v-orders", "view", 0],
      ["orders", "table", 1],
    ],
  );
});

test("ids derive from name as the tables-and-keys mapper expects; a derived id never takes an authored one", () => {
  const text = erd(`schemas:
  - name: orders
  - name: "%%"
entities:
  - name: Orders
  - name: orders
  - name: "%%"
  - name: 2024 Sales
  - name: taken
  - id: orders-3
    name: Other
relations:
  - { id: taken, from: orders, to: orders-2 }
`);
  assert.deepEqual(codes(text), []);
  const { spec } = compile(text);
  assert.deepEqual(
    spec.nodes.map((n) => n.id),
    // Entities first (relation ends name them), then schemas; `-2`, `-3` never an authored id.
    [
      "orders-4",
      "schema",
      "orders",
      "orders-2",
      "entity",
      "entity-2024-sales",
      "taken-2",
      "orders-3",
    ],
  );
  assert.deepEqual(
    m.slugBase("2024 Sales", "entity", "entity"),
    "entity-2024-sales",
  );
});

/** The 20-table scene written back as ERD YAML (ids written, names = titles, map-form relations). */
function twentyTablesYaml() {
  const schemas = twentyTables.nodes
    .filter((n) => n.type === "erd/schema")
    .map((n) => ({ id: n.id, name: n.data.title }));
  const entity = (n) => ({
    id: n.id,
    name: n.data.title,
    ...(n.data.schema && { schema: n.data.schema }),
    ...(n.data.rows !== undefined && { rows: n.data.rows }),
    ...(n.data.hints && {
      [H]: Object.fromEntries(
        Object.entries(n.data.hints).map(([k, v]) => [
          k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
          v,
        ]),
      ),
    }),
    columns: n.data.columns.map(({ linked: _l, ...c }) => c),
  });
  const all = twentyTables.nodes.filter((n) => n.type === "erd/entity");
  const relations = twentyTables.edges.map((e) => ({
    from: e.data.fromColumn ? `${e.source}.${e.data.fromColumn}` : e.source,
    to: e.data.toColumn ? `${e.target}.${e.data.toColumn}` : e.target,
    cardinality: `${e.data.fromCardinality}-${e.data.toCardinality}`,
    ...(e.data.identifying && { identifying: true }),
    ...(e.data.label && { label: e.data.label }),
  }));
  return stringify({
    diagram: "2",
    kind: "erd",
    title: "Twenty tables",
    schemas,
    entities: all.filter((n) => n.data.entityType === "table").map(entity),
    views: all.filter((n) => n.data.entityType === "view").map(entity),
    relations,
  });
}

test("a 20-table model in YAML compiles to the family's fixture scene and lays out with zero geometry issues", async () => {
  const text = twentyTablesYaml();
  assert.deepEqual(codes(text), []);
  const { spec } = compile(text);
  const key = (x) => [x.id, x.type, withoutOrder(x.data)];
  const sorted = (list) =>
    list.map(key).sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepEqual(sorted(spec.nodes), sorted(twentyTables.nodes));
  assert.deepEqual(
    spec.edges.map((e) => [e.id, e.source, e.target, e.data]),
    twentyTables.edges.map((e) => [e.id, e.source, e.target, e.data]),
  );
  for (const detail of ["columns", "keys", "names"]) {
    const { erd: laid } = await m.layoutErd(spec.nodes, spec.edges, {
      detail,
    });
    assert.deepEqual(
      m.checkErdGeometry(laid, spec).map((i) => `${i.code} ${i.id}`),
      [],
      detail,
    );
  }
});

test("compile output is deterministic", async () => {
  for (const name of await erdFixtures("valid")) {
    const text = await fixture(name);
    assert.equal(
      JSON.stringify(compile(text)),
      JSON.stringify(compile(text)),
      name,
    );
  }
});

test("star: center by id or name, else the first fact table; center without star warns", async () => {
  const star = compile(await baseFixture("valid-erd-star-schema.yaml"));
  assert.equal(star.view.center, "fact-sales");
  assert.equal(star.view.detail, "keys");
  const fact = compile(
    erd(`arrangement: star
entities:
  - { name: d, columns: [id pk] }
  - { name: f, ${H}: { role: fact }, columns: [d_id] }
relations: [f.d_id -> d.id]
`),
  );
  assert.equal(fact.view.center, "f");
  const none = compile(erd(`arrangement: star\nentities: [{ name: a }]\n`));
  assert.equal(none.view.center, undefined);
  const layered = compile(erd(`center: a\nentities: [{ name: a }]\n`));
  assert.equal(layered.view.center, undefined);
  assert.deepEqual(codes(erd(`center: a\nentities: [{ name: a }]\n`)), [
    "center-ignored @ 3:9",
  ]);
});

test("the vocabulary exists only under diagram 2 + kind erd; architecture keys are rejected there", () => {
  assert.deepEqual(m.NOT_FOR_KIND.erd, [
    "zones",
    "nodes",
    "flows",
    "nodeStyle",
    "visual",
    "items",
    "density", // DG-416
    "labelMode",
    "labelPlacement",
    "acts",
    "stages", // DG-233
    "overview", // DG-234
  ]);
  assert.deepEqual(m.OWN_KEYS.erd, []);
  assert.equal(
    STAND_IN,
    undefined,
    "no undrawn kind without a vocabulary is left",
  );
  const text = erd(`direction: TB
zones: []
nodeStyle: card
visual: {}
flows: []
entities: [{ name: a }]
`);
  assert.deepEqual(codes(text).sort(), [
    "not-for-kind @ 4:1",
    "not-for-kind @ 5:1",
    "not-for-kind @ 6:1",
    "not-for-kind @ 7:1",
  ]);
  assert.equal(compile(text).view.direction, "TB");
  // Without diagram 2 + kind erd the keys mean nothing (an unknown-prop warning at most).
  for (const head of [
    'diagram: "2"\n',
    'diagram: "2"\nkind: process\n',
    'diagram: "1"\n',
  ]) {
    const r = dialect(`${head}entities: [{ name: a }]\n`);
    assert.equal(r.ast.erd, undefined, head);
  }
});

test("each erd vocabulary key overrides no architecture key but direction (OWN_KEYS.erd is empty)", () => {
  const architecture = new Set(Object.keys(m.buildArchSchema().properties));
  const overrides = Object.keys(m.erdSchemas().properties).filter(
    (key) => architecture.has(key) && key !== "direction",
  );
  assert.deepEqual(overrides, [...m.OWN_KEYS.erd]);
});

test("the v2 schema has an erd branch; Ajv strict compiles it and it agrees with normalize", async () => {
  const schema = JSON.parse(await readFile(join(root, V2_SCHEMA), "utf8"));
  const branch = schema.oneOf.find((b) => b.properties?.kind?.const === "erd");
  assert.ok(branch, "erd branch");
  for (const key of [
    "entities",
    "views",
    "schemas",
    "relations",
    "detail",
    "arrangement",
    "center",
    "direction",
  ])
    assert.ok(key in branch.properties, key);
  for (const key of m.NOT_FOR_KIND.erd)
    assert.ok(!(key in branch.properties), key);
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const validate = ajv.compile(schema);
  for (const name of await erdFixtures("valid")) {
    const doc = parse(await fixture(name));
    assert.ok(validate(doc), `${name}: ${JSON.stringify(validate.errors)}`);
  }
  const bad = [
    'entities: [{ name: a, columns: ["id uuid pk extra"] }]',
    "entities: [{ name: a }]\nrelations: [{ a -> a: many-to-one }]",
    `schemas: [{ name: s, ${H}: { role: fact } }]`,
    `entities: [{ name: a, ${H}: { synthetic_key: true } }]`,
    `entities: [{ name: a, ${H}: { role: facts } }]`,
    `entities: [{ name: a, columns: [{ name: x, ${H}: {} }] }]`,
    "nodes: []",
  ];
  for (const body of bad) {
    const doc = parse(erd(body));
    assert.equal(validate(doc), false, body);
    assert.ok(codes(erd(body)).length > 0, body);
  }
  const good = [
    'entities: [{ name: a, columns: ["id uuid pk", "x pk fk nullable pii", "y"] }]',
    "entities: [{ name: a }]\nrelations: [a -> a, { a -> a: zero-many-zero-one }, { a -> a: { label: self } }]",
  ];
  for (const body of good) {
    assert.ok(validate(parse(erd(body))), body);
    assert.deepEqual(codes(erd(body)), [], body);
  }
});

test("editor completions offer erd keys only in erd files; snippets are kind-scoped", () => {
  const keys = (path, text) =>
    m.schemasAt(path, text).flatMap((s) => Object.keys(s.properties ?? {}));
  const rootKeys = keys([], erd(""));
  for (const key of [
    "entities",
    "views",
    "schemas",
    "relations",
    "detail",
    "arrangement",
    "center",
    "direction",
    "notes",
    "story",
  ])
    assert.ok(rootKeys.includes(key), key);
  for (const key of m.NOT_FOR_KIND.erd) assert.ok(!rootKeys.includes(key), key);
  for (const text of [
    'diagram: "2"\n',
    'diagram: "2"\nkind: process\n',
    'diagram: "2"\nkind: tree\n',
    'diagram: "1"\n',
  ])
    for (const key of ["entities", "relations", "arrangement"])
      assert.ok(!keys([], text).includes(key), `${text} ${key}`);
  const text = erd(
    `entities:\n  - name: a\n    ${H}: {}\n    columns: [{ name: x }]\n`,
  );
  assert.deepEqual(
    keys(["entities", 0], text).sort(),
    [
      "columns",
      "description",
      // DG-116 (was: absent): a table naming a diagram draws it in a frame.
      "expand",
      "id",
      "name",
      H,
      "ref", // DG-115
      "rows",
      "schema",
      "title",
    ].sort(),
  );
  assert.deepEqual(keys(["entities", 0, H], text).sort(), [
    "data-island",
    "link-table",
    "role",
    "source",
    "synthetic-key",
  ]);
  assert.ok(keys(["entities", 0, "columns", 0], text).includes("pii"));
  assert.ok(
    keys(["relations", 0], erd("relations: [{ from: a }]\n")).includes(
      "cardinality",
    ),
  );
  const snippets = (kind) =>
    m.entrySnippetsFor(kind).map((s) => `${s.path}:${s.label}`);
  assert.deepEqual(snippets("erd"), [
    "entities:entity",
    "relations:relation",
    "schemas:schema",
  ]);
  for (const kind of ["architecture", "process", "tree"])
    assert.ok(!snippets(kind).some((s) => s.startsWith("entities:")), kind);
});

test("the switch is on (E5): checkText compiles the ERD scene; taken out, the file falls back", async () => {
  const text = await baseFixture("valid-erd-example.yaml");
  assert.ok(m.IMPLEMENTED_KINDS.includes("erd"));
  const on = m.checkText(text, m.ICON_NAMES);
  assert.equal(m.compilesAsErd(on.ast), true);
  assert.equal(on.view, null);
  assert.equal(on.spec.kind, "erd");
  assert.deepEqual(on.erd, m.compileErd(on.ast).view);
  assert.deepEqual(
    on.issues.map((i) => i.code),
    [],
  );
  // Taking `erd` out of IMPLEMENTED_KINDS is the whole switch back.
  const at = m.IMPLEMENTED_KINDS.indexOf("erd");
  m.IMPLEMENTED_KINDS.splice(at, 1);
  try {
    const off = m.checkText(text, m.ICON_NAMES);
    assert.equal(m.compilesAsErd(off.ast), false);
    assert.equal(off.erd, undefined);
    assert.ok(off.issues.some((i) => i.code === "kind-not-implemented"));
  } finally {
    m.IMPLEMENTED_KINDS.splice(at, 0, "erd");
  }
});

test("DG-115: a table's catalog ref fills an unwritten title and names its card; a ws/ ref is kept; columns stay authored", async () => {
  const { bundledCatalog } = await server.ssrLoadModule(
    join(root, "src/catalog/catalog-bundle.ts"),
  );
  const catalog = bundledCatalog();
  const text = await fixture("valid-erd-refs.yaml");
  // The catalog fill runs in the pipeline, given a catalog.
  const r = m.checkText(text, m.ICON_NAMES, { catalog });
  assert.deepEqual(r.issues.map(label), []);
  const entity = (id) =>
    r.spec.nodes.find((n) => n.type === C.ERD_ENTITY_TYPE && n.id === id).data;
  const warehouse = entity("warehouse-facts");
  assert.equal(warehouse.title, "Warehouse target", "the entry's name");
  assert.equal(warehouse.catalogEntry, "connectivity/targets/warehouse");
  assert.equal(warehouse.ref, "catalog/connectivity/warehouse");
  assert.equal(warehouse.icon, undefined, "the table draws no catalog icon");
  assert.deepEqual(
    warehouse.columns.map((c) => c.name),
    ["id"],
  );
  assert.equal(entity("people").title, "People", "a written title wins");
  assert.equal(entity("people").catalogEntry, "generic/people/data-engineer");
  assert.equal(entity("sign-in").ref, "ws/drill/sign-in");
  assert.equal(entity("sign-in").catalogEntry, undefined);
  assert.equal(entity("sign-in").title, "sign_in");
  // A misspelt entry is reported on the ref, with the nearby name as its quick fix.
  const typo = m.checkText(
    text.replace("generic/data-engineer", "generic/data-enginer"),
    m.ICON_NAMES,
    { catalog },
  );
  assert.deepEqual(typo.issues.map(label), ["ref-missing @ 10:10"]);
  assert.equal(typo.issues[0].suggestion, "catalog/generic/data-engineer");
});

test("an entity's schema is a schema id or name; an unknown one is positioned with a quick fix", () => {
  const text = erd(`schemas:
  - name: sales_ops
entities:
  - { name: a, schema: sales_ops }
  - { name: b, schema: sales-ops }
  - { name: c, schema: sales-opz }
`);
  const r = dialect(text);
  const hit = r.issues.find((i) => i.code === "unknown-schema");
  assert.deepEqual(codes(text), ["unknown-schema @ 8:24"]);
  assert.equal(hit.suggestion, "sales-ops");
  const { spec } = compile(text);
  assert.deepEqual(
    spec.nodes.map((n) => [n.id, n.data.schema]),
    [
      ["sales-ops", undefined],
      ["a", "sales-ops"],
      ["b", "sales-ops"],
      ["c", undefined],
    ],
  );
});

// Refine 1 (owner decision 2026-10-05: a reference names an id or, when no id matches, a name).
const NAMED = erd(`arrangement: star
center: Fact Sales
schemas:
  - name: Sales Ops
entities:
  - name: Fact Sales
    schema: Sales Ops
    ${H}: { role: fact }
    columns:
      - { name: Customer ID }
      - { name: Date Key }
  - name: Dim Customer
    columns: [{ name: Customer ID, pk: true }]
  - name: Dim Date
    columns: [{ name: Date Key, pk: true }]
relations:
  - Fact Sales.Customer ID -> Dim Customer.Customer ID: many-one
  - from: Fact Sales.Date Key
    to: Dim Date.Date Key
  - from: { entity: Fact Sales, column: Date Key }
    to: { entity: Dim Date, column: Date Key }
  - Fact Sales -> Dim Customer
`);

test("refine 1: every reference field takes a name with spaces, in the v2 schema and the dialect alike", async () => {
  const schema = JSON.parse(await readFile(join(root, V2_SCHEMA), "utf8"));
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(
    schema,
  );
  assert.ok(validate(parse(NAMED)), JSON.stringify(validate.errors));
  assert.deepEqual(codes(NAMED), []);
  const { spec, view } = compile(NAMED);
  assert.equal(view.center, "fact-sales");
  assert.equal(
    spec.nodes.find((n) => n.id === "fact-sales").data.schema,
    "sales-ops",
  );
  assert.deepEqual(
    spec.edges.map((e) => [
      e.source,
      e.data.fromColumn,
      e.target,
      e.data.toColumn,
    ]),
    [
      ["fact-sales", "Customer ID", "dim-customer", "Customer ID"],
      ["fact-sales", "Date Key", "dim-date", "Date Key"],
      ["fact-sales", "Date Key", "dim-date", "Date Key"],
      ["fact-sales", undefined, "dim-customer", undefined],
    ],
  );
  // The same file written with ids resolves identically.
  const byId = NAMED.replaceAll("Fact Sales", "fact-sales")
    .replaceAll("Dim Customer", "dim-customer")
    .replaceAll("Dim Date", "dim-date")
    .replaceAll("schema: Sales Ops", "schema: sales-ops")
    .replace("name: fact-sales", "name: Fact Sales")
    .replace("name: dim-customer", "name: Dim Customer")
    .replace("name: dim-date", "name: Dim Date");
  assert.deepEqual(codes(byId), []);
  // Everything but the derived relation ids, which are built from the ends as written (§10.6).
  const withoutId = ({ id: _id, ...edge }) => edge;
  assert.deepEqual(
    compile(byId).spec.edges.map(withoutId),
    spec.edges.map(withoutId),
  );
  assert.deepEqual(
    compile(byId).spec.nodes,
    spec.nodes,
    "the same entities, schemas and columns",
  );
  assert.equal(compile(byId).view.center, view.center);
  // No reference field of the erd $defs carries the id pattern or calls itself an id only.
  const text = JSON.stringify({
    center: schema.$defs.rootErdCenter,
    end: schema.$defs.erdEndObject,
    entity: schema.$defs.erdEntity.properties.schema,
    from: schema.$defs.erdRelationObject.properties.from,
  });
  assert.ok(!text.includes("A-Za-z_"), text);
  assert.ok(!/the (entity|schema) id\b/i.test(text), text);
});

test("refine 1: relation ends are suggested in an erd file: entities, then entity.column", () => {
  const ids = m.endpointMetadata(NAMED, new Map()).map((e) => e.id);
  for (const id of [
    "fact-sales",
    "fact-sales.Customer ID",
    "dim-date.Date Key",
    "dim-customer",
  ])
    assert.ok(ids.includes(id), id);
  assert.ok(!ids.includes("sales-ops"), "a schema is not a relation end");
  // A sugar key inside `relations` is an end-point context, as in `flows`.
  const sugar = erd("relations:\n  - fact-sales.Customer ID -> dim\n");
  const at = sugar.length - 1;
  assert.equal(m.yamlContext(sugar, at)?.kind, "endpoint");
});
