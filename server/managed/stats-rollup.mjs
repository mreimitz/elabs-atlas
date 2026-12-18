import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import {
  createAdministratorAuthority,
  loadAdministrationFacts,
  requireUuid,
} from "./facts.mjs";
import { evaluateAdministration } from "./policy.mjs";
import { validateManagedModel } from "./projections.mjs";
import { DEFAULT_WINDOW, parseWindow } from "./view-services.mjs";
import { savedByPersonSql } from "./repositories/chart-conversions.mjs";

/**
 * DG-217: collaboration statistics. Daily totals per asset
 * (`stats_asset_daily`), per person (`stats_user_daily`, what the person did)
 * and for the platform (`stats_platform_daily`), rolled up once per
 * completed UTC day; `stats_rollup_days` marks a day as complete. The
 * sources and their exact columns are documented in the migration that
 * creates the tables (`collaboration-stats`).
 *
 * Rolling up (`rollupDay`, `ensureDays`, `catchUp`):
 * - A day is rolled up in one transaction: a transaction advisory lock on
 *   the day, DELETE of its rows in the three tables and the marker, then
 *   INSERT from the sources. Running it again gives the same rows.
 * - `ensureDays(from, to)` rolls up every completed day (before today, UTC,
 *   on the service clock) in the range that has no marker, at most
 *   `STATS_MAX_DAYS` back, `ROLLUP_CHUNK_DAYS` days per transaction. Each
 *   transaction locks its days in order and checks the markers again under
 *   the locks, so two processes never roll up one day twice at once.
 * - `catchUp()` is the daily job: every missing day of the last
 *   `STATS_MAX_DAYS` days.
 *
 * Reading (`assetActivity`, `personalActivity`, `platformStatistics`):
 * - The window is `Nd` (1 to 365, default 30d): the N UTC days ending today,
 *   oldest first, every day present (zeros where nothing happened).
 * - Past days come from the rollup; the routes ensure the window's missing
 *   days first, and a day still without a marker (a concurrent or failed
 *   rollup) is computed live. Today is always computed live, with the same
 *   statements the rollup inserts from.
 * - Totals add the days, except the distinct counts (`uniqueViewers`,
 *   `assetsViewed`, `activeUsers`), which count distinct people or assets
 *   over the whole window from the sources.
 * - The owner's own draft views (`asset_views.own`) are never counted.
 *
 * Access: an asset's activity is authorized exactly as its views (DG-205
 * `forDocument`: reading the head with the authoring rule or the current
 * publication; anything else is `not-found`), and `readers` is exactly that
 * answer's readers list (owners and folder owners only). A caller who reads
 * only the current publication (no head access) gets the views but not the
 * counts of draft work (`commentsCreated`, `commentsResolved`, `revisions`:
 * absent from every day and from the totals, and from the CSV). A person's own
 * activity needs only their session. Platform statistics need current
 * administrator evidence (`admin.statistics.read`); anyone else gets
 * `not-found`. No audit row: these are reads.
 */
export const STATS_MAX_DAYS = 365;
export const ROLLUP_CHUNK_DAYS = 31;
export const STATISTICS_ACTION = "admin.statistics.read";
const DAY_MS = 86400000;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

const invalid = () => new StoreError("invalid-input");

/** The UTC calendar day (`YYYY-MM-DD`) of a time (Date or epoch milliseconds). */
export function utcDay(at) {
  const time = at instanceof Date ? at.getTime() : at;
  if (!Number.isFinite(time)) throw invalid();
  return new Date(time).toISOString().slice(0, 10);
}

/** 00:00Z of a `YYYY-MM-DD` day, as epoch milliseconds; anything else is invalid-input. */
export function dayStart(day) {
  const m = typeof day === "string" ? DAY.exec(day) : null;
  if (!m) throw invalid();
  const time = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!Number.isFinite(time) || utcDay(time) !== day) throw invalid();
  return time;
}

/** The day `n` days after (`n` < 0: before) `day`. */
export function addDays(day, n) {
  if (!Number.isSafeInteger(n)) throw invalid();
  return utcDay(dayStart(day) + n * DAY_MS);
}

/** Every day from `from` to `to`, both included, oldest first (empty when `to` is before `from`). */
export function daysBetween(from, to) {
  const start = dayStart(from),
    end = dayStart(to),
    out = [];
  for (let time = start; time <= end; time += DAY_MS) out.push(utcDay(time));
  return out;
}

/** The `days` UTC days ending with the day of `now`, oldest first. */
export function windowDays(now, days) {
  if (!Number.isSafeInteger(days) || days < 1 || days > STATS_MAX_DAYS)
    throw invalid();
  const today = utcDay(now);
  return daysBetween(addDays(today, 1 - days), today);
}

/** Daily metrics of each scope, in stored (and CSV) order. */
export const STATS_METRICS = Object.freeze({
  asset: Object.freeze([
    "views_user",
    "views_mcp",
    "unique_viewers",
    "comments_created",
    "comments_resolved",
    "revisions",
  ]),
  user: Object.freeze([
    "views_user",
    "views_mcp",
    "assets_viewed",
    "comments_created",
    "comments_resolved",
    "revisions",
  ]),
  platform: Object.freeze([
    "views_user",
    "views_mcp",
    "unique_viewers",
    "active_users",
    "comments_created",
    "comments_resolved",
    "revisions",
  ]),
});
/** Metrics that count distinct people or assets: their window total is not a sum. */
const DISTINCT = Object.freeze({
  asset: ["unique_viewers"],
  user: ["assets_viewed"],
  platform: ["unique_viewers", "active_users"],
});
/**
 * Metrics of draft work: shown only to a caller who may read the head
 * (publication-only Readers never saw draft activity before DG-217).
 */
export const HEAD_METRICS = Object.freeze({
  asset: Object.freeze(["comments_created", "comments_resolved", "revisions"]),
});
const camel = (name) => name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/**
 * CSV header of a scope: `date` and the metrics; without head access, the
 * scope's draft-work metrics are left out.
 */
export const csvColumns = (scope, { head = true } = {}) => [
  "date",
  ...STATS_METRICS[scope].filter(
    (m) => head || !(HEAD_METRICS[scope] ?? []).includes(m),
  ),
];

/** Removes the draft-work metrics from an answer's days and totals. */
function withoutHeadMetrics(scope, body) {
  for (const m of HEAD_METRICS[scope] ?? []) {
    for (const day of body.days) delete day[camel(m)];
    delete body.totals[camel(m)];
  }
  return body;
}

/**
 * One activity answer as CSV (RFC 4180, CRLF): the header row and one row
 * per day, oldest first. Every value is a date or a whole number, so no
 * cell needs quoting and none can start a spreadsheet formula. An answer
 * whose totals lack a draft-work metric (no head access) leaves all of
 * them out.
 */
export function activityCsv(scope, body) {
  if (!STATS_METRICS[scope] || !Array.isArray(body?.days)) throw invalid();
  const head = !(HEAD_METRICS[scope] ?? []).some(
    (m) => body.totals && !(camel(m) in body.totals),
  );
  const columns = csvColumns(scope, { head });
  const lines = [columns.join(",")];
  for (const day of body.days) {
    if (!DAY.test(day.date)) throw invalid();
    const cells = [day.date];
    for (const metric of columns.slice(1)) {
      const value = day[camel(metric)];
      if (!Number.isSafeInteger(value) || value < 0) throw invalid();
      cells.push(String(value));
    }
    lines.push(cells.join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

const dayOf = (column) => `(${column} AT TIME ZONE 'UTC')::date`;
const range = (column) =>
  `${column} >= $1::timestamptz AND ${column} < $2::timestamptz`;
const keyed = (column) => ` AND ($3::uuid IS NULL OR ${column} = $3::uuid)`;

/**
 * Per day and asset over [$1, $2), for every asset or only $3. The rollup
 * inserts from it and the live day selects from it.
 */
const ASSET_DAILY = `WITH v AS (
    SELECT ${dayOf("started_at")} AS day, document_id AS key,
           (count(*) FILTER (WHERE channel = 'user'))::int AS views_user,
           (count(*) FILTER (WHERE channel = 'mcp'))::int AS views_mcp,
           count(DISTINCT viewer_id)::int AS unique_viewers
      FROM public.asset_views
     WHERE own = false AND ${range("started_at")}${keyed("document_id")}
     GROUP BY 1, 2
  ), c AS (
    SELECT ${dayOf("e.created_at")} AS day, t.document_id AS key, count(*)::int AS n
      FROM public.comment_entries e
      JOIN public.comment_threads t ON t.id = e.thread_id
     WHERE ${range("e.created_at")}${keyed("t.document_id")}
     GROUP BY 1, 2
  ), r AS (
    SELECT ${dayOf("resolved_at")} AS day, document_id AS key, count(*)::int AS n
      FROM public.comment_threads
     WHERE status = 'resolved' AND ${range("resolved_at")}${keyed("document_id")}
     GROUP BY 1, 2
  ), w AS (
    SELECT ${dayOf("created_at")} AS day, document_id AS key, count(*)::int AS n
      FROM public.revisions w
     WHERE ${savedByPersonSql("w")} AND ${range("created_at")}${keyed("document_id")}
     GROUP BY 1, 2
  ), k AS (
    SELECT day, key FROM v UNION SELECT day, key FROM c
    UNION SELECT day, key FROM r UNION SELECT day, key FROM w
  )
  SELECT to_char(k.day, 'YYYY-MM-DD') AS day, k.key,
         COALESCE(v.views_user, 0) AS views_user,
         COALESCE(v.views_mcp, 0) AS views_mcp,
         COALESCE(v.unique_viewers, 0) AS unique_viewers,
         COALESCE(c.n, 0) AS comments_created,
         COALESCE(r.n, 0) AS comments_resolved,
         COALESCE(w.n, 0) AS revisions
    FROM k
    LEFT JOIN v ON v.day = k.day AND v.key = k.key
    LEFT JOIN c ON c.day = k.day AND c.key = k.key
    LEFT JOIN r ON r.day = k.day AND r.key = k.key
    LEFT JOIN w ON w.day = k.day AND w.key = k.key`;

/** Per day and person (what they did) over [$1, $2), for everyone or only $3. */
const USER_DAILY = `WITH v AS (
    SELECT ${dayOf("started_at")} AS day, viewer_id AS key,
           (count(*) FILTER (WHERE channel = 'user'))::int AS views_user,
           (count(*) FILTER (WHERE channel = 'mcp'))::int AS views_mcp,
           count(DISTINCT document_id)::int AS assets_viewed
      FROM public.asset_views
     WHERE own = false AND ${range("started_at")}${keyed("viewer_id")}
     GROUP BY 1, 2
  ), c AS (
    SELECT ${dayOf("created_at")} AS day, author_id AS key, count(*)::int AS n
      FROM public.comment_entries
     WHERE ${range("created_at")}${keyed("author_id")}
     GROUP BY 1, 2
  ), r AS (
    SELECT ${dayOf("resolved_at")} AS day, resolved_by AS key, count(*)::int AS n
      FROM public.comment_threads
     WHERE status = 'resolved' AND ${range("resolved_at")}${keyed("resolved_by")}
     GROUP BY 1, 2
  ), w AS (
    SELECT ${dayOf("created_at")} AS day, actor_id AS key, count(*)::int AS n
      FROM public.revisions w
     WHERE ${savedByPersonSql("w")} AND ${range("created_at")}${keyed("actor_id")}
     GROUP BY 1, 2
  ), k AS (
    SELECT day, key FROM v UNION SELECT day, key FROM c
    UNION SELECT day, key FROM r UNION SELECT day, key FROM w
  )
  SELECT to_char(k.day, 'YYYY-MM-DD') AS day, k.key,
         COALESCE(v.views_user, 0) AS views_user,
         COALESCE(v.views_mcp, 0) AS views_mcp,
         COALESCE(v.assets_viewed, 0) AS assets_viewed,
         COALESCE(c.n, 0) AS comments_created,
         COALESCE(r.n, 0) AS comments_resolved,
         COALESCE(w.n, 0) AS revisions
    FROM k
    LEFT JOIN v ON v.day = k.day AND v.key = k.key
    LEFT JOIN c ON c.day = k.day AND c.key = k.key
    LEFT JOIN r ON r.day = k.day AND r.key = k.key
    LEFT JOIN w ON w.day = k.day AND w.key = k.key`;

/** Who did anything over [$1, $2): one row per day and person. */
const ACTIVE_PEOPLE = `SELECT ${dayOf("started_at")} AS day, viewer_id AS who
      FROM public.asset_views WHERE own = false AND ${range("started_at")}
    UNION SELECT ${dayOf("created_at")}, author_id
      FROM public.comment_entries WHERE ${range("created_at")}
    UNION SELECT ${dayOf("resolved_at")}, resolved_by
      FROM public.comment_threads WHERE status = 'resolved' AND ${range("resolved_at")}
    UNION SELECT ${dayOf("created_at")}, actor_id
      FROM public.revisions w WHERE ${savedByPersonSql("w")} AND ${range("created_at")}`;

/** Per day for the platform over [$1, $2). Every day with activity has an active person. */
const PLATFORM_DAILY = `WITH v AS (
    SELECT ${dayOf("started_at")} AS day,
           (count(*) FILTER (WHERE channel = 'user'))::int AS views_user,
           (count(*) FILTER (WHERE channel = 'mcp'))::int AS views_mcp,
           count(DISTINCT viewer_id)::int AS unique_viewers
      FROM public.asset_views
     WHERE own = false AND ${range("started_at")}
     GROUP BY 1
  ), c AS (
    SELECT ${dayOf("created_at")} AS day, count(*)::int AS n
      FROM public.comment_entries WHERE ${range("created_at")} GROUP BY 1
  ), r AS (
    SELECT ${dayOf("resolved_at")} AS day, count(*)::int AS n
      FROM public.comment_threads
     WHERE status = 'resolved' AND ${range("resolved_at")} GROUP BY 1
  ), w AS (
    SELECT ${dayOf("created_at")} AS day, count(*)::int AS n
      FROM public.revisions w WHERE ${savedByPersonSql("w")} AND ${range("created_at")} GROUP BY 1
  ), a AS (
    SELECT day, count(*)::int AS n FROM (${ACTIVE_PEOPLE}) p GROUP BY day
  )
  SELECT to_char(a.day, 'YYYY-MM-DD') AS day,
         COALESCE(v.views_user, 0) AS views_user,
         COALESCE(v.views_mcp, 0) AS views_mcp,
         COALESCE(v.unique_viewers, 0) AS unique_viewers,
         a.n AS active_users,
         COALESCE(c.n, 0) AS comments_created,
         COALESCE(r.n, 0) AS comments_resolved,
         COALESCE(w.n, 0) AS revisions
    FROM a
    LEFT JOIN v ON v.day = a.day
    LEFT JOIN c ON c.day = a.day
    LEFT JOIN r ON r.day = a.day
    LEFT JOIN w ON w.day = a.day`;

/** The distinct counts over [$1, $2) (the window), from the sources. */
const DISTINCT_SQL = Object.freeze({
  asset: `SELECT count(DISTINCT viewer_id)::int AS unique_viewers
      FROM public.asset_views
     WHERE own = false AND document_id = $3::uuid AND ${range("started_at")}`,
  user: `SELECT count(DISTINCT document_id)::int AS assets_viewed
      FROM public.asset_views
     WHERE own = false AND viewer_id = $3::uuid AND ${range("started_at")}`,
  platform: `SELECT
      (SELECT count(DISTINCT viewer_id) FROM public.asset_views
        WHERE own = false AND ${range("started_at")})::int AS unique_viewers,
      (SELECT count(*) FROM (SELECT DISTINCT who FROM (${ACTIVE_PEOPLE}) p) q)::int AS active_users`,
});

const DAILY_SQL = Object.freeze({
  asset: ASSET_DAILY,
  user: USER_DAILY,
  platform: PLATFORM_DAILY,
});

/** The stored rows of a scope for days in [$1, $2) (dates), for one key ($3). */
const STORED_SQL = Object.freeze({
  asset: `SELECT to_char(day, 'YYYY-MM-DD') AS day, ${STATS_METRICS.asset.join(", ")}
      FROM public.stats_asset_daily
     WHERE day >= $1::date AND day < $2::date AND document_id = $3::uuid`,
  user: `SELECT to_char(day, 'YYYY-MM-DD') AS day, ${STATS_METRICS.user.join(", ")}
      FROM public.stats_user_daily
     WHERE day >= $1::date AND day < $2::date AND subject_id = $3::uuid`,
  platform: `SELECT to_char(day, 'YYYY-MM-DD') AS day, ${STATS_METRICS.platform.join(", ")}
      FROM public.stats_platform_daily
     WHERE day >= $1::date AND day < $2::date`,
});

const iso = (time) => new Date(time).toISOString();

/**
 * Replaces one completed day's rows inside the caller's transaction, which
 * holds the day's advisory lock.
 */
async function writeDay(tx, day, rolledAt) {
  const from = iso(dayStart(day)),
    to = iso(dayStart(day) + DAY_MS);
  await tx.query(`DELETE FROM public.stats_asset_daily WHERE day = $1::date`, [
    day,
  ]);
  await tx.query(`DELETE FROM public.stats_user_daily WHERE day = $1::date`, [
    day,
  ]);
  await tx.query(
    `DELETE FROM public.stats_platform_daily WHERE day = $1::date`,
    [day],
  );
  await tx.query(`DELETE FROM public.stats_rollup_days WHERE day = $1::date`, [
    day,
  ]);
  await tx.query(
    `INSERT INTO public.stats_asset_daily
            (day, document_id, ${STATS_METRICS.asset.join(", ")})
     SELECT s.day::date, s.key, ${STATS_METRICS.asset.map((m) => `s.${m}`).join(", ")}
       FROM (${ASSET_DAILY}) s`,
    [from, to, null],
  );
  await tx.query(
    `INSERT INTO public.stats_user_daily
            (day, subject_id, ${STATS_METRICS.user.join(", ")})
     SELECT s.day::date, s.key, ${STATS_METRICS.user.map((m) => `s.${m}`).join(", ")}
       FROM (${USER_DAILY}) s`,
    [from, to, null],
  );
  await tx.query(
    `INSERT INTO public.stats_platform_daily
            (day, ${STATS_METRICS.platform.join(", ")})
     SELECT s.day::date, ${STATS_METRICS.platform.map((m) => `s.${m}`).join(", ")}
       FROM (${PLATFORM_DAILY}) s`,
    [from, to],
  );
  await tx.query(
    `INSERT INTO public.stats_rollup_days (day, rolled_at)
     VALUES ($1::date, $2::timestamptz)`,
    [day, iso(rolledAt)],
  );
}

const lockDay = (tx, day) =>
  tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
    `stats-day:${day}`,
  ]);

async function markedDays(tx, from, toExclusive) {
  const { rows } = await tx.query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day FROM public.stats_rollup_days
      WHERE day >= $1::date AND day < $2::date`,
    [from, toExclusive],
  );
  return new Set(rows.map((r) => r.day));
}

const metricsOf = (scope, row) =>
  Object.fromEntries(
    STATS_METRICS[scope].map((m) => [m, Number(row?.[m] ?? 0)]),
  );

export function createStatsServices(config) {
  const c = config.context ?? createServiceContext(config);
  const views = config.views;
  if (
    typeof views?.forDocument !== "function" ||
    typeof views?.readable !== "function"
  )
    throw new Error("Statistics require the view services.");
  const administrators = createAdministratorAuthority({
    tenantId: c.settings.tenantId,
    groupEvidence: config.administratorEvidence,
  });
  const today = () => utcDay(c.clock());

  /** Rolls up one completed day (before today, at most STATS_MAX_DAYS back). */
  async function rollupDay(day) {
    dayStart(day);
    const now = c.clock();
    if (day >= utcDay(now) || day < addDays(utcDay(now), -STATS_MAX_DAYS))
      throw invalid();
    await c.store.transaction(async (tx) => {
      await lockDay(tx, day);
      await writeDay(tx, day, now);
    });
    return { day };
  }

  /**
   * Rolls up every completed day in [from, to] (inclusive) without a marker.
   * Days from today on and days more than STATS_MAX_DAYS back are skipped.
   * Returns `{ rolled }`, the number of days rolled up here.
   */
  async function ensureDays(from, to) {
    dayStart(from);
    dayStart(to);
    const now = c.clock(),
      current = utcDay(now),
      first = [from, addDays(current, -STATS_MAX_DAYS)].sort()[1],
      last = [to, addDays(current, -1)].sort()[0];
    if (last < first) return { rolled: 0 };
    const present = await c.store.read((tx) =>
      markedDays(tx, first, addDays(last, 1)),
    );
    const missing = daysBetween(first, last).filter((d) => !present.has(d));
    let rolled = 0;
    for (let at = 0; at < missing.length; at += ROLLUP_CHUNK_DAYS) {
      const chunk = missing.slice(at, at + ROLLUP_CHUNK_DAYS);
      rolled += await c.store.transaction(async (tx) => {
        // In day order, so overlapping runs wait instead of deadlocking.
        for (const day of chunk) await lockDay(tx, day);
        const done = await markedDays(tx, chunk[0], addDays(chunk.at(-1), 1));
        let n = 0;
        for (const day of chunk)
          if (!done.has(day)) {
            await writeDay(tx, day, now);
            n++;
          }
        return n;
      });
    }
    return { rolled };
  }

  /** The daily job: every missing completed day of the last STATS_MAX_DAYS days. */
  const catchUp = () =>
    ensureDays(addDays(today(), -STATS_MAX_DAYS), addDays(today(), -1));

  /** Rolls up the window's missing past days before it is read. */
  const ensureWindow = (days) =>
    ensureDays(addDays(today(), 1 - days), addDays(today(), -1));

  /**
   * The window of one scope, in the caller's read transaction: past days
   * from the rollup, days without a marker and today live.
   */
  async function series(tx, scope, key, now, days) {
    const list = windowDays(now, days),
      first = list[0],
      current = list.at(-1),
      end = addDays(current, 1),
      args = scope === "platform" ? [] : [key];
    const marked = await markedDays(tx, first, current);
    const byDay = new Map();
    const { rows: stored } = await tx.query(STORED_SQL[scope], [
      first,
      current,
      ...args,
    ]);
    for (const row of stored)
      if (marked.has(row.day)) byDay.set(row.day, metricsOf(scope, row));
    const live = list.find((d) => d === current || !marked.has(d));
    const { rows: computed } = await tx.query(DAILY_SQL[scope], [
      iso(dayStart(live)),
      iso(dayStart(end)),
      ...args,
    ]);
    for (const row of computed)
      if (row.day === current || !marked.has(row.day))
        byDay.set(row.day, metricsOf(scope, row));
    const { rows: distinct } = await tx.query(DISTINCT_SQL[scope], [
      iso(dayStart(first)),
      iso(dayStart(end)),
      ...args,
    ]);
    const totals = {};
    for (const m of STATS_METRICS[scope])
      totals[camel(m)] = DISTINCT[scope].includes(m)
        ? Number(distinct[0]?.[m] ?? 0)
        : 0;
    const out = list.map((date) => {
      const metrics = byDay.get(date) ?? metricsOf(scope, null),
        day = { date };
      for (const m of STATS_METRICS[scope]) {
        day[camel(m)] = metrics[m];
        if (!DISTINCT[scope].includes(m)) totals[camel(m)] += metrics[m];
      }
      return day;
    });
    return { days: out, totals };
  }

  /** Current administrator evidence for `admin.statistics.read`, else not-found. */
  async function administrator(tx, actor) {
    const state = await c.authenticate(tx, actor);
    const facts = await loadAdministrationFacts(tx, {
      tenantId: c.settings.tenantId,
      actor,
      now: state.now,
      action: STATISTICS_ACTION,
      authority: administrators,
      readBudget: state.readBudget,
      subjectId: null,
      countAdministrators: false,
    });
    const decision = evaluateAdministration({
      actor,
      action: STATISTICS_ACTION,
      facts,
      now: state.now,
    });
    // As the administration services map their denials.
    if (!decision.allowed)
      throw new StoreError(
        decision.code === "authentication-required"
          ? "authentication-required"
          : ["gate-closed", "forbidden", "not-found"].includes(decision.code)
            ? "not-found"
            : "unavailable",
      );
    return state;
  }

  return Object.freeze({
    rollupDay,
    ensureDays,
    catchUp,

    /** GET /api/v1/documents/{documentId}/activity → AssetActivity. */
    async assetActivity({ actor, documentId, window = DEFAULT_WINDOW }) {
      requireUuid(documentId);
      const { window: label, days } = parseWindow(window);
      // The DG-205 rule decides access; its readers list is passed on as is,
      // and without head access the counts of draft work are left out.
      const viewed = await views.forDocument({
        actor,
        documentId,
        window: label,
      });
      await ensureWindow(days);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const found = await views.readable(tx, actor, state, documentId);
        if (!found) throw new StoreError("not-found");
        const body = {
          documentId,
          window: label,
          ...(await series(tx, "asset", documentId, state.now, days)),
        };
        if (found.head !== true) withoutHeadMetrics("asset", body);
        if (viewed.readers) body.readers = viewed.readers;
        return validateManagedModel("AssetActivity", body);
      });
    },

    /** GET /api/v1/me/activity → PersonalActivity: what the signed-in person did. */
    async personalActivity({ actor, window = DEFAULT_WINDOW }) {
      const { window: label, days } = parseWindow(window);
      await c.store.read((tx) => c.authenticate(tx, actor));
      await ensureWindow(days);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        return validateManagedModel("PersonalActivity", {
          window: label,
          ...(await series(tx, "user", actor.id, state.now, days)),
        });
      });
    },

    /** GET /api/v1/admin/statistics → PlatformStatistics (administrators only). */
    async platformStatistics({ actor, window = DEFAULT_WINDOW }) {
      const { window: label, days } = parseWindow(window);
      await c.store.read((tx) => administrator(tx, actor));
      await ensureWindow(days);
      return c.store.read(async (tx) => {
        const state = await administrator(tx, actor);
        return validateManagedModel("PlatformStatistics", {
          window: label,
          ...(await series(tx, "platform", null, state.now, days)),
        });
      });
    },
  });
}
