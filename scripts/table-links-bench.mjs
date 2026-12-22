#!/usr/bin/env node
/**
 * DG-586: measures the two targets of linked tables through the Atlas HTTP API
 * (planning/Roadmap/DG-586-table-links-and-colour/item.md): a page of 100 rows that shows a value
 * two links away in a table of 100,000 rows, and a page of a table of 1,000,000 rows sorted by a
 * looked-up value. Report only, without a limit: the same page sorted by a value two links away
 * and a filter by a looked-up value.
 *
 * Starts its own throwaway hosted Atlas, database and ports, as scripts/table-api-bench.mjs does
 * (`--ephemeral`, required), and stops it afterwards. The database is held to `--db-cpus` (2) and
 * `--db-memory` (4g), the reference machine of the owner decision of 2026-12-18.
 *
 * Data: Regions (100 rows, `lead`), Suppliers (1,000 rows, each linked to a region, `lead` looked
 * up there), and two tables of points (100,000 and 1,000,000 rows, each linked to a supplier;
 * `rate` looked up one link away, `lead` two links away). The points are added by SQL into the
 * throwaway database with the cells, links and counters an API add writes, without its change log;
 * then ANALYZE. Reads go through HTTP. Every answer is compared with the values worked out here.
 *
 * Exits 0 when both targets pass, 1 when one misses or an answer is wrong, 2 on a setup problem.
 *
 * Usage: node scripts/table-links-bench.mjs --ephemeral [--rows-large 1000000]
 *   [--rows-small 100000] [--db-cpus 2] [--db-memory 4g] [--json <file>]
 */
import { writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import {
  SetupError,
  databaseClient,
  limitDatabase,
  measure,
  session,
  startEphemeral,
} from "./table-api-bench.mjs";

const REGIONS = 100;
const SUPPLIERS = 1000;
const BATCH = 500;

const rateOf = (supplier) => 100 + ((supplier * 37) % 900);
const leadOf = (supplier) =>
  `Lead ${String(supplier % REGIONS).padStart(3, "0")}`;
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const yaml = (title, one, columns) =>
  `table: 1
title: ${title}
one: ${one}
columns:
${columns.map((column) => `  - { ${column} }`).join("\n")}
views:
  - { id: all, name: All, kind: grid }
`;

const { values: o } = parseArgs({
  options: {
    ephemeral: { type: "boolean", default: false },
    "rows-large": { type: "string", default: "1000000" },
    "rows-small": { type: "string", default: "100000" },
    "db-cpus": { type: "string", default: "2" },
    "db-memory": { type: "string", default: "4g" },
    json: { type: "string" },
  },
});
if (!o.ephemeral) {
  console.error(
    "--ephemeral is required: the bench writes only into its own throwaway server",
  );
  process.exit(2);
}
const LARGE = Number(o["rows-large"]);
const SMALL = Number(o["rows-small"]);

/** Rows 2..rows of a table of points, by SQL, in chunks of 100,000. */
async function loadPoints(
  db,
  { store, supplierStore, supplierIds, actor },
  rows,
) {
  for (let a = 2; a <= rows; a += 100_000) {
    const b = Math.min(rows, a + 99_999);
    await db.query("BEGIN");
    const added = await db.query(
      `WITH w AS (
         INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by)
         SELECT $1::uuid, gen_random_uuid(), g,
                jsonb_build_object('point', 'Point ' || g, 'days', g % 30 + 1, 'supplier',
                  jsonb_build_array(jsonb_build_object('id', ($4::text[])[1 + g % ${SUPPLIERS}]))),
                $5::uuid, $5::uuid
           FROM generate_series($2::int, $3::int) AS g
         RETURNING id, cells),
       l AS (
         INSERT INTO table_links (store_id, row_id, column_key, target_store_id, target_row_id)
         SELECT $1::uuid, w.id, 'supplier', $6::uuid, (w.cells->'supplier'->0->>'id')::uuid
           FROM w
         RETURNING 1)
       SELECT (SELECT count(*) FROM w)::int AS n, (SELECT count(*) FROM l)::int AS links,
              (SELECT sum(octet_length(cells::text)) FROM w)::bigint AS bytes`,
      [store, a, b, supplierIds, actor, supplierStore],
    );
    const { n, links, bytes } = added.rows[0];
    if (n !== b - a + 1 || links !== n)
      throw new SetupError(`rows ${a}..${b}: ${n} added, ${links} linked`);
    await db.query(
      `UPDATE table_stores SET row_count = row_count + $2, bytes = bytes + $3,
              tail = GREATEST(tail, $4::numeric) WHERE id = $1`,
      [store, n, bytes, b],
    );
    await db.query("COMMIT");
  }
}

async function run(server, summary) {
  const { origin, apiOrigin, database } = server.ready;
  summary.database = limitDatabase(
    database.container,
    Number(o["db-cpus"]),
    o["db-memory"],
  );
  const db = await databaseClient(database.container, database.port);
  try {
    const s = session({ origin, apiOrigin, person: "bea" });
    await s.signIn();
    const must = (res, status, what) => {
      if (res.status !== status)
        throw new SetupError(
          `${what} answered ${res.status} ${res.json?.code ?? ""}`,
        );
      return res.json;
    };
    const actor = must(await s.call("GET", "/api/session"), 200, "the session")
      .subject.id;
    const folder = must(
      await s.call("POST", "/api/v1/folders", {
        parentId: must(await s.call("GET", "/api/v1/personal"), 200, "Personal")
          .root.id,
        name: "Links bench",
        accessMode: "inherited",
        grants: [],
      }),
      201,
      "the folder",
    );
    const make = async (title, one, columns) =>
      must(
        await s.call("POST", "/api/v1/documents", {
          folderId: folder.id,
          title,
          kind: "table",
          yaml: yaml(title, one, columns),
          schemaVersion: "1",
          dependencySelections: [],
        }),
        201,
        title,
      ).id;
    const add = async (id, rows) => {
      const ids = [];
      for (let i = 0; i < rows.length; i += BATCH) {
        const res = await s.call("POST", `/api/v1/tables/${id}/rows`, {
          rows: rows.slice(i, i + BATCH).map((cells) => ({ cells })),
        });
        ids.push(...must(res, 201, "adding rows").rows.map((row) => row.id));
      }
      return ids;
    };
    const storeOf = async (id) =>
      (
        await db.query("SELECT id FROM table_stores WHERE document_id = $1", [
          id,
        ])
      ).rows[0]?.id;

    const regions = await make("Regions", "region", [
      "key: name, label: Name, type: text",
      "key: lead, label: Lead, type: text",
    ]);
    await add(
      regions,
      list(REGIONS, (i) => ({ name: `Region ${i}`, lead: leadOf(i) })),
    );
    const suppliers = await make("Suppliers", "supplier", [
      "key: name, label: Name, type: text",
      "key: rate, label: Day rate, type: number",
      `key: region, label: Region, type: link, table: ws/${regions}`,
      "key: lead, label: Lead, type: lookup, via: region, column: lead",
    ]);
    const supplierIds = await add(
      suppliers,
      list(SUPPLIERS, (i) => ({
        name: `Supplier ${i}`,
        rate: rateOf(i),
        region: `Region ${i % REGIONS}`,
      })),
    );
    const supplierStore = await storeOf(suppliers);

    summary.loadSeconds = {};
    const points = async (title, rows) => {
      const id = await make(title, "point", [
        "key: point, label: Point, type: text",
        "key: days, label: Days, type: number",
        `key: supplier, label: Supplier, type: link, table: ws/${suppliers}`,
        "key: rate, label: Day rate, type: lookup, via: supplier, column: rate",
        "key: lead, label: Lead, type: lookup, via: supplier, column: lead",
      ]);
      const from = performance.now();
      // One through the API, so the server makes the store.
      await add(id, [{ point: "Point 1", days: 1, supplier: "Supplier 1" }]);
      const store = await storeOf(id);
      await loadPoints(db, { store, supplierStore, supplierIds, actor }, rows);
      summary.loadSeconds[title] =
        Math.round((performance.now() - from) / 100) / 10;
      return id;
    };
    console.error("Adding the rows...");
    const small = await points("Points small", SMALL);
    const large = await points("Points large", LARGE);
    for (const name of ["table_rows", "table_links", "table_stores"])
      await db.query(`ANALYZE ${name}`);

    console.error("Timing the reads...");
    const right = ({ cells }) => {
      const supplier = Number(cells.point.slice(6)) % SUPPLIERS;
      return cells.rate === rateOf(supplier) && cells.lead === leadOf(supplier);
    };
    const ordered = (rows, key) =>
      rows.every((row, i) => !i || rows[i - 1].cells[key] <= row.cells[key]);
    const ask = async (
      name,
      id,
      query,
      check,
      limitMs = null,
      refusal = null,
    ) => {
      const { last, ...timing } = await measure(() =>
        s.call("GET", `/api/v1/tables/${id}/rows?limit=100${query}`),
      );
      if (refusal && last.json?.code === refusal) {
        summary.reads.push({ name, limitMs, refused: refusal, pass: true });
        return;
      }
      const rows = last.json?.rows ?? [];
      const correct = rows.length === 100 && rows.every(right) && check(rows);
      summary.reads.push({
        name,
        limitMs,
        ...timing,
        code: last.json?.code,
        correct,
        pass:
          correct &&
          !timing.errors &&
          (limitMs === null || timing.median < limitMs),
      });
    };
    const any = () => true;
    const filter = encodeURIComponent(
      JSON.stringify([{ key: "rate", op: "gt", value: 900 }]),
    );
    await ask("small: a page, two links deep", small, "", any, 20);
    await ask("large: a page, two links deep", large, "", any);
    await ask(
      "large: sorted by a value one link away",
      large,
      "&sort=rate",
      (rows) => ordered(rows, "rate") && rows[0].cells.rate === 100,
      2000,
    );
    await ask(
      "large: sorted by a value two links away",
      large,
      "&sort=lead",
      (rows) => ordered(rows, "lead"),
      null,
      // The large-table path: past 100,000 rows only one link is sorted through.
      "too-large-to-sort",
    );
    await ask(
      "large: filtered by a value one link away",
      large,
      `&filter=${filter}`,
      (rows) => rows.every((row) => row.cells.rate > 900),
    );
  } finally {
    await db.end().catch(() => {});
  }
}

const summary = {
  kind: "table-links-bench",
  startedAt: new Date().toISOString(),
  machine: `${os.cpus()[0]?.model}, ${os.cpus().length} cores`,
  loadAverage: Math.round(os.loadavg()[0] * 100) / 100,
  rows: { small: SMALL, large: LARGE },
  reads: [],
};
let server;
const interrupt = () => {
  Promise.resolve(server?.stop()).finally(() => process.exit(130));
};
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);
try {
  console.error("Starting a throwaway hosted Atlas...");
  server = await startEphemeral();
  await run(server, summary);
  process.exitCode = summary.reads.every((read) => read.pass) ? 0 : 1;
} catch (error) {
  summary.setupError = error.message;
  summary.serverProblems = server?.serverLog.problems;
  process.exitCode = 2;
} finally {
  summary.serverStopped = await server?.stop();
}
const json = JSON.stringify(summary, null, 2);
console.log(json);
if (o.json) writeFileSync(o.json, `${json}\n`);
