/**
 * DG-592: an Excel or CSV file sent in parts, the plan worked out from it, and the workbook made
 * from both, on a PostgreSQL of its own (migrations 182, 186 and 188).
 *
 * The first case goes over HTTP with the real worker thread and two people. The others run the
 * services as a role with exactly the production grants (infra/azure/sql/20-runtime-grants.sql)
 * and a worker the test holds: two parts at the same time, one import per person under two
 * starts at once, a stop while the worker runs, a lost process, the clean-up in small steps, files
 * nobody finds any more that refuse nobody, a folder erased and a person removed while an import is
 * open, and what the two roles may not do. Of the workbook: what is there before its last step and
 * after it, everything that may end it in between, two imports at the workspace's limit, and the
 * clean-up of rows that wait. There the test reads the file with the worker's own reader
 * (`write`), so the texts and rows are real and it can halt between two pages.
 * Of the upload link (`uploadLink`): what the database keeps of it, everything that ends it, and
 * two requests over it at the same time in a set order.
 *
 * "Reverts" above each case names what must be taken back for it to fail. Every case ends what it
 * opened, also when it fails, and fails when it leaves an import open (`scenario`).
 *
 * Run: node scripts/test-managed-db.mjs --suite managed-table-imports
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import pg from "pg";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { withRetryKey } from "../../server/managed/mcp/retry-keys.mjs";
import { spreadsheetTools } from "../../server/managed/mcp/spreadsheet-tools.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import {
  readChoices,
  readTables,
} from "../../server/managed/table-import-commit.mjs";
import { IMPORT_PART_BYTES as PART } from "../../server/managed/table-import-limits.mjs";
import {
  INTERRUPTED,
  TABLE_IMPORT_MESSAGES,
  createTableImportServices,
  removeExpiredImports,
} from "../../server/managed/table-import-services.mjs";
import { rowsCause } from "../../server/managed/table-row-services.mjs";
import { writeTableRowsDump } from "../../server/managed/table-rows-dump.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  addWaitingRows,
  createWaitingStores,
  handOverStores,
} from "../../server/managed/table-rows.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { FIXTURE } from "../tests/helpers/budget-2027-fixture.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { makeBook } from "../tests/helpers/table-import-book.mjs";
import { call, templateWorld } from "./template-versions-fixture.mjs";

const SIZE = 2 * PART + 100;
const PLAN = { version: 1, tables: { count: 0, items: [] } };
const list = (...items) => ({ count: items.length, items });
/** What the choices of a commit are compared with. */
const FULL = {
  version: 1,
  csv: null,
  suggestions: list(),
  connections: list(),
  limits: list(),
  tables: list(
    ...["a", "b"].map((key) => ({
      key,
      title: key,
      rows: 5,
      columns: list({ key: "name", label: "Name", type: "text", letter: "A" }),
    })),
  ),
};
// Four awkward names: a no-break space at the end, a Turkish I with a dot, a Greek sigma at the
// end of a word, and two that differ only in case.
const HARD = "Alpha\u00a0";
const TURKISH = "\u0130zmir";
const GREEK = "\u039f\u0394\u039f\u03a3";
const PROJECTS = [HARD, TURKISH, GREEK, "Beta", "beta"];
const ORDERED = [HARD, TURKISH, GREEK, "Beta", "Nobody"];
const sheet = (name, head, rows) => ({
  name,
  cells: Object.fromEntries(
    [head, ...rows].flatMap((row, at) =>
      row.map((value, column) => [`${"ABC"[column]}${at + 1}`, value]),
    ),
  ),
});
/** Ten rows: five projects, and five orders that name them; one amount is no number. */
const BOOK = makeBook([
  sheet(
    "Projects",
    ["Project", "Budget"],
    PROJECTS.map((name, at) => [name, at * 10]),
  ),
  sheet(
    "Orders",
    ["Order", "Project", "Amount"],
    ORDERED.map((name, at) => [`O${at}`, name, at === 3 ? "n/a" : at]),
  ),
]);
const LINKED = { suggestions: [{ from: "b", column: "project", to: "a" }] };
const bytesOf = (number, size = SIZE) =>
  Buffer.alloc(Math.min(PART, size - (number - 1) * PART), number);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const code = (expected) => (error) => error.code === expected;
const upload = (status, expected) => (error) =>
  error.upload?.status === status && error.upload.code === expected;

/** A worker the test ends; `stopped` once the services stopped it. */
function held() {
  const workers = [];
  return {
    workers,
    startWorker(options) {
      let end;
      const done = new Promise((resolve) => (end = resolve));
      const worker = { options, end, stopped: false };
      workers.push(worker);
      return {
        done,
        stop() {
          worker.stopped = true;
          end({ stopped: true });
        },
      };
    },
  };
}
async function until(what, limit = 10_000) {
  const end = Date.now() + limit;
  while (!(await what())) {
    assert.ok(Date.now() < end, `not reached: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("DG-592 imports: a file in parts, its plan, its end", async (t) => {
  let config;
  const w = await templateWorld(t, {
    seams: {
      createTableImportServices(given) {
        config = given;
        return createTableImportServices(given);
      },
    },
  });
  const { author, stranger, owner, brand, db } = w;
  const count = async (table, id) =>
    (
      await db.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${table === "table_imports" ? "id" : "import_id"}=$1`,
        [id],
      )
    ).rows[0].n;
  const row = async (id) =>
    (await db.query("SELECT * FROM table_imports WHERE id=$1", [id])).rows[0];
  const none = async (id) => {
    assert.equal(await count("table_imports", id), 0);
    assert.equal(await count("table_import_parts", id), 0);
    assert.equal(await count("table_import_links", id), 0);
  };
  /** Over HTTP nobody can wait for the clean-up beside the requests. */
  const gone = (id) =>
    until(async () => (await count("table_imports", id)) === 0);
  /** Moves an import's times back, past the guard that refuses it. */
  const age = async (id, minutes) => {
    await db.query("BEGIN");
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query(
      "UPDATE table_imports SET created_at=created_at-make_interval(mins=>$2), expires_at=expires_at-make_interval(mins=>$2), lease_until=lease_until-make_interval(mins=>$2) WHERE id=$1",
      [id, minutes],
    );
    await db.query("COMMIT");
  };

  /** What the case that runs has opened. */
  const servers = [];
  const clients = [];
  /** The imports that still take a place: somebody may go on with them, or a lease runs. */
  const unfinished = async () =>
    (
      await db.query(
        "SELECT id, state FROM table_imports WHERE (expires_at>now() AND state NOT IN ('failed','done')) OR (state IN ('planning','committing') AND lease_until>now())",
      )
    ).rows;
  /** Ends whatever a case left behind, also one that stopped halfway; a hung one is not waited for. */
  const tidy = async () => {
    const ends = [
      ...clients.splice(0).map(async (client) => client.end()),
      ...servers.splice(0).map(async (one) => one.close()),
    ];
    await Promise.race([
      Promise.allSettled(ends),
      new Promise((resolve) => setTimeout(resolve, 10_000).unref()),
    ]);
    try {
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query("SET LOCAL lock_timeout = '10s'");
      await db.query(
        "UPDATE table_imports SET expires_at=created_at, idempotency_key=NULL, lease_until=CASE WHEN lease_until IS NULL THEN NULL ELSE created_at END",
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
    const { failed } = await removeExpiredImports({ store: w.store });
    assert.equal(failed, 0, "an import could not be cleaned up");
  };
  /**
   * One case. A person has one import at a time, so one that a failed case left open would refuse
   * every start after it: each case is tidied up, whatever its end. What was still open is looked
   * up before that, and a case that passed but left an import open fails.
   */
  const scenario = (name, run) =>
    t.test(name, async (sub) => {
      const failures = [];
      const attempt = async (what) => {
        try {
          return await what();
        } catch (error) {
          failures.push(error);
        }
      };
      await attempt(run);
      // A case that failed between BEGIN and COMMIT.
      await attempt(() => db.query("ROLLBACK"));
      const left = await attempt(unfinished);
      await attempt(tidy);
      // The case's own failure is the one to read.
      for (const { message } of failures.slice(1)) sub.diagnostic(message);
      if (failures.length) throw failures[0];
      assert.deepEqual(left, [], "the case left an import open");
    });

  const base = `/api/v1/folders/${brand.id}/table-imports`;
  const send = (who, method, path, body, extra = {}) =>
    call(w.port, `${base}${path}`, {
      method,
      headers: w.headers(who, {
        ...(body === undefined
          ? {}
          : {
              "Content-Type": Buffer.isBuffer(body)
                ? "application/octet-stream"
                : "application/json",
              "Content-Length": String(Buffer.byteLength(body)),
            }),
        ...extra,
      }),
      body,
    });

  // Reverts: migration 182; the repository's reads by `created_by`; the worker's file list.
  await scenario(
    "over HTTP, with the real worker: the budget workbook; nobody else finds it",
    async () => {
      const bytes = await readFile(FIXTURE);
      const key = { "Idempotency-Key": randomUUID() };
      const named = JSON.stringify({
        fileName: "Budget.xlsx",
        bytes: bytes.length,
      });
      const documents = async () =>
        (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
      const before = await documents();
      const made = await send(author, "POST", "", named, key);
      assert.equal(made.status, 201, made.body);
      const again = await send(author, "POST", "", named, key);
      assert.equal(again.status, 200, again.body);
      assert.equal(again.json.importId, made.json.importId);
      const at = `/${made.json.importId}`;
      for (let number = 1; number <= made.json.parts; number += 1) {
        const part = bytes.subarray((number - 1) * PART, number * PART);
        const path = `${at}/parts/${number}`;
        for (const sent of [part, part]) {
          const answer = await send(author, "PUT", path, Buffer.from(sent));
          assert.equal(answer.status, 200, answer.body);
        }
        const other = Buffer.from(part);
        other[0] ^= 1;
        assert.equal((await send(author, "PUT", path, other)).status, 409);
      }
      // The Owner of the folder finds nothing of it either.
      for (const who of [owner, stranger])
        for (const [method, path] of [
          ["GET", at],
          ["DELETE", at],
          ["POST", `${at}/finish`],
        ])
          assert.equal((await send(who, method, path)).status, 404);
      assert.equal((await send(stranger, "POST", "", named, key)).status, 404);
      const begun = await send(author, "POST", `${at}/finish`);
      assert.equal(begun.status, 202, begun.body);
      let read;
      await until(async () => {
        read = (await send(author, "GET", at)).json;
        return read.state !== "planning";
      }, 60_000);
      assert.equal(read.state, "ready", JSON.stringify(read.error));
      assert.equal(read.plan.sheets.count, 6);
      assert.equal(read.plan.tables.count, 4);
      assert.equal(read.plan.suggestions.count, 1);
      // The parts stay for the step that makes the tables, and nothing was made.
      assert.equal(
        await count("table_import_parts", made.json.importId),
        made.json.parts,
      );
      assert.equal(await documents(), before);
      assert.equal((await send(author, "DELETE", at)).status, 204);
      assert.equal((await send(author, "GET", at)).status, 404);
      // Its key is free at once, whether or not its parts are deleted yet.
      const next = await send(author, "POST", "", named, key);
      assert.equal(next.status, 201, next.body);
      assert.notEqual(next.json.importId, made.json.importId);
      assert.equal(
        (await send(author, "DELETE", `/${next.json.importId}`)).status,
        204,
      );
      for (const { json } of [made, next]) {
        await gone(json.importId);
        await none(json.importId);
      }
      // No record of it names the file.
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM audit WHERE details::text LIKE '%Budget.xlsx%'",
          )
        ).rows[0].n,
        0,
      );
    },
  );

  // Reverts: the route in routes/table-imports.mjs; `choices` in the worker's input; `make` of
  // workbook-services.mjs; the sweep at the end of `build`.
  await scenario(
    "over HTTP, with the real worker: the budget file becomes one workbook, its person's alone",
    async () => {
      const bytes = await readFile(FIXTURE);
      const fileName = "Budget for the board.xlsx";
      const made = await send(
        author,
        "POST",
        "",
        JSON.stringify({ fileName, bytes: bytes.length }),
        { "Idempotency-Key": randomUUID() },
      );
      assert.equal(made.status, 201, made.body);
      const at = `/${made.json.importId}`;
      for (let number = 1; number <= made.json.parts; number += 1) {
        const part = bytes.subarray((number - 1) * PART, number * PART);
        const answer = await send(
          author,
          "PUT",
          `${at}/parts/${number}`,
          Buffer.from(part),
        );
        assert.equal(answer.status, 200, answer.body);
      }
      const key = { "Idempotency-Key": randomUUID() };
      const choose = (who, choices, headers = key) =>
        send(who, "POST", `${at}/commit`, JSON.stringify(choices), headers);
      // Without a plan there is nothing to choose from.
      assert.equal((await choose(author, { name: "Budget" })).status, 409);
      await send(author, "POST", `${at}/finish`);
      let read;
      const reached = (...states) =>
        until(async () => {
          read = (await send(author, "GET", at)).json;
          return states.includes(read.state);
        }, 60_000);
      await reached("ready", "failed");
      assert.equal(read.state, "ready", JSON.stringify(read.error));
      const choices = {
        name: "Budget 2027",
        suggestions: read.plan.suggestions.items.map(
          ({ from, column, to }) => ({ from, column, to }),
        ),
      };
      assert.equal(choices.suggestions.length, 1);
      const documents = async () =>
        (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
      const before = await documents();
      for (const who of [owner, stranger])
        assert.equal((await choose(who, choices)).status, 404);
      const begun = await choose(author, choices);
      assert.equal(begun.status, 202, begun.body);
      assert.equal(begun.json.state, "committing");
      await reached("done", "failed");
      assert.equal(read.state, "done", JSON.stringify(read.error));
      const { documentId, ...numbers } = read.result;
      assert.deepEqual(numbers, {
        tables: 4,
        rows: 20,
        notFitting: 1,
        unlinked: { missing: 1, twice: 0 },
      });
      assert.equal(read.plan, null);
      assert.equal(read.fileName, null);
      assert.equal(await documents(), before + 5);
      // Repeated, it is the same workbook; with other choices, or for another one, refused.
      const again = await choose(author, choices);
      assert.equal(again.status, 200, again.body);
      assert.deepEqual(again.json.result, read.result);
      assert.equal(
        (await choose(author, { ...choices, name: "Other" })).status,
        409,
      );
      assert.equal(
        (await choose(author, choices, { "Idempotency-Key": randomUUID() }))
          .status,
        409,
      );
      // Its author reads the workbook and its rows; a person without the folder finds nothing.
      const tables = (
        await db.query(
          "SELECT st.document_id AS id, st.row_count::int AS rows FROM table_stores st WHERE st.kind='table' AND st.document_id<>$1",
          [documentId],
        )
      ).rows;
      assert.equal(tables.length, 4);
      for (const { id, rows } of tables) {
        const path = `/api/v1/tables/${id}/rows`;
        const own = await call(w.port, path, { headers: w.headers(author) });
        assert.equal(own.status, 200, own.body);
        assert.equal(own.json.rows.length, rows);
        assert.equal(
          (await call(w.port, path, { headers: w.headers(stranger) })).status,
          404,
        );
      }
      const book = `/api/v1/documents/${documentId}`;
      assert.equal(
        (await call(w.port, book, { headers: w.headers(author) })).status,
        200,
      );
      assert.equal(
        (await call(w.port, book, { headers: w.headers(stranger) })).status,
        404,
      );
      // The file goes right after the answer, and nothing names it any more.
      await until(
        async () =>
          (await count("table_import_parts", made.json.importId)) === 0,
      );
      const kept = await row(made.json.importId);
      assert.equal(kept.plan, null);
      assert.equal(kept.file_name, null);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM audit WHERE details::text LIKE $1",
            [`%${fileName}%`],
          )
        ).rows[0].n,
        0,
      );
      assert.equal((await send(author, "DELETE", at)).status, 204);
      await gone(made.json.importId);
      assert.equal(await documents(), before + 5);
    },
  );

  // The rest as the role a deployment runs under.
  const role = `atlas_rt_${randomBytes(8).toString("hex")}`;
  const backup = `atlas_bk_${randomBytes(8).toString("hex")}`;
  const password = randomBytes(24).toString("hex");
  const url = (user) => {
    const next = new URL(process.env.ATLAS_DB_TEST_URL);
    next.pathname = `/${db.database}`;
    next.username = user;
    next.password = password;
    return next.href;
  };
  const sql = (name) =>
    readFile(new URL(`../../infra/azure/sql/${name}`, import.meta.url), "utf8");
  for (const name of [role, backup])
    await db.query(
      `CREATE ROLE ${name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${password}'`,
    );
  const as = async (user) => {
    const client = new pg.Client({ connectionString: url(user) });
    client.on("error", () => {});
    await client.connect();
    clients.push(client);
    return client;
  };
  let store;
  try {
    await db.query(
      `BEGIN; ${(await sql("20-runtime-grants.sql")).replaceAll("atlas_runtime", role)}; COMMIT;`,
    );
    await db.query(
      (await sql("30-backup-role.sql")).replaceAll("atlas_backup", backup),
    );
    store = createPostgresStore({ connectionString: url(role), ssl: false });
    /** One server process. */
    const server = (more = {}) => {
      const { workers, startWorker } = held();
      const services = createTableImportServices({
        ...config,
        store,
        startWorker,
        times: { tickMs: 50, renewMs: 50 },
        ...more,
      });
      servers.push(services);
      return { workers, ...services };
    };
    const begin = (one, who = author, more = {}) =>
      one.start({
        actor: who.actor,
        folderId: brand.id,
        fileName: "Plans.xlsx",
        bytes: SIZE,
        idempotencyKey: randomUUID(),
        ...more,
      });
    const at = (made, who = author) => ({
      actor: who.actor,
      folderId: made.folderId,
      importId: made.importId,
    });
    const sent = async (one, who = author) => {
      const made = await begin(one, who);
      for (const number of [1, 2, 3])
        await one.part({ ...at(made, who), number, bytes: bytesOf(number) });
      return made;
    };
    const planning = async (one, who = author) => {
      const made = await sent(one, who);
      assert.equal((await one.finish(at(made, who))).state, "planning");
      return made;
    };

    const keys = new Map();
    /** The person as an AI session with their personal API key, made once. */
    const withKey = async (who) => {
      if (keys.has(who)) return keys.get(who);
      const now = Date.now();
      const key = await w.store.transaction((tx) =>
        tx.apiKeys.create({
          id: randomUUID(),
          tenantId,
          subjectId: who.actor.id,
          name: "import link test",
          prefix: "atlas_abc123",
          secretHash: sha(randomBytes(32).toString("base64url")),
          createdAt: new Date(now),
          expiresAt: null,
          evidence: {
            checkedAt: new Date(now),
            identityVersion: who.actor.identityVersion,
            groupIds: [],
          },
        }),
      );
      const actor = {
        ...who.actor,
        credential: "api-key",
        sessionId: key.id,
        sessionVersion: String(key.version),
        verifiedAt: now,
        expiresAt: now + 3_600_000,
        writableUntil: now + 3_600_000,
      };
      keys.set(who, actor);
      return actor;
    };
    /** What `uploadLink` takes for this import. */
    const keyed = async (made, who = author) => ({
      ...at(made, who),
      actor: await withKey(who),
    });
    const tokenOf = (link) => link.url.split("/").at(-2);
    /** One part over a link, in the two steps of the route. */
    const put = async (one, link, number, bytes = bytesOf(number)) => {
      const open = await one.openPart({
        token: tokenOf(link),
        number: String(number),
      });
      try {
        return await open.receive(bytes);
      } finally {
        open.close();
      }
    };
    const linkRows = (id) =>
      db
        .query("SELECT * FROM table_import_links WHERE import_id=$1", [id])
        .then(({ rows }) => rows);
    /** How many requests wait for an import's row. */
    const rowWaits = async () =>
      (
        await db.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FROM table_imports%FOR UPDATE%'",
        )
      ).rows[0].n;
    /**
     * Runs requests for one import in this order: another connection holds the import's row, each
     * request starts once the one before it waits, and then the row is let go.
     */
    const inOrder = async (id, ...runs) => {
      const holder = await as(role);
      await holder.query("BEGIN");
      const ends = [];
      try {
        await holder.query(
          "SELECT 1 FROM table_imports WHERE id=$1 FOR UPDATE",
          [id],
        );
        for (const run of runs) {
          ends.push(run());
          ends.at(-1).catch(() => {});
          await until(async () => (await rowWaits()) >= ends.length);
        }
      } finally {
        await holder.query("ROLLBACK");
      }
      return Promise.allSettled(ends);
    };

    // Reverts: `uploadLink` or `finish` in verb plan of mcp/spreadsheet-tools.mjs; its `commit`.
    await scenario(
      "over the MCP tool and the link, with the real worker: the budget file becomes one workbook",
      async () => {
        const services = server({ startWorker: undefined });
        const protocol = createMcpProtocol({
          tools: spreadsheetTools({
            tableImports: services,
            check: async (actor) => actor,
          }).map(withRetryKey),
        });
        const actor = await withKey(author);
        const tool = async (args) => {
          const { result } = await protocol.request(
            {
              kind: "request",
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: "spreadsheet", arguments: args },
            },
            {
              actor,
              requestId: randomUUID(),
              logger() {},
              bodyBytes: Buffer.byteLength(JSON.stringify(args)),
            },
          );
          assert.notEqual(result.isError, true, result.content[0].text);
          return JSON.parse(result.content[0].text);
        };
        const bytes = await readFile(FIXTURE);
        const made = await tool({
          verb: "plan",
          folderId: brand.id,
          fileName: "Budget.xlsx",
          bytes: bytes.length,
        });
        const at = { folderId: made.folderId, importId: made.importId };
        for (const number of made.upload.missing) {
          const part = Buffer.from(
            bytes.subarray((number - 1) * PART, number * PART),
          );
          const { pathname } = new URL(
            made.upload.url.replace("{number}", number),
          );
          const answer = await call(w.port, pathname, {
            method: "PUT",
            headers: { "Content-Length": String(part.length) },
            body: part,
          });
          assert.equal(answer.status, 200, answer.body);
        }
        await tool({ verb: "plan", ...at });
        let read;
        const reached = (...states) =>
          until(async () => {
            read = await tool({ verb: "status", ...at });
            return states.includes(read.state);
          }, 60_000);
        await reached("ready", "failed");
        assert.equal(read.state, "ready", JSON.stringify(read.error));
        assert.equal(read.plan.tables.count, 4);
        const { plan } = await tool({
          verb: "status",
          ...at,
          section: "suggestions",
        });
        await tool({
          verb: "commit",
          ...at,
          name: "Budget from an assistant",
          suggestions: plan.items.map(({ from, column, to }) => ({
            from,
            column,
            to,
          })),
        });
        await reached("done", "failed");
        assert.equal(read.state, "done", JSON.stringify(read.error));
        assert.equal(read.result.tables, 4);
        const book = await call(
          w.port,
          `/api/v1/documents/${read.result.documentId}`,
          { headers: w.headers(author) },
        );
        assert.equal(book.status, 200, book.body);
        await services.stop({ actor, ...at });
        await services.idle();
      },
    );

    // Reverts: migration 188 and its grants; `sha256(token)` in table-import-links.mjs; `end` in
    // finish; the DELETE by import in the repository's `replace`.
    await scenario(
      "an upload link: its parts count, only its hash is kept, a fresh one ends it",
      async () => {
        const one = server();
        const made = await begin(one);
        const who = await keyed(made);
        const first = await one.uploadLink(who);
        assert.deepEqual(first.missing, [1, 2, 3]);
        const [kept] = await linkRows(made.importId);
        assert.equal(kept.token_hash, sha(tokenOf(first)));
        assert.ok(!JSON.stringify(kept).includes(tokenOf(first)));
        assert.equal("groupIds" in kept.actor, false);
        assert.ok(kept.expires_at - kept.created_at <= 15 * 60_000);
        assert.deepEqual(await put(one, first, 2), {
          number: 2,
          replayed: false,
        });
        const next = await one.uploadLink(who);
        assert.deepEqual(next.missing, [1, 3]);
        assert.equal((await linkRows(made.importId)).length, 1);
        await assert.rejects(put(one, first, 1), code("not-found"));
        assert.equal(await count("table_import_parts", made.importId), 1);
        await Promise.all([put(one, next, 1), put(one, next, 3)]);
        assert.equal(Number((await row(made.importId)).received_bytes), SIZE);
        await assert.rejects(
          put(one, next, 1, bytesOf(2)),
          upload(409, "conflict"),
        );
        // Nothing of a link is recorded.
        for (const link of [first, next])
          assert.equal(
            (
              await db.query(
                "SELECT count(*)::int AS n FROM audit WHERE to_jsonb(audit)::text LIKE '%'||$1||'%' OR to_jsonb(audit)::text LIKE '%'||$2||'%'",
                [tokenOf(link), sha(tokenOf(link))],
              )
            ).rows[0].n,
            0,
          );
        assert.equal((await one.finish(at(made))).state, "planning");
        assert.equal(await count("table_import_links", made.importId), 0);
        await assert.rejects(put(one, next, 1), code("not-found"));
        await one.stop(who);
        await one.idle();
        await none(made.importId);
      },
    );

    // Reverts: the route in routes/table-import-transfers.mjs; `getValid` in `opened`.
    await scenario(
      "an upload link over HTTP takes parts and nothing else, until its key is revoked",
      async () => {
        const one = server();
        const made = await begin(one, owner);
        const who = await keyed(made, owner);
        const link = await one.uploadLink(who);
        const ask = (method, number, body) =>
          call(w.port, new URL(link.url.replace("{number}", number)).pathname, {
            method,
            headers: body ? { "Content-Length": String(body.length) } : {},
            body,
          });
        const taken = await ask("PUT", 1, bytesOf(1));
        assert.equal(taken.status, 200, taken.body);
        assert.equal(taken.headers["cache-control"], "no-store");
        for (const method of ["GET", "POST", "DELETE"])
          assert.notEqual((await ask(method, 1)).status, 200);
        await w.store.transaction(
          (tx) =>
            tx.apiKeys.revoke({
              tenantId,
              subjectId: who.actor.id,
              id: who.actor.sessionId,
              now: new Date(),
            }),
          { policyMutation: true },
        );
        keys.delete(owner);
        // No body: a connection closed under one could hide the answer.
        assert.equal((await ask("PUT", 2)).status, 404);
        assert.equal(await count("table_import_parts", made.importId), 1);
        await one.stop(at(made, owner));
        await one.idle();
        await none(made.importId);
      },
    );

    // Reverts: `i.expires_at` in the repository's `find`; `end` in stop; `since` in `replace`; ON
    // DELETE CASCADE in migration 188.
    await scenario(
      "a link ends with its import, and a new one deletes those of a quarter of an hour ago",
      async () => {
        const one = server();
        const stopped = await begin(one);
        const gone = await one.uploadLink(await keyed(stopped));
        await one.stop(at(stopped));
        assert.equal(await count("table_import_links", stopped.importId), 0);
        await assert.rejects(put(one, gone, 1), code("not-found"));
        await one.idle();

        const old = await begin(one, owner);
        const late = await one.uploadLink(await keyed(old, owner));
        await age(old.importId, 31);
        await assert.rejects(put(one, late, 1), code("not-found"));
        assert.equal(await count("table_import_links", old.importId), 1);
        assert.equal((await removeExpiredImports({ store })).removed, 1);
        await none(old.importId);

        const mine = await begin(one);
        const theirs = await begin(one, owner);
        await one.uploadLink(await keyed(theirs, owner));
        await one.uploadLink(await keyed(mine));
        assert.equal(await count("table_import_links", theirs.importId), 1);
        await db.query(
          "UPDATE table_import_links SET created_at=created_at-interval '16 minutes', expires_at=expires_at-interval '16 minutes' WHERE import_id=$1",
          [theirs.importId],
        );
        await one.uploadLink(await keyed(mine));
        assert.equal(await count("table_import_links", theirs.importId), 0);
        assert.equal(await count("table_import_links", mine.importId), 1);
        await one.stop(at(mine));
        await one.stop(at(theirs, owner));
        await one.idle();
      },
    );

    // Reverts: `true` of `own` in `receive` (no row lock); the second `find` in `receive`.
    await scenario(
      "over a link: the same part twice at once, and a part behind a fresh link, a stop, a finish",
      async () => {
        const one = server();
        const made = await begin(one);
        const who = await keyed(made);
        let link = await one.uploadLink(who);
        const twice = await inOrder(
          made.importId,
          () => put(one, link, 1),
          () => put(one, link, 1),
        );
        assert.deepEqual(
          twice.map(({ value }) => value),
          [
            { number: 1, replayed: false },
            { number: 1, replayed: true },
          ],
        );
        assert.equal(Number((await row(made.importId)).received_bytes), PART);

        // The one before the other: the part that came first is in the fresh link's answer.
        const [stored, after] = await inOrder(
          made.importId,
          () => put(one, link, 2),
          () => one.uploadLink(who),
        );
        assert.equal(stored.status, "fulfilled", stored.reason?.message);
        assert.deepEqual(after.value.missing, [3]);
        link = after.value;
        const [fresh, part] = await inOrder(
          made.importId,
          () => one.uploadLink(who),
          () => put(one, link, 3),
        );
        assert.deepEqual(fresh.value.missing, [3]);
        assert.ok(code("not-found")(part.reason ?? {}));
        assert.equal(await count("table_import_parts", made.importId), 2);

        link = fresh.value;
        await put(one, link, 3);
        // A finish begins with the starts' lock, so it holds nothing while the part waits for it.
        const [begun, again] = await inOrder(
          made.importId,
          () => one.finish(at(made)),
          () => put(one, link, 3),
        );
        assert.equal(begun.value.state, "planning");
        assert.ok(code("not-found")(again.reason ?? {}));
        await one.stop(who);
        await one.idle();

        const other = await begin(one);
        const last = await one.uploadLink(await keyed(other));
        const [stop, late] = await inOrder(
          other.importId,
          () => one.stop(at(other)),
          () => put(one, last, 1),
        );
        assert.equal(stop.status, "fulfilled", stop.reason?.message);
        assert.ok(code("not-found")(late.reason ?? {}));
        await one.idle();
        await none(other.importId);
      },
    );

    // Reverts: `FOR UPDATE` in the repository's `lock` (the same part twice fails on its key).
    await scenario("two parts at the same time both count", async () => {
      const one = server();
      const made = await begin(one);
      await Promise.all(
        [1, 2, 3].map((number) =>
          one.part({ ...at(made), number, bytes: bytesOf(number) }),
        ),
      );
      assert.equal(Number((await row(made.importId)).received_bytes), SIZE);
      await one.stop(at(made));
      // The same part twice at once is stored once and counted once.
      const twice = await begin(one);
      await Promise.all(
        [1, 1].map((number) =>
          one.part({ ...at(twice), number, bytes: bytesOf(number) }),
        ),
      );
      assert.equal(Number((await row(twice.importId)).received_bytes), PART);
      assert.equal(await count("table_import_parts", twice.importId), 1);
      await one.stop(at(twice));
      await one.idle();
      await none(twice.importId);
    });

    // Reverts: `lockStarts` in start (both starts count nobody).
    await scenario(
      "two starts at once: one import per person; each person has their own",
      async () => {
        const one = server();
        const both = await Promise.allSettled([begin(one), begin(one)]);
        const made = both.filter((x) => x.status === "fulfilled");
        const refused = both.filter((x) => x.status === "rejected");
        assert.equal(made.length, 1);
        assert.ok(upload(429, "capacity-exceeded")(refused[0].reason));
        assert.equal(
          refused[0].reason.upload.details.import.importId,
          made[0].value.importId,
        );
        const others = await begin(one, owner);
        await assert.rejects(
          one.read({ ...at(others), actor: author.actor }),
          code("not-found"),
        );
        await one.stop(at(others, owner));
        await one.stop(at(made[0].value));
        await one.idle();
      },
    );

    // Reverts: `lockStarts` in finish (both count no file being worked out).
    await scenario("two finishes at once: one file is worked out", async () => {
      const one = server();
      const mine = await sent(one);
      const theirs = await sent(one, owner);
      const ends = await Promise.allSettled([
        one.finish(at(mine)),
        one.finish(at(theirs, owner)),
      ]);
      assert.equal(ends.filter((x) => x.status === "fulfilled").length, 1);
      assert.equal(one.workers.length, 1);
      await one.stop(at(mine));
      await one.stop(at(theirs, owner));
      await one.idle();
      assert.equal(one.workers[0].stopped, true);
    });

    // Reverts: `if (!alive) worker.stop()` in the tick; `expires_at` back in `countPlanning`; the
    // lease in `removeGone`; `release`.
    await scenario(
      "a stop in another process ends the worker, and nothing is written after it",
      async () => {
        const [first, second] = [server(), server()];
        const made = await planning(first);
        const [{ options }] = first.workers;
        assert.deepEqual(await options.readPart(3), bytesOf(3));
        await second.stop(at(made));
        await assert.rejects(first.read(at(made)), code("not-found"));
        await assert.rejects(options.readPart(3), code("not-found"));
        await until(() => first.workers[0].stopped);
        await first.idle();
        await second.idle();
        await none(made.importId);
        // Until the thread has ended, its file counts as worked out and its row stays.
        const slow = server({ times: { tickMs: 3_600_000 } });
        const held = await planning(slow);
        await second.stop(at(held));
        await second.idle();
        const planned = () =>
          store.read((tx) =>
            tx.tableImports.countPlanning({ now: new Date().toISOString() }),
          );
        assert.equal(await planned(), 1);
        assert.equal(await count("table_imports", held.importId), 1);
        slow.workers[0].end({ stopped: true });
        await slow.idle();
        assert.equal(await planned(), 0);
        await none(held.importId);
      },
    );

    // Reverts: the plan's column grant; the CHECK on `ready`; the sweep after a failure.
    await scenario(
      "a plan is kept with its file, a failure without it; both are final",
      async () => {
        const one = server();
        const good = await planning(one);
        one.workers[0].end({ view: PLAN });
        await one.idle();
        assert.deepEqual((await one.read(at(good))).plan, PLAN);
        assert.equal(await count("table_import_parts", good.importId), 3);
        const bad = await planning(one, owner);
        one.workers[1].end({
          error: { code: "file-unreadable", message: "x" },
        });
        await one.idle();
        assert.equal((await one.read(at(bad, owner))).state, "failed");
        assert.equal(await count("table_import_parts", bad.importId), 0);
        for (const made of [good, bad])
          await assert.rejects(
            db.query(
              "UPDATE table_imports SET state='planning', plan=NULL, error=NULL, finished_at=NULL, stage='reading', lease_until=now() WHERE id=$1",
              [made.importId],
            ),
            code("23514"),
          );
        await one.stop(at(good));
        await one.stop(at(bad, owner));
        await one.idle();
      },
    );

    // Reverts: the last line of `brings` in table-import-services.mjs,
    // `actor.verifiedAt > held.verifiedAt`, to `false` (the part is refused).
    await scenario(
      "a newer check with other groups, brought by a status call, is the one the work goes on with",
      async () => {
        // No tick of its own comes between the stored check and the status call.
        const one = server({ times: { tickMs: 3_600_000 } });
        const who = { actor: { ...(await withKey(author)) } };
        const made = await planning(one, who);
        const key = { id: who.actor.sessionId, version: "1" };
        const evidence = {
          checkedAt: new Date(),
          identityVersion: "f".repeat(64),
          groupIds: [randomUUID()],
        };
        // Its end is earlier than that of the check the import began with.
        const newer = {
          ...who.actor,
          identityVersion: evidence.identityVersion,
          groupIds: evidence.groupIds,
          verifiedAt: +evidence.checkedAt,
          expiresAt: Date.now() + 300_000,
          writableUntil: Date.now() + 300_000,
        };
        const stored = await store.transaction((tx) =>
          tx.apiKeys.recordUse({
            ...key,
            now: evidence.checkedAt,
            minIntervalMs: 0,
            evidence,
          }),
        );
        assert.equal(
          stored.eligibilityIdentityVersion,
          evidence.identityVersion,
        );
        keys.delete(author);
        await one.read(at(made, { actor: newer }));
        const part = await one.workers[0].options.readPart(1);
        assert.equal(part.length, bytesOf(1).length);
        await one.stop(at(made, { actor: newer }));
        await one.idle();
      },
    );

    // Reverts: the `lost` branch of `read`; `state='planning'` in the repository's `finish`; its
    // `lease_until`, and that of `progress` (an ended lease would be renewed).
    await scenario(
      "a lost process: the import reads as interrupted once its lease is over",
      async () => {
        const lost = server({ times: { tickMs: 3_600_000 } });
        const made = await planning(lost);
        assert.equal((await server().read(at(made))).state, "planning");
        // Once it is over nobody renews it or writes an outcome, also before anybody reads.
        const after = new Date(Date.now() + 61_000).toISOString();
        const late = await store.transaction(async (tx) => [
          await tx.tableImports.progress({
            id: made.importId,
            stage: "reading",
            rowsRead: 1,
            rowsCompared: 0,
            now: after,
            leaseUntil: new Date(Date.now() + 121_000).toISOString(),
          }),
          await tx.tableImports.finish({
            id: made.importId,
            plan: PLAN,
            finishedAt: after,
            expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
          }),
        ]);
        assert.deepEqual(late, [false, false]);
        const later = server({ clock: () => Date.now() + 61_000 });
        for (const answer of await Promise.all([
          later.read(at(made)),
          later.read(at(made)),
        ])) {
          assert.equal(answer.state, "failed");
          assert.equal(answer.error.code, "interrupted");
        }
        await later.idle();
        assert.equal(await count("table_import_parts", made.importId), 0);
        // The old process, were it still there, writes nothing over it.
        lost.workers[0].end({ view: PLAN });
        await lost.idle();
        assert.equal((await row(made.importId)).state, "failed");
        await later.stop(at(made));
        await later.idle();
      },
    );

    // Reverts: `expires_at` in the repository's reads; `removeGone`; its LIMIT on the parts.
    await scenario(
      "an expired import is not found and the clean-up deletes it with its file",
      async () => {
        const one = server();
        const old = await sent(one);
        await age(old.importId, 31);
        await assert.rejects(one.read(at(old)), code("not-found"));
        // What one step deleted stays deleted, and the next goes on from there.
        assert.deepEqual(
          await removeExpiredImports({ store, parts: 2, steps: 1 }),
          { removed: 0, failed: 0, left: true },
        );
        assert.equal(await count("table_imports", old.importId), 1);
        assert.equal(await count("table_import_parts", old.importId), 1);
        assert.deepEqual(await removeExpiredImports({ store, parts: 2 }), {
          removed: 1,
          failed: 0,
          left: false,
        });
        await none(old.importId);
        const fresh = await sent(one);
        assert.deepEqual(await removeExpiredImports({ store }), {
          removed: 0,
          failed: 0,
          left: false,
        });
        assert.equal(await count("table_import_parts", fresh.importId), 3);
        await one.stop(at(fresh));
        await one.idle();
      },
    );

    // Reverts: the UPDATE at the end of `removeGone` (the part then revives half a file).
    await scenario(
      "a part that waits behind a clean-up step finds the import gone",
      async () => {
        const one = server();
        const made = await sent(one);
        const expired = new Date(Date.parse(made.expiresAt) + 3_600_000);
        let found;
        let letGo;
        const holding = new Promise((resolve) => (found = resolve));
        const end = new Promise((resolve) => (letGo = resolve));
        const step = store.transaction(async (tx) => {
          const gone = await tx.tableImports.removeGone({
            now: expired.toISOString(),
            parts: 2,
            rows: 5_000,
          });
          found(gone);
          await end;
        });
        assert.deepEqual(await holding, {
          rows: 0,
          parts: 2,
          removed: false,
        });
        // By this request's own time the import has not expired.
        const waiting = one.part({ ...at(made), number: 1, bytes: bytesOf(1) });
        const answer = assert.rejects(waiting, code("not-found"));
        try {
          await until(
            async () =>
              (
                await db.query(
                  "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FROM table_imports%FOR UPDATE%'",
                )
              ).rowCount > 0,
          );
        } finally {
          letGo();
        }
        await step;
        await answer;
        for (const run of [one.read, one.finish, one.stop])
          await assert.rejects(run(at(made)), code("not-found"));
        assert.equal(await count("table_import_parts", made.importId), 1);
        assert.equal((await removeExpiredImports({ store })).removed, 1);
        await none(made.importId);
      },
    );

    // Reverts: `except` in `removeGone` and in the clean-up's loop.
    await scenario(
      "an import that cannot be deleted does not keep the others",
      async () => {
        const one = server();
        const [stuck, other] = [await sent(one), await sent(one, owner)];
        await age(stuck.importId, 60);
        await age(other.importId, 31);
        await db.query(
          `CREATE FUNCTION public.refuse_one() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
            IF OLD.import_id='${stuck.importId}' THEN RAISE EXCEPTION 'no'; END IF;
            RETURN OLD; END $$`,
        );
        await db.query(
          "CREATE TRIGGER refuse_one BEFORE DELETE ON table_import_parts FOR EACH ROW EXECUTE FUNCTION public.refuse_one()",
        );
        try {
          assert.deepEqual(await removeExpiredImports({ store }), {
            removed: 1,
            failed: 1,
            left: false,
          });
          await none(other.importId);
          assert.equal(await count("table_import_parts", stuck.importId), 3);
        } finally {
          await db.query("DROP FUNCTION public.refuse_one() CASCADE");
        }
        assert.equal((await removeExpiredImports({ store })).removed, 1);
      },
    );

    // Reverts: `expires_at>$2` in the first sum of `usage`; the sweep after a start.
    await scenario(
      "six expired imports, the large one last: their person starts the next one",
      async () => {
        const wide = server({ importLimits: { runningPerPerson: 9 } });
        const old = [];
        for (const bytes of [1, 1, 1, 1, 1, SIZE]) {
          const made = await begin(wide, author, { bytes });
          if (bytes === SIZE)
            for (const number of [1, 2, 3])
              await wide.part({ ...at(made), number, bytes: bytesOf(number) });
          old.push(made.importId);
        }
        // The first is the oldest, so the clean-up comes to the large one last, after the few
        // steps it takes before a start.
        for (const [index, id] of old.entries()) await age(id, 60 - index);
        const one = server({
          importLimits: {
            storedBytesPerPerson: SIZE + 10,
            storedBytes: SIZE + 10,
          },
        });
        const next = await begin(one);
        assert.equal(next.state, "uploading");
        await one.idle();
        for (const id of old) await none(id);
        await one.stop(at(next));
        await one.idle();
      },
    );

    // Reverts: the second sum of `usage`, and its `created_by<>$1`.
    await scenario(
      "files still to be deleted count for everybody else, not for their own person",
      async () => {
        const one = server();
        const made = await sent(one);
        await age(made.importId, 31);
        const usage = (who) =>
          store.transaction((tx) =>
            tx.tableImports.usage({
              createdBy: who.actor.id,
              now: new Date().toISOString(),
            }),
          );
        assert.deepEqual(await usage(author), {
          unfinished: 0,
          newest: null,
          bytes: 0,
          allBytes: 0,
          stored: SIZE,
        });
        assert.equal((await usage(owner)).allBytes, SIZE);
        await removeExpiredImports({ store });
        assert.equal((await usage(owner)).allBytes, 0);
      },
    );

    // Reverts: no foreign key on `folder_id`; the folder's entry in trash-purge.mjs.
    await scenario(
      "an open import holds back neither a folder's erasure nor a person's removal",
      async () => {
        const one = server();
        const folder = await w.restricted("Short lived", author, []);
        const made = await begin(one, author, { folderId: folder.id });
        const link = await one.uploadLink(await keyed(made));
        const { version } = (
          await db.query("SELECT version FROM folders WHERE id=$1", [folder.id])
        ).rows[0];
        await createFolderServices({
          store: w.store,
          tenantId,
          directory: w.directory,
          clock: Date.now,
        }).deleteFolder({
          actor: author.actor,
          folderId: folder.id,
          ifMatch: aggregateEtag({
            tenantId,
            kind: "folder",
            id: folder.id,
            version,
          }),
          requestId: randomUUID(),
        });
        await assert.rejects(one.read(at(made)), code("not-found"));
        await assert.rejects(put(one, link, 1), code("not-found"));
        assert.equal(await count("table_import_links", made.importId), 1);
        const operator = await w.employee("Operator");
        await db.query("BEGIN");
        await db.query("SET LOCAL session_replication_role = replica");
        await db.query(
          "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
          [operator.actor.id],
        );
        await db.query(
          "UPDATE folders SET deleted_at='2024-01-01T00:00:00Z' WHERE deleted_root_id=$1",
          [folder.id],
        );
        await db.query("COMMIT");
        const purge = {
          client: db,
          actorId: operator.actor.id,
          purgeAfterDays: 30,
          now: "2024-03-01 00:00:00+00",
        };
        const due = await runTrashPurge(purge);
        const applied = await runTrashPurge({
          ...purge,
          apply: true,
          expectPlan: due.planDigest,
        });
        assert.equal(applied.counts.purged, 1);
        assert.equal(
          (await db.query("SELECT 1 FROM folders WHERE id=$1", [folder.id]))
            .rowCount,
          0,
        );
        // Stopping asks for no folder: the person can still end it.
        await one.stop(at(made));
        await one.idle();

        const leaver = await w.employee("Leaver");
        await w.grant(brand, leaver, "contributor");
        const left = await planning(one, leaver);
        // As the directory's answer does it: the sessions end with it.
        await w.store.transaction(
          (tx) => tx.sessions.revokeSubject({ subjectId: leaver.actor.id }),
          { policyMutation: true },
        );
        await assert.rejects(
          one.read(at(left, leaver)),
          code("authentication-required"),
        );
        await until(() => one.workers[0].stopped);
        await age(left.importId, 31);
        assert.equal((await removeExpiredImports({ store })).removed, 1);
        await none(left.importId);
      },
    );

    /* ---- The workbook ---- */

    const documents = async () =>
      (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
    /** The stores that wait in an import, and how many rows, links and changes they have. */
    const waiting = async (id) =>
      (
        await db.query(
          "SELECT count(*)::int AS stores, coalesce(sum((SELECT count(*) FROM table_rows r WHERE r.store_id=st.id)),0)::int AS rows, coalesce(sum((SELECT count(*) FROM table_links l WHERE l.store_id=st.id)),0)::int AS links, coalesce(sum((SELECT count(*) FROM table_row_changes c WHERE c.store_id=st.id)),0)::int AS changes FROM table_stores st WHERE st.import_id=$1",
          [id],
        )
      ).rows[0];
    const NOTHING = { stores: 0, rows: 0, links: 0, changes: 0 };
    const BOTH = { stores: 2, rows: 10, links: 2, changes: 10 };
    const storesOf = async (id) =>
      (
        await db.query(
          "SELECT id FROM table_stores WHERE import_id=$1 ORDER BY id",
          [id],
        )
      ).rows.map((one) => one.id);
    /** An import whose workbook is being made; its worker writes nothing until `write` does. */
    const begun = async (one, who = author, more = {}) => {
      const made = await begin(one, who, more);
      for (const number of [1, 2, 3])
        await one.part({ ...at(made, who), number, bytes: bytesOf(number) });
      await one.finish(at(made, who));
      one.workers.at(-1).end({ view: FULL });
      await until(async () => (await row(made.importId)).state === "ready");
      const asked = {
        ...at(made, who),
        choices: { name: "Budget 2027" },
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      };
      assert.equal((await one.commit(asked)).state, "committing");
      return { ...made, asked, worker: one.workers.at(-1) };
    };
    /**
     * What the worker's thread does with the file, here: two rows a page, `before(n)` ahead of
     * the n-th. Answers what the thread would end with.
     */
    const write = async (
      { worker },
      { book = BOOK, choices = LINKED, before = () => {} } = {},
    ) => {
      const { onAsk } = worker.options;
      let n = 0;
      try {
        const { counts, error } = await readTables({
          bytes: book,
          kind: "workbook",
          fileName: "b.xlsx",
          choices: readChoices({ name: "Budget 2027", ...choices }),
          tableLimits: TABLE_LIMIT_DEFAULTS,
          pageSize: { rows: 2, bytes: 1_000_000 },
          made: ({ tables }) => onAsk({ made: { tables } }),
          async page(page) {
            n += 1;
            await before(n);
            return onAsk({ page });
          },
        });
        assert.equal(error, undefined);
        return { counts };
      } catch (lost) {
        return { error: { code: "import-failed", message: "x" }, lost };
      }
    };
    const end = async (one, made, outcome) => {
      made.worker.end(outcome);
      await one.idle();
      return row(made.importId);
    };
    /** One whole import, to its end. */
    const whole = async (one, who = author, more = {}) => {
      const made = await begun(one, who);
      const outcome = await write(made, more);
      assert.ok(outcome.counts, outcome.lost?.stack);
      const stores = await storesOf(made.importId);
      const kept = await end(one, made, outcome);
      assert.equal(kept.state, "done", JSON.stringify(kept.error));
      return { ...made, stores, result: kept.result };
    };
    const failed = (kept, message) => {
      assert.equal(kept.state, "failed");
      assert.equal(kept.error.message, message);
      assert.equal(kept.plan, null);
    };
    /** Ends a case: nothing of the import waits any more. */
    const over = async (one, made, who = author) => {
      await one.stop(at(made, who));
      await one.idle();
      assert.deepEqual(await waiting(made.importId), NOTHING);
      await none(made.importId);
    };
    const get = (who, path) =>
      call(w.port, `/api/v1/tables/${path}`, { headers: w.headers(who) });

    // Reverts: the links in `addWaitingRows`; its changes; `plan=NULL, file_name=NULL` in the
    // repository's `done`; `state IN ('failed','done')` in `removeGone`; `kind='import'` in
    // drop_import_rows.
    await scenario(
      "a whole workbook: names, connections, changes; file, plan and name are gone; the clean-up leaves it",
      async () => {
        const one = server();
        const before = await documents();
        const made = await begun(one);
        const outcome = await write(made);
        assert.deepEqual(outcome.counts, {
          tables: 2,
          rows: 10,
          kept: 1,
          missing: 2,
          twice: 1,
        });
        assert.deepEqual(await waiting(made.importId), BOTH);
        assert.equal(Number((await row(made.importId)).rows_written), 10);
        assert.equal(await documents(), before);
        const stores = await storesOf(made.importId);
        const kept = await end(one, made, outcome);
        assert.equal(kept.state, "done", JSON.stringify(kept.error));
        assert.equal(await documents(), before + 3);
        const { documentId, ...numbers } = kept.result;
        assert.deepEqual(numbers, {
          tables: 2,
          rows: 10,
          notFitting: 1,
          unlinked: { missing: 2, twice: 1 },
        });
        const book = (
          await db.query(
            "SELECT title, kind, owner_id, folder_id, published_as FROM documents WHERE id=$1",
            [documentId],
          )
        ).rows[0];
        assert.deepEqual(book, {
          title: "Budget 2027",
          kind: "workbook",
          owner_id: author.actor.id,
          folder_id: brand.id,
          published_as: null,
        });
        // No file, no plan, no name of the file.
        assert.equal(await count("table_import_parts", made.importId), 0);
        assert.equal(kept.plan, null);
        assert.equal(kept.file_name, null);

        const read = async () =>
          (
            await db.query(
              "SELECT st.id, st.kind, st.import_id, d.kind AS of, d.title, st.row_count::int AS rows, st.change_seq::int AS changes FROM table_stores st JOIN documents d ON d.id=st.document_id WHERE st.id=ANY($1::uuid[]) ORDER BY d.title",
              [stores],
            )
          ).rows;
        const handed = await read();
        assert.deepEqual(
          handed.map(({ id: _id, ...rest }) => rest),
          ["Orders", "Projects"].map((title) => ({
            kind: "table",
            import_id: null,
            of: "table",
            title,
            rows: 5,
            changes: 5,
          })),
        );
        const cells = async (store) =>
          (
            await db.query(
              "SELECT id, cells FROM table_rows WHERE store_id=$1 ORDER BY position",
              [store],
            )
          ).rows;
        const [orders, projects] = handed.map((store) => store.id);
        const named = await cells(projects);
        // What the person sees is the file's, to the letter.
        assert.deepEqual(
          named.map((one) => one.cells.project),
          PROJECTS,
        );
        const idOf = (name) =>
          named.find((one) => one.cells.project === name).id;
        const ordered = await cells(orders);
        // A no-break space at the end and a name two rows share (but for the case) stay text.
        assert.deepEqual(
          ordered.map((one) => one.cells.project),
          ORDERED.map((name) => [
            [TURKISH, GREEK].includes(name)
              ? { id: idOf(name), t: name }
              : { t: name },
          ]),
        );
        assert.deepEqual(ordered[3].cells.amount, { v: "n/a", bad: true });
        const links = (
          await db.query(
            "SELECT row_id, column_key, target_store_id, target_row_id FROM table_links WHERE store_id=$1",
            [orders],
          )
        ).rows;
        assert.deepEqual(
          new Set(links.map((link) => JSON.stringify(link))),
          new Set(
            [1, 2].map((n) =>
              JSON.stringify({
                row_id: ordered[n].id,
                column_key: "project",
                target_store_id: projects,
                target_row_id: idOf(ORDERED[n]),
              }),
            ),
          ),
        );
        const changes = (
          await db.query(
            "SELECT seq::int AS seq, row_id, actor, via, before FROM table_row_changes WHERE store_id=$1 ORDER BY seq",
            [orders],
          )
        ).rows;
        assert.deepEqual(
          changes,
          ordered.map((one, n) => ({
            seq: n + 1,
            row_id: one.id,
            actor: author.actor.id,
            via: "import",
            before: null,
          })),
        );

        // The same request again answers the same workbook; the import goes, the workbook stays.
        assert.deepEqual((await one.commit(made.asked)).result, kept.result);
        const runtime = await as(role);
        const dropped = () =>
          runtime.query("SELECT drop_import_rows($1,50000) AS n", [
            made.importId,
          ]);
        assert.equal((await dropped()).rows[0].n, 0);
        await age(made.importId, 31);
        assert.equal((await removeExpiredImports({ store })).removed, 1);
        await none(made.importId);
        assert.equal((await dropped()).rows[0].n, 0);
        assert.deepEqual(await read(), handed);
        assert.deepEqual(await cells(orders), ordered);
      },
    );

    // Reverts: `kind <> 'import'` in the dump's queries; the CHECK and the trigger of migration
    // 186; `i.created_by` and `ts.import_id` in addWaitingRows.
    await scenario(
      "rows that wait are in no table, no dump and no offer, and nothing else points to them",
      async () => {
        const one = server();
        const CLIENTS = ["Aster", "Birch", "Cedar", "Dogwood", "Elder", "Fir"];
        const visits = await whole(one, author, {
          book: makeBook([
            sheet(
              "Visits",
              ["Visit", "Client"],
              CLIENTS.map((name, n) => [`V${n}`, name]),
            ),
          ]),
          choices: {},
        });
        const visit = (
          await db.query(
            "SELECT document_id AS id FROM table_stores WHERE id=$1",
            [visits.stores[0]],
          )
        ).rows[0].id;
        await one.stop(at(visits));
        const clients = makeBook([
          sheet(
            "Clients",
            ["Client", "Since"],
            CLIENTS.map((name, n) => [name, 2000 + n]),
          ),
        ]);
        const made = await begun(one);
        const outcome = await write(made, { book: clients, choices: {} });
        const [store1] = await storesOf(made.importId);
        const kept = (
          await db.query(
            "SELECT kind, document_id, shown_in, source_store_id, proposal_id, shown_columns FROM table_stores WHERE id=$1",
            [store1],
          )
        ).rows[0];
        assert.deepEqual(kept, {
          kind: "import",
          document_id: null,
          shown_in: null,
          source_store_id: null,
          proposal_id: null,
          shown_columns: null,
        });
        // The readers that go by a document, a workspace or a store's own id.
        const offers = async () => {
          const answer = await get(author, `${visit}/offers`);
          assert.equal(answer.status, 200, answer.body);
          return answer.json.offers;
        };
        assert.deepEqual(await offers(), []);
        for (const path of [`${store1}/rows`, `${store1}/offers`])
          assert.equal((await get(author, path)).status, 404, path);
        const dismiss = (table) => {
          const body = JSON.stringify({ key: "client", table });
          return call(w.port, `/api/v1/tables/${visit}/offers/dismiss`, {
            method: "POST",
            headers: w.headers(author, {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(body)),
            }),
            body,
          });
        };
        // The same request with a table that is there, its own, is accepted (a table is never
        // offered to itself): so what is not found below is the waiting store.
        const accepted = await dismiss(visit);
        assert.equal(accepted.status, 200, accepted.body);
        const refused = await dismiss(store1);
        assert.equal(refused.status, 404, refused.body);
        assert.equal(refused.json.code, "not-found");

        const dump = async () => {
          const reader = await as(backup);
          const lines = [];
          await reader.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
          await writeTableRowsDump(reader, {
            tenantId,
            takenAt: new Date().toISOString(),
            emit: (text) => void lines.push(text),
          });
          await reader.query("COMMIT");
          return lines.join("");
        };
        const before = await dump();
        assert.ok(before.includes(visits.stores[0]));
        assert.ok(!before.includes(store1));
        // Counted all the same: they take their room in the workspace.
        assert.equal(
          (
            await db.query(
              "SELECT row_count::int AS n FROM table_stores WHERE id=$1",
              [store1],
            )
          ).rows[0].n,
          6,
        );

        // As the runtime: a waiting store becomes a table or nothing.
        const runtime = await as(role);
        for (const [change, id] of [
          [`document_id='${visit}'`, store1],
          [`shown_in='${visit}'`, store1],
          ["kind='table'", store1],
          ["import_id=NULL", store1],
          ["kind='table', import_id=NULL", store1],
          ["kind='copy'", store1],
          [
            `kind='import', document_id=NULL, import_id='${made.importId}'`,
            visits.stores[0],
          ],
          [`import_id='${made.importId}'`, visits.stores[0]],
        ])
          await assert.rejects(
            runtime.query(`UPDATE table_stores SET ${change} WHERE id=$1`, [
              id,
            ]),
            code("23514"),
            change,
          );

        // A page of another import writes no link to it, whoever sends it.
        const two = server({ importLimits: { running: 2 } });
        const theirs = await begun(two, owner);
        const [mine, rowId] = [randomUUID(), randomUUID()];
        const target = (
          await db.query(
            "SELECT id FROM table_rows WHERE store_id=$1 LIMIT 1",
            [store1],
          )
        ).rows[0].id;
        await store.transaction(async (tx) => {
          const given = { importId: theirs.importId, actorId: owner.actor.id };
          await createWaitingStores(tx, { ...given, storeIds: [mine] });
          await addWaitingRows(tx, {
            ...given,
            storeId: mine,
            count: 1,
            rows: JSON.stringify([
              { id: rowId, cells: { c: [{ id: target, t: "Aster" }] } },
            ]),
            links: JSON.stringify([{ r: rowId, c: "c", t: store1, i: target }]),
          });
        });
        assert.deepEqual(await waiting(theirs.importId), {
          stores: 1,
          rows: 1,
          links: 0,
          changes: 1,
        });
        // Nor does anybody write rows into the import of another person, or make a store in it.
        for (const attempt of [
          (tx) =>
            addWaitingRows(tx, {
              importId: made.importId,
              actorId: owner.actor.id,
              storeId: store1,
              count: 1,
              rows: JSON.stringify([{ id: randomUUID(), cells: {} }]),
              links: "[]",
            }),
          (tx) =>
            createWaitingStores(tx, {
              importId: made.importId,
              actorId: owner.actor.id,
              storeIds: [randomUUID()],
            }),
        ])
          await assert.rejects(
            store.transaction(attempt),
            (error) => rowsCause(error)?.code === "table-gone",
          );
        for (const table of ["table_links", "table_offer_dismissals"])
          assert.equal(
            (
              await db.query(
                `SELECT count(*)::int AS n FROM ${table} k JOIN table_stores st ON st.id=k.target_store_id WHERE st.kind='import' AND k.store_id<>ALL(SELECT id FROM table_stores WHERE import_id=st.import_id)`,
              )
            ).rows[0].n,
            0,
            table,
          );
        await over(two, theirs, owner);

        // Once it is a table, all of them find it.
        const ended = await end(one, made, outcome);
        assert.equal(ended.state, "done", JSON.stringify(ended.error));
        assert.ok((await dump()).includes(store1));
        const [offer] = await offers();
        assert.equal(offer.key, "client");
        assert.equal(offer.found, 6);
        assert.equal((await get(author, `${offer.table.id}/rows`)).status, 200);
        await one.stop(at(made));
        await one.idle();
      },
    );

    // Reverts: `lease_until` in the repository's `writing`; `committing` in `interrupt` and in
    // the `lost` of `read`.
    await scenario(
      "the process dies in the middle: it reads as interrupted, and its rows go",
      async () => {
        const lost = server({
          times: { tickMs: 3_600_000, renewMs: 3_600_000 },
        });
        const before = await documents();
        const made = await begun(lost);
        const gone = new Error("gone");
        const outcome = await write(made, {
          before(n) {
            if (n > 2) throw gone;
          },
        });
        assert.equal(outcome.lost, gone);
        assert.equal((await waiting(made.importId)).rows, 4);
        // While its lease runs, no clean-up takes it, and it counts as worked on.
        await removeExpiredImports({ store });
        assert.equal((await waiting(made.importId)).rows, 4);
        const later = server({ clock: () => Date.now() + 61_000 });
        const answer = await later.read(at(made));
        assert.equal(answer.state, "failed");
        assert.deepEqual(answer.error, INTERRUPTED);
        await later.idle();
        assert.deepEqual(await waiting(made.importId), NOTHING);
        assert.equal(await count("table_import_parts", made.importId), 0);
        // The old process, were it still there, writes nothing any more.
        assert.ok((await write(made)).lost);
        const kept = await end(lost, made, {
          counts: { tables: 0, rows: 0, kept: 0, missing: 0, twice: 0 },
        });
        assert.deepEqual(kept.error, INTERRUPTED);
        assert.deepEqual(await waiting(made.importId), NOTHING);
        assert.equal(await documents(), before);
        await over(later, made);
      },
    );

    // Reverts: `expires_at` in the repository's `writing` and `lock`; `expires_at>` in
    // handOverStores.
    await scenario(
      "stopped from another process between two pages, and while the last step runs",
      async () => {
        const [first, second] = [server(), server()];
        const before = await documents();
        const made = await begun(first);
        const outcome = await write(made, {
          before: (n) => (n === 3 ? second.stop(at(made)) : undefined),
        });
        assert.equal(rowsCause(outcome.lost)?.code, "not-found");
        await end(first, made, outcome);
        await second.idle();
        await until(
          async () => (await count("table_imports", made.importId)) === 0,
        );
        assert.deepEqual(await waiting(made.importId), NOTHING);
        assert.equal(await documents(), before);

        for (let round = 0; round < 4; round += 1) {
          const now = await documents();
          const racing = await begun(first);
          const { counts } = await write(racing);
          const stores = await storesOf(racing.importId);
          racing.worker.end({ counts });
          // Each round a little later into the last step.
          await new Promise((resolve) => setTimeout(resolve, round * 5));
          await second.stop(at(racing));
          await first.idle();
          await second.idle();
          await until(
            async () => (await count("table_imports", racing.importId)) === 0,
          );
          const more = (await documents()) - now;
          const handed = (
            await db.query(
              "SELECT count(*)::int AS n FROM table_stores WHERE id=ANY($1::uuid[]) AND kind='table'",
              [stores],
            )
          ).rows[0].n;
          // The whole workbook or nothing of it.
          assert.ok(
            (more === 3 && handed === 2) || (more === 0 && handed === 0),
            `round ${round}: ${more} documents, ${handed} stores`,
          );
          assert.deepEqual(await waiting(racing.importId), NOTHING);
        }
      },
    );

    // Reverts: `target` in `own`, so the last step no longer asks for the folder.
    await scenario(
      "the folder or the right to it is gone before the last step",
      async () => {
        const one = server();
        const remove = async (folder) => {
          const { version } = (
            await db.query("SELECT version FROM folders WHERE id=$1", [
              folder.id,
            ])
          ).rows[0];
          await createFolderServices({
            store: w.store,
            tenantId,
            directory: w.directory,
            clock: Date.now,
          }).deleteFolder({
            actor: owner.actor,
            folderId: folder.id,
            ifMatch: aggregateEtag({
              tenantId,
              kind: "folder",
              id: folder.id,
              version,
            }),
            requestId: randomUUID(),
          });
        };
        const revoke = (folder) =>
          w.store.transaction(
            (tx) =>
              tx.query(
                "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
                [folder.id, author.actor.objectId],
              ),
            { policyMutation: true },
          );
        for (const take of [remove, revoke])
          for (const moment of ["page", "last step"]) {
            const folder = await w.restricted("Shared", owner, [
              [author, "contributor"],
            ]);
            const made = await begun(one, author, { folderId: folder.id });
            const before = await documents();
            const outcome = await write(made, {
              before: (n) =>
                moment === "page" && n === 3 ? take(folder) : undefined,
            });
            assert.equal(Boolean(outcome.lost), moment === "page");
            if (moment === "last step") await take(folder);
            failed(
              await end(one, made, outcome),
              TABLE_IMPORT_MESSAGES.noFolder,
            );
            assert.deepEqual(await waiting(made.importId), NOTHING);
            assert.equal(await count("table_import_parts", made.importId), 0);
            assert.equal(await documents(), before);
            await over(one, made);
          }
      },
    );

    // Reverts: the workspace sum in addWaitingRows; the one in handOverStores; its
    // `FOR UPDATE OF st` is not what keeps them apart, the count of the waiting rows is.
    await scenario(
      "two imports that only together pass the workspace's limit are never both accepted",
      async () => {
        const there = Number(
          (
            await db.query(
              "SELECT coalesce(sum(row_count),0) AS n FROM table_stores",
            )
          ).rows[0].n,
        );
        const tableLimits = {
          ...TABLE_LIMIT_DEFAULTS,
          rowsPerWorkspace: there + 15,
        };
        const one = server({ tableLimits, importLimits: { running: 2 } });
        const sentence = new RegExp(
          `more than ${(there + 15).toLocaleString("en-US")} rows together`,
        );
        // One after the other: the later one is refused at the page that passes it.
        const mine = await begun(one);
        const theirs = await begun(one, owner);
        const first = await write(mine);
        const second = await write(theirs);
        assert.ok(first.counts);
        assert.equal(rowsCause(second.lost)?.code, "capacity-exceeded");
        // The first wrote its ten rows. Of the second, pages of two, two and one make its first
        // table: 12, 14 and 15 rows, and 15 fit. The next page would make it 17.
        assert.equal((await waiting(theirs.importId)).rows, 5);
        mine.worker.end(first);
        theirs.worker.end(second);
        await one.idle();
        assert.equal((await row(mine.importId)).state, "done");
        const refused = await row(theirs.importId);
        assert.equal(refused.state, "failed");
        assert.match(refused.error.message, sentence);
        assert.deepEqual(await waiting(theirs.importId), NOTHING);
        await over(one, theirs, owner);
        await one.stop(at(mine));
        await one.idle();

        // Ten rows stayed and the two write ten each: 30 rows, and 20 once only one is left.
        // Both have written everything when the limit comes down to what one of them fits in.
        // Both may be refused; the one that comes second may also find the other's rows gone.
        tableLimits.rowsPerWorkspace = there + 1000;
        const pair = [await begun(one), await begun(one, owner)];
        const written = [await write(pair[0]), await write(pair[1])];
        const before = await documents();
        tableLimits.rowsPerWorkspace = there + 25;
        pair.forEach(({ worker }, n) => worker.end(written[n]));
        await one.idle();
        const states = [];
        for (const { importId } of pair) {
          states.push((await row(importId)).state);
          assert.deepEqual(await waiting(importId), NOTHING);
        }
        assert.ok(states.includes("failed"), states.join());
        const accepted = states.filter((state) => state === "done").length;
        assert.equal(await documents(), before + 3 * accepted);
        await over(one, pair[0]);
        await over(one, pair[1], owner);
      },
    );

    // Reverts: `state NOT IN ('failed','done')` in the repository's `part`; `state IN
    // ('failed','done')` in `removeGone`.
    await scenario(
      "the server dies right after the workbook is made: nobody can read the file, the next clean-up takes it",
      async () => {
        let last = false;
        let dead = false;
        const dying = {
          ...store,
          async transaction(...given) {
            if (dead) throw new Error("no server");
            if (last) dead = true;
            return store.transaction(...given);
          },
        };
        const one = server({
          store: dying,
          times: { tickMs: 3_600_000, renewMs: 3_600_000 },
        });
        const made = await begun(one);
        const outcome = await write(made);
        last = true;
        const kept = await end(one, made, outcome);
        assert.equal(kept.state, "done", JSON.stringify(kept.error));
        // The parts are still there; plan and name went with the workbook.
        assert.equal(await count("table_import_parts", made.importId), 3);
        assert.equal(kept.plan, null);
        assert.equal(kept.file_name, null);
        const other = server();
        for (const number of [1, 2, 3])
          assert.equal(
            await store.read((tx) =>
              tx.tableImports.part({
                id: made.importId,
                createdBy: author.actor.id,
                number,
                now: new Date().toISOString(),
              }),
            ),
            null,
          );
        const answer = await other.read(at(made));
        assert.equal(answer.state, "done");
        assert.equal(answer.fileName, null);
        assert.equal(answer.plan, null);
        await assert.rejects(
          other.commit({ ...made.asked, idempotencyKey: randomUUID() }),
          upload(409, "conflict"),
        );
        assert.deepEqual(await removeExpiredImports({ store }), {
          removed: 0,
          failed: 0,
          left: false,
        });
        assert.equal(await count("table_import_parts", made.importId), 0);
        assert.equal((await row(made.importId)).state, "done");
        await other.stop(at(made));
        await other.idle();
      },
    );

    // Reverts: `erasedSince` in the last step.
    await scenario(
      "rows of a table are erased after a file was sent: its import ends without a workbook, a file sent later does not",
      async () => {
        const one = server();
        const earlier = await whole(one);
        await one.stop(at(earlier));
        const made = await begun(one);
        const outcome = await write(made);
        const before = await documents();
        const erased = (
          await db.query(
            "SELECT store_id, id FROM table_rows WHERE store_id=ANY($1::uuid[]) LIMIT 1",
            [earlier.stores],
          )
        ).rows[0];
        await (
          await as(role)
        ).query("SELECT public.erase_table_rows($1,$2::uuid[],$3)", [
          erased.store_id,
          [erased.id],
          author.actor.id,
        ]);
        failed(await end(one, made, outcome), TABLE_IMPORT_MESSAGES.erased);
        assert.deepEqual(await waiting(made.importId), NOTHING);
        assert.equal(await count("table_import_parts", made.importId), 0);
        assert.equal(await documents(), before);
        await over(one, made);
        // A file sent well after it makes its workbook. The receipt moves back an hour, past the
        // minute allowed for two clocks; only a test may change one.
        await db.query("BEGIN");
        await db.query("SET LOCAL session_replication_role = replica");
        const moved = await db.query(
          "UPDATE table_erasures SET at=at - interval '1 hour' WHERE store_id=$1",
          [erased.store_id],
        );
        await db.query("COMMIT");
        assert.equal(moved.rowCount, 1);
        const next = await whole(one);
        await one.stop(at(next));
        await one.idle();
      },
    );

    // Reverts: the order links, changes, rows, stores in drop_import_rows; its `kind='import'`;
    // its search_path; the grant of EXECUTE.
    await scenario(
      "drop_import_rows: a few entries a call, never a foreign key error, and nothing but waiting stores",
      async () => {
        const one = server();
        const earlier = await whole(one);
        const made = await begun(one);
        await write(made);
        assert.deepEqual(await waiting(made.importId), BOTH);
        const runtime = await as(role);
        const drop = async (id, most) =>
          (
            await runtime.query("SELECT drop_import_rows($1,$2) AS n", [
              id,
              most,
            ])
          ).rows[0].n;
        const calls = [];
        do calls.push(await drop(made.importId, 3));
        while (calls.at(-1) === 3 && calls.length < 50);
        // Two links, ten changes and ten rows, three at a time; the last call takes the stores.
        assert.deepEqual(calls, [3, 3, 3, 3, 3, 3, 3, 1]);
        assert.deepEqual(await waiting(made.importId), NOTHING);
        assert.equal(await drop(made.importId, 3), 0);
        // A table's own store is none of its business, by its import's id or by its own.
        for (const id of [earlier.importId, ...earlier.stores])
          assert.equal(await drop(id, 50_000), 0);
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int AS n FROM table_rows WHERE store_id=ANY($1::uuid[])",
              [earlier.stores],
            )
          ).rows[0].n,
          10,
        );
        for (const given of [
          [null, 1],
          [made.importId, null],
          [made.importId, 0],
          [made.importId, 50_001],
        ])
          await assert.rejects(drop(...given), code("22023"));
        const facts = (
          await db.query(
            "SELECT prosecdef, proconfig, has_function_privilege($1,oid,'EXECUTE') AS runtime, has_function_privilege($2,oid,'EXECUTE') AS backup FROM pg_proc WHERE proname='drop_import_rows'",
            [role, backup],
          )
        ).rows;
        assert.deepEqual(facts, [
          {
            prosecdef: true,
            proconfig: ["search_path=pg_catalog, public"],
            runtime: true,
            backup: false,
          },
        ]);
        await over(one, made);
        await one.stop(at(earlier));
        await one.idle();
      },
    );

    // Reverts: `p_stores` check for 'import' in drop_table_copies.
    await scenario(
      "drop_table_copies leaves a waiting store alone",
      async () => {
        const one = server();
        const made = await begun(one);
        await write(made);
        const runtime = await as(role);
        await assert.rejects(
          runtime.query("SELECT drop_table_copies($1::uuid[])", [
            await storesOf(made.importId),
          ]),
          code("22023"),
        );
        assert.deepEqual(await waiting(made.importId), BOTH);
        await over(one, made);
      },
    );

    // Reverts: `i.created_by=$2`, `i.expires_at>$5`, `i.lease_until>$5`, `d.owner_id=$2` in
    // handOverStores.
    await scenario(
      "the step that hands the rows over asks whose import it is and whether it still runs",
      async () => {
        // No tick: after the stop below its rows stay until the worker ends.
        const one = server({
          times: { tickMs: 3_600_000, renewMs: 3_600_000 },
        });
        const tablesOf = async (who) => {
          const table = (title) => ({
            key: title.toLowerCase(),
            yaml: `table: 1\ntitle: ${title}\none: row\ncolumns:\n  - { key: name, label: Name, type: text }\nviews:\n  - { id: all, name: All, kind: grid }\n`,
          });
          const body = JSON.stringify({
            folderId: brand.id,
            yaml: "workbook: 1\ntitle: Empty\n",
            rows: "empty",
            tables: [table("One"), table("Two")],
          });
          const answer = await call(w.port, "/api/v1/workbooks", {
            method: "POST",
            headers: w.headers(who, {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(body)),
              "Idempotency-Key": randomUUID(),
            }),
            body,
          });
          assert.equal(answer.status, 201, answer.body);
          const ids = answer.json.tables.map((given) => given.id);
          // Tables without a store of their own, as the last step makes them.
          await db.query(
            "DELETE FROM table_stores WHERE document_id=ANY($1::uuid[])",
            [ids],
          );
          return ids;
        };
        const mine = await tablesOf(author);
        const theirs = await tablesOf(owner);
        const made = await begun(one);
        await write(made);
        const stores = await storesOf(made.importId);
        const undone = new StoreError("conflict");
        /** Hands over and takes it back, so that only the answer stays. */
        const hand = (who, documentIds, now = Date.now()) =>
          store.transaction(async (tx) => {
            await handOverStores(tx, {
              importId: made.importId,
              actorId: who.actor.id,
              now: new Date(now).toISOString(),
              stores: stores.map((storeId, n) => ({
                storeId,
                documentId: documentIds[n],
              })),
            });
            throw undone;
          });
        const refused = (error) => rowsCause(error)?.code === "table-gone";
        await assert.rejects(hand(author, mine), code("conflict"));
        // Another person, with tables of their own; and the right person with another's tables.
        await assert.rejects(hand(owner, theirs), refused);
        await assert.rejects(hand(author, theirs), refused);
        // Its lease is over.
        await assert.rejects(hand(author, mine, Date.now() + 120_000), refused);
        // Not every store of it.
        await assert.rejects(
          store.transaction((tx) =>
            handOverStores(tx, {
              importId: made.importId,
              actorId: author.actor.id,
              now: new Date().toISOString(),
              stores: [{ storeId: stores[0], documentId: mine[0] }],
            }),
          ),
          refused,
        );
        // Stopped, its rows still there: its own person gets nothing either.
        await store.transaction((tx) =>
          tx.tableImports.retire({
            id: made.importId,
            createdBy: author.actor.id,
          }),
        );
        assert.deepEqual(await waiting(made.importId), BOTH);
        await assert.rejects(hand(author, mine), refused);
        assert.deepEqual(await waiting(made.importId), BOTH);
        made.worker.end({ stopped: true });
        await one.idle();
        await until(
          async () => (await count("table_imports", made.importId)) === 0,
        );
        assert.deepEqual(await waiting(made.importId), NOTHING);
      },
    );

    // Reverts: the foreign key `import_id`; the age `removeGone` goes by.
    await scenario(
      "rows an older release could not delete go with the first clean-up after the upgrade",
      async () => {
        const lost = server({
          times: { tickMs: 3_600_000, renewMs: 3_600_000 },
        });
        const made = await begun(lost);
        await write(made);
        await lost.close();
        await age(made.importId, 31);
        // What an older release's clean-up does: the parts, then the import itself.
        await db.query("DELETE FROM table_import_parts WHERE import_id=$1", [
          made.importId,
        ]);
        await assert.rejects(
          db.query("DELETE FROM table_imports WHERE id=$1", [made.importId]),
          code("23503"),
        );
        assert.deepEqual(await waiting(made.importId), BOTH);
        // No process knows of it any more: the times in the database are enough.
        assert.deepEqual(await removeExpiredImports({ store, rows: 5 }), {
          removed: 1,
          failed: 0,
          left: false,
        });
        assert.deepEqual(await waiting(made.importId), NOTHING);
        await none(made.importId);
      },
    );

    // Reverts: the grants of the two tables, the triggers of migration 182.
    await scenario(
      "what the runtime and the backup role may not do",
      async () => {
        const one = server();
        const made = await sent(one);
        const runtime = await as(role);
        for (const statement of [
          "TRUNCATE table_imports CASCADE",
          "UPDATE table_imports SET created_at=now()",
          "UPDATE table_imports SET created_by=gen_random_uuid()",
          "UPDATE table_import_parts SET number=9",
          "UPDATE table_import_links SET expires_at=now()",
          "TRUNCATE table_import_links",
        ])
          await assert.rejects(
            runtime.query(statement),
            code("42501"),
            statement,
          );
        for (const change of [
          "received_bytes=0",
          "file_name='other.xlsx'",
          "file_name=NULL",
          "commit_key=gen_random_uuid()",
          "rows_written=1",
          "result='{}'",
        ])
          await assert.rejects(
            runtime.query(`UPDATE table_imports SET ${change} WHERE id=$1`, [
              made.importId,
            ]),
            code("23514"),
            change,
          );
        // A stopped import stays stopped, and its key is never given to it again.
        for (const change of [
          "expires_at=now()+interval '1 hour'",
          "idempotency_key=gen_random_uuid()",
        ]) {
          await runtime.query("BEGIN");
          await runtime.query(
            "UPDATE table_imports SET expires_at=created_at, idempotency_key=NULL WHERE id=$1",
            [made.importId],
          );
          await assert.rejects(
            runtime.query(`UPDATE table_imports SET ${change} WHERE id=$1`, [
              made.importId,
            ]),
            code("23514"),
            change,
          );
          await runtime.query("ROLLBACK");
        }
        const reader = await as(backup);
        for (const table of [
          "table_imports",
          "table_import_parts",
          "table_import_links",
        ])
          await assert.rejects(
            reader.query(`SELECT 1 FROM ${table}`),
            code("42501"),
            table,
          );
        await one.stop(at(made));
        await one.idle();
      },
    );
  } finally {
    await store?.close();
    for (const name of [role, backup]) {
      await db.query(`DROP OWNED BY ${name}`);
      await db.query(`DROP ROLE ${name}`);
    }
  }
});
