import { StoreError } from "./store-errors.mjs";

/**
 * Connection, TLS and timeout validation shared by the runtime store
 * (postgres.mjs) and the backup store (backup-store.mjs), so both accept
 * exactly the same configuration. Import-free apart from the store error
 * type, so the backup does not load the runtime store and its repositories.
 */
function bounded(value, fallback, min, max) {
  const result = value ?? fallback;
  if (!Number.isInteger(result) || result < min || result > max)
    throw new StoreError("invalid-store-config");
  return result;
}
/**
 * Validated pg.Pool options, or null without a connection.
 */
export function postgresPoolOptions({
  connectionString,
  connection,
  passwordProvider,
  ssl = { rejectUnauthorized: true },
  poolMax,
  timeouts = {},
} = {}) {
  if (
    connectionString !== undefined &&
    (typeof connectionString !== "string" ||
      !/^postgres(?:ql)?:\/\//.test(connectionString))
  )
    throw new StoreError("invalid-store-config");
  let connectionUrl;
  if (connectionString) {
    try {
      connectionUrl = new URL(connectionString);
    } catch {
      throw new StoreError("invalid-store-config");
    }
    if (
      !connectionUrl.hostname ||
      !connectionUrl.username ||
      connectionUrl.pathname.length < 2
    )
      throw new StoreError("invalid-store-config");
  }
  // pg merges every URL query parameter over explicit configuration. Keep all
  // connection/timing/TLS options in the validated structured API instead.
  if (connectionUrl?.searchParams.size)
    throw new StoreError("invalid-store-config");
  if (
    ssl !== false &&
    (typeof ssl !== "object" || ssl === null || ssl.rejectUnauthorized !== true)
  )
    throw new StoreError("invalid-store-config");
  if (connectionString && connection)
    throw new StoreError("invalid-store-config");
  if (
    connection &&
    (!connection.host ||
      !connection.user ||
      !connection.database ||
      typeof passwordProvider !== "function" ||
      !Number.isInteger(connection.port ?? 5432))
  )
    throw new StoreError("invalid-store-config");
  if (
    ssl === false &&
    (connectionString || connection) &&
    !["127.0.0.1", "localhost", "[::1]", "::1"].includes(
      connectionString ? connectionUrl.hostname : connection.host,
    )
  )
    throw new StoreError("invalid-store-config");
  const connectionOptions = connectionString
    ? { connectionString }
    : connection
      ? {
          host: connection.host,
          port: connection.port ?? 5432,
          database: connection.database,
          user: connection.user,
          password: passwordProvider,
        }
      : null;
  const statement = bounded(timeouts.statementMs, 5000, 1, 60000);
  const lock = bounded(timeouts.lockMs, 2000, 1, 30000);
  const idle = bounded(timeouts.idleTransactionMs, 10000, 1, 60000);
  return connectionOptions
    ? {
        ...connectionOptions,
        ssl,
        max: bounded(poolMax, 10, 1, 50),
        connectionTimeoutMillis: bounded(timeouts.connectMs, 3000, 1, 30000),
        // A new connection to the hosted database costs a TLS handshake and,
        // with a password provider, a token, which the first requests after
        // 30 quiet seconds paid (production 2026-10-22). Idle connections
        // now stay for 10 minutes, and TCP keepalive keeps the network path
        // from dropping them meanwhile.
        idleTimeoutMillis: bounded(timeouts.poolIdleMs, 600000, 1, 3600000),
        keepAlive: true,
        keepAliveInitialDelayMillis: 60000,
        statement_timeout: statement,
        lock_timeout: lock,
        idle_in_transaction_session_timeout: idle,
      }
    : null;
}
