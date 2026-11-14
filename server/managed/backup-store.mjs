import pg from "pg";
import { postgresPoolOptions } from "./postgres-options.mjs";
import { StoreError, storeError } from "./store-errors.mjs";

/**
 * Database access of the nightly backup. Backup-only: never staged into the
 * runtime image (BACKUP_ONLY_MODULES in scripts/build-managed.mjs) and never
 * imported by a route, composition, MCP or identity module.
 *
 * It connects with the dedicated backup database credential (the
 * `atlas_backup` role, infra/azure/sql/30-backup-role.sql), not as a person,
 * and validates the connection exactly like the runtime store. It takes no
 * policy lock (the role has no UPDATE right, which SELECT ... FOR SHARE
 * would need) and offers three short transaction kinds:
 *
 * - snapshot(fn): REPEATABLE READ READ ONLY, one consistent view;
 * - read(fn): READ ONLY;
 * - write(fn): read-write, used only to record the backup run.
 *
 * Callbacks receive `{query(sql, values)}`. Statements run with the extended
 * protocol (exactly one statement each) and the same statement, lock and
 * idle-in-transaction timeouts as the runtime store.
 */
const BEGIN = Object.freeze({
  snapshot: "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
  read: "BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY",
  write: "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE",
});

/** Missing grants and an unknown schema get their own codes; the rest map like the runtime store. */
export function backupStoreError(error) {
  if (error instanceof StoreError) return error;
  if (error?.code === "42501") return new StoreError("backup-grant-missing");
  if (["42P01", "42703"].includes(error?.code))
    return new StoreError("backup-schema-unsupported");
  return storeError(error);
}

export function createBackupStore(options = {}) {
  const poolOptions = postgresPoolOptions({
    ...options,
    poolMax: options.poolMax ?? 2,
  });
  if (!poolOptions) throw new StoreError("invalid-store-config");
  const pool = new pg.Pool({
    ...poolOptions,
    application_name: "atlas-backup",
  });
  // Pool errors contain infrastructure details; keep them out of logs.
  pool.on("error", () => {});
  let closed = false;
  async function run(kind, fn) {
    if (closed) throw new StoreError("store-unavailable");
    let client,
      active = true,
      discard = false;
    try {
      client = await pool.connect();
      await client.query(BEGIN[kind]);
      const tx = Object.freeze({
        async query(sql, values = []) {
          if (!active) throw new StoreError("transaction-closed");
          if (
            typeof sql !== "string" ||
            !/^\s*(SELECT|INSERT|WITH)\b/i.test(sql)
          )
            throw new StoreError("invalid-input");
          return client.query({ text: sql, values, queryMode: "extended" });
        },
      });
      const value = await fn(tx);
      active = false;
      await client.query("COMMIT");
      return value;
    } catch (error) {
      active = false;
      if (client)
        try {
          await client.query("ROLLBACK");
        } catch {
          discard = true;
        }
      throw backupStoreError(error);
    } finally {
      active = false;
      client?.release(discard);
    }
  }
  return Object.freeze({
    snapshot: (fn) => run("snapshot", fn),
    read: (fn) => run("read", fn),
    write: (fn) => run("write", fn),
    async close() {
      closed = true;
      await pool.end();
    },
  });
}
