#!/usr/bin/env node
/**
 * DG-592: measures how the rows of an imported file are written and how long the last step takes,
 * the one that makes the workbook and hands it these rows.
 *
 * `--ephemeral` (required): starts its own throwaway hosted Atlas with a database of its own, as
 * scripts/table-api-bench.mjs does, and stops it afterwards, also on failure or interrupt. It
 * never names a running server and never touches another container. `--db-cpus` and
 * `--db-memory` (default 2 and 4g, the reference machine) limit that database only.
 *
 * One run is one turn of at most `--minutes` (9) after the server is up: one file with `--rows`
 * rows written in pages of `--page` rows. So a whole measurement is several turns, each with its
 * own `--json` file, and any of them can be repeated alone. `--report <file> ...` reads those
 * files and holds them against the targets; it starts nothing. A turn whose time is over stops
 * its import and says so (`complete: false`); its pages still count.
 *
 * The import services run in this process, with the real worker thread, against the throwaway
 * database: HTTP would show neither a page nor the last step. Measured:
 * - `pages`: from the worker's question to its answer, so the wait for a policy change, the
 *   decision, the statement and the commit. A page holds the shared policy lock for its
 *   transaction (`pageTransactions`);
 * - `statement`: the page's statement alone with its change entries and without them, on the same
 *   rows with new ids, taken back each time (`--samples`, 20, spread over the pages);
 * - `lastStep`: the step that makes the workbook, from its first try to the end of the one that
 *   succeeded, and how often it was tried again (`retries`);
 * - `sharing`: a change of rights every 2 seconds while the rows are written, and before that;
 * - `cleanUp`: a second import of at most 100,000 rows, stopped when they are written: each
 *   transaction that ended after the stop;
 * - `memory`: the highest resident memory of this process, the file and its thread included.
 *
 * `--connected` takes an Excel file with a second sheet of 1,000 names that every row points
 * to, in place of a CSV file; at most 200,000 rows. Publishing to Public is not measured.
 *
 * Exits 0 when a turn is complete (or, with `--report`, every target is met), 1 when not, 2 on a
 * usage or setup problem.
 *
 * Usage: node scripts/table-import-bench.mjs --ephemeral --rows 10000|100000|1000000
 *   [--page 1000] [--connected] [--minutes 9] [--samples 20] [--db-cpus 2] [--db-memory 4g]
 *   [--json <file>]
 *   node scripts/table-import-bench.mjs --report <file> [<file> ...]
 */
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createCatalogCompatibility } from "../server/managed/catalog-compatibility.mjs";
import { createContentCompatibility } from "../server/managed/content-compatibility.mjs";
import { createContentServices } from "../server/managed/content-services.mjs";
import { createGroupAdministratorEvidence } from "../server/managed/facts.mjs";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import { IMPORT_PART_BYTES } from "../server/managed/table-import-limits.mjs";
import { createTableImportServices } from "../server/managed/table-import-services.mjs";
import { startPlanWorker } from "../server/managed/table-import-worker.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  addWaitingRows,
} from "../server/managed/table-rows.mjs";
import {
  SetupError,
  commit,
  databaseClient,
  limitDatabase,
  machine,
  percentile,
  session,
  startEphemeral,
} from "./table-api-bench.mjs";
import { makeBook } from "./tests/helpers/table-import-book.mjs";

const USAGE =
  "Usage: node scripts/table-import-bench.mjs --ephemeral --rows <n> [--page <n>] [--connected] [--minutes <n>] [--samples <n>] [--db-cpus <n>] [--db-memory <size>] [--json <file>]\n       node scripts/table-import-bench.mjs --report <file> [<file> ...]";
/** The accepted targets: a page at the 95th percentile, and how little the last step grows. */
const PAGE_MS = 250;
const LAST_STEP_TIMES = 1.5;
const NAMES = 1000;
const CLEAN_ROWS = 100_000;
const SHARING_MS = 2000;
/** The line of the page's statement that writes its change entries (table-rows.mjs). */
const CHANGES = "c AS (INSERT INTO table_row_changes";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const md5 = (text) => createHash("md5").update(text).digest("hex");

function options(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ephemeral: { type: "boolean", default: false },
      report: { type: "boolean", default: false },
      connected: { type: "boolean", default: false },
      rows: { type: "string" },
      page: { type: "string", default: "1000" },
      minutes: { type: "string", default: "9" },
      samples: { type: "string", default: "20" },
      "db-cpus": { type: "string", default: "2" },
      "db-memory": { type: "string", default: "4g" },
      json: { type: "string" },
    },
  });
  if (values.report) {
    if (!positionals.length) throw new Error("--report needs files");
    return { report: positionals };
  }
  if (!values.ephemeral) throw new Error("--ephemeral is required");
  if (positionals.length) throw new Error(`unknown: ${positionals[0]}`);
  const number = (name, least, most) => {
    const n = Number(values[name]);
    if (!Number.isFinite(n) || n < least || n > most)
      throw new Error(`--${name} takes ${least} to ${most}`);
    return n;
  };
  if (!/^(0|\d+[mg])$/.test(values["db-memory"]))
    throw new Error("--db-memory takes 0 or a size such as 4g");
  return {
    connected: values.connected,
    rows: number("rows", 1000, values.connected ? 200_000 : 1_000_000),
    page: number("page", 1, 10_000),
    minutes: number("minutes", 1, 10),
    samples: number("samples", 0, 200),
    dbCpus: number("db-cpus", 0, 64),
    dbMemory: values["db-memory"],
    json: values.json,
  };
}

/** The cells of row `g`: names, a code, numbers, dates and a longer text. */
const cellsOf = (g) => [
  `Supplier ${g % NAMES}`,
  `R-${g}`,
  ["Open", "Doing", "Done", "Blocked"][g % 4],
  ((g * 7919) % 1_000_000) / 100,
  (g % 97) + 1,
  new Date(Date.UTC(2026, 0, 1) + (g % 365) * 86_400_000)
    .toISOString()
    .slice(0, 10),
  md5(`m${g}`),
];
const HEAD = ["Supplier", "Code", "Status", "Amount", "Rate", "Date", "Note"];

export function csvOf(rows) {
  const lines = [HEAD.join(",")];
  for (let g = 1; g <= rows; g += 1) lines.push(cellsOf(g).join(","));
  return Buffer.from(`${lines.join("\n")}\n`);
}
export function connectedBook(rows) {
  const sheet = (name, head, count, each) => {
    const cells = {};
    const put = (row, values) =>
      values.forEach((value, at) => {
        cells[`${"ABCDEFG"[at]}${row}`] = value;
      });
    put(1, head);
    for (let g = 1; g <= count; g += 1) put(g + 1, each(g));
    return { name, cells };
  };
  return Buffer.from(
    makeBook([
      sheet("Suppliers", ["Supplier", "City"], NAMES, (g) => [
        `Supplier ${g % NAMES}`,
        `City ${g % 40}`,
      ]),
      // The column that names the rows comes first, so the supplier can be a connection.
      sheet("Orders", ["Code", "Supplier", ...HEAD.slice(2)], rows, (g) => {
        const [supplier, code, ...rest] = cellsOf(g);
        return [code, supplier, ...rest];
      }),
    ]),
  );
}

/** `{ n, p50, p95, max }` in ms. */
const summed = (values) => ({
  n: values.length,
  p50: percentile(values, 0.5),
  p95: percentile(values, 0.95),
  max: percentile(values, 1),
});

/**
 * The step that makes the workbook: the transactions begun after the thread's end (`ended`), up
 * to the first that succeeded. The ones before it are its failed tries.
 */
export function lastStepOf(transactions, ended) {
  const tries = transactions.filter(({ at }) => at >= ended);
  const good = tries.findIndex(({ ok }) => ok);
  if (good < 0) throw new SetupError("the last step was not seen");
  const end = tries[good].at + tries[good].ms;
  return {
    ms: Math.round((end - tries[0].at) * 100) / 100,
    retries: good,
    end,
  };
}

/** The targets against the summaries of several turns. */
export function report(turns) {
  const done = turns.filter((turn) => turn.complete);
  const targets = turns.map(({ options: o, pages }) => ({
    label: `${o.rows} rows${o.connected ? ", connected" : ""}, pages of ${o.page}: a page at the 95th percentile under ${PAGE_MS} ms`,
    ms: pages?.p95 ?? null,
    pass: pages?.p95 != null && pages.p95 < PAGE_MS,
  }));
  const last = (rows) => {
    const all = done
      .filter((turn) => turn.options.rows === rows && !turn.options.connected)
      .map((turn) => turn.lastStep.ms);
    return percentile(all, 0.5);
  };
  const [small, large] = [last(10_000), last(1_000_000)];
  targets.push({
    label: `the last step at 1,000,000 rows at most ${LAST_STEP_TIMES} times that at 10,000`,
    ms: large,
    against: small,
    pass: small !== null && large !== null && large <= small * LAST_STEP_TIMES,
  });
  return targets;
}

/** A person with a session and a folder of their own, in the throwaway database. */
async function personIn(store, tenantId) {
  const objectId = randomUUID();
  const subject = await store.transaction((tx) =>
    tx.subjects.upsert({ tenantId, objectId, displayName: "Import bench" }),
  );
  const ends = new Date(Date.now() + 3_600_000);
  const secret = () =>
    createHash("sha256").update(randomBytes(32)).digest("hex");
  const signedIn = await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: subject.id,
      tokenHash: secret(),
      csrfHash: secret(),
      absoluteExpiresAt: ends,
      idleExpiresAt: ends,
    }),
  );
  /** As a browser's next request brings it: a check that holds for ten minutes more. */
  const actor = () => {
    const now = Date.now();
    return {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600_000,
      writableUntil: now + 600_000,
      identityVersion: "1",
      sessionId: signedIn.id,
      sessionVersion: String(signedIn.version),
    };
  };
  const folder = await store.transaction(
    async (tx) => {
      const made = await tx.folders.create({
        audit: {
          actorId: subject.id,
          action: "table-import-bench.folder",
          requestId: randomUUID(),
        },
        name: "Import bench",
        ownerIds: [subject.id],
        accessMode: "restricted",
      });
      await tx.grants.add({
        folderId: made.id,
        tenantId,
        principalType: "user",
        objectId,
        role: "folder-owner",
      });
      return made;
    },
    { policyMutation: true },
  );
  return { subject, actor, folder };
}

async function turn(o, server, summary, overAt) {
  const { container, port } = server.ready.database;
  summary.loadAverage = { start: os.loadavg()[0] };
  summary.database = limitDatabase(container, o.dbCpus, o.dbMemory);
  // The first sign-in makes the installation's person, and so its tenant is known.
  const { origin, apiOrigin } = server.ready;
  const visitor = session({ origin, apiOrigin, person: "bea" });
  await visitor.signIn();
  const me = await visitor.call("GET", "/api/session");
  const tenantId = me.json?.subject?.tenantId;
  if (!tenantId) throw new SetupError(`the session answered ${me.status}`);

  const db = await databaseClient(container, port);
  const url = new URL("postgresql://127.0.0.1");
  url.port = String(port);
  url.username = encodeURIComponent(db.user);
  url.password = encodeURIComponent(db.password);
  url.pathname = `/${db.database}`;
  const store = createPostgresStore({
    connectionString: url.href,
    ssl: false,
    logger: () => {},
  });
  /** How long each transaction of the services took. */
  let transactions = [];
  const timed = {
    ...store,
    async transaction(...given) {
      const at = performance.now();
      let ok = false;
      try {
        const answer = await store.transaction(...given);
        ok = true;
        return answer;
      } finally {
        transactions.push({ at, ms: performance.now() - at, ok });
      }
    },
  };
  let services = null;
  let sharingOn = false;
  let sharing = Promise.resolve();
  let memory = process.memoryUsage().rss;
  const watch = setInterval(() => {
    memory = Math.max(memory, process.memoryUsage().rss);
  }, 250);
  try {
    const { subject, actor, folder } = await personIn(store, tenantId);
    const settings = {
      store: timed,
      tenantId,
      clock: Date.now,
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: randomUUID(),
      }),
      contentCompatibility: createContentCompatibility(),
      catalogCompatibility: createCatalogCompatibility(),
    };
    const content = createContentServices(settings);

    /** What a page's statement takes, with its change entries and without; nothing stays. */
    const samples = { withChanges: [], withoutChanges: [] };
    async function sample(importId, page, limits) {
      const rows = () =>
        JSON.stringify(
          JSON.parse(page.rows).map((row) => ({ ...row, id: randomUUID() })),
        );
      for (const [name, changes] of [
        ["withChanges", true],
        ["withoutChanges", false],
      ]) {
        await db.query("BEGIN");
        try {
          const given = {
            storeId: page.storeId,
            importId,
            actorId: subject.id,
            count: page.count,
            rows: rows(),
            links: "[]",
            limits,
          };
          let ms = 0;
          await addWaitingRows(
            {
              async query(sql, values) {
                const lines = String(sql?.text ?? sql).split("\n");
                const kept = changes
                  ? lines
                  : lines.filter((line) => !line.startsWith(CHANGES));
                if (!changes && kept.length !== lines.length - 1)
                  throw new SetupError("the page's statement has changed");
                const at = performance.now();
                // `via`, the last value, is asked for by the change entries alone.
                const answer = await db.query(
                  kept.join("\n"),
                  changes ? values : values.slice(0, -1),
                );
                ms = performance.now() - at;
                return answer;
              },
            },
            given,
          );
          samples[name].push(ms);
        } finally {
          await db.query("ROLLBACK");
        }
      }
    }

    const tableLimits = {
      ...TABLE_LIMIT_DEFAULTS,
      rowsPerWorkspace: 20_000_000,
    };
    const pages = [];
    let importId = null;
    let sampled = true;
    let ended = 0;
    services = createTableImportServices({
      ...settings,
      tableLimits,
      prepareImportedWorkbook: content.prepareImportedWorkbook,
      startWorker(given) {
        const every = Math.max(
          1,
          Math.ceil(o.rows / o.page / Math.max(1, o.samples)),
        );
        const worker = startPlanWorker({
          ...given,
          pageSize: { rows: o.page, bytes: 4 * 1024 * 1024 },
          ...(given.onAsk
            ? {
                async onAsk(ask) {
                  const at = performance.now();
                  const answer = await given.onAsk(ask);
                  if (!ask.page) return answer;
                  pages.push({ at, ms: performance.now() - at });
                  // The sample comes on top of the rows already there, so beside the last page of
                  // a full table only it needs more room; the import keeps the real limit.
                  if (sampled && o.samples && pages.length % every === 0)
                    await sample(importId, ask.page, {
                      ...tableLimits,
                      rowsPerTable: tableLimits.rowsPerTable + o.page,
                    });
                  return answer;
                },
              }
            : {}),
        });
        worker.done.then(() => {
          ended = performance.now();
        });
        return worker;
      },
    });

    const key = () => ({ actor: actor(), folderId: folder.id, importId });
    /** Reads until `states` has the import's; null when the turn's time is over. */
    async function until(states) {
      for (;;) {
        const seen = await services.read(key());
        if (seen.state === "failed")
          throw new SetupError(
            `the import failed: ${seen.error.code} ${seen.error.message}`,
          );
        if (states.includes(seen.state)) return seen;
        if (Date.now() > overAt) return null;
        await sleep(500);
      }
    }
    /** Sends a file of `rows` rows and begins its workbook; false when there was no time. */
    async function begin(rows) {
      const bytes = o.connected ? connectedBook(rows) : csvOf(rows);
      const started = await services.start({
        actor: actor(),
        folderId: folder.id,
        fileName: o.connected ? "bench.xlsx" : "bench.csv",
        bytes: bytes.length,
        idempotencyKey: randomUUID(),
      });
      ({ importId } = started);
      for (let number = 1; number <= started.parts; number += 1)
        await services.part({
          ...key(),
          number,
          bytes: bytes.subarray(
            (number - 1) * IMPORT_PART_BYTES,
            number * IMPORT_PART_BYTES,
          ),
        });
      await services.finish(key());
      const ready = await until(["ready"]);
      if (!ready) return false;
      const suggestions = ready.plan.suggestions.items.map(
        ({ from, column, to }) => ({ from, column, to }),
      );
      if (o.connected && !suggestions.length)
        throw new SetupError("the file's tables are not connected");
      pages.length = 0;
      transactions = [];
      await services.commit({
        ...key(),
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
        choices: { name: `Bench ${rows}`, suggestions },
      });
      return bytes.length;
    }

    // Changes of rights: some alone, then one every two seconds beside the pages.
    const waits = { alone: [], beside: [] };
    async function share(into) {
      const at = performance.now();
      await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: folder.id,
            tenantId,
            principalType: "user",
            objectId: randomUUID(),
            role: "reader",
          }),
        { policyMutation: true },
      );
      into.push(performance.now() - at);
    }
    for (let at = 0; at < 10; at += 1) await share(waits.alone);

    console.error(`Importing ${o.rows} rows in pages of ${o.page}...`);
    const from = performance.now();
    summary.fileBytes = await begin(o.rows);
    const began = performance.now();
    sharingOn = Boolean(summary.fileBytes);
    sharing = (async () => {
      while (sharingOn) {
        await sleep(SHARING_MS);
        if (sharingOn) await share(waits.beside);
      }
    })();
    const done = summary.fileBytes ? await until(["done"]) : null;
    summary.complete = Boolean(done);
    sharingOn = false;
    await sharing;
    summary.pages = summed(pages.map(({ ms }) => ms));
    summary.pageTransactions = summed(
      transactions
        .filter((one) =>
          pages.some(({ at, ms }) => one.at >= at && one.at <= at + ms),
        )
        .map(({ ms }) => ms),
    );
    summary.statement = {
      withChanges: summed(samples.withChanges),
      withoutChanges: summed(samples.withoutChanges),
    };
    summary.sharing = {
      alone: summed(waits.alone),
      beside: summed(waits.beside),
    };
    if (done) {
      const last = lastStepOf(transactions, ended);
      summary.lastStep = { ms: last.ms, retries: last.retries };
      summary.total = {
        uploadAndPlanMs: Math.round(began - from),
        commitMs: Math.round(last.end - began),
      };
      summary.result = done.result;
      if (done.result.rows !== o.rows + (o.connected ? NAMES : 0))
        throw new SetupError(`${done.result.rows} rows were written`);
    }
    summary.memory = { highestRss: memory };

    // The clean-up of rows that wait: stopped at once after the last page.
    await services.stop(key());
    await services.idle();
    if (done) {
      sampled = false;
      const rows = Math.min(o.rows, CLEAN_ROWS);
      console.error(
        `Stopping an import of ${rows} rows to time its clean-up...`,
      );
      if (await begin(rows)) {
        while (
          pages.length < Math.floor(rows / o.page) - 1 &&
          Date.now() < overAt
        )
          await sleep(20);
        await services.stop(key());
        transactions = [];
        const at = performance.now();
        await services.idle();
        const { rows: left } = await db.query(
          "SELECT count(*)::int AS n FROM table_stores WHERE kind='import'",
        );
        summary.cleanUp = {
          pagesWritten: pages.length,
          transactions: summed(transactions.map(({ ms }) => ms)),
          totalMs: Math.round(performance.now() - at),
          storesLeft: left[0].n,
          note: "every transaction that ended after the stop: those of the clean-up from its first one, and the few with which the stopped import's own work ended",
        };
      }
    }
    summary.loadAverage.end = os.loadavg()[0];
  } finally {
    clearInterval(watch);
    sharingOn = false;
    await sharing.catch(() => {});
    await services?.close();
    await db.end().catch(() => {});
    await store.close();
  }
}

async function main() {
  let o;
  try {
    o = options(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (o.report) {
    const targets = report(
      o.report.map((file) => JSON.parse(readFileSync(file, "utf8"))),
    );
    for (const { label, ms, against, pass } of targets)
      console.log(
        `${pass ? "pass" : "FAIL"}  ${label}: ${ms} ms${against === undefined ? "" : ` against ${against} ms`}`,
      );
    return targets.every(({ pass }) => pass) ? 0 : 1;
  }
  const summary = {
    kind: "table-import-bench",
    startedAt: new Date().toISOString(),
    commit: commit(),
    machine: machine(),
    options: o,
    complete: false,
  };
  console.error("Starting a throwaway hosted Atlas (its own database)...");
  let server;
  try {
    server = await startEphemeral();
  } catch (error) {
    console.error(`Could not start: ${error.message}`);
    return 2;
  }
  // A Ctrl+C reaches this process only (the server runs in its own group): stop it too.
  const interrupt = () => {
    console.error("Interrupted: stopping the throwaway hosted Atlas...");
    server.stop().finally(() => process.exit(130));
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  let code;
  try {
    await turn(o, server, summary, Date.now() + o.minutes * 60_000);
    code = summary.complete ? 0 : 1;
  } catch (error) {
    summary.setupError = error.message;
    console.error(`Setup problem: ${error.message}`);
    code = 2;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    summary.serverStopped = await server.stop();
  }
  summary.finishedAt = new Date().toISOString();
  const json = JSON.stringify(summary, null, 2);
  console.log(json);
  if (o.json) writeFileSync(o.json, `${json}\n`);
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = await main();
