#!/usr/bin/env node
/**
 * DG-593: measures one delete of a row that copies in Public show: 5,000 rows all name one
 * supplier, every copy shows the supplier's name and day rate beside each of them, and
 * deleting the supplier empties these cells in every copy (`emptyCopiedCells`,
 * server/managed/table-rows.mjs). Report only, without a limit: 0 copies (the ordinary delete),
 * then 1, 10 and 50.
 *
 * `--of chart` (the default) makes the fixed copies of charts, `--of published` what published
 * tables show of a table their readers may not open. `--origins none` writes the copies as a server
 * before migration 187 did for published tables: nothing says where a cell came from, so the delete
 * has to leave every cell filled. With a checkout of 86cc60d46 that is the time before:
 *   before: --of published --origins none (this file copied into that checkout)
 *   after:  --of published
 *
 * Starts its own throwaway hosted Atlas, database and ports, as scripts/table-api-bench.mjs does
 * (`--ephemeral`, required), and stops it afterwards. The database is held to `--db-cpus` (2) and
 * `--db-memory` (4g), the reference machine of the owner decision of 2026-12-18.
 *
 * Data: for each number of copies and each round a new supplier and a new table of visits. The
 * copies are written by SQL with the cells, origins and counters the server would write, as no
 * published chart takes one yet; then ANALYZE. The delete goes through HTTP, once, and is timed
 * once; the median of the rounds is reported. After each delete every cell is looked at.
 *
 * Exits 0 when every delete answered 200 and emptied every cell (with `--origins none`: none), 1 when one did not, 2 on a setup
 * problem. It starts no new size once `--max-minutes` (10) are over, and then exits 1.
 *
 * Usage: node scripts/table-copy-delete-bench.mjs --ephemeral [--rows 5000] [--copies 0,1,10,50]
 *   [--of chart|published] [--origins kept|none] [--rounds 3] [--max-minutes 10] [--db-cpus 2] [--db-memory 4g] [--json <file>]
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import {
  SetupError,
  databaseClient,
  limitDatabase,
  session,
  startEphemeral,
  stats,
} from "./table-api-bench.mjs";

const BATCH = 500;
const { values: o } = parseArgs({
  options: {
    ephemeral: { type: "boolean", default: false },
    rows: { type: "string", default: "5000" },
    copies: { type: "string", default: "0,1,10,50" },
    rounds: { type: "string", default: "3" },
    of: { type: "string", default: "chart" },
    origins: { type: "string", default: "kept" },
    "max-minutes": { type: "string", default: "10" },
    "db-cpus": { type: "string", default: "2" },
    "db-memory": { type: "string", default: "4g" },
    json: { type: "string" },
  },
});
const ROWS = Number(o.rows);
const COPIES = o.copies.split(",").map(Number);
const ROUNDS = Number(o.rounds);
const MINUTES = Number(o["max-minutes"]);
const whole = (n, least) => Number.isInteger(n) && n >= least;
if (
  !o.ephemeral ||
  !whole(ROWS, 1) ||
  !whole(ROUNDS, 1) ||
  !COPIES.every((n) => whole(n, 0)) ||
  !(MINUTES > 0) ||
  !["chart", "published"].includes(o.of) ||
  !["kept", "none"].includes(o.origins) ||
  (o.of === "chart" && o.origins === "none")
) {
  console.error(
    o.ephemeral
      ? "--rows and --rounds are whole numbers from 1, --copies whole numbers from 0, --max-minutes a number above 0, --of is chart or published, --origins kept, or none for published"
      : "--ephemeral is required: the bench writes only into its own throwaway server",
  );
  process.exit(2);
}

const yaml = (title, one, columns) =>
  `table: 1
title: ${title}
one: ${one}
columns:
${columns.map((column) => `  - { ${column} }`).join("\n")}
views:
  - { id: all, name: All, kind: grid }
`;

/** One copy of `visits` by SQL: a cell with the supplier's name, one with its rate. */
async function addCopy(db, { visits, suppliers, supplier, shownIn, document }) {
  const copy = randomUUID();
  await db.query("BEGIN");
  await db.query(
    `INSERT INTO table_stores (id, tenant_id, kind, shown_in, source_store_id, proposal_id,
                               shown_columns, source_document_id)
     SELECT $1::uuid, tenant_id, 'source', $3::uuid, id, $4::uuid, '{"columns": []}'::jsonb, $5::uuid
       FROM table_stores WHERE id=$2::uuid`,
    [copy, visits, shownIn, randomUUID(), document],
  );
  await db.query(
    `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by)
     SELECT $1::uuid, id, position,
            jsonb_build_object('visit', cells->'visit', 'supplier', 'Supplier', 'rate', 1450),
            created_by, updated_by
       FROM table_rows WHERE store_id=$2::uuid`,
    [copy, visits],
  );
  if (o.origins === "kept")
    await db.query(
      `INSERT INTO table_links (store_id, row_id, column_key, target_store_id, target_row_id)
       SELECT $1::uuid, r.id, c.key, $2::uuid, $3::uuid
         FROM table_rows r, (VALUES ('supplier'), ('rate')) AS c(key) WHERE r.store_id=$1::uuid`,
      [copy, suppliers, supplier],
    );
  await db.query(
    `UPDATE table_stores st SET row_count=x.n, bytes=x.bytes, tail=x.tail
       FROM (SELECT count(*) AS n, sum(octet_length(cells::text)) AS bytes, max(position) AS tail
               FROM table_rows WHERE store_id=$1::uuid) x WHERE st.id=$1::uuid`,
    [copy],
  );
  await db.query("COMMIT");
  return copy;
}

async function run(server, summary) {
  const { origin, apiOrigin, database } = server.ready;
  const until = performance.now() + MINUTES * 60_000;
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
    const personal = must(
      await s.call("GET", "/api/v1/personal"),
      200,
      "Personal",
    );
    const folder = must(
      await s.call("POST", "/api/v1/folders", {
        parentId: personal.root.id,
        name: "Copies bench",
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
      for (let i = 0; i < rows.length; i += BATCH)
        ids.push(
          ...must(
            await s.call("POST", `/api/v1/tables/${id}/rows`, {
              rows: rows.slice(i, i + BATCH).map((cells) => ({ cells })),
            }),
            201,
            "adding rows",
          ).rows.map((row) => row.id),
        );
      return ids;
    };
    const storeOf = async (id) =>
      (
        await db.query("SELECT id FROM table_stores WHERE document_id = $1", [
          id,
        ])
      ).rows[0]?.id;

    const suppliers = await make("Suppliers", "supplier", [
      "key: name, label: Name, type: text",
      "key: rate, label: Day rate, type: number",
    ]);

    const once = async (copies) => {
      const [supplier] = await add(suppliers, [
        { name: "Supplier", rate: 1450 },
      ]);
      const visits = await make("Visits", "visit", [
        "key: visit, label: Visit, type: text",
        `key: supplier, label: Supplier, type: link, table: ws/${suppliers}`,
        "key: rate, label: Day rate, type: lookup, via: supplier, column: rate",
      ]);
      await add(
        visits,
        Array.from({ length: ROWS }, (_, i) => ({
          visit: `Visit ${i + 1}`,
          supplier: [{ id: supplier }],
        })),
      );
      const source = {
        visits: await storeOf(visits),
        suppliers: await storeOf(suppliers),
        supplier,
        // Any document will do here: nobody opens the copy.
        shownIn: visits,
        // Only the fixed copy of a chart names the table it shows.
        document: o.of === "chart" ? visits : null,
      };
      const made = [];
      for (let i = 0; i < copies; i++) made.push(await addCopy(db, source));
      for (const name of ["table_rows", "table_links", "table_stores"])
        await db.query(`ANALYZE ${name}`);
      const state = async () =>
        (
          await db.query(
            `SELECT (SELECT count(*) FROM table_rows WHERE store_id=ANY($1::uuid[]))::int AS rows,
                    (SELECT count(*) FROM table_rows WHERE store_id=ANY($1::uuid[])
                        AND cells ?| ARRAY['supplier', 'rate'])::int AS filled,
                    (SELECT count(*) FROM table_links WHERE store_id=ANY($1::uuid[]))::int AS origins`,
            [made],
          )
        ).rows[0];
      const all = copies * ROWS;
      const before = await state();
      if (
        before.rows !== all ||
        before.filled !== all ||
        before.origins !== (o.origins === "kept" ? 2 * all : 0)
      )
        throw new SetupError(`the copies hold ${JSON.stringify(before)}`);
      const res = await s.call("DELETE", `/api/v1/tables/${suppliers}/rows`, {
        rows: [{ rowId: supplier }],
      });
      const after = await state();
      return {
        status: res.status,
        code: res.json?.code,
        ms: res.ms,
        correct:
          after.rows === all &&
          after.filled === (o.origins === "kept" ? 0 : all) &&
          after.origins === 0,
      };
    };

    for (const copies of COPIES) {
      if (performance.now() > until) {
        summary.deletes.push({ copies, skipped: "no time left", pass: false });
        continue;
      }
      console.error(`Deleting with ${copies} copies...`);
      const tries = [];
      for (let i = 0; i < ROUNDS && performance.now() < until; i++)
        tries.push(await once(copies));
      summary.deletes.push({
        copies,
        ...stats(tries.map(({ ms }) => ms)),
        tries,
        pass:
          tries.length > 0 &&
          tries.every(({ status, correct }) => status === 200 && correct),
      });
    }
  } finally {
    await db.end().catch(() => {});
  }
}

const summary = {
  kind: "table-copy-delete-bench",
  startedAt: new Date().toISOString(),
  machine: `${os.cpus()[0]?.model}, ${os.cpus().length} cores`,
  loadAverage: Math.round(os.loadavg()[0] * 100) / 100,
  rows: ROWS,
  of: o.of,
  origins: o.origins,
  deletes: [],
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
  process.exitCode = summary.deletes.every(({ pass }) => pass) ? 0 : 1;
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
