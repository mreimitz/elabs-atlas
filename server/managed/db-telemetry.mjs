/**
 * DG-81 (supervisor decision 2026-11-30): the daily database telemetry line.
 *
 * Runs as the daily job "db-telemetry" (composition.mjs), at start and once
 * per UTC day through the scheduler and its per-day job ledger, never on a
 * request. It reads the database's size and, for revisions, uploaded image
 * bytes, the audit table and the change outbox, each table's total size and
 * PostgreSQL's row estimate (catalog reads only, `tx.scheduledJobs
 * .databaseSizes`), and writes one `db-telemetry` log line.
 *
 * The line carries sizes and counts only: never a document title, a person,
 * an ID or any text from a row. `DB_TELEMETRY_KEYS` is its exact key list
 * (scripts/tests/managed-db-telemetry.test.mjs). Workspace query and alert:
 * docs/managed-deployment.md, "Monitoring and alerts".
 */
export const DB_TELEMETRY_KEYS = Object.freeze([
  "event",
  "databaseBytes",
  "revisionBytes",
  "revisionRows",
  "uploadBytes",
  "uploadRows",
  "auditBytes",
  "auditRows",
  "outboxBytes",
  "outboxRows",
]);

const count = (value) => {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new TypeError("Invalid database telemetry.");
  return value;
};

export async function recordDatabaseTelemetry({ store, log }) {
  if (typeof store?.read !== "function" || typeof log !== "function")
    throw new TypeError("Invalid database telemetry.");
  const sizes = await store.read((tx) => tx.scheduledJobs.databaseSizes());
  const { revisions, asset_bytes, audit, event_outbox } = sizes?.tables ?? {};
  log({
    event: "db-telemetry",
    databaseBytes: count(sizes?.databaseBytes),
    revisionBytes: count(revisions?.bytes),
    revisionRows: count(revisions?.rows),
    uploadBytes: count(asset_bytes?.bytes),
    uploadRows: count(asset_bytes?.rows),
    auditBytes: count(audit?.bytes),
    auditRows: count(audit?.rows),
    outboxBytes: count(event_outbox?.bytes),
    outboxRows: count(event_outbox?.rows),
  });
  return {};
}
