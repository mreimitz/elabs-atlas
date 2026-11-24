/**
 * DG-339 / DG-62: the pure parts of the hosted load test (scripts/load-managed.mjs). No I/O:
 * percentiles, the per-route summary, the cross-user leak check, the data-loss check and the
 * verdict over a run's recorded results, plus the small control helpers the script runs its
 * phases with. Unit-tested by scripts/tests/load-managed-checks.test.mjs.
 */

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
    return { origin: event.origin };
  if (event?.event === "dev-managed-failed")
    return { failed: String(event.message ?? "no message") };
  return null;
}

/**
 * Where the load test runs: `--ephemeral` starts its own throwaway server and database and
 * takes the origin from it, so it cannot also name one; otherwise `--origin` names a running
 * server. There is no default: the `pnpm dev` port is the server someone works in, and a run
 * writes into its database. Throws when neither or both are given.
 */
export function loadTarget({ ephemeral, origin }) {
  if (ephemeral && origin !== undefined)
    throw new Error(
      "--ephemeral starts its own server and takes its origin from it: leave out --origin",
    );
  if (!ephemeral && origin === undefined)
    throw new Error(
      "name the server: --ephemeral (a throwaway server of its own) or --origin http://localhost:<port> (a running server whose database the run writes into)",
    );
  return ephemeral
    ? { ephemeral: true, origin: null }
    : { ephemeral: false, origin };
}
