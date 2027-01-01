/**
 * DG-593: what sending a table to Public asks when a table it shows can not be
 * read any more (in the Trash, purged), or no longer has a column a lookup
 * reads (server/managed/table-publishing.mjs `plan`), over the real table
 * graph. The same on a real database, and the submission itself, is proven in
 * scripts/integration/managed-table-publishing.test.mjs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createTableGraph, opener } from "../../server/managed/table-links.mjs";
import { createTablePublishing } from "../../server/managed/table-publishing.mjs";

const ME = randomUUID();
const SUPPLIERS = randomUUID();
const ORDERS = randomUUID();
const PUBLIC = randomUUID();

const orders = {
  title: "Orders",
  columns: [
    { key: "no", label: "Order", type: "text" },
    { key: "sup", label: "Supplier", type: "link", table: `ws/${SUPPLIERS}` },
    {
      key: "phone",
      label: "Phone",
      type: "lookup",
      via: "sup",
      column: "phone",
    },
  ],
};
const suppliers = (...keys) => ({
  title: "Suppliers",
  columns: keys.map((key) => ({ key, label: key, type: "text" })),
});

/**
 * The plan of Orders, `source` being the other table as its author reads it
 * (null: they can not), `answered` the answer of the publication before.
 */
async function planned({ source, answered }) {
  const tx = {
    async query(sql) {
      if (sql.includes("WITH RECURSIVE up"))
        return { rows: [{ personal: false, shared: false }] };
      if (answered && sql.startsWith("SELECT title, publication_id"))
        return { rows: [{ title: "Orders", publication_id: randomUUID() }] };
      if (answered && sql.includes("SELECT a.answers, p.revision_id"))
        return {
          rows: [{ answers: { sources: { [SUPPLIERS]: answered } } }],
        };
      if (sql.includes("FROM documents d LEFT JOIN table_stores") && source)
        return {
          rows: [{ id: SUPPLIERS, owner_id: ME, row_count: 3 }],
        };
      return { rows: [] };
    },
  };
  const { plan } = createTablePublishing({
    c: { settings: { limits: { maxFolderDepth: 8 } } },
    tenantId: randomUUID(),
    limits: {},
    definitionOf: async () => ({ table: orders }),
    storeOf: async () => null,
    readAs: async (_tx, read) => read,
    keepsCopy: async () => false,
    liveGraph: async () => {
      const graph = createTableGraph({
        tx,
        // The product's own opener over a read that refuses, as it does for
        // a table that is closed, in the Trash or purged.
        open: opener(
          async () => {
            if (!source) throw new StoreError("not-found");
            return { d: { title: "Suppliers" }, table: source };
          },
          async () => null,
        ),
        limits: { tablesPerChain: 10 },
      });
      return {
        graph,
        node: graph.top({
          documentId: ORDERS,
          table: orders,
          storeId: null,
        }),
      };
    },
  });
  const { sources } = await plan(
    tx,
    { id: ME },
    {},
    {
      d: {
        id: ORDERS,
        kind: "table",
        title: "Orders",
        publishedAs: answered ? PUBLIC : null,
        lineage: answered ? null : { sourceDocumentId: PUBLIC },
        folderId: randomUUID(),
      },
      revisionId: randomUUID(),
    },
  );
  assert.equal(sources.length, 1);
  return sources[0];
}

test("a table that can not be read is asked about, and nothing of it is said", async () => {
  const source = await planned({ source: null });
  assert.deepEqual(source, {
    documentId: SUPPLIERS,
    title: null,
    mine: false,
    kind: "rows",
    columns: ["Supplier", "Phone"],
    usedRows: 0,
    rowCount: null,
    sourceColumns: [],
    shownColumns: [],
    answers: ["leave-out"],
    before: null,
  });
});

test("a lookup of a column the other table no longer has names no column", async () => {
  const source = await planned({ source: suppliers("name") });
  assert.deepEqual(source.shownColumns, ["name"]);
  assert.deepEqual(source.sourceColumns, ["name"]);
  assert.deepEqual(source.answers, ["leave-out"]);
});

test("an earlier answer that is not offered any more is not handed back", async () => {
  for (const source of [null, suppliers("name")])
    assert.equal(
      (await planned({ source, answered: "show" })).before,
      null,
      source ? "column gone" : "table gone",
    );
  assert.equal(
    (await planned({ source: null, answered: "leave-out" })).before,
    "leave-out",
  );
});
