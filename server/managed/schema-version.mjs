/**
 * The one database schema version this build supports: the number of the
 * last migration in server/managed/migrations/. The runtime store's readiness
 * (postgres.mjs) and the backup export (backup-export-services.mjs) both
 * refuse any other version. Kept in its own import-free module so the backup
 * does not load the runtime store and its repositories.
 */
export const SUPPORTED_SCHEMA_VERSION = 110;
