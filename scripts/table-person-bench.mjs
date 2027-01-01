#!/usr/bin/env node
/**
 * DG-593: measures what changing the type of a Person column costs through the Atlas HTTP API, in
 * both directions, for tables of each of `--rows` (up to the row limit, 1,000,000). The save
 * rewrites the cells of every row in one statement, so a table that needs longer than the
 * database's statement limit (5 s by default) is refused whole. Report only: no target. It answers
 * how many rows such a change takes, and checks that a refused one changed nothing.
 *
 * Starts its own throwaway hosted Atlas, database and ports, as scripts/table-api-bench.mjs does
 * (`--ephemeral`, required), and stops it afterwards. The database is held to `--db-cpus` (2) and
 * `--db-memory` (4g), the reference machine of the owner decision of 2026-12-18.
 *
 * Data: for each size two tables with a name and a lead. In the first the lead is a person and
 * the column becomes text. In the second it is text that was a person before: each row has the
 * entry such a change writes, and the column becomes Person again. The rows and entries are added
 * by SQL into the throwaway database; then ANALYZE.
 *
 * `--edits` measures something else instead: single edits per second of one table with and without
 * the look at the columns' types that each row write takes once it holds the table
 * (server/managed/table-type-check.mjs). `--edit-sessions` (16) connections each change their own
 * row through `setRows`, the row store's own write, in six blocks of `--edit-seconds` (5) that take
 * turns with and without it. Only the write itself runs, without the HTTP and access work of a real
 * edit, so the share it names is the most such an edit can lose. Target: at most 5 %.
 *
 * Exits 0 when every answer is right (a refusal that changed nothing counts), 1 when one is wrong,
 * 2 on a setup problem. With `--edits`, 1 when the target is missed.
 *
 * Usage: node scripts/table-person-bench.mjs --ephemeral [--rows 10000,100000,1000000]
 *   [--edits] [--edit-sessions 16] [--edit-seconds 5] [--db-cpus 2] [--db-memory 4g] [--json <file>]
 */
import { writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import {
  SetupError,
  databaseClient,
  limitDatabase,
  session,
  startEphemeral,
} from "./table-api-bench.mjs";
import { statementName } from "../server/managed/statement-names.mjs";
import { setRows } from "../server/managed/table-rows.mjs";
import { typeCheck } from "../server/managed/table-type-check.mjs";

const yaml = (type) => `table: 1
title: Person bench
one: point
columns:
  - { key: point, label: Point, type: text }
  - { key: lead, label: Lead, type: ${type} }
views:
  - { id: all, name: All, kind: grid }
`;

const { values: o } = parseArgs({
  options: {
    ephemeral: { type: "boolean", default: false },
    rows: { type: "string", default: "10000,100000,1000000" },
    edits: { type: "boolean", default: false },
    "edit-sessions": { type: "string", default: "16" },
    "edit-seconds": { type: "string", default: "5" },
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
const SIZES = o.rows.split(",").map(Number);
if (!SIZES.every((n) => Number.isInteger(n) && n > 1 && n <= 1_000_000)) {
  console.error("--rows takes whole numbers from 2 to 1000000, with commas");
  process.exit(2);
}
const SESSIONS = Number(o["edit-sessions"]);
const SECONDS = Number(o["edit-seconds"]);
if (
  !(Number.isInteger(SESSIONS) && SESSIONS > 0 && SESSIONS <= 64) ||
  !(SECONDS > 0 && SECONDS <= 60)
) {
  console.error("--edit-sessions takes 1 to 64, --edit-seconds up to 60");
  process.exit(2);
}
/** The most edits per second the look at the types may cost, in percent. */
const EDIT_LOSS_LIMIT = 5;

/** A database connection as the store uses it: a marked statement goes by its name. */
const named = (client) => ({
  query: (text, values) =>
    client.query({ name: statementName(text), text, values }),
});

/** Single edits per second of `table`, in blocks with and without the look at the types. */
async function measureEdits(connect, { id, store }, people, actor) {
  const clients = [];
  try {
    for (let i = 0; i < SESSIONS; i++) clients.push(await connect());
    const [db] = clients;
    const one = async (sql, values) => (await db.query(sql, values)).rows[0];
    const { epoch } = await one("SELECT epoch FROM policy_state");
    const session = await one(
      "SELECT id, version FROM sessions WHERE subject_id=$1 AND revoked_at IS NULL ORDER BY absolute_expires_at DESC LIMIT 1",
      [actor],
    );
    const { head } = await one(
      "SELECT head_revision_id AS head FROM documents WHERE id=$1",
      [id],
    );
    const guard = {
      actorId: actor,
      epoch: String(epoch),
      credential: {
        kind: "session",
        id: session.id,
        version: String(session.version),
      },
    };
    const columns = [
      { key: "point", type: "text" },
      { key: "lead", type: "person" },
    ];
    const opened = { d: { id }, table: { columns }, revisionId: head };
    const { rows } = await db.query(
      "SELECT id, version FROM table_rows WHERE store_id=$1 ORDER BY position LIMIT $2",
      [store, SESSIONS],
    );
    if (rows.length !== SESSIONS) throw new SetupError("too few rows to edit");
    let n = 0;
    const block = async (checked) => {
      let edits = 0;
      const started = performance.now();
      const until = started + SECONDS * 1000;
      await Promise.all(
        clients.map(async (client, i) => {
          const tx = named(client);
          while (performance.now() < until) {
            await client.query("BEGIN");
            const written = await setRows(tx, {
              storeId: store,
              guard,
              columns,
              rows: [
                {
                  id: rows[i].id,
                  version: rows[i].version,
                  cells: { lead: people[n++ % people.length].id },
                },
              ],
              via: "browser",
              check: checked ? typeCheck(tx, opened, opened.d.id) : null,
            });
            await client.query("COMMIT");
            rows[i].version = written.rows[0].version;
            edits++;
          }
        }),
      );
      return edits / ((performance.now() - started) / 1000);
    };
    // Connections, plans and caches settle first; each pair starts with the other one.
    await block(true);
    await block(false);
    const rates = { with: [], without: [] };
    for (const checked of [false, true, true, false, false, true])
      rates[checked ? "with" : "without"].push(
        Math.round(await block(checked)),
      );
    const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
    const lost = (1 - mean(rates.with) / mean(rates.without)) * 100;
    return {
      sessions: SESSIONS,
      secondsPerBlock: SECONDS,
      editsPerSecond: rates,
      lostPercent: Math.round(lost * 10) / 10,
      limitPercent: EDIT_LOSS_LIMIT,
      correct: lost <= EDIT_LOSS_LIMIT,
    };
  } finally {
    await Promise.all(clients.map((client) => client.end().catch(() => {})));
  }
}

/**
 * Rows 2..rows by SQL, in chunks of 100,000: the lead is a person's id, or with `turned` the name
 * and the entry that says who it was.
 */
async function load(db, { store, people, actor }, rows, turned) {
  const ids = people.map((person) => person.id);
  const names = people.map((person) => person.name);
  for (let a = 2; a <= rows; a += 100_000) {
    const b = Math.min(rows, a + 99_999);
    await db.query("BEGIN");
    const { rows: added } = await db.query(
      `WITH st AS (SELECT change_seq FROM table_stores WHERE id = $1::uuid FOR UPDATE),
       w AS (
         INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by)
         SELECT $1::uuid, gen_random_uuid(), g,
                jsonb_build_object('point', 'Point ' || g, 'lead',
                  (${turned ? "$5" : "$4"}::text[])[1 + g % cardinality($4::text[])]),
                $6::uuid, $6::uuid
           FROM generate_series($2::int, $3::int) AS g, st
         RETURNING id, position, cells),
       c AS (
         INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after)
         SELECT $1::uuid, st.change_seq + 1 + w.position::int - $2::int, w.id, $6::uuid, 'browser',
                jsonb_build_object('lead', ($4::text[])[1 + w.position::int % cardinality($4::text[])], '@person', jsonb_build_object('lead', true)),
                jsonb_build_object('lead', w.cells->'lead', '@person', '{}'::jsonb)
           FROM w, st WHERE $7::boolean AND cardinality($5::text[]) > 0
         RETURNING 1)
       SELECT (SELECT count(*) FROM w)::int AS n, (SELECT count(*) FROM c)::int AS changes,
              (SELECT sum(octet_length(cells::text)) FROM w)::bigint AS bytes`,
      [store, a, b, ids, names, actor, turned],
    );
    const { n, changes, bytes } = added[0];
    if (n !== b - a + 1 || changes !== (turned ? n : 0))
      throw new SetupError(`rows ${a}..${b}: ${n} added, ${changes} changes`);
    await db.query(
      `UPDATE table_stores SET row_count = row_count + $2, bytes = bytes + $3,
              tail = GREATEST(tail, $4::numeric), change_seq = change_seq + $5 WHERE id = $1`,
      [store, n, bytes, b, changes],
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
      return res;
    };
    const actor = must(await s.call("GET", "/api/session"), 200, "the session")
      .json.subject.id;
    const people = (
      await db.query(
        `SELECT p.id::text AS id, p.display_name AS name FROM subjects p
          WHERE p.tenant_id = (SELECT tenant_id FROM subjects WHERE id = $1)
            AND btrim(p.display_name) <> '' ORDER BY p.id LIMIT 40`,
        [actor],
      )
    ).rows;
    summary.people = people.length;
    const root = must(await s.call("GET", "/api/v1/personal"), 200, "Personal")
      .json.root.id;
    const folder = must(
      await s.call("POST", "/api/v1/folders", {
        parentId: root,
        name: "Person bench",
        accessMode: "inherited",
        grants: [],
      }),
      201,
      "the folder",
    ).json.id;

    /** Saves the table with the lead as `type`, as the column menu does. */
    const save = async (id, type) => {
      const head = must(
        await s.call("GET", `/api/v1/documents/${id}`),
        200,
        "the table",
      );
      return s.call(
        "POST",
        `/api/v1/documents/${id}/revisions`,
        {
          expectedRevisionId: head.json.headRevisionId,
          yaml: yaml(type),
          schemaVersion: "1",
          summary: `Lead as ${type}`,
        },
        { "if-match": head.headers.etag },
      );
    };
    const make = async (rows, turned) => {
      const id = must(
        await s.call("POST", "/api/v1/documents", {
          folderId: folder,
          title: `Person bench ${rows} ${turned ? "text" : "person"}`,
          kind: "table",
          yaml: yaml("person"),
          schemaVersion: "1",
          dependencySelections: [],
        }),
        201,
        "the new table",
      ).json.id;
      // One through the API, so the server makes the store.
      must(
        await s.call("POST", `/api/v1/tables/${id}/rows`, {
          rows: [{ cells: { point: "Point 1", lead: actor } }],
        }),
        201,
        "adding a row",
      );
      if (turned) must(await save(id, "text"), 201, "the change to text");
      const store = (
        await db.query("SELECT id FROM table_stores WHERE document_id = $1", [
          id,
        ])
      ).rows[0].id;
      await load(db, { store, people, actor }, rows, turned);
      return { id, store };
    };
    /** How many leads are a person's id now, and how many are a name. */
    const holds = async (store) =>
      (
        await db.query(
          `SELECT count(*) FILTER (WHERE cells->>'lead' = ANY($2::text[]))::int AS ids,
                  count(*) FILTER (WHERE cells->>'lead' = ANY($3::text[]))::int AS names
             FROM table_rows WHERE store_id = $1`,
          [store, people.map((p) => p.id), people.map((p) => p.name)],
        )
      ).rows[0];

    if (o.edits) {
      console.error("Single edits, with and without the look at the types...");
      const table = await make(10_000, false);
      await db.query("ANALYZE table_rows");
      summary.edits = await measureEdits(
        () => databaseClient(database.container, database.port),
        table,
        people,
        actor,
      );
      return;
    }
    for (const rows of SIZES)
      for (const turned of [false, true]) {
        const name = turned ? "text to Person" : "Person to text";
        console.error(`${rows} rows, ${name}...`);
        const { id, store } = await make(rows, turned);
        for (const table of ["table_rows", "table_row_changes", "table_stores"])
          await db.query(`ANALYZE ${table}`);
        const answer = await save(id, turned ? "person" : "text");
        const saved = answer.status === 201;
        const now = await holds(store);
        // A refused change left every cell as it was.
        const people = turned === saved;
        summary.changes.push({
          rows,
          name,
          ms: Math.round(answer.ms),
          status: answer.status,
          code: answer.json?.code ?? null,
          namesWritten: answer.json?.namesWritten ?? null,
          correct:
            now.ids === (people ? rows : 0) &&
            now.names === (people ? 0 : rows) &&
            (answer.json?.namesWritten === true) === (saved && !turned),
        });
      }
  } finally {
    await db.end().catch(() => {});
  }
}

const summary = {
  kind: "table-person-bench",
  startedAt: new Date().toISOString(),
  machine: `${os.cpus()[0]?.model}, ${os.cpus().length} cores`,
  loadAverage: Math.round(os.loadavg()[0] * 100) / 100,
  rows: o.edits ? undefined : SIZES,
  changes: [],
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
  process.exitCode =
    summary.changes.every((change) => change.correct) &&
    summary.edits?.correct !== false
      ? 0
      : 1;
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
