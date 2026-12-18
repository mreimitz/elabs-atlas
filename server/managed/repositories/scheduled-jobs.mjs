import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { RESTORE_TEST_KINDS } from "../restore-test-status.mjs";
import { RESTORE_TEST_ACTION } from "./restores.mjs";

/**
 * Scheduled job days (migration 102, DG-403 contract E2): the last UTC day
 * each daily job ran without failing. The scheduler (daily-jobs.mjs,
 * `createDatabaseJobLedger`) reads the days of its jobs and records a day
 * after a run; a record keeps the later of the stored and the new day, so
 * processes racing on one job leave one value that never moves back.
 */
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NAMES = 64;

// DG-81: the tables whose size the daily telemetry line reports.
const TELEMETRY_TABLES = Object.freeze([
  "revisions",
  "asset_bytes",
  "audit",
  "event_outbox",
]);

const bad = () => {
  throw new StoreError("invalid-input");
};
const name = (value) =>
  typeof value === "string" && NAME.test(value) ? value : bad();
const day = (value) =>
  typeof value === "string" &&
  DAY.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
    ? value
    : bad();

export function scheduledJobRepositories(tx) {
  return {
    scheduledJobs: Object.freeze({
      /** A Map from each named job that ran to its last day (`YYYY-MM-DD`). */
      async lastDays(names) {
        if (!Array.isArray(names) || names.length > MAX_NAMES) bad();
        names.forEach(name);
        if (names.length === 0) return new Map();
        const { rows } = await tx.query(
          "SELECT job, to_char(last_day,'YYYY-MM-DD') AS day FROM scheduled_job_days WHERE job = ANY($1::text[])",
          [names],
        );
        return new Map(rows.map((row) => [row.job, row.day]));
      },
      /** Records `last` as the job's day unless a later one is stored. */
      async record(job, last) {
        tx.write();
        await tx.query(
          "INSERT INTO scheduled_job_days(job,last_day) VALUES($1,$2::date) ON CONFLICT (job) DO UPDATE SET last_day = GREATEST(scheduled_job_days.last_day, EXCLUDED.last_day)",
          [name(job), day(last)],
        );
      },
      /**
       * DG-81: the database's size and, for each telemetry table, its total
       * size (with indexes and TOAST) and PostgreSQL's row estimate from the
       * last ANALYZE (0 before the first). Catalog reads only: no table row
       * is read, so the runtime role needs no grant beyond CONNECT.
       */
      async databaseSizes() {
        const { rows } = await tx.query(
          "SELECT pg_database_size(current_database())::text AS database_bytes, c.relname AS name, pg_total_relation_size(c.oid)::text AS bytes, GREATEST(c.reltuples, 0)::bigint::text AS estimated_rows FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname = ANY($1::text[])",
          [TELEMETRY_TABLES],
        );
        const number = (value) => {
          const parsed = Number(value);
          if (!Number.isSafeInteger(parsed) || parsed < 0)
            throw new StoreError("unavailable");
          return parsed;
        };
        const tables = new Map(
          rows.map((row) => [
            row.name,
            { bytes: number(row.bytes), rows: number(row.estimated_rows) },
          ]),
        );
        if (rows.length === 0 || tables.size !== TELEMETRY_TABLES.length)
          throw new StoreError("unavailable");
        return {
          databaseBytes: number(rows[0].database_bytes),
          tables: Object.fromEntries(
            TELEMETRY_TABLES.map((table) => [table, tables.get(table)]),
          ),
        };
      },
      /**
       * DG-572: how the tenant's restore tests stand, for the daily status
       * line: for each kind whether its newest test failed and when one last
       * passed, and when this database was first set up. Times only: no
       * person and no detail of a test leaves this read.
       */
      async restoreTests(tenantId) {
        requireUuid(tenantId);
        const { rows } = await tx.query(
          `SELECT k.kind,
             COALESCE((array_agg(a.details->>'outcome' ORDER BY a.created_at DESC, a.id DESC))[1]='failed', false) AS failing,
             max(a.created_at) FILTER (WHERE a.details->>'outcome'='passed') AS last_pass_at,
             (SELECT min(applied_at) FROM schema_migrations) AS installed_at
           FROM unnest($3::text[]) AS k(kind)
           LEFT JOIN audit a ON a.resource_id=$1 AND a.action=$2 AND a.details->>'kind'=k.kind
           GROUP BY k.kind`,
          [tenantId, RESTORE_TEST_ACTION, RESTORE_TEST_KINDS],
        );
        return {
          installedAt: rows[0].installed_at,
          ...Object.fromEntries(
            rows.map((r) => [
              r.kind,
              { failing: r.failing, lastPassAt: r.last_pass_at },
            ]),
          ),
        };
      },
    }),
  };
}
