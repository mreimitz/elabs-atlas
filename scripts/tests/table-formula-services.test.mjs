/**
 * DG-583: the rows API's formula reads (server/managed/table-row-services.mjs) over a
 * recording database double, on the policy fixture's real decisions. A sort, filter, sum or
 * group by a formula reading a table its reader may not open is refused once, before any row
 * is read, and the raw answer holds no hidden value. The read again after a float overflow in a
 * formula's SQL works no formula out in the database: past 100,000 rows its ALLROWS cells
 * answer #CALC!, and the page is answered. Only the first page counts the table for
 * `unsortableColumns`. `hiddenColumns` names the hidden formulas without reading a row.
 *
 * The double answers each statement by its text; every statement is recorded, so a test reads
 * exactly what the services asked the database. The database's own overflow is proven in
 * scripts/integration/managed-table-formula-query.test.mjs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { tableRowsError } from "../../server/managed/routes/table-rows.mjs";
import {
  ALLROWS_ROWS_MAX,
  TOO_MANY_ROWS,
} from "../../src/spec/table-formula.mjs";
import { FORMULA_SORT_ROWS_MAX } from "../../server/managed/table-rows.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
/** A supplier's rate in the table the reader may not open; never in an answer. */
const SECRET = 1450;

const suppliersText = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: rate, label: Rate, type: number }
views:
  - { id: all, name: All suppliers, kind: grid }
`;
const workText = (suppliers) => `table: 1
title: Work
one: job
columns:
  - { key: no, label: Job, type: text }
  - { key: rate, label: Rate, type: number }
  - { key: days, label: Days, type: number }
  - { key: sup, label: Suppliers, type: link, table: ws/${suppliers}, many: true }
  - { key: srate, label: Supplier rate, type: lookup, via: sup, column: rate }
  - { key: price, label: Price, type: formula, formula: "{rate} * {days}" }
  - { key: root, label: Root, type: formula, formula: 'IF(ISBLANK({rate}), "", SQRT({rate} - 5))' }
  - { key: total, label: Total, type: formula, formula: "SUM({srate})" }
  - { key: cost, label: Cost, type: formula, formula: "{total} * 2" }
  - { key: share, label: Share, type: formula, formula: "{rate} / SUM(ALLROWS({rate}))" }
views:
  - { id: all, name: All jobs, kind: grid }
`;

/**
 * Work (in the team folder: dana reads it) linking to Suppliers (in the restricted folder by
 * default: dana may not open it). `rows` is the table's size as the double reports it;
 * `overflow` makes every whole-table formula statement fail as PostgreSQL does on a float
 * overflow (SQLSTATE 22003); `store: false` leaves Work without a row store.
 */
function world({
  rows = 3,
  overflow = false,
  store = true,
  suppliersFolder = "restricted",
} = {}) {
  const f = fixture();
  const work = randomUUID();
  const suppliers = randomUUID();
  const workStore = randomUUID();
  const suppliersStore = randomUUID();
  const base = f.facts.documents.shared;
  const revision = f.facts.revisions.draft;
  const texts = new Map();
  for (const [id, rev, folderId, text] of [
    [work, randomUUID(), "team", workText(suppliers)],
    [suppliers, randomUUID(), suppliersFolder, suppliersText],
  ]) {
    f.facts.documents[id] = {
      ...structuredClone(base),
      id,
      kind: "table",
      headRevisionId: rev,
      publicationId: null,
      folderId,
      ...(folderId === "restricted"
        ? { ownerId: "restricted-owner", authorId: "restricted-owner" }
        : {}),
    };
    f.facts.revisions[rev] = {
      ...structuredClone(revision),
      id: rev,
      documentId: id,
    };
    f.facts.history[id] = [rev];
    texts.set(rev, text);
  }
  const page = [1, 2, 3].map((n) => ({
    id: randomUUID(),
    position: String(n),
    cells: { no: `J-${n}`, rate: n * 10, days: n },
  }));
  const sent = [];
  const overflowError = () =>
    Object.assign(new Error("value out of range: overflow"), {
      code: "22003",
    });
  const tx = {
    policyEpoch: 1,
    async query(text, values = []) {
      sent.push(text);
      if (text.includes("FROM revisions"))
        return { rows: [{ source_bytes: Buffer.from(texts.get(values[0])) }] };
      if (text.includes("FROM table_stores WHERE document_id")) {
        const id = values[0] === work ? workStore : suppliersStore;
        return { rows: store || values[0] !== work ? [{ id }] : [] };
      }
      if (text.includes("pg_collation")) return { rows: [{ icu: true }] };
      if (text.includes("set_config('enable_nestloop'")) return { rows: [{}] };
      if (text.startsWith("SELECT CASE WHEN (SELECT st.row_count"))
        return { rows: [{ n: Math.min(rows, values[1]) }] };
      if (text.includes("jsonb_object_agg(k, r.cells->k)")) {
        const n = Math.min(rows, values[2]);
        return {
          rows: Array.from({ length: n }, (_, i) =>
            i < page.length
              ? { id: page[i].id, cells: page[i].cells }
              : { id: randomUUID(), cells: { rate: 1 } },
          ),
        };
      }
      if (text.includes("x.change_seq"))
        return {
          rows: page.map((row) => ({
            change_seq: "7",
            marked: 0,
            settings_on: true,
            id: row.id,
            position: row.position,
            version: 1,
            cells: row.cells,
            updated_by: null,
            updated_at: null,
          })),
        };
      if (text.includes("w AS (SELECT r.id")) {
        if (overflow) throw overflowError();
        return {
          rows: page.map((row) => ({
            id: row.id,
            v0: 0.5,
            e0: null,
            settings_on: true,
          })),
        };
      }
      if (text.includes("table_links")) return { rows: [] };
      // DG-588: neither table of this world was ever published.
      if (text.includes("published_as")) return { rows: [] };
      // Nobody here has asked to publish the table.
      if (text.includes("FROM proposals")) return { rows: [] };
      throw new Error(`unexpected statement: ${text.slice(0, 80)}`);
    },
  };
  const context = {
    settings: { tenantId: TENANT },
    store: {
      read: (fn) => fn(tx),
      transaction: (fn) => fn(tx),
    },
    async authenticate(_tx, actor) {
      return { actor, state: { actor, now: NOW }, now: NOW };
    },
    async load() {
      return f.facts;
    },
    decide(facts, actor, now, action, resource, operation = {}) {
      const decision = evaluatePolicy({
        actor,
        facts,
        now,
        action,
        resource,
        operation,
      });
      if (!decision.allowed) throw new StoreError("not-found");
    },
  };
  const codec = {
    encode: (value) => Buffer.from(JSON.stringify(value)).toString("base64url"),
    decode: (text) => JSON.parse(Buffer.from(text, "base64url").toString()),
  };
  const services = createTableRowServices({ context, cursorCodec: codec });
  return {
    services,
    work,
    suppliers,
    page,
    sent,
    dana: { ...f.actors.dana, sessionId: "session-dana" },
    restrictedOwner: {
      ...f.actors["restricted-owner"],
      sessionId: "session-restricted-owner",
    },
    /** A later page's cursor, as a first page would hand it out. */
    after: codec.encode({ position: { p: "1", i: page[0].id } }),
  };
}

/** The raw answer the rows routes write for `error` (routes/table-rows.mjs). */
function answerOf(error) {
  const mapped = tableRowsError(error);
  const body = JSON.stringify({
    error: mapped.message,
    code: mapped.code,
    requestId: "r",
    ...(mapped.details ?? {}),
  });
  return { status: mapped.status, body, json: JSON.parse(body) };
}

/** The answer of `run()`: a raw refusal, or `{ status: 200, value }`. */
async function attempt(run) {
  try {
    return { status: 200, value: await run() };
  } catch (error) {
    return answerOf(error);
  }
}

const readsRows = (sent) =>
  sent.filter((text) => /table_rows|table_links/.test(text));

test("a sort, filter, sum or group by a formula reading a closed table is refused before any row is read", async () => {
  for (const store of [true, false]) {
    for (const key of ["total", "cost"]) {
      const w = world({ store });
      const calls = [
        () =>
          w.services.list({
            actor: w.dana,
            documentId: w.work,
            sort: { key, dir: "asc" },
          }),
        () =>
          w.services.list({
            actor: w.dana,
            documentId: w.work,
            sort: { key, dir: "desc" },
          }),
        () =>
          w.services.list({
            actor: w.dana,
            documentId: w.work,
            filter: [{ key, op: "gt", value: 0 }],
          }),
        () => w.services.query({ actor: w.dana, documentId: w.work, sum: key }),
        () =>
          w.services.query({
            actor: w.dana,
            documentId: w.work,
            sum: "price",
            groupBy: key,
          }),
        () =>
          w.services.query({
            actor: w.dana,
            documentId: w.work,
            filter: [{ key, op: "gt", value: 1000 }],
          }),
      ];
      for (const call of calls) {
        w.sent.length = 0;
        const res = await attempt(call);
        assert.equal(res.status, 403, `${store} ${key} ${res.body}`);
        assert.equal(res.json.code, "hidden-source", res.body);
        assert.equal(res.json.key, key, res.body);
        assert.ok(!res.body.includes(String(SECRET)), res.body);
        assert.deepEqual(readsRows(w.sent), [], `${key}: no row read`);
      }
    }
  }
});

test("the read again after a float overflow works no ALLROWS formula out in the database: #CALC! past 100,000 rows", async () => {
  const w = world({ rows: ALLROWS_ROWS_MAX + 1, overflow: true });
  const res = await attempt(() =>
    w.services.list({ actor: w.dana, documentId: w.work, limit: 3 }),
  );
  assert.equal(res.status, 200, res.body);
  assert.equal(res.value.rows.length, 3);
  for (const row of res.value.rows) {
    assert.deepEqual(row.cells.share, TOO_MANY_ROWS);
    // A formula without ALLROWS is still worked out for the rows answered.
    assert.equal(row.cells.price, row.cells.rate * row.cells.days);
  }
  // The first read's whole-table statement overflowed; the read again sent none.
  assert.equal(
    w.sent.filter((text) => text.includes("w AS (SELECT r.id")).length,
    1,
  );
});

test("without an overflow, ALLROWS past 100,000 rows is worked out by the database", async () => {
  const w = world({ rows: ALLROWS_ROWS_MAX + 1 });
  const res = await w.services.list({
    actor: w.dana,
    documentId: w.work,
    limit: 3,
  });
  for (const row of res.rows) assert.equal(row.cells.share, 0.5);
});

test("only the first page counts the table for unsortableColumns", async () => {
  const counts = (sent) =>
    sent.filter((text) =>
      text.startsWith("SELECT CASE WHEN (SELECT st.row_count"),
    ).length;
  for (const [size, expected] of [
    [FORMULA_SORT_ROWS_MAX + 1, ["root"]],
    [3, []],
  ]) {
    const w = world({ rows: size });
    const first = await w.services.list({ actor: w.dana, documentId: w.work });
    assert.deepEqual(first.unsortableColumns, expected);
    assert.deepEqual(first.hiddenColumns, ["total", "cost", "srate"]);
    assert.equal(counts(w.sent), 1);
    w.sent.length = 0;
    const later = await w.services.list({
      actor: w.dana,
      documentId: w.work,
      after: w.after,
    });
    assert.equal(later.rows.length, 3);
    assert.ok(
      !Object.hasOwn(later, "unsortableColumns"),
      JSON.stringify(later),
    );
    assert.deepEqual(later.hiddenColumns, ["total", "cost", "srate"]);
    assert.equal(counts(w.sent), 0, "a later page counts nothing");
  }
});

test("hiddenColumns names the hidden formulas and reads no row", async () => {
  const closed = world();
  const answer = await closed.services.hiddenColumns({
    actor: closed.dana,
    documentId: closed.work,
  });
  assert.deepEqual(answer, {
    documentId: closed.work,
    // DG-586: the lookup itself is worked out too, and the link names no closed table.
    hiddenColumns: ["total", "cost", "srate"],
    closedLinks: ["sup"],
  });
  assert.deepEqual(readsRows(closed.sent), []);
  assert.ok(!JSON.stringify(answer).includes(String(SECRET)));

  const open = world({ suppliersFolder: "team" });
  const mine = await open.services.hiddenColumns({
    actor: open.dana,
    documentId: open.work,
  });
  assert.deepEqual(mine.hiddenColumns, []);
  assert.deepEqual(readsRows(open.sent), []);

  // Someone who may not read the table learns nothing of it.
  const res = await attempt(() =>
    closed.services.hiddenColumns({
      actor: closed.restrictedOwner,
      documentId: closed.work,
    }),
  );
  assert.equal(res.status, 404, res.body);
  assert.ok(!res.body.includes("total"), res.body);
});
