// DG-95 E2 — hand-built ERD scenes exactly as `compileErd` emits them (src/spec/flow-spec/erd.ts):
// schemas first, then entities in authored order, relations in authored order; dense `order`
// per type; `linked` on every column a relation names; relation ids `<from>-><to>` with `#2`
// for repeats; nominal ports `out` / `in`. The dialect does not exist yet, so the scenes are
// written as data.

/**
 * Builds a scene. `entities[].columns` are `[name, type?, flags?]` with flags a string of
 * `p` (pk), `f` (fk), `n` (nullable), `i` (pii). Relation ends are `entity.column` or `entity`.
 */
export function erdScene({ schemas = [], entities, relations }) {
  const ends = relations.map((r) => {
    const [from, fromColumn] = r.from.split(".");
    const [to, toColumn] = r.to.split(".");
    return { ...r, source: from, target: to, fromColumn, toColumn };
  });
  const linked = new Set();
  for (const r of ends) {
    if (r.fromColumn) linked.add(`${r.source}.${r.fromColumn}`);
    if (r.toColumn) linked.add(`${r.target}.${r.toColumn}`);
  }
  const nodes = [
    ...schemas.map((s, order) => ({
      id: s.id,
      type: "erd/schema",
      data: { title: s.title ?? s.id, order },
    })),
    ...entities.map((e, order) => ({
      id: e.id,
      type: "erd/entity",
      data: {
        title: e.title ?? e.id,
        entityType: e.view ? "view" : "table",
        ...(e.schema ? { schema: e.schema } : {}),
        columns: e.columns.map(([name, type, flags = ""]) => ({
          name,
          ...(type ? { type } : {}),
          ...(flags.includes("p") ? { pk: true } : {}),
          ...(flags.includes("f") ? { fk: true } : {}),
          ...(flags.includes("n") ? { nullable: true } : {}),
          ...(flags.includes("i") ? { pii: true } : {}),
          ...(linked.has(`${e.id}.${name}`) ? { linked: true } : {}),
        })),
        ...(e.rows !== undefined ? { rows: e.rows } : {}),
        ...(e.hints ? { hints: e.hints } : {}),
        order,
      },
    })),
  ];
  const seen = new Map();
  const edges = ends.map((r, order) => {
    const base = r.id ?? `${r.from}->${r.to}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const [fromCardinality, toCardinality] = r.card ?? ["many", "one"];
    return {
      id: n === 1 ? base : `${base}#${n}`,
      source: r.source,
      target: r.target,
      sourcePort: "out",
      targetPort: "in",
      type: "erd/relation",
      data: {
        ...(r.fromColumn ? { fromColumn: r.fromColumn } : {}),
        ...(r.toColumn ? { toColumn: r.toColumn } : {}),
        fromCardinality,
        toCardinality,
        ...(r.identifying ? { identifying: true } : {}),
        ...(r.label ? { label: r.label } : {}),
        order,
      },
    };
  });
  return { nodes, edges };
}

/**
 * Twenty tables: three schemas (sales, crm, ops) and six top-level tables; a view; a self
 * relation; two relations between one pair (shipments → stores); an entity-only end (the
 * view → customers) and a bare-entity relation (order_items → $Syn 1); load-script hints (synthetic
 * key, link table, data island, fact and dimension roles, a QVD source); all four
 * cardinalities; a long column name and a long type for the "…" fitting.
 */
export const twentyTables = erdScene({
  schemas: [
    { id: "sales", title: "Sales" },
    { id: "crm", title: "Customer relationship management" },
    { id: "ops", title: "Operations" },
  ],
  entities: [
    {
      id: "orders",
      schema: "sales",
      rows: 1250000,
      columns: [
        ["id", "uuid", "p"],
        ["customer_id", "uuid", "f"],
        ["ordered_at", "timestamptz"],
        ["status", "text"],
        ["total", "numeric(12,2)"],
        ["notes", "text", "n"],
      ],
    },
    {
      id: "order_items",
      schema: "sales",
      columns: [
        ["order_id", "uuid", "pf"],
        ["line_no", "int", "p"],
        ["product_id", "uuid", "f"],
        ["quantity", "int"],
        ["unit_price", "numeric(12,2)"],
      ],
    },
    {
      id: "products",
      schema: "sales",
      columns: [
        ["id", "uuid", "p"],
        ["sku", "text"],
        ["name", "text"],
        ["category_id", "int", "f"],
        ["supplier_id", "int", "fn"],
        ["list_price", "numeric(12,2)"],
      ],
    },
    {
      id: "product_categories",
      schema: "sales",
      columns: [
        ["id", "int", "p"],
        ["name", "text"],
      ],
    },
    {
      id: "payments",
      schema: "sales",
      columns: [
        ["id", "uuid", "p"],
        ["order_id", "uuid", "f"],
        ["paid_at", "timestamptz"],
        ["card_last_four_digits_for_reconciliation", "char(4)", "i"],
        ["amount", "numeric(12,2)"],
      ],
    },
    {
      id: "shipments",
      schema: "sales",
      columns: [
        ["id", "uuid", "p"],
        ["order_id", "uuid", "f"],
        ["origin_store_id", "int", "f"],
        ["dest_store_id", "int", "f"],
        ["shipped_at", "timestamptz", "n"],
      ],
    },
    {
      id: "v_customer_revenue",
      title: "Customer revenue",
      schema: "sales",
      view: true,
      columns: [
        ["customer_id", "uuid"],
        ["revenue", "numeric(14,2)"],
        ["orders", "bigint"],
      ],
    },
    {
      id: "customers",
      schema: "crm",
      rows: 48200,
      columns: [
        ["id", "uuid", "p"],
        ["email", "citext", "i"],
        ["full_name", "text", "i"],
        ["address_id", "uuid", "fn"],
        ["created_at", "timestamptz"],
      ],
    },
    {
      id: "addresses",
      schema: "crm",
      columns: [
        ["id", "uuid", "p"],
        ["street", "text", "i"],
        ["city", "text"],
        ["country", "char(2)"],
      ],
    },
    {
      id: "employees",
      schema: "crm",
      columns: [
        ["id", "int", "p"],
        ["name", "text", "i"],
        ["manager_id", "int", "fn"],
        ["hired_on", "date"],
      ],
    },
    {
      id: "stores",
      schema: "crm",
      columns: [
        ["id", "int", "p"],
        ["name", "text"],
        ["manager_id", "int", "f"],
        ["opened_on", "date"],
      ],
    },
    {
      id: "warehouses",
      schema: "ops",
      columns: [
        ["id", "int", "p"],
        ["address_id", "uuid", "f"],
        ["capacity", "int"],
      ],
    },
    {
      id: "inventory",
      schema: "ops",
      columns: [
        ["warehouse_id", "int", "pf"],
        ["product_id", "uuid", "pf"],
        ["on_hand", "int"],
        ["reorder_level", "timestamp with time zone default now()"],
      ],
    },
    {
      id: "suppliers",
      schema: "ops",
      columns: [
        ["id", "int", "p"],
        ["name", "text"],
        ["country", "char(2)"],
      ],
    },
    {
      id: "fact_sales",
      title: "Fact sales",
      rows: 9800000,
      hints: { role: "fact", source: "lib://DataFiles/fact_sales.qvd" },
      columns: [
        ["date_key", "int", "f"],
        ["product_id", "uuid", "f"],
        ["link_key", "text", "f"],
        ["amount", "numeric(12,2)"],
        ["quantity", "int"],
      ],
    },
    {
      id: "dim_date",
      title: "Date",
      hints: { role: "dimension" },
      columns: [
        ["date_key", "int", "p"],
        ["date", "date"],
        ["month", "int"],
        ["year", "int"],
      ],
    },
    {
      id: "link_calendar",
      title: "Link calendar",
      hints: { linkTable: true },
      columns: [
        ["link_key", "text", "p"],
        ["date_key", "int", "f"],
      ],
    },
    {
      id: "syn_1",
      title: "$Syn 1",
      hints: { syntheticKey: true },
      columns: [
        ["order_id", "uuid"],
        ["product_id", "uuid"],
      ],
    },
    {
      id: "exchange_rates",
      title: "Exchange rates",
      hints: { dataIsland: true },
      columns: [
        ["currency", "char(3)", "p"],
        ["rate", "numeric(10,6)"],
        ["valid_from", "date"],
      ],
    },
    {
      id: "audit_log",
      columns: [
        ["id", "bigint", "p"],
        ["employee_id", "int", "f"],
        ["action", "text"],
        ["at", "timestamptz"],
      ],
    },
  ],
  relations: [
    { from: "orders.customer_id", to: "customers.id" },
    { from: "order_items.order_id", to: "orders.id", identifying: true },
    { from: "order_items.product_id", to: "products.id" },
    { from: "products.category_id", to: "product_categories.id" },
    { from: "payments.order_id", to: "orders.id", card: ["zero-many", "one"] },
    { from: "shipments.order_id", to: "orders.id", card: ["zero-one", "one"] },
    { from: "shipments.origin_store_id", to: "stores.id", label: "origin" },
    { from: "shipments.dest_store_id", to: "stores.id", label: "destination" },
    { from: "v_customer_revenue", to: "customers.id", label: "per customer" },
    {
      from: "customers.address_id",
      to: "addresses.id",
      card: ["zero-one", "one"],
    },
    {
      from: "employees.manager_id",
      to: "employees.id",
      card: ["zero-many", "zero-one"],
      label: "reports to",
    },
    { from: "stores.manager_id", to: "employees.id" },
    { from: "inventory.warehouse_id", to: "warehouses.id", identifying: true },
    { from: "inventory.product_id", to: "products.id" },
    {
      from: "products.supplier_id",
      to: "suppliers.id",
      card: ["many", "zero-one"],
    },
    { from: "fact_sales.date_key", to: "dim_date.date_key" },
    { from: "fact_sales.product_id", to: "products.id" },
    { from: "fact_sales.link_key", to: "link_calendar.link_key" },
    { from: "link_calendar.date_key", to: "dim_date.date_key" },
    { from: "order_items", to: "syn_1", card: ["many", "one"] },
    {
      from: "audit_log.employee_id",
      to: "employees.id",
      card: ["zero-many", "one"],
    },
    { from: "warehouses.address_id", to: "addresses.id" },
  ],
});

/** A deterministic pseudo-random sequence (LCG) in [0, 1). */
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * `count` tables: four schemas of eight plus top-level tables; each table after the first links
 * to one or two earlier ones (seeded), one self relation, a bare-entity relation.
 */
export function generatedTables(count = 40, seed = 7) {
  const rand = lcg(seed);
  const schemas = ["s1", "s2", "s3", "s4"].map((id) => ({
    id,
    title: `Schema ${id}`,
  }));
  const entities = [];
  const relations = [];
  for (let i = 0; i < count; i++) {
    const id = `t${String(i).padStart(2, "0")}`;
    const schema = i < 32 ? schemas[Math.floor(i / 8)].id : undefined;
    const columns = [["id", "int", "p"]];
    const links = i === 0 ? 0 : 1 + (rand() < 0.4 ? 1 : 0);
    const targets = new Set();
    for (let k = 0; k < links; k++) targets.add(Math.floor(rand() * i));
    let n = 0;
    for (const t of targets) {
      const column = `ref_${n++}_id`;
      columns.push([column, "int", "f"]);
      relations.push({
        from: `${id}.${column}`,
        to: `t${String(t).padStart(2, "0")}.id`,
        card: [
          ["many", "zero-many"][Math.floor(rand() * 2)],
          ["one", "zero-one"][Math.floor(rand() * 2)],
        ],
      });
    }
    const extra = 1 + Math.floor(rand() * 5);
    for (let k = 0; k < extra; k++)
      columns.push([`attr_${k}`, ["text", "int", "date"][k % 3]]);
    entities.push({ id, ...(schema ? { schema } : {}), columns });
  }
  entities[5].columns.push(["parent_id", "int", "fn"]);
  relations.push({
    from: "t05.parent_id",
    to: "t05.id",
    card: ["zero-many", "zero-one"],
  });
  relations.push({ from: "t33", to: "t01" });
  return erdScene({ schemas, entities, relations });
}

export const fortyTables = generatedTables(40, 7);

// ── DG-95 E7: star schemas ───────────────────────────────────────────────────────────

/** A dimension card: its key and a few attributes. */
const dimension = (id, key, attrs, rows = 1000) => ({
  id,
  rows,
  hints: { role: "dimension" },
  columns: [[key, "int", "p"], ...attrs],
});

/** One fact table with a foreign key per dimension, as a star scene. */
const star = (keys, dimensions, nullable = []) =>
  erdScene({
    entities: [
      {
        id: "fact_sales",
        rows: 4800000,
        hints: { role: "fact" },
        columns: [
          ["sale_id", "bigint", "p"],
          ...keys.map((k) => [k, "int", nullable.includes(k) ? "fn" : "f"]),
          ["quantity", "int"],
          ["net_amount", "numeric(12,2)"],
        ],
      },
      ...dimensions,
    ],
    relations: dimensions.map((d, i) => ({
      from: `fact_sales.${keys[i]}`,
      to: `${d.id}.${keys[i]}`,
      ...(nullable.includes(keys[i])
        ? {
            card: [
              "zero-many",
              keys[i].startsWith("promo") ? "zero-one" : "one",
            ],
          }
        : {}),
    })),
  });

/**
 * The browser evidence of the ERD switch-on: one fact table with six foreign-key rows and six
 * dimensions, `arrangement: star`. Before E7 its routes crossed and wrapped around the fact.
 */
export const sixDimensionStar = star(
  [
    "date_id",
    "product_id",
    "store_id",
    "customer_id",
    "promo_id",
    "channel_id",
  ],
  [
    dimension("dim_date", "date_id", [
      ["day", "date"],
      ["month", "int"],
      ["year", "int"],
    ]),
    dimension("dim_product", "product_id", [
      ["name", "text"],
      ["category", "text"],
    ]),
    dimension("dim_store", "store_id", [
      ["name", "text"],
      ["region", "text"],
    ]),
    dimension("dim_customer", "customer_id", [
      ["name", "text", "i"],
      ["segment", "text"],
    ]),
    dimension("dim_promo", "promo_id", [["discount_pct", "numeric(5,2)"]]),
    dimension("dim_channel", "channel_id", [["name", "text"]]),
  ],
  ["customer_id", "promo_id"],
);
