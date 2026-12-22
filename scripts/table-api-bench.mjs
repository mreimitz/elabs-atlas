#!/usr/bin/env node
/**
 * DG-584: measures the table targets of the row store through the Atlas HTTP API (the
 * acceptance list of planning/Roadmap/DG-584-table-row-store/item.md). The SQL-level run of
 * docs/findings/2026-12-18-table-store-1m-measurement.md measured the same questions through a
 * node-postgres pool; this one asks them through the rows routes (`/api/v1/tables/{id}/rows`),
 * with a signed-in session, the policy decision, JSON and the sealed cursor in the time.
 *
 * `--ephemeral` (required): starts its own throwaway hosted Atlas
 * (`dev-managed.mjs --ephemeral --port 0 --json`: its own PostgreSQL container, state directory
 * and random loopback ports), as scripts/load-managed.mjs does, and stops it afterwards, also on
 * failure or interrupt. It never names a running server and never touches another container.
 * `--db-cpus` and `--db-memory` (default 2 and 4g, the reference machine of the owner decision
 * of 2026-12-18) are applied with `docker update` to that run's own database container only,
 * found by the name and `atlas.dev=ephemeral` label of its ready line; `--db-cpus 0` leaves it
 * unlimited.
 *
 * Data, as in the SQL-level run: a large table (`--rows-large`, 1,000,000) and a small one
 * (`--rows-small`, 100,000), each with 11 plain cells a row (`rowCells`) and one number cell
 * "about 12" in every 100,000 rows (kept and marked). Rows are added through the API in calls of
 * 500 (`loadedBy: "api"`). `--load-large sql` (or `auto`, the default, when the API rate measured
 * on the small table projects the large table past `--api-load-minutes`) adds the first 500 rows
 * of the large table through the API, so the server makes its store, then the rest by SQL into
 * the throwaway database with that database's own credential (from its container), with the
 * same cells, positions, counters and change log rows the API writes, then `ANALYZE`
 * (`loadedBy: "sql"`). Reads and edits always go through HTTP, straight to the Atlas server
 * (`apiOrigin`), not through the development proxy.
 *
 * Reads: each warmed twice and timed 5 times (wall time in the client, the whole answer read and
 * parsed); the summary has min, median and max. A page of 100 rows, a deep page reached through
 * the keyset cursor (`--deep-fraction`, 0.5: the walk there is not timed), a filter and sort
 * (`status` is Open and `amount` above 5000, by `amount` descending) and a sum of `amount` with
 * its `marked` count. A sample of the deep page is compared with the cells that were loaded.
 * DG-583 adds three cells a row (`rate`, `days`, `due`) and two formula columns (`price`:
 * `{rate} * {days}`; `when`: `IF({due} < TODAY() + 7, "Soon", "")`), and times a page sorted by
 * `price` descending, a page filtered by `when` is "Soon", and the count of that filter.
 *
 * Edits: `--edit-rate` (1000) single-cell edits a second for `--edit-seconds` (60) on distinct
 * rows of the large table, paced from a schedule over `--edit-sessions` (16) signed-in sessions
 * of one person, while `--sharing-per-minute` (20) sharing changes alternately grant and revoke
 * a Reader on that table through its asset access. A retryable refusal (503, the contract's
 * "policy changed between the decision and the write") is retried up to 3 times, as the SQL run's
 * writers retried; the summary counts first answers and final answers by status. Nothing in the
 * server is changed: a limiter's 429 is a failure with its code.
 *
 * Prints a JSON summary (also to `--json <file>`): the commit, the machine, the database's
 * limits, every timing, each target with pass or fail and the error counts by status. Exits 0
 * when every target passes, 1 when one misses, 2 on a usage or setup problem.
 *
 * `--profile` (DG-602) starts the throwaway database with the statement statistics module and
 * adds `profile` to the summary: the database container's CPU per answered edit during the
 * edits, and every statement with its calls, execution and planning time per edit.
 *
 * Usage: node scripts/table-api-bench.mjs --ephemeral [--rows-large 1000000]
 *   [--rows-small 100000] [--edit-seconds 60] [--edit-rate 1000] [--sharing-per-minute 20]
 *   [--edit-sessions 16] [--db-cpus 2] [--db-memory 4g] [--load-large auto|api|sql]
 *   [--api-load-minutes 20] [--deep-fraction 0.5] [--profile] [--json <file>]
 *   [--explain <table-rows module> ...]
 *
 * `--explain <path>` (DG-583, repeatable): after the reads, before the edits, asks the large
 * table's formula sort (`sort=-price`, the first page) through `readPage` of each named copy of
 * server/managed/table-rows.mjs, sends that statement as EXPLAIN (ANALYZE, VERBOSE, BUFFERS) in a
 * read-only transaction with the whole-table settings, and keeps each plan in the summary's
 * `explain`. Naming the current module and a copy of an older one compares their plans on the
 * same throwaway data. Nothing is written; the transaction is rolled back.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { devLifecycle } from "./load-managed-checks.mjs";

const USAGE =
  "usage: node scripts/table-api-bench.mjs --ephemeral [--rows-large 1000000] [--rows-small 100000] [--edit-seconds 60] [--edit-rate 1000] [--sharing-per-minute 20] [--edit-sessions 16] [--db-cpus 2] [--db-memory 4g] [--load-large auto|api|sql] [--api-load-minutes 20] [--deep-fraction 0.5] [--profile] [--json <file>] [--explain <table-rows module> ...]";

/** The targets of DG-584's acceptance list (ms; median of 5). */
export const TARGETS = Object.freeze([
  { id: "small.page", label: "small table: a page of 100 rows", limitMs: 20 },
  { id: "small.sum", label: "small table: a sum", limitMs: 300 },
  { id: "large.page", label: "large table: a page of 100 rows", limitMs: 50 },
  {
    id: "large.filterSort",
    label: "large table: a filter and sort",
    limitMs: 1000,
  },
  { id: "large.sum", label: "large table: a sum", limitMs: 1000 },
  // DG-583: by a formula column, worked out in the database (to-sql.mjs).
  {
    id: "large.formulaSort",
    label: "large table: a page sorted by {rate} * {days}",
    limitMs: 1500,
  },
  {
    id: "large.formulaFilter",
    label:
      'large table: a page filtered by IF({due} < TODAY() + 7, "Soon", "") = "Soon"',
    limitMs: 1500,
  },
  {
    id: "large.formulaCount",
    label: "large table: the count of that filter",
    limitMs: 1500,
  },
]);
const BATCH = 500;
const WARM = 2;
const TIMED = 5;
const RETRIES = 3;
const STATUS = Object.freeze(["Open", "Doing", "Done", "Blocked"]);
const DAY = 86_400_000;
const FIRST_DATE = Date.UTC(2026, 0, 1);
const FILTER = Object.freeze([
  { key: "status", op: "is", value: "Open" },
  { key: "amount", op: "gt", value: 5000 },
]);
/** DG-583: the formula columns of `tableYaml`, left out where loaded cells are compared. */
const FORMULA_KEYS = Object.freeze(["price", "when"]);
const FORMULA_FILTER = Object.freeze([
  { key: "when", op: "is", value: "Soon" },
]);

export class SetupError extends Error {}

/** Requests sent again after the server's per-connection request limit (see `call`). */
const CONNECTION_LIMIT = { resent: 0 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const md5 = (text) => createHash("md5").update(text).digest("hex");
const uuidOf = (hex) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;

/**
 * The cells of row `g` (1-based), as sent through the API. `sqlCells` builds the same values in
 * SQL. One `amount` in every 100,000 rows is "about 12", kept and marked.
 */
export function rowCells(g) {
  return {
    name: md5(`n${g}`).slice(0, 12),
    code: `R-${g}`,
    status: STATUS[g % 4],
    amount: g % 100_000 === 7 ? "about 12" : ((g * 7919) % 1_000_000) / 100,
    date: new Date(FIRST_DATE + (g % 365) * DAY).toISOString().slice(0, 10),
    person: uuidOf(md5(`p${g % 40}`)),
    ok: g % 2 === 0,
    note: md5(`m${g}`).slice(0, 20),
    // DG-583: what the formula targets read.
    rate: (g % 97) + 1,
    days: (g % 30) + 1,
    due: new Date(FIRST_DATE + (g % 730) * DAY).toISOString().slice(0, 10),
  };
}

/** `rowCells(g)` as stored (a marked value is `{v, bad: true}`). */
export function storedCells(g) {
  const cells = rowCells(g);
  return typeof cells.amount === "string"
    ? { ...cells, amount: { v: cells.amount, bad: true } }
    : cells;
}

/** JSON of `value` with every object's keys sorted, to compare cells as values. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

/** How many of rows 1..n hold the marked value. */
export const markedIn = (n) => (n >= 7 ? Math.floor((n - 7) / 100_000) + 1 : 0);

/** The SQL expression of `storedCells(g)` for an integer `g`. */
const sqlCells = (g) => `jsonb_build_object(
  'name', left(md5('n' || ${g}), 12),
  'code', 'R-' || ${g},
  'status', (ARRAY['Open','Doing','Done','Blocked'])[1 + ${g} % 4],
  'amount', CASE WHEN ${g} % 100000 = 7 THEN '{"v":"about 12","bad":true}'::jsonb
                 ELSE to_jsonb(((${g}::bigint * 7919) % 1000000)::float8 / 100) END,
  'date', to_char(date '2026-01-01' + (${g} % 365), 'YYYY-MM-DD'),
  'person', md5('p' || (${g} % 40))::uuid::text,
  'ok', ${g} % 2 = 0,
  'note', left(md5('m' || ${g}), 20),
  'rate', ${g} % 97 + 1,
  'days', ${g} % 30 + 1,
  'due', to_char(date '2026-01-01' + (${g} % 730), 'YYYY-MM-DD'))`;

/** `{n, min, median, max}` of `values` (ms, rounded to 0.01); null when empty. */
export function stats(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median =
    sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const round = (x) => Math.round(x * 100) / 100;
  return {
    n: sorted.length,
    min: round(sorted[0]),
    median: round(median),
    max: round(sorted.at(-1)),
  };
}

/** The value at fraction `p` (0..1) of `values`, nearest rank; null when empty. */
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(p * sorted.length) - 1),
  );
  return Math.round(sorted[at] * 100) / 100;
}

/**
 * Each target of TARGETS against `timings` (`{[id]: {median, errors?}}`), plus the edit
 * target from `edits` and `sharing`. A read target passes when its median is under the limit
 * and none of its timed reads failed; the edit target when every scheduled edit and sharing
 * change succeeded and the edits kept the rate (the last one done within a second of the end).
 */
export function evaluate({ timings, edits, sharing }) {
  const reads = TARGETS.map((t) => {
    const m = timings[t.id];
    const median = m?.median ?? null;
    const pass = median !== null && !(m.errors > 0) && median < t.limitMs;
    return { id: t.id, label: t.label, limitMs: t.limitMs, median, pass };
  });
  const results = [...reads];
  if (edits) {
    const kept =
      edits.lastDoneMs !== null &&
      edits.lastDoneMs <= edits.seconds * 1000 + 1000;
    results.push({
      id: "edits",
      label: `${edits.rate} single-cell edits a second for ${edits.seconds} s while ${sharing.perMinute} sharing changes a minute`,
      scheduled: edits.scheduled,
      succeeded: edits.succeeded,
      sharingScheduled: sharing.scheduled,
      sharingSucceeded: sharing.succeeded,
      keptRate: kept,
      pass:
        edits.succeeded === edits.scheduled &&
        sharing.succeeded === sharing.scheduled &&
        kept,
    });
  }
  return results;
}

function options(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      ephemeral: { type: "boolean", default: false },
      "rows-large": { type: "string", default: "1000000" },
      "rows-small": { type: "string", default: "100000" },
      "edit-seconds": { type: "string", default: "60" },
      "edit-rate": { type: "string", default: "1000" },
      "sharing-per-minute": { type: "string", default: "20" },
      "edit-sessions": { type: "string", default: "16" },
      "db-cpus": { type: "string", default: "2" },
      "db-memory": { type: "string", default: "4g" },
      "load-large": { type: "string", default: "auto" },
      "api-load-minutes": { type: "string", default: "20" },
      "deep-fraction": { type: "string", default: "0.5" },
      profile: { type: "boolean", default: false },
      json: { type: "string" },
      explain: { type: "string", multiple: true },
    },
    strict: true,
  });
  if (!values.ephemeral)
    throw new Error(
      "--ephemeral is required: the bench starts its own throwaway server and never writes into a running one",
    );
  const int = (name, min, max) => {
    const n = Number(values[name]);
    if (!Number.isInteger(n) || n < min || n > max)
      throw new Error(`--${name} must be a whole number from ${min} to ${max}`);
    return n;
  };
  const cpus = Number(values["db-cpus"]);
  if (!Number.isFinite(cpus) || cpus < 0 || cpus > 64)
    throw new Error("--db-cpus must be a number from 0 (no limit) to 64");
  if (!/^\d+[kmg]?$/i.test(values["db-memory"]))
    throw new Error("--db-memory must look like 4g, 4096m or 0");
  const deep = Number(values["deep-fraction"]);
  if (!(deep >= 0 && deep < 1))
    throw new Error("--deep-fraction must be at least 0 and below 1");
  if (!["auto", "api", "sql"].includes(values["load-large"]))
    throw new Error("--load-large must be auto, api or sql");
  return {
    rowsLarge: int("rows-large", 1000, 1_000_000),
    rowsSmall: int("rows-small", 1000, 1_000_000),
    editSeconds: int("edit-seconds", 1, 600),
    editRate: int("edit-rate", 1, 5000),
    sharingPerMinute: int("sharing-per-minute", 0, 600),
    editSessions: int("edit-sessions", 1, 64),
    dbCpus: cpus,
    dbMemory: values["db-memory"].toLowerCase(),
    loadLarge: values["load-large"],
    apiLoadMinutes: int("api-load-minutes", 1, 600),
    deepFraction: deep,
    profile: values.profile,
    json: values.json,
    explain: values.explain ?? [],
  };
}

// --- HTTP ---------------------------------------------------------------------------------

const agent = new http.Agent({ keepAlive: true, maxSockets: 1024 });

/** One request; resolves `{status, headers, text}` (status 0 when no answer came). */
function request(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const payload = body === undefined ? undefined : Buffer.from(body);
    const req = http.request(
      url,
      {
        method,
        agent,
        headers: payload
          ? { ...headers, "content-length": String(payload.length) }
          : headers,
        timeout: 60_000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        res.on("error", (error) =>
          resolve({ status: 0, headers: {}, text: "", error }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", (error) =>
      resolve({ status: 0, headers: {}, text: "", error }),
    );
    if (payload) req.write(payload);
    req.end();
  });
}

/** One signed-in person: sign-in through the public origin, API calls to the server itself. */
export function session({ origin, apiOrigin, person }) {
  const cookies = new Map();
  let csrf = null;
  const cookieHeader = () =>
    [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  const store = (lines = []) => {
    for (const line of lines) {
      const [pair, ...attributes] = line.split(";").map((p) => p.trim());
      const at = pair.indexOf("=");
      if (attributes.some((a) => /^Max-Age=0$/i.test(a)))
        cookies.delete(pair.slice(0, at));
      else cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
  };
  const raw = async (base, path, init = {}) => {
    const headers = { ...init.headers };
    if (cookies.size) headers.cookie = cookieHeader();
    const response = await request(new URL(path, base), { ...init, headers });
    store(response.headers["set-cookie"]);
    return response;
  };

  /** Signs in as the test person whose name starts with `person`; returns the page's people. */
  async function signIn() {
    const login = await raw(origin, "/api/auth/login?returnPath=%2F");
    const target = login.headers.location
      ? new URL(login.headers.location, origin)
      : null;
    if (login.status !== 302 || target?.pathname !== "/api/auth/dev/sign-in")
      throw new SetupError(
        `sign-in did not reach the development sign-in (${login.status})`,
      );
    const page = await raw(origin, target.pathname + target.search);
    const hidden = (name) =>
      page.text.match(new RegExp(`name="${name}" value="([^"]+)"`))?.[1];
    const people = [
      ...page.text.matchAll(
        /name="user" value="([0-9a-f-]{36})">\s*<span class="name">([^<]+)<\/span>/g,
      ),
    ].map(([, objectId, name]) => ({ objectId, name }));
    const chosen = people.find((p) =>
      p.name.toLowerCase().startsWith(`${person} `),
    );
    if (!chosen)
      throw new SetupError(`the development sign-in lists no "${person}"`);
    const posted = await raw(origin, "/api/auth/dev/sign-in", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "same-origin",
      },
      body: new URLSearchParams({
        state: hidden("state"),
        token: hidden("token"),
        user: chosen.objectId,
      }).toString(),
    });
    const callback = new URL(posted.headers.location ?? "/", origin);
    const done = await raw(origin, callback.pathname + callback.search);
    if (done.status !== 303 || !cookies.get("__Host-atlas_session"))
      throw new SetupError(
        `${person}: the sign-in callback answered ${done.status} without a session`,
      );
    const token = await raw(origin, "/api/auth/csrf", { headers: { origin } });
    csrf = JSON.parse(token.text || "{}").token;
    if (typeof csrf !== "string")
      throw new SetupError(`${person}: no CSRF token`);
    return people;
  }

  /** A JSON call to the server; `ms` is the wall time with the answer read and parsed. */
  async function call(method, path, body, extra = {}) {
    const headers = { accept: "application/json", ...extra };
    if (method !== "GET") {
      headers.origin = origin;
      headers["x-csrf-token"] = csrf;
    }
    if (body !== undefined) headers["content-type"] = "application/json";
    const started = performance.now();
    for (let attempt = 0; ; attempt++) {
      const response = await raw(apiOrigin, path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let json = null;
      try {
        json = response.text ? JSON.parse(response.text) : null;
      } catch {
        json = null;
      }
      // The server answers the 101st request of one keep-alive connection with this 503 and
      // closes it (server/managed/app.mjs, `maxRequestsPerConnection`), before any work: a
      // client sends it again on a new connection. Counted; the time includes it.
      if (
        attempt === 0 &&
        response.status === 503 &&
        json?.code === "connection-request-limit"
      ) {
        CONNECTION_LIMIT.resent++;
        continue;
      }
      const ms = performance.now() - started;
      return { status: response.status, headers: response.headers, json, ms };
    }
  }
  return { person, signIn, call };
}

// --- the throwaway server ---------------------------------------------------------------------

const root = fileURLToPath(new URL("../", import.meta.url));

/**
 * Starts `dev-managed.mjs --ephemeral --port 0 --json` in its own process group (as
 * scripts/load-managed.mjs does) and waits for its ready line. Returns `{ ready, stop,
 * serverLog }`; `stop` sends SIGINT to the group and SIGKILL after 60 s.
 */
export async function startEphemeral({ profile = false } = {}) {
  const env = { ...process.env };
  delete env.ATLAS_DEV_IDENTITY;
  if (profile) env.ATLAS_EPHEMERAL_DB_PROFILE = "1";
  else delete env.ATLAS_EPHEMERAL_DB_PROFILE;
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./dev-managed.mjs", import.meta.url)),
      "--ephemeral",
      "--port",
      "0",
      "--json",
    ],
    { cwd: root, detached: true, stdio: ["ignore", "pipe", "pipe"], env },
  );
  const stderr = [];
  child.stderr.on("data", (chunk) => {
    stderr.push(String(chunk));
    if (stderr.length > 40) stderr.shift();
  });
  let gone = false;
  const exited = new Promise((done) => {
    child.once("exit", (code, signal) => done({ code, signal }));
    child.once("error", (error) => done({ error: error.message }));
  }).then((how) => {
    gone = true;
    return how;
  });
  const stop = async () => {
    if (gone) return "already stopped";
    try {
      process.kill(-child.pid, "SIGINT");
    } catch {
      return "already stopped";
    }
    const late = await Promise.race([
      exited.then(() => false),
      sleep(60_000).then(() => true),
    ]);
    if (!late) return "stopped";
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
    await exited;
    return "killed after 60 s";
  };
  const lines = createInterface({ input: child.stdout });
  const serverLog = [];
  serverLog.problems = [];
  serverLog.access = [];
  serverLog.accessFailed = [];
  let ready = null;
  lines.on("line", (line) => {
    if (line.includes('"request-complete"')) {
      try {
        const entry = JSON.parse(line);
        if (
          entry?.event === "request-complete" &&
          /^table-rows/.test(entry.route ?? "")
        )
          serverLog.push({
            route: entry.route,
            status: entry.status,
            durationMs: entry.durationMs,
            dbMs: entry.dbMs,
          });
        // TRACE (sharing PUT): the sharing routes' lines, with when this
        // process read them (the same clock as the edit run's t0).
        else if (
          entry?.event === "request-complete" &&
          /^document-access-(get|set)$/.test(entry.route ?? "")
        )
          serverLog.access.push({
            route: entry.route,
            status: entry.status,
            durationMs: entry.durationMs,
            dbMs: entry.dbMs,
            dbStatements: entry.dbStatements,
            readAt: performance.now(),
          });
      } catch {
        // Not a log line this reads.
      }
      return;
    }
    // TRACE (sharing PUT): a failed sharing request's cause chain.
    if (
      line.includes('"request-failed"') &&
      line.includes('"document-access')
    ) {
      try {
        const entry = JSON.parse(line);
        serverLog.accessFailed.push({
          route: entry.route,
          status: entry.status,
          cause: entry.cause,
          readAt: performance.now(),
        });
      } catch {
        // Not a log line this reads.
      }
    }
    // The server's own warnings and errors, for a setup problem's report.
    if (/"level":"(warn|error)"|"error"/.test(line)) {
      serverLog.problems.push(line.slice(0, 2000));
      if (serverLog.problems.length > 20) serverLog.problems.shift();
    }
    if (line.includes('"dev-managed-ready"')) {
      try {
        ready = JSON.parse(line);
      } catch {
        // devLifecycle below reports the line.
      }
    }
  });
  try {
    await new Promise((done, fail) => {
      const timer = setTimeout(
        () => fail(new Error("the server was not ready within 5 minutes")),
        300_000,
      );
      lines.on("line", (line) => {
        const said = devLifecycle(line);
        if (said?.origin) {
          clearTimeout(timer);
          done();
        } else if (said?.failed) {
          clearTimeout(timer);
          fail(new Error(`the server did not start: ${said.failed}`));
        }
      });
      exited.then((how) => {
        clearTimeout(timer);
        fail(
          new Error(
            `the server exited before it was ready (${JSON.stringify(how)}): ${stderr.join("").trim().slice(-2000)}`,
          ),
        );
      });
    });
    if (!ready?.origin || !ready?.apiOrigin || !ready?.database?.container)
      throw new Error("the ready line named no origin, API origin or database");
    return { ready, stop, serverLog };
  } catch (error) {
    await stop();
    throw error;
  }
}

const docker = (args) =>
  execFileSync("docker", args, { encoding: "utf8", timeout: 60_000 }).trim();

/**
 * The run's own database container: refused unless it carries the throwaway label of
 * dev-managed.mjs and its name, so no other container is ever inspected for a secret or updated.
 */
function ownContainer(name) {
  if (!/^atlas-dev-check-\d+-[0-9a-f]{8}$/.test(name))
    throw new SetupError(`refusing a database container named ${name}`);
  const [info] = JSON.parse(docker(["inspect", name]));
  if (info?.Config?.Labels?.["atlas.dev"] !== "ephemeral")
    throw new SetupError(`${name} is not a throwaway database of this run`);
  return info;
}

export function limitDatabase(name, cpus, memory) {
  ownContainer(name);
  if (cpus > 0 || memory !== "0") {
    const args = ["update"];
    if (cpus > 0) args.push("--cpus", String(cpus));
    if (memory !== "0") {
      // `docker run --memory m` allows swap up to twice m; `docker update` keeps the old swap
      // limit unless told, so it is set the same way.
      const n = Number(memory.replace(/[kmg]$/, ""));
      const unit = memory.match(/[kmg]$/)?.[0] ?? "";
      args.push("--memory", memory, "--memory-swap", `${n * 2}${unit}`);
    }
    docker([...args, name]);
  }
  const info = ownContainer(name);
  const image = JSON.parse(docker(["image", "inspect", info.Image]))[0];
  return {
    container: name,
    cpus: info.HostConfig.NanoCpus ? info.HostConfig.NanoCpus / 1e9 : null,
    memoryBytes: info.HostConfig.Memory || null,
    image: info.Config.Image,
    imageArchitecture: image?.Architecture ?? null,
  };
}

/** A pg client on the run's own database with its own credential (from its container). */
export async function databaseClient(name, port) {
  const env = Object.fromEntries(
    (ownContainer(name).Config.Env ?? []).map((e) => [
      e.slice(0, e.indexOf("=")),
      e.slice(e.indexOf("=") + 1),
    ]),
  );
  const { default: pg } = await import("pg");
  const client = new pg.Client({
    host: "127.0.0.1",
    port,
    user: env.POSTGRES_USER,
    database: env.POSTGRES_DB,
    password: env.POSTGRES_PASSWORD,
    application_name: "atlas-table-bench",
  });
  await client.connect();
  return client;
}

// --- the profile (DG-602) --------------------------------------------------------------------

/** CPU the database container has used so far, in microseconds (its cgroup v2 `cpu.stat`). */
function containerCpuUsec(name) {
  ownContainer(name);
  const stat = docker(["exec", name, "cat", "/sys/fs/cgroup/cpu.stat"]);
  const line = String(stat)
    .split("\n")
    .find((l) => l.startsWith("usage_usec "));
  if (!line) throw new SetupError(`no usage_usec in ${name}'s cpu.stat`);
  return Number(line.split(" ")[1]);
}

/** Clears the statement statistics just before the edits and notes the container's CPU. */
async function profileStart(db, container) {
  await db.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  await db.query("SELECT pg_stat_statements_reset()");
  return {
    cpuUsec: containerCpuUsec(container),
    at: Date.now(),
    waits: sampleWaits(db),
  };
}

/**
 * Samples, every 200 ms until stopped, what the database's busy client sessions wait on
 * (`pg_stat_activity`; no wait event counts as `CPU`), so a stall shows its cause: a lock,
 * WAL or I/O inside the database, or `CPU` when the machine itself is starved.
 */
function sampleWaits(db) {
  const total = {};
  const bySecond = [];
  const started = Date.now();
  let samples = 0;
  let policyWriterLongestMs = 0;
  let stopped = false;
  let failed = null;
  const done = (async () => {
    while (!stopped) {
      const { rows } = await db.query(
        `SELECT coalesce(wait_event_type || ':' || wait_event, 'CPU') AS wait, count(*)::int AS n
           FROM pg_stat_activity
          WHERE state = 'active' AND backend_type = 'client backend' AND pid <> pg_backend_pid()
          GROUP BY 1`,
      );
      samples++;
      // TRACE (sharing PUT): the policy writer (FOR UPDATE on policy_state, or
      // the epoch bump), counted apart from the edits' shared lock.
      const writer = await db.query(
        `SELECT coalesce(wait_event_type || ':' || wait_event, 'CPU') AS wait,
                count(*)::int AS n,
                max(extract(epoch FROM now() - query_start) * 1000)::int AS ms
           FROM pg_stat_activity
          WHERE state <> 'idle' AND backend_type = 'client backend' AND pid <> pg_backend_pid()
            AND (query ~* 'policy_state.*for update' OR query ~* 'epoch=epoch\\+1')
          GROUP BY 1`,
      );
      for (const r of writer.rows) {
        rows.push({ wait: `policyWriter ${r.wait}`, n: r.n });
        policyWriterLongestMs = Math.max(policyWriterLongestMs, r.ms ?? 0);
      }
      const second = Math.floor((Date.now() - started) / 1000);
      const at = (bySecond[second] ??= {});
      for (const r of rows) {
        total[r.wait] = (total[r.wait] ?? 0) + r.n;
        at[r.wait] = Math.max(at[r.wait] ?? 0, r.n);
      }
      await sleep(200);
    }
  })().catch((e) => {
    failed = String(e?.message ?? e);
  });
  return async () => {
    stopped = true;
    await done;
    return {
      samples,
      everyMs: 200,
      policyWriterLongestMs,
      failed,
      total,
      maxBySecond: Array.from(bySecond, (x) => x ?? {}),
    };
  };
}

/**
 * Where the database's time went during the edits: the container's CPU per answered edit,
 * and every statement by execution plus planning time, with its calls per edit.
 */
async function profileEnd(db, container, from, routes) {
  const waits = await from.waits();
  const cpuUsec = containerCpuUsec(container) - from.cpuUsec;
  const seconds = (Date.now() - from.at) / 1000;
  const edits = Object.entries(routes)
    .filter(([route]) => route === "table-rows-change")
    .reduce((n, [, r]) => n + (r.byStatus?.["200"] ?? 0), 0);
  const { rows } = await db.query(
    `SELECT s.query, s.calls::bigint AS calls, s.rows::bigint AS rows,
            s.total_exec_time AS exec_ms, s.total_plan_time AS plan_ms, s.plans::bigint AS plans,
            s.shared_blks_hit::bigint AS hit, s.shared_blks_read::bigint AS read,
            r.rolname AS role
       FROM pg_stat_statements s LEFT JOIN pg_roles r ON r.oid = s.userid
      WHERE s.query NOT ILIKE '%pg_stat_statements%'
      ORDER BY s.total_exec_time + s.total_plan_time DESC`,
  );
  const per = (n) => (edits ? Number(n) / edits : null);
  const statements = rows.map((r) => ({
    role: r.role,
    calls: Number(r.calls),
    callsPerEdit: per(r.calls),
    execMsPerEdit: per(r.exec_ms),
    planMsPerEdit: per(r.plan_ms),
    meanExecMs: Number(r.calls) ? r.exec_ms / Number(r.calls) : null,
    plans: Number(r.plans),
    rows: Number(r.rows),
    blocksHit: Number(r.hit),
    blocksRead: Number(r.read),
    query: r.query.replace(/\s+/g, " ").slice(0, 600),
  }));
  const sum = (key) => statements.reduce((n, s) => n + (s[key] ?? 0), 0);
  return {
    seconds,
    editsAnswered: edits,
    cpuMs: cpuUsec / 1000,
    cpuMsPerEdit: edits ? cpuUsec / 1000 / edits : null,
    cpuShare: seconds ? cpuUsec / 1e6 / seconds : null,
    statementsPerEdit: sum("callsPerEdit"),
    execMsPerEdit: sum("execMsPerEdit"),
    planMsPerEdit: sum("planMsPerEdit"),
    waits,
    statements,
  };
}

// --- the run ---------------------------------------------------------------------------------

export function commit() {
  try {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root })
      .toString()
      .trim();
    const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: root })
      .toString()
      .trim();
    return { sha, dirty: dirty.length > 0 };
  } catch {
    return null;
  }
}

export function machine() {
  let dockerVm = null;
  try {
    const [ncpu, mem] = docker([
      "info",
      "--format",
      "{{.NCPU}} {{.MemTotal}}",
    ]).split(" ");
    dockerVm = { cpus: Number(ncpu), memoryBytes: Number(mem) };
  } catch {
    dockerVm = null;
  }
  return {
    cpu: os.cpus()[0]?.model ?? null,
    cores: os.cpus().length,
    memoryBytes: os.totalmem(),
    os: `${os.type()} ${os.release()} ${os.arch()}`,
    node: process.version,
    dockerVm,
  };
}

const tableYaml = (title) => `table: 1
title: ${title}
one: row
columns:
  - { key: name, label: Name, type: text }
  - { key: code, label: Code, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Doing, Done, Blocked] }
  - { key: amount, label: Amount, type: number }
  - { key: date, label: Date, type: date }
  - { key: person, label: Person, type: person }
  - { key: ok, label: Done, type: check }
  - { key: note, label: Note, type: text }
  - { key: rate, label: Rate, type: number }
  - { key: days, label: Days, type: number }
  - { key: due, label: Due, type: date }
  - { key: price, label: Price, type: formula, formula: "{rate} * {days}" }
  - key: when
    label: When
    type: formula
    formula: 'IF({due} < TODAY() + 7, "Soon", "")'
views:
  - { id: all, name: All rows, kind: grid }
`;

const rowsPath = (id, rest = "") => `/api/v1/tables/${id}/rows${rest}`;

/** Adds rows `from..to` (1-based) through the API in calls of 500 over `sessions`. */
export async function loadByApi(sessions, tableId, from, to, errors) {
  const started = performance.now();
  let next = from;
  const worker = async (s) => {
    while (next <= to) {
      const first = next;
      const last = Math.min(to, first + BATCH - 1);
      next = last + 1;
      const rows = [];
      for (let g = first; g <= last; g++)
        rows.push({ cells: rowCells(g), position: String(g) });
      let answer;
      for (let attempt = 0; attempt <= RETRIES; attempt++) {
        answer = await s.call("POST", rowsPath(tableId), { rows });
        if (answer.status !== 503) break;
        await sleep(200);
      }
      if (answer.status !== 201) {
        count(errors, answer.status);
        throw new SetupError(
          `adding rows ${first}..${last} answered ${answer.status} ${answer.json?.code ?? ""}`,
        );
      }
    }
  };
  await Promise.all(sessions.map(worker));
  return performance.now() - started;
}

/**
 * Rows `from..to` by SQL into the store the API made, with what an API add writes: the rows
 * (position `g`), one change log row each (`via: import`) and the store's counters, in chunks of
 * 100,000 under the store row lock; then ANALYZE.
 */
async function loadBySql(db, tableId, from, to, actorId) {
  const started = performance.now();
  for (let a = from; a <= to; a += 100_000) {
    const b = Math.min(to, a + 99_999);
    await db.query("BEGIN");
    try {
      const store = (
        await db.query(
          "SELECT id, change_seq FROM table_stores WHERE document_id = $1 FOR UPDATE",
          [tableId],
        )
      ).rows[0];
      if (!store) throw new SetupError("the table has no row store");
      const added = await db.query(
        `WITH w AS (
           INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by)
           SELECT $1::uuid, gen_random_uuid(), g, ${sqlCells("g")}, $4::uuid, $4::uuid
             FROM generate_series($2::int, $3::int) AS g
           RETURNING id, position, cells),
         c AS (
           INSERT INTO table_row_changes (store_id, seq, row_id, actor, via, before, after)
           SELECT $1::uuid, $5::bigint + (w.position - $2::int + 1)::bigint, w.id, $4::uuid, 'import', NULL,
                  w.cells || jsonb_build_object('@position', w.position::text)
             FROM w
           RETURNING seq)
         SELECT (SELECT count(*) FROM w)::int AS n,
                (SELECT COALESCE(sum(octet_length(cells::text)), 0) FROM w)::bigint AS bytes,
                (SELECT count(*) FROM c)::int AS changes`,
        [store.id, a, b, actorId, store.change_seq],
      );
      const { n, bytes, changes } = added.rows[0];
      if (n !== b - a + 1 || changes !== n)
        throw new SetupError(`the SQL load of rows ${a}..${b} wrote ${n}`);
      await db.query(
        `UPDATE table_stores SET change_seq = change_seq + $2, row_count = row_count + $2,
                bytes = bytes + $3, tail = GREATEST(tail, $4::numeric) WHERE id = $1`,
        [store.id, n, bytes, b],
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    }
  }
  await db.query("ANALYZE table_rows");
  await db.query("ANALYZE table_row_changes");
  await db.query("ANALYZE table_stores");
  return performance.now() - started;
}

function count(map, status) {
  const key = String(status);
  map[key] = (map[key] ?? 0) + 1;
}

/** Warms `run` twice and times it 5 times; `run` resolves `{status, ms, json}`. */
export async function measure(run, check = (r) => r.status === 200) {
  const errors = {};
  let last = null;
  for (let i = 0; i < WARM; i++) await run();
  const ms = [];
  for (let i = 0; i < TIMED; i++) {
    last = await run();
    if (check(last)) ms.push(last.ms);
    else count(errors, last.status);
  }
  const failed = Object.values(errors).reduce((a, b) => a + b, 0);
  return { ...stats(ms), errors: failed, byStatus: errors, last };
}

export async function makeTable(s, folderId, title) {
  const made = await s.call("POST", "/api/v1/documents", {
    folderId,
    title,
    kind: "table",
    yaml: tableYaml(title),
    schemaVersion: "1",
    dependencySelections: [],
  });
  if (made.status !== 201)
    throw new SetupError(
      `creating the table "${title}" answered ${made.status} ${made.json?.code ?? ""}`,
    );
  return made.json.id;
}

/** Reads of one table; `collect` rows' `{id, version}` are kept from the cursor walk. */
async function readTable(s, tableId, rows, deepFraction, collect) {
  const out = {};
  out.page = await measure(() =>
    s.call("GET", rowsPath(tableId, "?limit=100")),
  );
  // The deep page: walk the cursor (untimed) to the page holding row `rows * deepFraction`.
  const pages = Math.floor((rows * deepFraction) / 100);
  const pool = [];
  let after = null;
  const walkStarted = performance.now();
  for (let i = 0; i < pages; i++) {
    const page = await s.call(
      "GET",
      rowsPath(
        tableId,
        `?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`,
      ),
    );
    if (page.status !== 200)
      throw new SetupError(
        `the cursor walk answered ${page.status} at page ${i}: ${JSON.stringify(page.json)}`,
      );
    if (pool.length < collect)
      for (const r of page.json.rows)
        pool.push({ id: r.id, version: r.version });
    after = page.json.nextCursor;
    if (!after) break;
  }
  const walkMs = performance.now() - walkStarted;
  const deepQuery = `?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`;
  out.deepPage = await measure(() =>
    s.call("GET", rowsPath(tableId, deepQuery)),
  );
  out.deepPage.atRow = pages * 100 + 1;
  out.deepPage.walkPages = pages;
  out.deepPage.walkMs = Math.round(walkMs);
  // The deep page's rows hold the cells that were loaded at their position.
  const sample = out.deepPage.last?.json?.rows ?? [];
  const plain = (cells) =>
    Object.fromEntries(
      Object.entries(cells).filter(([k]) => !FORMULA_KEYS.includes(k)),
    );
  const mismatched = sample.filter(
    (r) =>
      canonical(plain(r.cells)) !== canonical(storedCells(Number(r.position))),
  );
  out.dataCheck = {
    rowsCompared: sample.length,
    mismatched: mismatched.length,
    firstPosition: sample[0]?.position ?? null,
    ...(mismatched.length
      ? {
          example: {
            got: mismatched[0].cells,
            loaded: storedCells(Number(mismatched[0].position)),
          },
        }
      : {}),
  };
  const filter = encodeURIComponent(JSON.stringify(FILTER));
  out.filterSort = await measure(() =>
    s.call(
      "GET",
      rowsPath(tableId, `?limit=100&filter=${filter}&sort=-amount`),
    ),
  );
  out.sum = await measure(() =>
    s.call("POST", rowsPath(tableId, "/query"), { sum: "amount" }),
  );
  const sum = out.sum.last?.json;
  out.sum.answer = sum
    ? {
        count: sum.count,
        marked: sum.marked,
        sumMarked: sum.sum?.marked ?? null,
        sumN: sum.sum?.n ?? null,
      }
    : null;
  out.sum.markedExpected = markedIn(rows);
  // DG-583: by a formula column, in the database.
  out.formulaSort = await measure(() =>
    s.call("GET", rowsPath(tableId, "?limit=100&sort=-price")),
  );
  const top = out.formulaSort.last?.json?.rows ?? [];
  out.formulaSort.answer = {
    rows: top.length,
    first: top[0]?.cells?.price ?? null,
    ordered: top.every(
      (r, i) => i === 0 || top[i - 1].cells.price >= r.cells.price,
    ),
  };
  const soon = encodeURIComponent(JSON.stringify(FORMULA_FILTER));
  out.formulaFilter = await measure(() =>
    s.call("GET", rowsPath(tableId, `?limit=100&filter=${soon}`)),
  );
  const kept = out.formulaFilter.last?.json?.rows ?? [];
  out.formulaFilter.answer = {
    rows: kept.length,
    allSoon: kept.every((r) => r.cells.when === "Soon"),
  };
  out.formulaCount = await measure(() =>
    s.call("POST", rowsPath(tableId, "/query"), { filter: FORMULA_FILTER }),
  );
  out.formulaCount.answer = out.formulaCount.last?.json?.count ?? null;
  for (const m of Object.values(out)) if (m && "last" in m) delete m.last;
  // Keep more rows than the walk saw when the edits need them.
  while (pool.length < collect && after) {
    const page = await s.call(
      "GET",
      rowsPath(tableId, `?limit=200&after=${encodeURIComponent(after)}`),
    );
    if (page.status !== 200) break;
    for (const r of page.json.rows) pool.push({ id: r.id, version: r.version });
    after = page.json.nextCursor;
  }
  if (pool.length < collect) {
    // A table smaller than the walk: start again from the first page at 200 a page.
    let more = null;
    do {
      const page = await s.call(
        "GET",
        rowsPath(
          tableId,
          `?limit=200${more ? `&after=${encodeURIComponent(more)}` : ""}`,
        ),
      );
      if (page.status !== 200) break;
      const seen = new Set(pool.map((r) => r.id));
      for (const r of page.json.rows)
        if (!seen.has(r.id)) pool.push({ id: r.id, version: r.version });
      more = page.json.nextCursor;
    } while (more && pool.length < collect);
  }
  return { reads: out, pool: pool.slice(0, collect) };
}

/** One sharing change on `tableId`: grant `reader` (or revoke all) under the access ETag. */
/** TRACE (sharing PUT): requests this process's agent holds unsent, for every host. */
const agentQueued = () =>
  Object.values(agent.requests).reduce((n, list) => n + list.length, 0);
async function shareOnce(s, tableId, grants, errors, trace) {
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    const getAt = performance.now();
    const getQueued = agentQueued();
    const access = await s.call("GET", `/api/v1/documents/${tableId}/access`);
    trace?.push({
      kind: "get",
      attempt,
      atMs: Math.round(getAt - trace.t0),
      agentQueued: getQueued,
      inFlight: trace.inFlight(),
      status: access.status,
      ms: Math.round(access.ms * 10) / 10,
    });
    if (access.status !== 200) {
      count(errors.first, access.status);
      continue;
    }
    const putAt = performance.now();
    const putQueued = agentQueued();
    const put = await s.call(
      "PUT",
      `/api/v1/documents/${tableId}/access`,
      { grants },
      { "if-match": access.headers.etag },
    );
    trace?.push({
      kind: "put",
      attempt,
      atMs: Math.round(putAt - trace.t0),
      agentQueued: putQueued,
      inFlight: trace.inFlight(),
      status: put.status,
      code: put.json?.code ?? null,
      ms: Math.round(put.ms * 10) / 10,
      answeredAtMs: Math.round(performance.now() - trace.t0),
    });
    if (attempt === 0) count(errors.first, put.status);
    if (put.status === 200)
      return { ok: true, ms: put.ms, attempts: attempt + 1 };
    if (![409, 412, 503].includes(put.status)) {
      count(errors.final, put.status);
      return {
        ok: false,
        ms: put.ms,
        attempts: attempt + 1,
        status: put.status,
      };
    }
    await sleep(100);
  }
  count(errors.final, "retries-exhausted");
  return { ok: false, attempts: RETRIES + 1 };
}

/**
 * The paced edit run: `rate` single-cell edits a second for `seconds` on `pool`'s rows over
 * `sessions`, and the sharing changes alongside on `sharer`.
 */
async function editRun({
  sessions,
  sharer,
  tableId,
  pool,
  rate,
  seconds,
  perMinute,
  reader,
  tenantId,
}) {
  const scheduled = Math.round(rate * seconds);
  const interval = 1000 / rate;
  const edits = {
    rate,
    seconds,
    sessions: sessions.length,
    scheduled,
    succeeded: 0,
    retried: 0,
    firstAnswers: {},
    finalAnswers: {},
    lastDoneMs: null,
  };
  const lag = [];
  const latency = [];
  const perSecond = new Array(seconds + 5).fill(0);
  const t0 = performance.now() + 250;
  let inFlight = 0;
  let maxInFlight = 0;
  const running = new Set();

  const edit = async (i) => {
    const row = pool[i % pool.length];
    const s = sessions[i % sessions.length];
    const due = t0 + i * interval;
    const body = {
      rows: [
        {
          rowId: row.id,
          version: row.version,
          cells: { amount: (i % 100_000) / 10 + 1 },
        },
      ],
    };
    let answer;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      const sent = performance.now();
      if (attempt === 0) lag.push(sent - due);
      answer = await s.call("PATCH", rowsPath(tableId), body);
      if (attempt === 0) {
        count(edits.firstAnswers, answer.status);
        latency.push(performance.now() - sent);
      }
      if (answer.status !== 503) break;
      edits.retried++;
      const wait = Number(answer.headers["retry-after"]);
      await sleep(
        Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, 1000) : 50,
      );
    }
    count(edits.finalAnswers, answer.status);
    const done = performance.now() - t0;
    if (answer.status === 200) {
      edits.succeeded++;
      row.version = answer.json?.rows?.[0]?.version ?? row.version + 1;
      const second = Math.floor(done / 1000);
      if (second >= 0 && second < perSecond.length) perSecond[second]++;
    } else if (!edits.firstFailure)
      edits.firstFailure = {
        status: answer.status,
        code: answer.json?.code ?? null,
      };
    edits.lastDoneMs = Math.max(edits.lastDoneMs ?? 0, Math.round(done));
  };

  // Sharing: alternately a Reader grant and no grant, evenly over the run.
  const sharingCount =
    perMinute > 0 ? Math.max(1, Math.floor((seconds * perMinute) / 60)) : 0;
  const sharing = {
    perMinute,
    scheduled: sharingCount,
    succeeded: 0,
    attempts: [],
    ms: [],
    first: {},
    final: {},
  };
  const trace = Object.assign([], { t0, inFlight: () => inFlight });
  const sharingRun = (async () => {
    const gap = 60_000 / Math.max(perMinute, 1);
    for (let k = 0; k < sharingCount; k++) {
      const wait = t0 + gap / 2 + k * gap - performance.now();
      if (wait > 0) await sleep(wait);
      const grants =
        k % 2 === 0
          ? [
              {
                principal: { type: "user", tenantId, objectId: reader },
                role: "reader",
              },
            ]
          : [];
      const result = await shareOnce(sharer, tableId, grants, sharing, trace);
      sharing.attempts.push(result.attempts);
      if (result.ms !== undefined) sharing.ms.push(result.ms);
      if (result.ok) sharing.succeeded++;
    }
  })();

  let next = 0;
  while (next < scheduled) {
    const now = performance.now();
    while (next < scheduled && t0 + next * interval <= now) {
      const p = edit(next++).finally(() => {
        inFlight--;
        running.delete(p);
      });
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      running.add(p);
    }
    await sleep(1);
  }
  await Promise.all(running);
  await sharingRun;
  const full = perSecond.slice(0, seconds);
  return {
    edits: {
      ...edits,
      achievedPerSecond:
        edits.lastDoneMs > 0
          ? Math.round((edits.succeeded / edits.lastDoneMs) * 1000 * 10) / 10
          : null,
      fullSeconds: { slowest: Math.min(...full), fastest: Math.max(...full) },
      perSecond: full,
      maxInFlight,
      lagFromScheduleMs: {
        ...stats(lag),
        p95: percentile(lag, 0.95),
        p99: percentile(lag, 0.99),
      },
      latencyMs: {
        ...stats(latency),
        p95: percentile(latency, 0.95),
        p99: percentile(latency, 0.99),
      },
    },
    sharing: {
      perMinute,
      scheduled: sharing.scheduled,
      succeeded: sharing.succeeded,
      attempts: sharing.attempts,
      putMs: stats(sharing.ms),
      firstAnswers: sharing.first,
      finalAnswers: sharing.final,
      trace: [...trace],
      t0,
    },
  };
}

function serverSide(log) {
  const routes = {};
  for (const e of log) {
    (routes[e.route] ??= {
      durations: [],
      db: [],
      byStatus: {},
    }).durations.push(e.durationMs);
    if (Number.isFinite(e.dbMs)) routes[e.route].db.push(e.dbMs);
    count(routes[e.route].byStatus, e.status);
  }
  return Object.fromEntries(
    Object.entries(routes).map(([route, r]) => [
      route,
      {
        requests: r.durations.length,
        durationMs: {
          ...stats(r.durations),
          p95: percentile(r.durations, 0.95),
        },
        dbMs: stats(r.db),
        byStatus: r.byStatus,
      },
    ]),
  );
}

/**
 * DG-583: the plan of the large table's formula sort (`sort=-price`, first page) as each named
 * copy of server/managed/table-rows.mjs writes it. `readPage` runs against a stand-in connection
 * that passes every statement through and sends the page statement as EXPLAIN (ANALYZE, VERBOSE,
 * BUFFERS) instead, then stops the read; all of it inside one read-only transaction, rolled back.
 * The formula is the one the table declares, `{rate} * {days}`; it names no other column.
 */
async function explainFormulaSort(db, documentId, modules) {
  const { parse } = await import("../src/spec/formula/parse.mjs");
  const store = (
    await db.query("SELECT id FROM table_stores WHERE document_id = $1", [
      documentId,
    ])
  ).rows[0]?.id;
  if (!store) throw new SetupError("the large table has no row store");
  const columns = [
    { key: "rate", type: "number" },
    { key: "days", type: "number" },
  ];
  const today = Math.floor(Date.now() / DAY) + 25569;
  const plans = [];
  for (const path of modules) {
    const { readPage } = await import(pathToFileURL(path).href);
    const stop = new Error("explained");
    let plan = null;
    const proxy = {
      query: async (text, values) => {
        if (!/\bp AS \(/.test(text)) return db.query(text, values);
        const { rows } = await db.query(
          `EXPLAIN (ANALYZE, VERBOSE, BUFFERS) ${text}`,
          values,
        );
        plan = rows.map((row) => row["QUERY PLAN"]);
        throw stop;
      },
    };
    await db.query("BEGIN READ ONLY");
    try {
      await readPage(proxy, {
        storeId: store,
        columns,
        sort: { key: "price", dir: "desc" },
        limit: 100,
        formulas: new Map([
          [
            "price",
            {
              key: "price",
              kind: "number",
              reads: ["rate", "days"],
              ast: parse("{rate} * {days}").ast,
              today,
            },
          ],
        ]),
      });
    } catch (error) {
      if (error !== stop) throw error;
    } finally {
      await db.query("ROLLBACK");
    }
    if (!plan) throw new SetupError(`${path} sent no page statement`);
    const total = plan.find((line) => line.startsWith("Execution Time:"));
    plans.push({ module: path, executionTime: total ?? null, plan });
    console.error(`EXPLAIN ${path}: ${total ?? "no execution time"}`);
  }
  return plans;
}

async function run(o, server, summary) {
  const { origin, apiOrigin } = server.ready;
  const load = () => Math.round(os.loadavg()[0] * 100) / 100;
  summary.loadAverage = { start: load() };
  summary.database = limitDatabase(
    server.ready.database.container,
    o.dbCpus,
    o.dbMemory,
  );
  const db = await databaseClient(
    server.ready.database.container,
    server.ready.database.port,
  );
  try {
    summary.database.postgres = (
      await db.query("SHOW server_version")
    ).rows[0].server_version;
    // Sessions: one reader of timings and sharing, the rest for loading and edits.
    const owner = session({ origin, apiOrigin, person: "bea" });
    const people = await owner.signIn();
    const reader = people.find((p) =>
      p.name.toLowerCase().startsWith("chris "),
    );
    if (!reader) throw new SetupError("the development sign-in lists no Chris");
    const editors = [];
    for (let i = 0; i < o.editSessions; i++) {
      const s = session({ origin, apiOrigin, person: "bea" });
      await s.signIn();
      editors.push(s);
    }
    const me = await owner.call("GET", "/api/session");
    const tenantId = me.json?.subject?.tenantId;
    const actorId = me.json?.subject?.id;
    if (me.status !== 200 || !tenantId || !actorId)
      throw new SetupError(`the session answered ${me.status}`);
    const personal = await owner.call("GET", "/api/v1/personal");
    if (personal.status !== 200)
      throw new SetupError(`Personal answered ${personal.status}`);
    const folder = await owner.call("POST", "/api/v1/folders", {
      parentId: personal.json.root.id,
      name: "Table bench",
      accessMode: "inherited",
      grants: [],
    });
    if (folder.status !== 201)
      throw new SetupError(`creating the folder answered ${folder.status}`);
    const small = await makeTable(owner, folder.json.id, "Bench small");
    const large = await makeTable(owner, folder.json.id, "Bench large");

    // Loading.
    const loaders = editors.slice(0, Math.min(4, editors.length));
    const loadErrors = {};
    summary.load = { errors: loadErrors };
    console.error(
      `Adding ${o.rowsSmall} rows to the small table through the API...`,
    );
    const smallMs = await loadByApi(loaders, small, 1, o.rowsSmall, loadErrors);
    const perRowMs = smallMs / o.rowsSmall;
    const projectedMin = (perRowMs * o.rowsLarge) / 60_000;
    const bySql =
      o.loadLarge === "sql" ||
      (o.loadLarge === "auto" && projectedMin > o.apiLoadMinutes);
    summary.load.small = {
      rows: o.rowsSmall,
      loadedBy: "api",
      seconds: Math.round(smallMs / 100) / 10,
      rowsPerSecond: Math.round(o.rowsSmall / (smallMs / 1000)),
    };
    summary.load.large = {
      rows: o.rowsLarge,
      loadedBy: bySql ? "sql" : "api",
      projectedApiMinutes: Math.round(projectedMin * 10) / 10,
      choice: o.loadLarge,
    };
    if (bySql) {
      console.error(
        `Adding the first ${BATCH} rows of the large table through the API, the rest by SQL...`,
      );
      const apiMs = await loadByApi(
        loaders,
        large,
        1,
        Math.min(BATCH, o.rowsLarge),
        loadErrors,
      );
      const sqlMs = await loadBySql(db, large, BATCH + 1, o.rowsLarge, actorId);
      Object.assign(summary.load.large, {
        apiRows: Math.min(BATCH, o.rowsLarge),
        apiSeconds: Math.round(apiMs / 100) / 10,
        sqlSeconds: Math.round(sqlMs / 100) / 10,
        seconds: Math.round((apiMs + sqlMs) / 100) / 10,
      });
    } else {
      console.error(
        `Adding ${o.rowsLarge} rows to the large table through the API...`,
      );
      const ms = await loadByApi(loaders, large, 1, o.rowsLarge, loadErrors);
      Object.assign(summary.load.large, {
        seconds: Math.round(ms / 100) / 10,
        rowsPerSecond: Math.round(o.rowsLarge / (ms / 1000)),
      });
    }
    // The API add leaves statistics to autovacuum; the reads run on fresh ones either way
    // (the contract asks for ANALYZE after a large import).
    await db.query("ANALYZE table_rows");
    summary.load.analyzedAfterLoad = true;

    // Reads.
    summary.loadAverage.reads = load();
    console.error("Timing the reads...");
    const editsNeeded = Math.round(o.editRate * o.editSeconds);
    const smallReads = await readTable(
      owner,
      small,
      o.rowsSmall,
      o.deepFraction,
      0,
    );
    const largeReads = await readTable(
      owner,
      large,
      o.rowsLarge,
      o.deepFraction,
      Math.min(editsNeeded, o.rowsLarge),
    );
    summary.reads = { small: smallReads.reads, large: largeReads.reads };
    if (o.explain.length)
      summary.explain = await explainFormulaSort(db, large, o.explain);
    if (largeReads.pool.length < Math.min(editsNeeded, o.rowsLarge))
      throw new SetupError(
        `only ${largeReads.pool.length} rows to edit, ${editsNeeded} needed`,
      );

    // Edits and sharing.
    summary.loadAverage.edits = load();
    console.error(
      `Editing: ${o.editRate} a second for ${o.editSeconds} s over ${editors.length} sessions, ${o.sharingPerMinute} sharing changes a minute...`,
    );
    const logFrom = server.serverLog.length;
    const profileFrom = o.profile
      ? await profileStart(db, summary.database.container)
      : null;
    const edited = await editRun({
      sessions: editors,
      sharer: owner,
      tableId: large,
      pool: largeReads.pool,
      rate: o.editRate,
      seconds: o.editSeconds,
      perMinute: o.sharingPerMinute,
      reader: reader.objectId,
      tenantId,
    });
    summary.edits = edited.edits;
    summary.sharing = edited.sharing;
    // TRACE (sharing PUT): each sharing request as the server saw it; startedAtMs
    // is when it began on the server, on the edit run's clock (read time minus
    // its duration; the log line's own delay makes it a little late).
    summary.sharing.server = server.serverLog.access
      .filter((e) => e.readAt >= edited.sharing.t0 - 1000)
      .map(({ readAt, ...e }) => ({
        ...e,
        startedAtMs: Math.round(readAt - e.durationMs - edited.sharing.t0),
        readAtMs: Math.round(readAt - edited.sharing.t0),
      }));
    summary.sharing.serverFailed = server.serverLog.accessFailed.map(
      ({ readAt, ...e }) => ({
        ...e,
        readAtMs: Math.round(readAt - edited.sharing.t0),
      }),
    );
    summary.serverSide = {
      edits: serverSide(server.serverLog.slice(logFrom)),
    };
    if (profileFrom)
      summary.profile = await profileEnd(
        db,
        summary.database.container,
        profileFrom,
        summary.serverSide.edits,
      );
    summary.loadAverage.end = load();
    summary.store = (
      await db.query(
        `SELECT d.title, s.row_count::int AS rows, s.change_seq::int AS "changeSeq", s.bytes::bigint AS bytes,
                (SELECT count(*) FROM table_row_changes c WHERE c.store_id = s.id)::int AS changes
           FROM table_stores s JOIN documents d ON d.id = s.document_id ORDER BY d.title`,
      )
    ).rows.map((r) => ({ ...r, bytes: Number(r.bytes) }));
  } finally {
    await db.end().catch(() => {});
  }
  const timings = {
    "small.page": summary.reads.small.page,
    "small.sum": summary.reads.small.sum,
    "large.page": summary.reads.large.page,
    "large.filterSort": summary.reads.large.filterSort,
    "large.sum": summary.reads.large.sum,
    "large.formulaSort": summary.reads.large.formulaSort,
    "large.formulaFilter": summary.reads.large.formulaFilter,
    "large.formulaCount": summary.reads.large.formulaCount,
  };
  summary.targets = evaluate({
    timings,
    edits: summary.edits,
    sharing: summary.sharing,
  });
  summary.checks = {
    markedSmall:
      summary.reads.small.sum.answer?.sumMarked === markedIn(o.rowsSmall),
    markedLarge:
      summary.reads.large.sum.answer?.sumMarked === markedIn(o.rowsLarge),
    dataSmall: summary.reads.small.dataCheck.mismatched === 0,
    dataLarge: summary.reads.large.dataCheck.mismatched === 0,
  };
}

async function main() {
  let o;
  try {
    o = options(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  const summary = {
    kind: "table-api-bench",
    startedAt: new Date().toISOString(),
    commit: commit(),
    machine: machine(),
    options: o,
    through:
      "the Atlas server's own port (apiOrigin), not the development proxy",
  };
  console.error(
    "Starting a throwaway hosted Atlas (its own database and ports)...",
  );
  let server;
  try {
    server = await startEphemeral({ profile: o.profile });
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
    await run(o, server, summary);
    code =
      summary.targets.every((t) => t.pass) &&
      Object.values(summary.checks).every(Boolean)
        ? 0
        : 1;
  } catch (error) {
    summary.setupError = error.message;
    summary.serverProblems = server.serverLog.problems;
    console.error(`Setup problem: ${error.message}`);
    code = 2;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    console.error("Stopping the throwaway hosted Atlas...");
    summary.serverStopped = await server.stop();
  }
  summary.finishedAt = new Date().toISOString();
  summary.exitCode = code;
  summary.connectionLimitResent = CONNECTION_LIMIT.resent;
  const json = JSON.stringify(summary, null, 2);
  console.log(json);
  if (o.json) writeFileSync(o.json, `${json}\n`);
  for (const t of summary.targets ?? [])
    console.log(
      `${t.pass ? "pass" : "FAIL"}  ${t.label}${t.limitMs ? `: median ${t.median} ms (limit ${t.limitMs})` : `: ${t.succeeded}/${t.scheduled} edits, ${t.sharingSucceeded}/${t.sharingScheduled} sharing changes, rate kept: ${t.keptRate}`}`,
    );
  for (const [name, ok] of Object.entries(summary.checks ?? {}))
    console.log(`${ok ? "pass" : "FAIL"}  check ${name}`);
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = await main();
