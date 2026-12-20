/**
 * DG-339 / DG-62: the pure parts of the hosted load test (scripts/load-managed.mjs). No I/O:
 * percentiles, the per-route summary, the cross-user leak check, the data-loss check and the
 * verdict over a run's recorded results, plus the small control helpers the script runs its
 * phases with. Unit-tested by scripts/tests/load-managed-checks.test.mjs.
 */
import { randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

/**
 * Route labels of the requests a session makes while setting itself up (signing in is not
 * recorded; its personal folder, its run folder and its documents are). They count for server
 * errors and unexpected answers like every other request, but have no latency budget: they run
 * once per session, all at the same moment, before the measured mix starts.
 */
export const SETUP_PREFIX = "setup ";

/** The stream's open-stream limit per person (server/managed/event-stream.mjs, `perActor`). */
export const MAX_SESSIONS_PER_PERSON = 8;

/**
 * Which person each session signs in as, round-robin over `users`. Throws when a person would
 * get more sessions than `maxPerPerson`: each session holds one change stream open, and the
 * server refuses a person's ninth open stream, which is a limit and not a failure under load.
 */
export function assignPeople(
  sessions,
  users,
  maxPerPerson = MAX_SESSIONS_PER_PERSON,
) {
  if (!users.length) throw new RangeError("no users to sign in as");
  const perPerson = Math.ceil(sessions / users.length);
  if (perPerson > maxPerPerson)
    throw new RangeError(
      `${sessions} sessions over ${users.length} people is ${perPerson} per person; ` +
        `the change stream allows ${maxPerPerson}: add people with --users`,
    );
  return Array.from({ length: sessions }, (_, i) => users[i % users.length]);
}

/**
 * The ids an answer lists: `items` (and a folder's `children.items`), each item's `documentId`
 * when it has one (the view counts batch) or else its `id`.
 */
export function listedIds(json) {
  const items = [
    ...(Array.isArray(json?.items) ? json.items : []),
    ...(Array.isArray(json?.children?.items) ? json.children.items : []),
  ];
  return items
    .map((item) => item?.documentId ?? item?.id)
    .filter((id) => typeof id === "string");
}

/**
 * Runs one step of the mix. A step that throws (an answer that is not JSON, a dropped
 * connection mid-body) is recorded as an unexpected answer with status 0 under
 * `<route> (exception)` instead of ending the session, so the run still reads back, cleans up
 * and reports. Returns the step's result, or `undefined` when it threw.
 */
export async function guardedStep(route, step, records) {
  try {
    return await step();
  } catch (error) {
    records.push({
      route: `${route} (exception)`,
      ms: 0,
      status: 0,
      expected: false,
      error: String(error?.message ?? error),
    });
    return undefined;
  }
}

/**
 * Sets every session up and waits for all of them, also when one fails, so a cleanup after a
 * failed setup does not race a setup still creating documents. Returns the failures as
 * `{ index, error }`; empty when all succeeded.
 */
export async function setUpAll(sessions) {
  const results = await Promise.allSettled(sessions.map((s) => s.setUp()));
  return results.flatMap((r, index) =>
    r.status === "rejected" ? [{ index, error: r.reason }] : [],
  );
}

/**
 * The measured phases in order: the mix, the read back, then the cleanup, which runs even when
 * an earlier phase threw. Returns `{ fatal, left }`: the error that ended the run early (or
 * `null`) and what the cleanup left behind.
 */
export async function runPhases({ work, readBack, cleanUp }) {
  let fatal = null;
  try {
    await work();
    await readBack();
  } catch (error) {
    fatal = error;
  }
  const left = await cleanUp();
  return { fatal, left };
}

/**
 * The `p`th percentile (0 < p <= 100) of `values` by the nearest-rank method: the smallest
 * recorded value with at least p % of the values at or below it. `null` for no values.
 */
export function percentile(values, p) {
  if (!(p > 0 && p <= 100)) throw new RangeError(`percentile ${p}`);
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

/**
 * Per route: request count, p50/p95/max latency in whole milliseconds, the count of each status
 * and how many answers were not one the step expected (`serverErrors`: those of them that were
 * 5xx; an expected 5xx, the event stream's 503 while it is off, is neither). `records` are
 * `{ route, ms, status, expected }`; `status` 0 is a request that got no answer.
 */
export function summarizeRoutes(records) {
  const byRoute = new Map();
  for (const record of records) {
    if (!byRoute.has(record.route)) byRoute.set(record.route, []);
    byRoute.get(record.route).push(record);
  }
  const routes = {};
  for (const route of [...byRoute.keys()].sort()) {
    const list = byRoute.get(route);
    const ms = list.map((r) => r.ms);
    const statuses = {};
    for (const r of list) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    routes[route] = {
      count: list.length,
      p50: Math.round(percentile(ms, 50)),
      p95: Math.round(percentile(ms, 95)),
      max: Math.round(Math.max(...ms)),
      statuses,
      unexpected: list.filter((r) => !r.expected).length,
      serverErrors: list.filter((r) => r.status >= 500 && !r.expected).length,
    };
  }
  return routes;
}

const answered = (status) => (status >= 200 && status < 300) || status === 304;

/**
 * Cross-user leaks: an observation is one person seeing (or trying to see) an item. `owners`
 * maps every item the run created (documents and folders) to the person who owns it; each is
 * private to that person. A leak is another person's observation of it that was answered
 * (2xx or 304 on a direct read) or that found it in a list or an event. Observations of items the
 * run did not create, and of a person's own items, are never leaks.
 * `observations`: `{ observer, itemId, how: "read" | "list" | "event", route, status? }`.
 */
export function findLeaks(observations, owners) {
  const leaks = [];
  for (const o of observations) {
    const owner = owners.get(o.itemId);
    if (owner === undefined || owner === o.observer) continue;
    if (o.how === "read" ? answered(o.status) : true)
      leaks.push({ ...o, owner });
  }
  return leaks;
}

/**
 * Lost or overwritten saves. `documents` maps each created document id to
 * `{ created: { revisionId, yamlHash }, saves: [{ revisionId, yamlHash }] in the order they
 * succeeded, staleAccepted: number, bothAccepted?: number }`; its saves are ordered by the
 * version each was based on, so its head afterwards must be its last successful save (or its
 * first revision when nothing was saved). `bothAccepted` counts races where two sessions saved
 * the same version at once and both were accepted: one of them silently replaced the other.
 * `finals` maps
 * the document id to what was read back afterwards: `{ headRevisionId, headYamlHash,
 * revisionIds }`, or `{ error }` when it could not be read. Returns one sentence per problem.
 */
export function findDataLoss(documents, finals) {
  const losses = [];
  for (const [id, doc] of documents) {
    const final = finals.get(id);
    if (!final || final.error) {
      losses.push(
        `${id}: could not be read back (${final?.error ?? "not read"})`,
      );
      continue;
    }
    const last = doc.saves.at(-1) ?? doc.created;
    if (final.headRevisionId !== last.revisionId)
      losses.push(
        `${id}: head is ${final.headRevisionId}, the last successful save was ${last.revisionId}`,
      );
    else if (final.headYamlHash !== last.yamlHash)
      losses.push(`${id}: the head's text is not the text last saved`);
    const kept = new Set(final.revisionIds);
    for (const save of [doc.created, ...doc.saves])
      if (!kept.has(save.revisionId))
        losses.push(
          `${id}: saved revision ${save.revisionId} is not in its history`,
        );
    if (doc.staleAccepted)
      losses.push(
        `${id}: ${doc.staleAccepted} save(s) on a stale version were accepted`,
      );
    if (doc.bothAccepted)
      losses.push(
        `${id}: ${doc.bothAccepted} race(s) where two saves of the same version were both accepted`,
      );
  }
  return losses;
}

/**
 * Why the run fails, one sentence each; empty when it passes. A route in `exempt` (the event
 * stream, held open on purpose) and a setup route (`SETUP_PREFIX`) have no latency budget; both
 * still fail on a server error or an unexpected answer. A run that saved nothing or met no
 * conflict did not exercise the mix and fails too, and so does a run where same-document races
 * were possible (`races` is a number) but none ran. A race that no save won fails as well.
 * DG-62 slice 2: `operations` (`{ publications, copies, downloads }`, each a count) fails a run
 * where one of them never succeeded; `history` (the result of `historyWalkFindings`) fails a run
 * that read no history page and every finding of its walks (an unbounded page among them).
 */
export function verdict({
  routes,
  leaks,
  losses,
  p95Ms,
  exempt = [],
  saves,
  conflicts,
  races = null,
  racesWithoutWinner = 0,
  operations = null,
  history = null,
}) {
  const failures = [];
  if (leaks.length)
    failures.push(`${leaks.length} cross-user leak(s) of private items`);
  if (losses.length) failures.push(`${losses.length} data-loss finding(s)`);
  for (const [route, s] of Object.entries(routes)) {
    if (s.serverErrors)
      failures.push(`${route}: ${s.serverErrors} server error(s) (5xx)`);
    if (s.unexpected)
      failures.push(`${route}: ${s.unexpected} unexpected answer(s)`);
    const timed = !exempt.includes(route) && !route.startsWith(SETUP_PREFIX);
    if (timed && s.p95 > p95Ms)
      failures.push(`${route}: p95 ${s.p95} ms is over ${p95Ms} ms`);
  }
  if (!saves) failures.push("no save succeeded");
  if (!conflicts) failures.push("no stale save was refused as a conflict");
  if (races === 0) failures.push("no same-document race ran");
  if (racesWithoutWinner)
    failures.push(
      `${racesWithoutWinner} same-document race(s) where neither save was accepted`,
    );
  if (operations) {
    if (!operations.publications)
      failures.push("no proposal was approved into a publication");
    if (!operations.copies) failures.push("no copy was made");
    if (!operations.downloads) failures.push("no download was recorded");
  }
  if (history) {
    if (!history.pagesRead) failures.push("no history page was read");
    failures.push(...history.findings);
  }
  return failures;
}

/** The summary as a fixed-width text table, one line per route. */
export function routeTable(routes) {
  const rows = [["route", "n", "p50", "p95", "max", "statuses"]];
  for (const [route, s] of Object.entries(routes))
    rows.push([
      route,
      String(s.count),
      String(s.p50),
      String(s.p95),
      String(s.max),
      Object.entries(s.statuses)
        .map(([status, n]) => `${status}x${n}`)
        .join(" "),
    ]);
  const widths = rows[0].map((_, i) =>
    Math.max(...rows.map((r) => r[i].length)),
  );
  return rows
    .map((r) =>
      r
        .map((cell, i) =>
          i === 0 || i === r.length - 1
            ? cell.padEnd(widths[i])
            : cell.padStart(widths[i]),
        )
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

/**
 * `--ephemeral`: what one stdout line of `dev-managed.mjs --ephemeral --port 0 --json` says
 * about the throwaway hosted Atlas it starts. `{ origin }` on its ready line, `{ failed }` on
 * its failure line, `null` for anything else (a log line, a request line, a line that is not
 * JSON). Its other lines are the server's own log, which the load test does not read.
 */
export function devLifecycle(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  if (event?.event === "dev-managed-ready" && typeof event.origin === "string")
    return {
      origin: event.origin,
      // DG-62 slice 2: where the connection readout finds the throwaway database.
      databasePort: Number.isInteger(event.database?.port)
        ? event.database.port
        : null,
      stateDir: typeof event.stateDir === "string" ? event.stateDir : null,
    };
  if (event?.event === "dev-managed-failed")
    return { failed: String(event.message ?? "no message") };
  return null;
}

/** The port an origin names, with the scheme's default filled in; null when it is no URL. */
function originPort(origin) {
  try {
    const url = new URL(origin);
    return url.port || (url.protocol === "https:" ? "443" : "80");
  } catch {
    return null;
  }
}

/**
 * Where the load test runs: `--ephemeral` starts its own throwaway server and database and
 * takes the origin from it, so it cannot also name one; otherwise `--origin` names a running
 * server. There is no default: the `pnpm dev` port is the server someone works in, and a run
 * writes into its database. Throws when neither or both are given, and on an origin on port
 * 6181, the owner's own server.
 */
export function loadTarget({ ephemeral, origin, image = false }) {
  if (ephemeral && image)
    throw new Error(
      "--ephemeral and --image each start their own server: choose one",
    );
  if ((ephemeral || image) && origin !== undefined)
    throw new Error(
      `${image ? "--image" : "--ephemeral"} starts its own server and takes its origin from it: leave out --origin`,
    );
  if (!ephemeral && !image && origin === undefined)
    throw new Error(
      "name the server: --ephemeral (a throwaway server of its own), --image (a throwaway stack on the release-derived local image) or --origin http://localhost:<port> (a running server whose database the run writes into)",
    );
  if (origin !== undefined && originPort(origin) === "6181")
    throw new Error(
      "port 6181 is the owner's own server: a load run never writes into it. Use --ephemeral or --image",
    );
  if (image) return { ephemeral: false, image: true, origin: null };
  return ephemeral
    ? { ephemeral: true, origin: null }
    : { ephemeral: false, origin };
}

/**
 * DG-62: what the latency budget is. One p95 per timed route (`--p95-ms`, 1000 by default),
 * the sub-second p95 the item proposes for routine reads and saves. It is a proposal, not a
 * contract, until the owner names the workload sizes (document size, reference depth, history
 * volume) it is measured on; the run's summary says so.
 */
export const BUDGET_STATUS =
  "proposed, pending the owner's workload sizes (DG-62 step 1, DG-123)";

/**
 * DG-62: `--inject-delay METHOD:/api/path-prefix:ms`, a deliberate slowdown that proves the
 * budget check fails a slow route. Every measured request whose method matches and whose path
 * starts with the prefix waits `ms` inside its timed window before it is sent: the server is
 * untouched, so a run with it proves the check, never the server. Returns
 * `{ method, prefix, ms }`, or null without the option; throws on anything malformed.
 */
export function parseInjectDelay(text) {
  if (text === undefined) return null;
  const parts = String(text).split(":");
  const ms = Number(parts.at(-1));
  const method = parts[0];
  const prefix = parts.slice(1, -1).join(":");
  if (
    parts.length < 3 ||
    !["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method) ||
    !prefix.startsWith("/api/") ||
    !Number.isInteger(ms) ||
    ms < 1 ||
    ms > 60000
  )
    throw new Error(
      "--inject-delay is METHOD:/api/path-prefix:ms, for example GET:/api/v1/personal:1500 (ms from 1 to 60000)",
    );
  return { method, prefix, ms };
}

/** The injected wait for one request, in ms: 0 unless `inject` matches its method and path. */
export function injectedDelay(inject, method, path) {
  if (!inject) return 0;
  return inject.method === method && path.startsWith(inject.prefix)
    ? inject.ms
    : 0;
}

/**
 * DG-62: the sizes the run worked on, so a result is never read as covering larger documents
 * or more people than it had. `documents` is the recorder's map (`created` and `saves`, each
 * with `bytes`); `sessions` and `people` are the session count and the person per session.
 */
export function workloadRecord({
  documents,
  sessions,
  people,
  operations = null,
  history = null,
}) {
  const bytes = [];
  const revisions = [];
  for (const doc of documents.values()) {
    const all = [doc.created, ...doc.saves];
    revisions.push(all.length);
    for (const r of all) if (Number.isFinite(r.bytes)) bytes.push(r.bytes);
  }
  return {
    concurrentSessions: sessions,
    distinctPeople: new Set(people).size,
    note: "Concurrent signed-in sessions, not accounts: one person may hold several sessions, and the run says nothing about the number of eligible accounts.",
    documents: documents.size,
    revisionsPerDocument: revisions.length
      ? { min: Math.min(...revisions), max: Math.max(...revisions) }
      : null,
    revisionsSaved: revisions.reduce((sum, n) => sum + n, 0),
    yamlBytes: bytes.length
      ? { min: Math.min(...bytes), max: Math.max(...bytes) }
      : null,
    // DG-62 slice 2: how many of each operation succeeded (counts), and the documents seeded
    // with a long history for the paged history walk.
    ...(operations ? { operations } : {}),
    ...(history ? { historyDocuments: history } : {}),
  };
}

/**
 * DG-62: the server's own view of the run, from its `request-complete` log lines (only an
 * `--ephemeral` run reads them). Per `METHOD route` (the server's route name, not the load
 * test's label): request count, server time p50/p95/max, and database statements and database
 * time per request (p95 and max), so a route whose statements grow under load or with history
 * shows. Lines without a route or a number are skipped.
 */
export function summarizeServerLog(entries) {
  const byRoute = new Map();
  for (const e of entries) {
    if (e?.event !== "request-complete" || typeof e.route !== "string")
      continue;
    if (!Number.isFinite(e.durationMs)) continue;
    const key = `${e.method} ${e.route}`;
    if (!byRoute.has(key)) byRoute.set(key, []);
    byRoute.get(key).push(e);
  }
  const numbers = (list, field) =>
    list.map((e) => e[field]).filter((n) => Number.isFinite(n));
  const stat = (values, p) =>
    values.length ? Math.round(percentile(values, p)) : null;
  const routes = {};
  for (const key of [...byRoute.keys()].sort()) {
    const list = byRoute.get(key);
    const ms = numbers(list, "durationMs");
    const statements = numbers(list, "dbStatements");
    const dbMs = numbers(list, "dbMs");
    routes[key] = {
      count: list.length,
      p50: stat(ms, 50),
      p95: stat(ms, 95),
      max: stat(ms, 100),
      dbStatementsP95: stat(statements, 95),
      dbStatementsMax: stat(statements, 100),
      dbMsP95: stat(dbMs, 95),
    };
  }
  return routes;
}

/**
 * DG-62 slice 2: the page size the history walk asks for (`?limit=`). The server's history page
 * holds at most 100 entries (`HistoryPage`); the walk asks for fewer, so a page with more than
 * it asked for shows the limit was not honoured.
 */
export const HISTORY_PAGE_SIZE = 20;

/**
 * DG-62 slice 2: the history walks of a run, each reading one seeded document's revision history
 * page by page (`GET /api/v1/documents/{id}/history?limit=HISTORY_PAGE_SIZE`, following
 * `nextCursor`). `walks`: `{ documentId, expected, pageSizes, ids, complete }`, where `expected` is
 * the number of revisions the document has, `pageSizes` the entry count of every page read, `ids`
 * every entry id read in order and `complete` whether the walk reached a page without a cursor
 * (a walk that stopped on an error or on its page guard is not complete). Returns
 * `{ walks, pagesRead, entriesRead, pageSize, findings }`; each finding is one sentence and fails
 * the run: a page with more entries than the page size (the limit is not honoured), a walk that
 * did not end, an entry read twice, or a complete walk that did not return every revision.
 */
export function historyWalkFindings(walks, pageSize = HISTORY_PAGE_SIZE) {
  const findings = [];
  let pagesRead = 0;
  let entriesRead = 0;
  for (const walk of walks) {
    pagesRead += walk.pageSizes.length;
    entriesRead += walk.ids.length;
    walk.pageSizes.forEach((size, i) => {
      if (size > pageSize)
        findings.push(
          `${walk.documentId}: history page ${i + 1} returned ${size} entries, over the page size ${pageSize} (the limit is not honoured)`,
        );
    });
    if (!walk.complete) {
      findings.push(
        `${walk.documentId}: the history walk did not reach its last page (${walk.pageSizes.length} page(s) read)`,
      );
      continue;
    }
    const distinct = new Set(walk.ids).size;
    if (distinct !== walk.ids.length)
      findings.push(
        `${walk.documentId}: the history walk read ${walk.ids.length - distinct} entry(ies) twice`,
      );
    if (distinct !== walk.expected)
      findings.push(
        `${walk.documentId}: the history walk returned ${distinct} of ${walk.expected} revisions`,
      );
  }
  return {
    walks: walks.length,
    pagesRead,
    entriesRead,
    pageSize,
    findings,
  };
}

/**
 * DG-62 slice 2: the most pages a walk over `expected` entries may take before it is cut off as
 * unbounded: every page full, plus two (an empty last page, and one more for rounding).
 */
export function historyPageGuard(expected, pageSize = HISTORY_PAGE_SIZE) {
  return Math.ceil(Math.max(0, expected) / pageSize) + 2;
}

/**
 * DG-62 slice 2: the database connections an `--ephemeral` run used, from samples of
 * `pg_stat_activity` for the app's database taken during the run (the sampler's own connection
 * left out). `samples`: `{ total, active, byApplication: { name: count } }` per sample. Returns
 * the counts in connections: `max`, `p95` and `maxActive` (in a statement at that moment) over
 * the samples, and the most each application name held at once; `null` numbers for no samples.
 */
export function summarizeConnections(samples, { intervalMs = null } = {}) {
  const totals = samples.map((s) => s.total).filter(Number.isFinite);
  const active = samples.map((s) => s.active).filter(Number.isFinite);
  const byApplication = {};
  for (const s of samples)
    for (const [name, n] of Object.entries(s.byApplication ?? {}))
      byApplication[name] = Math.max(byApplication[name] ?? 0, n);
  return {
    unit: "connections",
    samples: samples.length,
    intervalMs,
    max: totals.length ? Math.max(...totals) : null,
    p95: totals.length ? percentile(totals, 95) : null,
    maxActive: active.length ? Math.max(...active) : null,
    maxByApplication: Object.fromEntries(
      Object.entries(byApplication).sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
}

/**
 * DG-62 slice 3: a well-formed PNG of about `size` bytes (never less), an 8-bit greyscale image
 * 1024 pixels wide whose rows are `fill` bytes (random by default, so no two uploads are the
 * same picture and nothing compresses), stored in one IDAT chunk with real CRCs, as the upload's
 * validation (server/managed/asset-validation.mjs) checks them.
 */
export function pngOfSize(size, fill = randomBytes) {
  if (!Number.isSafeInteger(size) || size < 1024 || size > 16 * 2 ** 20)
    throw new RangeError("a picture is 1 KiB to 16 MiB");
  const width = 1024;
  const rows = Math.max(1, Math.ceil(size / (width + 1)));
  const raw = Buffer.alloc(rows * (width + 1));
  for (let r = 0; r < rows; r++) {
    // Filter byte 0 (none), then the row's pixels.
    fill(width).copy(raw, r * (width + 1) + 1);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(rows, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // greyscale
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * DG-62 slice 3: proposed floors for picture transfers, per request (one session's upload or
 * download: its bytes over its own time, the server's validation, storage and read included).
 * Proposals until the owner names them; the summary says so.
 */
export const PICTURE_BUDGETS = Object.freeze({
  uploadMBps: 1,
  downloadMBps: 4,
  status:
    "proposed (DG-62): per request, at least 1 MB/s up and 4 MB/s down for a picture of --picture-kib, under the run's load, on this machine; each route's p95 also stays under --p95-ms",
});

/**
 * Per direction (`upload`, `download`) of `transfers` (`{ direction, bytes, ms }`): count, bytes,
 * MB/s over the summed request time (1 MB = 10^6 bytes), the median of the per-request rates and
 * the p95 time. A direction without transfers is `null`.
 */
export function summarizePictures(transfers) {
  const out = {};
  for (const direction of ["upload", "download"]) {
    const list = transfers.filter(
      (t) => t.direction === direction && t.ms > 0 && t.bytes > 0,
    );
    if (!list.length) {
      out[direction] = null;
      continue;
    }
    const bytes = list.reduce((sum, t) => sum + t.bytes, 0);
    const ms = list.reduce((sum, t) => sum + t.ms, 0);
    const rates = list.map((t) => t.bytes / 1000 / t.ms);
    out[direction] = {
      count: list.length,
      bytes,
      mbPerSecond: Math.round((bytes / 1000 / ms) * 100) / 100,
      medianMBps: Math.round(percentile(rates, 50) * 100) / 100,
      p95Ms: Math.round(
        percentile(
          list.map((t) => t.ms),
          95,
        ),
      ),
    };
  }
  return out;
}

/** The run's failures from its picture transfers (`summarizePictures`) and read-back mismatches. */
export function pictureFindings(
  summary,
  mismatches = 0,
  budgets = PICTURE_BUDGETS,
) {
  const failures = [];
  if (!summary.upload) failures.push("no picture was uploaded");
  else if (summary.upload.mbPerSecond < budgets.uploadMBps)
    failures.push(
      `picture uploads: ${summary.upload.mbPerSecond} MB/s is under ${budgets.uploadMBps} MB/s`,
    );
  if (!summary.download) failures.push("no picture was read back");
  else if (summary.download.mbPerSecond < budgets.downloadMBps)
    failures.push(
      `picture downloads: ${summary.download.mbPerSecond} MB/s is under ${budgets.downloadMBps} MB/s`,
    );
  if (mismatches)
    failures.push(
      `${mismatches} picture(s) read back with other bytes than were uploaded`,
    );
  return failures;
}

/**
 * The server's `request-complete` entries among log lines (one JSON object per line; anything
 * else is skipped), reduced to the fields `summarizeServerLog` reads.
 */
export function requestLogEntries(lines) {
  const entries = [];
  for (const line of lines) {
    if (!line.includes('"request-complete"')) continue;
    try {
      const entry = JSON.parse(line.slice(line.indexOf("{")));
      if (entry?.event === "request-complete")
        entries.push({
          event: entry.event,
          method: entry.method,
          route: entry.route,
          status: entry.status,
          durationMs: entry.durationMs,
          dbStatements: entry.dbStatements,
          dbMs: entry.dbMs,
        });
    } catch {
      // Not JSON: a line the load test skips.
    }
  }
  return entries;
}
