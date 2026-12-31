import pg from "pg";
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import {
  SUPPORTED_SCHEMA_VERSION,
  schemaServable,
  schemaStateColumns,
} from "../server/managed/schema-version.mjs";

/**
 * Database roles and grants of a managed Atlas deployment (docs/managed-deployment.md).
 *
 * Two explicit phases, both idempotent:
 *
 *   --phase roles   before the first migration (and to rotate a password):
 *                   connects as the PostgreSQL server administrator, creates
 *                   or corrects the login roles atlas_migrator, atlas_runtime
 *                   and atlas_backup, lets the administrator SET ROLE to the
 *                   migrator, creates the application database owned by the
 *                   migrator (or transfers it), and checks every password by
 *                   logging in with it. It also creates or corrects the
 *                   NOLOGIN group role atlas_audit_reader (DG-81).
 *   --phase grants  after every migration: as the administrator, ensure
 *                   atlas_audit_reader exists (a release runs only this
 *                   phase, so a deployment gains the role on its next
 *                   release), then SET ROLE
 *                   atlas_migrator (the owner of every schema object) and
 *                   apply infra/azure/sql/*.sql in name order in one
 *                   transaction, then check the result.
 *
 * Designed for Azure Database for PostgreSQL flexible server, whose server
 * administrator is not a superuser but a CREATEROLE/CREATEDB member of
 * azure_pg_admin. PostgreSQL 16 gives a CREATEROLE role that creates a role
 * only ADMIN OPTION on it (no SET, no INHERIT), which is enough to change its
 * attributes and password; to create a database owned by the migrator, to
 * transfer one, and to act as the migrator in the grants phase it must also
 * be able to SET ROLE to it, so the roles phase grants the administrator
 * membership in atlas_migrator WITH INHERIT FALSE, SET TRUE (it never
 * inherits the owner's rights by accident). A superuser administrator (the
 * local test harness, self-hosted PostgreSQL) skips that membership.
 *
 * Passwords never reach the server or any log in clear text: roles are given
 * a SCRAM-SHA-256 verifier computed here, and a password is only (re)set when
 * logging in with it fails. Output is one JSON line without secrets.
 *
 * The one exception is Neon (detected by its neon_superuser role, or chosen
 * with ATLAS_DB_PASSWORD_FORMAT=plaintext). Neon's compute extension forwards
 * every CREATE ROLE and ALTER ROLE ... PASSWORD, with the literal as typed, to
 * Neon's control plane, which refuses a hashed password ("Neon only supports
 * being given plaintext passwords"); the statement then fails with XX000. For
 * Neon the password is therefore sent as an escaped plaintext literal, which
 * the server hashes before storing it. Every other provider keeps the
 * verifier, so the clear text stays out of its server logs.
 */

export const ROLES = Object.freeze({
  migrator: "atlas_migrator",
  runtime: "atlas_runtime",
  backup: "atlas_backup",
});
/**
 * DG-81 (supervisor decision 2026-11-30): a group role that reads the audit
 * table and nothing else. NOLOGIN, so it has no password and needs no
 * secret: the owner grants it to a named person's own database login
 * (docs/managed-runbooks.md, "Read the audit record"). It is not in ROLES,
 * whose members are login roles with passwords. 40-audit-reader.sql holds
 * its grants; the grants phase verifies them.
 */
export const AUDIT_READER = "atlas_audit_reader";
const PASSWORD_ENVIRONMENT = Object.freeze({
  [ROLES.migrator]: "ATLAS_DB_MIGRATOR_PASSWORD",
  [ROLES.runtime]: "ATLAS_DB_RUNTIME_PASSWORD",
  [ROLES.backup]: "ATLAS_DB_BACKUP_PASSWORD",
});
export const SQL_DIRECTORY = fileURLToPath(
  new URL("../infra/azure/sql/", import.meta.url),
);
export const SQL_FILE_PATTERN = /^[0-9]{2}-[a-z0-9-]+\.sql$/;
const DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
// URL-unreserved characters only: a password can then be placed in a
// postgresql:// URL unencoded, and SASLprep leaves it unchanged.
const PASSWORD = /^[A-Za-z0-9._~-]{24,256}$/;
/** ATLAS_DB_PASSWORD_FORMAT: how a role password is sent in CREATE/ALTER ROLE. */
export const PASSWORD_FORMATS = Object.freeze(["auto", "scram", "plaintext"]);
/** A role that exists only on Neon; its administrators are members of it. */
export const NEON_MARKER_ROLE = "neon_superuser";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const USAGE =
  "Usage: node scripts/db-roles-managed.mjs --phase roles|grants  (environment: see docs/managed-deployment.md)";

export class DbRolesError extends Error {
  constructor(code, message, details = {}) {
    super(message ?? code);
    this.code = code;
    this.details = details;
  }
}

export function parseDbRolesArgs(argv) {
  let phase = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    let value;
    if (arg === "--phase") value = argv[++i];
    else if (arg.startsWith("--phase=")) value = arg.slice("--phase=".length);
    else throw new DbRolesError("usage", `Unexpected argument. ${USAGE}`);
    if (phase !== null)
      throw new DbRolesError("usage", `--phase was given twice. ${USAGE}`);
    if (value !== "roles" && value !== "grants")
      throw new DbRolesError(
        "usage",
        `--phase must be roles or grants. ${USAGE}`,
      );
    phase = value;
  }
  if (phase === null) throw new DbRolesError("usage", USAGE);
  return { phase };
}

/** Explicit configuration only: no PG* variables, no defaults for credentials. */
export function loadDbRolesEnvironment(env, phase) {
  const raw = env.ATLAS_DB_ADMIN_URL;
  if (!raw)
    throw new DbRolesError(
      "admin-url-required",
      "Set ATLAS_DB_ADMIN_URL to the server administrator's postgresql:// URL of the maintenance database.",
    );
  let adminUrl;
  try {
    adminUrl = new URL(raw);
  } catch {
    throw new DbRolesError(
      "admin-url-invalid",
      "ATLAS_DB_ADMIN_URL is not a URL.",
    );
  }
  if (
    !/^postgres(?:ql)?:$/.test(adminUrl.protocol) ||
    !adminUrl.hostname ||
    !adminUrl.username ||
    !adminUrl.password ||
    adminUrl.pathname.length < 2 ||
    adminUrl.search ||
    adminUrl.hash
  )
    throw new DbRolesError(
      "admin-url-invalid",
      "ATLAS_DB_ADMIN_URL must be postgresql://user:password@host[:port]/database without query parameters.",
    );
  const database = env.ATLAS_DB_NAME || "atlas";
  if (!DATABASE_NAME.test(database))
    throw new DbRolesError(
      "database-name-invalid",
      "ATLAS_DB_NAME must be a lowercase identifier (letters, digits, underscore).",
    );
  const tls = env.ATLAS_DB_ADMIN_TLS || "verify";
  if (tls !== "verify" && tls !== "disable")
    throw new DbRolesError(
      "tls-invalid",
      "ATLAS_DB_ADMIN_TLS must be verify or disable.",
    );
  if (tls === "disable" && !LOOPBACK.has(adminUrl.hostname))
    throw new DbRolesError(
      "tls-invalid",
      "ATLAS_DB_ADMIN_TLS=disable is accepted only for a loopback host.",
    );
  const passwordFormat = env.ATLAS_DB_PASSWORD_FORMAT || "auto";
  if (!PASSWORD_FORMATS.includes(passwordFormat))
    throw new DbRolesError(
      "password-format-invalid",
      "ATLAS_DB_PASSWORD_FORMAT must be auto, scram or plaintext.",
    );
  const passwords = {};
  if (phase === "roles") {
    for (const [role, name] of Object.entries(PASSWORD_ENVIRONMENT)) {
      const value = env[name];
      if (!value || !PASSWORD.test(value))
        throw new DbRolesError(
          "password-invalid",
          `${name} must be 24 to 256 characters from A-Z a-z 0-9 . _ ~ -.`,
        );
      passwords[role] = value;
    }
    const values = Object.values(passwords);
    if (new Set(values).size !== values.length)
      throw new DbRolesError(
        "password-invalid",
        "The migrator, runtime and backup passwords must differ.",
      );
    if (values.includes(decodeURIComponent(adminUrl.password)))
      throw new DbRolesError(
        "password-invalid",
        "No role password may equal the administrator password.",
      );
  }
  return Object.freeze({
    adminUrl: adminUrl.href,
    database,
    tls,
    caPath: env.ATLAS_DB_ADMIN_CA || null,
    passwordFormat,
    passwords: Object.freeze(passwords),
  });
}

/**
 * PostgreSQL's SCRAM-SHA-256 password verifier (RFC 5802/7677 with the
 * server's storage format). The server stores a string in this format as it
 * is, so the clear-text password never travels in a statement.
 */
export function scramVerifier(
  password,
  { salt = randomBytes(16), iterations = 4096 } = {},
) {
  if (!PASSWORD.test(password)) throw new DbRolesError("password-invalid");
  const salted = pbkdf2Sync(
    Buffer.from(password, "utf8"),
    salt,
    iterations,
    32,
    "sha256",
  );
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const storedKey = createHash("sha256").update(clientKey).digest();
  const serverKey = createHmac("sha256", salted).update("Server Key").digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey.toString("base64")}:${serverKey.toString("base64")}`;
}

/**
 * The format role passwords are sent in: the configured one, or for "auto"
 * plaintext when the server is Neon (its neon_superuser role exists) and a
 * SCRAM-SHA-256 verifier everywhere else.
 */
export async function resolvePasswordFormat(client, configured = "auto") {
  if (configured !== "auto") return configured;
  const neon = (
    await client.query(
      "SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname = $1) AS neon",
      [NEON_MARKER_ROLE],
    )
  ).rows[0].neon;
  return neon ? "plaintext" : "scram";
}

/**
 * The PASSWORD literal of a CREATE or ALTER ROLE statement, escaped by the
 * driver in either format. The password pattern is checked again here.
 */
export function passwordLiteral(client, password, format) {
  if (!PASSWORD.test(password)) throw new DbRolesError("password-invalid");
  if (format === "plaintext") return client.escapeLiteral(password);
  if (format === "scram") return client.escapeLiteral(scramVerifier(password));
  throw new DbRolesError("password-format-invalid");
}

/** The grant files, in name order, with their SHA-256. */
export async function loadSqlFiles(directory = SQL_DIRECTORY) {
  const entries = (await readdir(directory)).sort();
  if (!entries.length)
    throw new DbRolesError("sql-directory-invalid", "No grant files found.");
  const files = [];
  for (const name of entries) {
    if (!SQL_FILE_PATTERN.test(name))
      throw new DbRolesError(
        "sql-directory-invalid",
        "The grant directory may contain only NN-name.sql files.",
        { file: name },
      );
    const sql = await readFile(resolve(directory, name), "utf8");
    files.push({
      name,
      sql,
      sha256: createHash("sha256").update(sql).digest("hex"),
    });
  }
  return files;
}

async function sslOptions(config, readFileImpl = readFile) {
  if (config.tls === "disable") return false;
  return config.caPath
    ? {
        rejectUnauthorized: true,
        ca: await readFileImpl(config.caPath, "utf8"),
      }
    : { rejectUnauthorized: true };
}

function urlFor(base, { database, user, password } = {}) {
  const url = new URL(base);
  if (database) url.pathname = `/${database}`;
  if (user) url.username = user;
  if (password) url.password = password;
  return url.href;
}

function defaultConnect(connectionString, ssl) {
  return new pg.Client({
    connectionString,
    ssl,
    connectionTimeoutMillis: 15000,
    statement_timeout: 120000,
    lock_timeout: 15000,
    application_name: "atlas-db-roles",
  });
}

/** link: the TLS options and the client factory ({ ssl, connect }). */
async function withClient(connectionString, link, step, fn) {
  const client = link.connect(connectionString, link.ssl);
  try {
    await client.connect();
  } catch (error) {
    throw new DbRolesError(
      error?.code === "28P01" || error?.code === "28000"
        ? "authentication-failed"
        : error?.code === "3D000"
          ? "database-missing"
          : "database-unreachable",
      "Could not connect to the database server.",
      { step, sqlstate: error?.code ?? null },
    );
  }
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

async function step(name, fn) {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof DbRolesError) throw error;
    throw new DbRolesError("statement-failed", "A database statement failed.", {
      step: name,
      sqlstate: typeof error?.code === "string" ? error.code : null,
    });
  }
}

async function administrator(client) {
  const me = (
    await client.query(
      "SELECT current_user AS name, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user",
    )
  ).rows[0];
  if (!me?.rolsuper && !(me?.rolcreaterole && me?.rolcreatedb))
    throw new DbRolesError(
      "admin-privileges-insufficient",
      "The administrator needs CREATEROLE and CREATEDB (Azure's server administrator has both).",
    );
  return me;
}

const canSetMigrator = async (client) =>
  (
    await client.query(
      "SELECT EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE r.rolname = $1 AND u.rolname = current_user AND m.set_option) AS ok",
      [ROLES.migrator],
    )
  ).rows[0].ok;

async function canLogin(config, link, role, password) {
  const client = link.connect(
    urlFor(config.adminUrl, {
      database: config.database,
      user: role,
      password,
    }),
    link.ssl,
  );
  try {
    await client.connect();
    return true;
  } catch (error) {
    if (error?.code === "28P01" || error?.code === "28000") return false;
    throw new DbRolesError(
      "login-check-failed",
      "Could not check a role's login.",
      { role, sqlstate: error?.code ?? null },
    );
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Creates atlas_audit_reader if it is missing and removes LOGIN, CREATEDB or
 * CREATEROLE if someone added them. Answers "created", "corrected" or null.
 * Run by both phases, as the administrator.
 */
async function ensureAuditReader(client) {
  const row = (
    await step("role-read", () =>
      client.query(
        "SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = $1",
        [AUDIT_READER],
      ),
    )
  ).rows[0];
  if (!row) {
    await step("role-create", () =>
      client.query(
        `CREATE ROLE ${AUDIT_READER} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
      ),
    );
    return "created";
  }
  if (row.rolsuper || row.rolreplication || row.rolbypassrls)
    throw new DbRolesError(
      "role-overprivileged",
      "A role has SUPERUSER, REPLICATION or BYPASSRLS; a superuser must remove it first.",
      { role: AUDIT_READER },
    );
  if (row.rolcanlogin || row.rolcreatedb || row.rolcreaterole) {
    await step("role-attributes", () =>
      client.query(
        `ALTER ROLE ${AUDIT_READER} NOLOGIN NOCREATEDB NOCREATEROLE`,
      ),
    );
    return "corrected";
  }
  return null;
}

/** Phase "roles": login roles, administrator membership, database ownership. */
export async function applyRoles(
  config,
  { readFileImpl, connect = defaultConnect } = {},
) {
  const link = { ssl: await sslOptions(config, readFileImpl), connect };
  const changes = {
    rolesCreated: [],
    attributesCorrected: [],
    passwordsSet: [],
    migratorMembership: false,
    databaseCreated: false,
    databaseOwnerTransferred: false,
    schemaPrivilegesGranted: false,
  };
  let adminModel = "createrole";
  let passwordFormat = "scram";
  await withClient(config.adminUrl, link, "admin-connect", async (admin) => {
    const me = await step("admin-check", () => administrator(admin));
    if (me.rolsuper) adminModel = "superuser";
    passwordFormat = await step("password-format", () =>
      resolvePasswordFormat(admin, config.passwordFormat),
    );
    for (const role of Object.values(ROLES)) {
      const row = (
        await step("role-read", () =>
          admin.query(
            "SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = $1",
            [role],
          ),
        )
      ).rows[0];
      if (!row) {
        await step("role-create", () =>
          admin.query(
            `CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${passwordLiteral(admin, config.passwords[role], passwordFormat)}`,
          ),
        );
        changes.rolesCreated.push(role);
        continue;
      }
      // A non-superuser cannot remove these, and must not keep a role that has them.
      if (row.rolsuper || row.rolreplication || row.rolbypassrls)
        throw new DbRolesError(
          "role-overprivileged",
          "A role has SUPERUSER, REPLICATION or BYPASSRLS; a superuser must remove it first.",
          { role },
        );
      if (!row.rolcanlogin || row.rolcreatedb || row.rolcreaterole) {
        await step("role-attributes", () =>
          admin.query(`ALTER ROLE ${role} LOGIN NOCREATEDB NOCREATEROLE`),
        );
        changes.attributesCorrected.push(role);
      }
    }
    const reader = await ensureAuditReader(admin);
    if (reader === "created") changes.rolesCreated.push(AUDIT_READER);
    if (reader === "corrected") changes.attributesCorrected.push(AUDIT_READER);
    if (
      !me.rolsuper &&
      !(await step("membership-read", () => canSetMigrator(admin)))
    ) {
      await step("membership-grant", () =>
        admin.query(
          `GRANT ${ROLES.migrator} TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`,
        ),
      );
      changes.migratorMembership = true;
    }
    const database = (
      await step("database-read", () =>
        admin.query(
          "SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1",
          [config.database],
        ),
      )
    ).rows[0];
    const name = admin.escapeIdentifier(config.database);
    if (!database) {
      // template0: a clean database, whatever the provider added to template1.
      await step("database-create", () =>
        admin.query(
          `CREATE DATABASE ${name} OWNER ${ROLES.migrator} TEMPLATE template0 ENCODING 'UTF8'`,
        ),
      );
      changes.databaseCreated = true;
    } else if (database.owner !== ROLES.migrator) {
      await step("database-owner", () =>
        admin.query(`ALTER DATABASE ${name} OWNER TO ${ROLES.migrator}`),
      );
      changes.databaseOwnerTransferred = true;
    }
  });
  await withClient(
    urlFor(config.adminUrl, { database: config.database }),
    link,
    "database-connect",
    async (app) => {
      // The database owner owns schema public through pg_database_owner
      // (PostgreSQL 15+). Grant explicitly only if a provider changed that.
      const schemaReady = async () =>
        (
          await app.query(
            "SELECT has_schema_privilege($1, 'public', 'USAGE') AND has_schema_privilege($1, 'public', 'CREATE') AS ok",
            [ROLES.migrator],
          )
        ).rows[0].ok;
      if (!(await step("schema-read", schemaReady))) {
        await step("schema-grant", () =>
          app.query(
            `GRANT USAGE, CREATE ON SCHEMA public TO ${ROLES.migrator}`,
          ),
        );
        changes.schemaPrivilegesGranted = true;
        if (!(await step("schema-read", schemaReady)))
          throw new DbRolesError(
            "schema-privileges-missing",
            "atlas_migrator cannot create objects in schema public.",
          );
      }
      for (const role of Object.values(ROLES)) {
        if (changes.rolesCreated.includes(role)) continue;
        if (await canLogin(config, link, role, config.passwords[role]))
          continue;
        await step("password-set", () =>
          app.query(
            `ALTER ROLE ${role} PASSWORD ${passwordLiteral(app, config.passwords[role], passwordFormat)}`,
          ),
        );
        changes.passwordsSet.push(role);
      }
    },
  );
  for (const role of Object.values(ROLES))
    if (!(await canLogin(config, link, role, config.passwords[role])))
      throw new DbRolesError(
        "login-failed",
        "A role cannot log in with its configured password.",
        { role },
      );
  const changed =
    changes.rolesCreated.length > 0 ||
    changes.attributesCorrected.length > 0 ||
    changes.passwordsSet.length > 0 ||
    changes.migratorMembership ||
    changes.databaseCreated ||
    changes.databaseOwnerTransferred ||
    changes.schemaPrivilegesGranted;
  return {
    phase: "roles",
    database: config.database,
    administrator: adminModel,
    passwordFormat,
    changed,
    changes,
  };
}

/** Phase "grants": apply the grant files as the migrator, then verify. */
export async function applyGrants(
  config,
  { directory = SQL_DIRECTORY, readFileImpl, connect = defaultConnect } = {},
) {
  const link = { ssl: await sslOptions(config, readFileImpl), connect };
  const files = await loadSqlFiles(directory);
  return withClient(
    urlFor(config.adminUrl, { database: config.database }),
    link,
    "database-connect",
    async (app) => {
      const me = await step("admin-check", () => administrator(app));
      const missing = (
        await step("role-read", () =>
          app.query(
            "SELECT name FROM unnest($1::text[]) AS name WHERE NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname = name)",
            [Object.values(ROLES)],
          ),
        )
      ).rows.map((row) => row.name);
      if (missing.length)
        throw new DbRolesError(
          "roles-missing",
          "Run --phase roles first: a role does not exist.",
          { roles: missing },
        );
      if (
        !me.rolsuper &&
        !(await step("membership-read", () => canSetMigrator(app)))
      )
        throw new DbRolesError(
          "migrator-unavailable",
          "The administrator cannot SET ROLE atlas_migrator; run --phase roles first.",
        );
      await app.query("BEGIN");
      try {
        // As the administrator, before switching to the migrator: the
        // migrator may not create roles. Rolled back with everything else.
        const auditReader = (await ensureAuditReader(app)) ?? "present";
        await step("set-role", () =>
          app.query(`SET LOCAL ROLE ${ROLES.migrator}`),
        );
        // DG-496: the grants apply to every schema this build can serve:
        // exactly its own, or a newer one whose every newer migration is
        // marked add-only (a rollback through the release workflow after an
        // add-only migration). The grant files then cover this build's
        // objects only; the newer release's grants job restores the rest when
        // it runs again.
        const state = (
          await step("schema-version", () =>
            app.query(
              "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS present",
            ),
          )
        ).rows[0].present
          ? (
              await step("schema-version", () =>
                app.query(
                  `SELECT ${schemaStateColumns(SUPPORTED_SCHEMA_VERSION, "public.schema_migrations")}`,
                ),
              )
            ).rows[0]
          : { known: 0, newest: null, unsafe: 0 };
        if (!schemaServable(state))
          throw new DbRolesError(
            "schema-version-mismatch",
            "The database schema is not one these grants are written for (this build's version, or newer with every newer migration marked add-only); run the migration first.",
            { expected: SUPPORTED_SCHEMA_VERSION, found: state.newest },
          );
        const foreign = (
          await step("ownership-read", () =>
            app.query(
              "SELECT (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p','v','m','S','f') AND relowner <> $1::regrole)::int + (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proowner <> $1::regrole)::int AS n",
              [ROLES.migrator],
            ),
          )
        ).rows[0].n;
        if (foreign !== 0)
          throw new DbRolesError(
            "ownership-mismatch",
            "Schema public holds objects not owned by atlas_migrator; were migrations run with another credential?",
            { objects: foreign },
          );
        for (const file of files)
          try {
            await app.query(file.sql);
          } catch (error) {
            throw new DbRolesError(
              "grant-file-failed",
              "A grant file failed.",
              {
                file: file.name,
                sqlstate: typeof error?.code === "string" ? error.code : null,
                message:
                  typeof error?.message === "string" ? error.message : null,
              },
            );
          }
        const check = (
          await step("verify", () =>
            app.query(
              `SELECT has_table_privilege($1, 'public.api_keys', 'SELECT') AND has_table_privilege($1, 'public.api_keys', 'INSERT') AND has_table_privilege($1, 'public.api_keys', 'UPDATE') AS keys,
                has_table_privilege($1, 'public.provisioning_tokens', 'SELECT') AND has_table_privilege($1, 'public.provisioning_tokens', 'INSERT') AND has_table_privilege($1, 'public.provisioning_tokens', 'UPDATE') AS tokens,
                has_table_privilege($1, 'public.subject_directory_blocks', 'SELECT') AND has_table_privilege($1, 'public.subject_directory_blocks', 'INSERT') AND has_table_privilege($1, 'public.subject_directory_blocks', 'DELETE') AS blocks,
                NOT has_schema_privilege($1, 'public', 'CREATE') AS no_create,
                (SELECT count(*) FROM pg_class WHERE relowner = $1::regrole)::int + (SELECT count(*) FROM pg_proc WHERE proowner = $1::regrole)::int AS owned,
                (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND has_table_privilege($1, oid, 'SELECT'))::int AS readable`,
              [ROLES.runtime],
            ),
          )
        ).rows[0];
        if (
          !check.keys ||
          !check.tokens ||
          !check.blocks ||
          !check.no_create ||
          check.owned !== 0
        )
          throw new DbRolesError(
            "verification-failed",
            "atlas_runtime does not hold exactly the expected privileges after the grant files.",
          );
        // The backup role: reads what 30-backup-role.sql grants, records its
        // own runs, owns nothing, creates nothing, and may change no row.
        // A partitioned table (relkind 'p', DG-584's table_rows) is read
        // through its parent, where the grant sits, so it counts as readable.
        const backup = (
          await step("verify", () =>
            app.query(
              `SELECT has_table_privilege($1, 'public.backup_runs', 'SELECT') AND has_table_privilege($1, 'public.backup_runs', 'INSERT') AND has_column_privilege($1, 'public.schema_migrations', 'version', 'SELECT') AS runs,
                NOT has_schema_privilege($1, 'public', 'CREATE') AS no_create,
                (SELECT count(*) FROM pg_class WHERE relowner = $1::regrole)::int + (SELECT count(*) FROM pg_proc WHERE proowner = $1::regrole)::int AS owned,
                (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p') AND (has_any_column_privilege($1, oid, 'UPDATE') OR has_table_privilege($1, oid, 'DELETE') OR has_table_privilege($1, oid, 'TRUNCATE')))::int AS writable,
                (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND has_function_privilege($1, oid, 'EXECUTE'))::int AS executable,
                (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p') AND has_any_column_privilege($1, oid, 'SELECT'))::int AS readable`,
              [ROLES.backup],
            ),
          )
        ).rows[0];
        if (
          !backup.runs ||
          !backup.no_create ||
          backup.owned !== 0 ||
          backup.writable !== 0 ||
          backup.executable !== 0
        )
          throw new DbRolesError(
            "verification-failed",
            "atlas_backup does not hold exactly the expected privileges after the grant files.",
          );
        // The audit reader: SELECT on audit and nothing else; no login, no
        // write, no function, no ownership, no CREATE.
        const audit = (
          await step("verify", () =>
            app.query(
              `SELECT has_table_privilege($1, 'public.audit', 'SELECT') AS audit,
                NOT has_schema_privilege($1, 'public', 'CREATE') AS no_create,
                NOT (SELECT rolcanlogin FROM pg_roles WHERE rolname = $1) AS no_login,
                (SELECT count(*) FROM pg_class WHERE relowner = $1::regrole)::int + (SELECT count(*) FROM pg_proc WHERE proowner = $1::regrole)::int AS owned,
                (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p') AND (has_any_column_privilege($1, oid, 'INSERT') OR has_any_column_privilege($1, oid, 'UPDATE') OR has_table_privilege($1, oid, 'DELETE') OR has_table_privilege($1, oid, 'TRUNCATE')))::int AS writable,
                (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND has_function_privilege($1, oid, 'EXECUTE'))::int AS executable,
                (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p','v','m','f') AND has_any_column_privilege($1, oid, 'SELECT'))::int AS readable`,
              [AUDIT_READER],
            ),
          )
        ).rows[0];
        if (
          !audit.audit ||
          !audit.no_create ||
          !audit.no_login ||
          audit.owned !== 0 ||
          audit.writable !== 0 ||
          audit.executable !== 0 ||
          audit.readable !== 1
        )
          throw new DbRolesError(
            "verification-failed",
            "atlas_audit_reader does not hold exactly the expected privileges after the grant files.",
          );
        await app.query("COMMIT");
        return {
          phase: "grants",
          database: config.database,
          administrator: me.rolsuper ? "superuser" : "createrole",
          schemaVersion: state.newest,
          files: files.map(({ name, sha256 }) => ({ name, sha256 })),
          runtimeReadableTables: check.readable,
          backupReadableTables: backup.readable,
          auditReader,
          auditReaderReadableTables: audit.readable,
        };
      } catch (error) {
        await app.query("ROLLBACK").catch(() => {});
        throw error;
      }
    },
  );
}

export async function runDbRoles({ argv, env, ...options }) {
  const { phase } = parseDbRolesArgs(argv);
  const config = loadDbRolesEnvironment(env, phase);
  return phase === "roles"
    ? applyRoles(config, options)
    : applyGrants(config, options);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const report = await runDbRoles({
      argv: process.argv.slice(2),
      env: process.env,
    });
    console.log(JSON.stringify({ dbRoles: "complete", ...report }));
  } catch (error) {
    // Codes, steps and SQLSTATEs only: never a URL, password or verifier.
    const failure =
      error instanceof DbRolesError
        ? error
        : new DbRolesError("failed", "The command failed.");
    console.error(
      JSON.stringify({
        dbRoles: "failed",
        code: failure.code,
        message: failure.message,
        ...failure.details,
      }),
    );
    process.exitCode = failure.code === "usage" ? 2 : 1;
  }
}
