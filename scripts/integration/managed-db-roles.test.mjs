import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import * as oidc from "openid-client";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createDatabaseJobLedger } from "../../server/managed/daily-jobs.mjs";
import {
  createSetupService,
  SETUP_ADMINISTRATOR_AUDIT_ACTION,
} from "../../server/managed/setup.mjs";
import {
  CONNECTION_SETTING_KEYS,
  signInFrom,
} from "../../server/managed/setup-connections.mjs";
import {
  DB_TELEMETRY_KEYS,
  recordDatabaseTelemetry,
} from "../../server/managed/db-telemetry.mjs";
import { setupRepositories } from "../../server/managed/repositories/setup.mjs";
import { verifyPassword } from "better-auth/crypto";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import {
  loadManagedConfig,
  ORGANIZATION_ENVIRONMENT,
} from "../../server/managed/config.mjs";
import { createEntraIdentity } from "../../server/managed/identity.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { runAdminCli } from "../admin-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  AUDIT_READER,
  ROLES,
  applyGrants,
  applyRoles,
  loadDbRolesEnvironment,
  loadSqlFiles,
} from "../db-roles-managed.mjs";
import {
  FRESH_MIGRATION,
  MIGRATION_FILES,
  SUPPORTED_SCHEMA_VERSION,
} from "./migration-expectations.mjs";
import {
  configInput,
  groupId,
  identityHarness,
  objectId,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";
import {
  columnPrivilegeStrings,
  readBackupGrants,
  readRuntimeGrants,
  tablePrivilegeStrings,
} from "../tests/helpers/runtime-grants.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const script = fileURLToPath(
  new URL("../db-roles-managed.mjs", import.meta.url),
);
const ORIGIN = configInput.origin;
const cursorKeys = `dr:${Buffer.alloc(32, 9).toString("base64url")}`;
const apiKeyPepper = Buffer.alloc(32, 7).toString("base64url");
const yaml = 'diagram: "1"\nnodes:\n  - id: a\nedges: []\n';
const secret = () => randomBytes(32).toString("base64url");
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          let parsed;
          try {
            parsed = text ? JSON.parse(text) : undefined;
          } catch {
            parsed = undefined;
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: parsed,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
const cookieValue = (response, name) =>
  (response.headers["set-cookie"] ?? [])
    .find((line) => line.startsWith(`${name}=`))
    ?.split(";")[0]
    .slice(name.length + 1);

// The harness's token endpoint checks that each login attempt committed.
function instrument(store) {
  const state = { commits: 0 };
  return {
    state,
    read: (fn) => store.read(fn),
    ready: () => store.ready(),
    transaction: async (fn, options) => {
      const result = await store.transaction(fn, options);
      state.commits++;
      return result;
    },
    close: () => store.close(),
  };
}

test("database roles and grants: Azure-like administrator, real migrations, composed runtime", async (t) => {
  const su = new pg.Client({ connectionString });
  await su.connect();
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const adminRole = `atlas_azure_admin_${suffix}`;
  const weakRole = `atlas_weak_admin_${suffix}`;
  // A person's own login that the owner gives the audit reader role.
  const auditPerson = `atlas_audit_person_${suffix}`;
  const adminPassword = secret();
  const weakPassword = secret();
  const database = `atlas_roles_${suffix}`;
  const second = `atlas_roles_${suffix}_b`;
  const passwords = {
    migrator: secret(),
    runtime: secret(),
    backup: secret(),
  };
  const secrets = [adminPassword, weakPassword, ...Object.values(passwords)];
  const at = (user, password, db) => {
    const url = new URL(connectionString);
    url.username = user;
    url.password = password;
    url.pathname = `/${db}`;
    return url.href;
  };
  const runtimeUrl = at(ROLES.runtime, passwords.runtime, database);
  const migratorUrl = at(ROLES.migrator, passwords.migrator, database);
  const env = {
    PATH: process.env.PATH,
    ATLAS_DB_ADMIN_URL: at(adminRole, adminPassword, "postgres"),
    ATLAS_DB_ADMIN_TLS: "disable",
    ATLAS_DB_NAME: database,
    ATLAS_DB_MIGRATOR_PASSWORD: passwords.migrator,
    ATLAS_DB_RUNTIME_PASSWORD: passwords.runtime,
    ATLAS_DB_BACKUP_PASSWORD: passwords.backup,
  };
  const config = (overrides = {}, phase = "roles") =>
    loadDbRolesEnvironment({ ...env, ...overrides }, phase);
  /** The real entry point, as the Container Apps job runs it. */
  const cli = (phase, overrides = {}) => {
    const result = spawnSync(process.execPath, [script, "--phase", phase], {
      env: { ...env, ...overrides },
      encoding: "utf8",
      timeout: 120000,
    });
    for (const value of secrets) {
      assert.ok(!result.stdout.includes(value), "a secret on stdout");
      assert.ok(!result.stderr.includes(value), "a secret on stderr");
    }
    assert.doesNotMatch(result.stdout + result.stderr, /SCRAM-SHA-256\$/);
    return {
      status: result.status,
      out: result.stdout.trim() ? JSON.parse(result.stdout) : null,
      err: result.stderr.trim() ? JSON.parse(result.stderr) : null,
    };
  };

  const taken = (
    await su.query("SELECT rolname FROM pg_roles WHERE rolname = ANY($1)", [
      [...Object.values(ROLES), AUDIT_READER],
    ])
  ).rows;
  assert.deepEqual(taken, [], "the fixed role names must be free here");
  // Azure's server administrator: CREATEROLE and CREATEDB, not a superuser.
  await su.query(
    `CREATE ROLE ${adminRole} LOGIN CREATEROLE CREATEDB NOSUPERUSER NOREPLICATION NOBYPASSRLS PASSWORD '${adminPassword}'`,
  );
  await su.query(
    `CREATE ROLE ${weakRole} LOGIN CREATEDB NOSUPERUSER PASSWORD '${weakPassword}'`,
  );
  let appSu;
  const cleanups = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse())
      await Promise.resolve()
        .then(cleanup)
        .catch(() => {});
    await appSu?.end().catch(() => {});
    for (const name of [database, second])
      await su.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    for (const role of [
      ROLES.runtime,
      ROLES.backup,
      ROLES.migrator,
      AUDIT_READER,
      auditPerson,
      adminRole,
      weakRole,
    ])
      await su.query(`DROP ROLE IF EXISTS ${role}`);
    await su.end();
  });

  await t.test(
    "refusals before anything exists write nothing and echo no secret",
    () => {
      const weak = cli("roles", {
        ATLAS_DB_ADMIN_URL: at(weakRole, weakPassword, "postgres"),
      });
      assert.equal(weak.status, 1);
      assert.equal(weak.err.code, "admin-privileges-insufficient");
      const wrong = cli("roles", {
        ATLAS_DB_ADMIN_URL: at(adminRole, secret(), "postgres"),
      });
      assert.equal(wrong.status, 1);
      assert.equal(wrong.err.code, "authentication-failed");
      // Grants before the database exists.
      const early = cli("grants");
      assert.equal(early.status, 1);
      assert.equal(early.err.code, "database-missing");
      const usage = cli("everything");
      assert.equal(usage.status, 2);
      assert.equal(usage.err.code, "usage");
    },
  );

  await t.test(
    "roles phase: login roles, SET membership, database owned by the migrator",
    async () => {
      const first = cli("roles");
      assert.equal(first.status, 0, JSON.stringify(first.err));
      assert.equal(first.out.dbRoles, "complete");
      assert.equal(first.out.administrator, "createrole");
      assert.equal(first.out.changed, true);
      assert.deepEqual(first.out.changes, {
        rolesCreated: [
          ROLES.migrator,
          ROLES.runtime,
          ROLES.backup,
          AUDIT_READER,
        ],
        attributesCorrected: [],
        passwordsSet: [],
        migratorMembership: true,
        databaseCreated: true,
        databaseOwnerTransferred: false,
        schemaPrivilegesGranted: false,
      });
      const roles = (
        await su.query(
          "SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = ANY($1) ORDER BY rolname",
          [[...Object.values(ROLES), adminRole]],
        )
      ).rows;
      for (const role of roles)
        assert.deepEqual(
          { ...role, rolname: undefined },
          {
            rolname: undefined,
            rolcanlogin: true,
            rolsuper: false,
            rolcreatedb: role.rolname === adminRole,
            rolcreaterole: role.rolname === adminRole,
            rolreplication: false,
            rolbypassrls: false,
          },
          role.rolname,
        );
      // DG-81: the audit reader is a group role: no login, no password.
      assert.deepEqual(
        (
          await su.query(
            "SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolpassword IS NULL AS no_password FROM pg_authid WHERE rolname = $1",
            [AUDIT_READER],
          )
        ).rows,
        [
          {
            rolcanlogin: false,
            rolsuper: false,
            rolcreatedb: false,
            rolcreaterole: false,
            rolreplication: false,
            rolbypassrls: false,
            no_password: true,
          },
        ],
      );
      // Passwords are stored as SCRAM verifiers.
      const stored = (
        await su.query(
          "SELECT rolname, rolpassword LIKE 'SCRAM-SHA-256$%' AS scram FROM pg_authid WHERE rolname = ANY($1)",
          [Object.values(ROLES)],
        )
      ).rows;
      assert.ok(stored.every((row) => row.scram));
      // The administrator may SET ROLE to the migrator but does not inherit it,
      // and holds no membership in the other two roles beyond PostgreSQL 16's
      // automatic ADMIN OPTION from creating them.
      const members = (
        await su.query(
          "SELECT r.rolname AS role, m.admin_option, m.inherit_option, m.set_option FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE u.rolname = $1 ORDER BY r.rolname, m.set_option",
          [adminRole],
        )
      ).rows;
      assert.deepEqual(members, [
        {
          role: AUDIT_READER,
          admin_option: true,
          inherit_option: false,
          set_option: false,
        },
        {
          role: ROLES.backup,
          admin_option: true,
          inherit_option: false,
          set_option: false,
        },
        {
          role: ROLES.migrator,
          admin_option: true,
          inherit_option: false,
          set_option: false,
        },
        {
          role: ROLES.migrator,
          admin_option: false,
          inherit_option: false,
          set_option: true,
        },
        {
          role: ROLES.runtime,
          admin_option: true,
          inherit_option: false,
          set_option: false,
        },
      ]);
      const owner = (
        await su.query(
          "SELECT pg_get_userbyid(datdba) AS owner, pg_encoding_to_char(encoding) AS encoding FROM pg_database WHERE datname = $1",
          [database],
        )
      ).rows[0];
      assert.deepEqual(owner, { owner: ROLES.migrator, encoding: "UTF8" });
      appSu = new pg.Client({
        connectionString: at(
          new URL(connectionString).username,
          new URL(connectionString).password,
          database,
        ),
      });
      await appSu.connect();
      assert.equal(
        (
          await appSu.query(
            "SELECT nspowner::regrole::text AS owner FROM pg_namespace WHERE nspname = 'public'",
          )
        ).rows[0].owner,
        "pg_database_owner",
      );
      // A repeated run finds everything in place: nothing changes.
      const again = cli("roles");
      assert.equal(again.status, 0, JSON.stringify(again.err));
      assert.equal(again.out.changed, false);
      // Grants before the first migration are refused.
      const early = cli("grants");
      assert.equal(early.status, 1);
      assert.equal(early.err.code, "schema-version-mismatch");
    },
  );

  await t.test(
    "roles phase transfers an existing database and resets a changed password",
    async () => {
      const admin = new pg.Client({
        connectionString: at(adminRole, adminPassword, "postgres"),
      });
      await admin.connect();
      try {
        await admin.query(`CREATE DATABASE ${second}`);
      } finally {
        await admin.end();
      }
      await su.query(`ALTER ROLE ${ROLES.backup} PASSWORD '${secret()}'`);
      const report = await applyRoles(config({ ATLAS_DB_NAME: second }));
      assert.deepEqual(report.changes, {
        rolesCreated: [],
        attributesCorrected: [],
        passwordsSet: [ROLES.backup],
        migratorMembership: false,
        databaseCreated: false,
        databaseOwnerTransferred: true,
        schemaPrivilegesGranted: false,
      });
      assert.equal(
        (
          await su.query(
            "SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1",
            [second],
          )
        ).rows[0].owner,
        ROLES.migrator,
      );
      // An attribute someone added is removed again.
      await su.query(`ALTER ROLE ${ROLES.runtime} CREATEDB`);
      const fixed = await applyRoles(config());
      assert.deepEqual(fixed.changes.attributesCorrected, [ROLES.runtime]);
      assert.equal(fixed.changes.passwordsSet.length, 0);
      await su.query(`DROP DATABASE ${second} WITH (FORCE)`);
    },
  );

  // Neon forwards the PASSWORD literal of a role change to its control plane,
  // which refuses a pre-hashed verifier. With neon_superuser present (or
  // ATLAS_DB_PASSWORD_FORMAT=plaintext) the plaintext goes as an escaped
  // literal; the server still stores its own SCRAM-SHA-256 hash.
  await t.test(
    "on Neon (neon_superuser exists) or by override the password goes as plaintext; the server hashes it",
    async () => {
      const verifier = async (role) =>
        (
          await su.query(
            "SELECT rolpassword FROM pg_authid WHERE rolname = $1",
            [role],
          )
        ).rows[0].rolpassword;
      const logsIn = async (role, password) => {
        const client = new pg.Client({
          connectionString: at(role, password, database),
        });
        await client.connect();
        await client.end();
      };
      await su.query("CREATE ROLE neon_superuser NOLOGIN");
      cleanups.push(() => su.query("DROP ROLE IF EXISTS neon_superuser"));
      await su.query(`ALTER ROLE ${ROLES.runtime} PASSWORD '${secret()}'`);
      const neon = await applyRoles(config());
      assert.equal(neon.passwordFormat, "plaintext");
      assert.deepEqual(neon.changes.passwordsSet, [ROLES.runtime]);
      await logsIn(ROLES.runtime, passwords.runtime);
      assert.match(await verifier(ROLES.runtime), /^SCRAM-SHA-256\$/);
      await su.query("DROP ROLE neon_superuser");

      // The explicit override, through the real entry point.
      await su.query(`ALTER ROLE ${ROLES.backup} PASSWORD '${secret()}'`);
      const forced = cli("roles", { ATLAS_DB_PASSWORD_FORMAT: "plaintext" });
      assert.equal(forced.status, 0, JSON.stringify(forced.err));
      assert.equal(forced.out.passwordFormat, "plaintext");
      assert.deepEqual(forced.out.changes.passwordsSet, [ROLES.backup]);
      await logsIn(ROLES.backup, passwords.backup);
      assert.match(await verifier(ROLES.backup), /^SCRAM-SHA-256\$/);

      // Without the marker, auto detection is back on the hashed path.
      const back = cli("roles");
      assert.equal(back.status, 0, JSON.stringify(back.err));
      assert.equal(back.out.passwordFormat, "scram");
      assert.equal(back.out.changed, false);
      const invalid = cli("roles", { ATLAS_DB_PASSWORD_FORMAT: "md5" });
      assert.equal(invalid.status, 1);
      assert.equal(invalid.err.code, "password-format-invalid");
    },
  );

  await t.test(
    "the real migrations run as atlas_migrator; the grants phase applies the files",
    async () => {
      assert.deepEqual(
        await migrateManaged({ connectionString: migratorUrl, ssl: false }),
        FRESH_MIGRATION,
      );
      const foreign = (
        await appSu.query(
          "SELECT (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relowner <> $1::regrole)::int + (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proowner <> $1::regrole)::int AS n",
          [ROLES.migrator],
        )
      ).rows[0].n;
      assert.equal(foreign, 0, "the migrator owns every schema object");
      const result = cli("grants");
      assert.equal(result.status, 0, JSON.stringify(result.err));
      assert.equal(result.out.phase, "grants");
      assert.equal(result.out.administrator, "createrole");
      assert.equal(result.out.schemaVersion, FRESH_MIGRATION.version);
      assert.deepEqual(
        result.out.files.map((f) => f.name),
        [
          "10-database-and-schema.sql",
          "20-runtime-grants.sql",
          "30-backup-role.sql",
          "40-audit-reader.sql",
        ],
      );
      assert.equal(result.out.auditReader, "present");
      assert.equal(result.out.auditReaderReadableTables, 1);

      // The catalog holds exactly what 20-runtime-grants.sql says for
      // atlas_runtime and 30-backup-role.sql for atlas_backup, nothing
      // grantable.
      const catalogGrants = async (role) => {
        const tables = (
          await appSu.query(
            "SELECT c.relname AS name, string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privileges, bool_or(a.is_grantable) AS grantable FROM pg_class c, aclexplode(c.relacl) a WHERE c.relnamespace = 'public'::regnamespace AND a.grantee = $1::regrole GROUP BY c.relname ORDER BY c.relname",
            [role],
          )
        ).rows;
        const columns = (
          await appSu.query(
            "SELECT c.relname || '.' || at.attname AS name, string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privileges, bool_or(a.is_grantable) AS grantable FROM pg_attribute at JOIN pg_class c ON c.oid = at.attrelid, aclexplode(at.attacl) a WHERE c.relnamespace = 'public'::regnamespace AND a.grantee = $1::regrole GROUP BY 1 ORDER BY 1",
            [role],
          )
        ).rows;
        const functions = (
          await appSu.query(
            "SELECT p.oid::regprocedure::text AS name, bool_or(a.is_grantable) AS grantable FROM pg_proc p, aclexplode(p.proacl) a WHERE p.pronamespace = 'public'::regnamespace AND a.grantee = $1::regrole AND a.privilege_type = 'EXECUTE' GROUP BY 1 ORDER BY 1",
            [role],
          )
        ).rows;
        for (const row of [...tables, ...columns, ...functions])
          assert.equal(row.grantable, false, `${role} ${row.name}`);
        return {
          tables: Object.fromEntries(tables.map((r) => [r.name, r.privileges])),
          columns: Object.fromEntries(
            columns.map((r) => [r.name, r.privileges]),
          ),
          functions: functions.map((r) => r.name),
        };
      };
      for (const [role, expected] of [
        [ROLES.runtime, readRuntimeGrants()],
        [ROLES.backup, readBackupGrants()],
      ])
        assert.deepEqual(
          await catalogGrants(role),
          {
            tables: tablePrivilegeStrings(expected),
            columns: columnPrivilegeStrings(expected),
            functions: expected.functions,
          },
          role,
        );
      assert.ok(result.out.backupReadableTables >= 6);
      // DG-81: the audit reader holds SELECT on audit, nothing else.
      assert.deepEqual(await catalogGrants(AUDIT_READER), {
        tables: { audit: "SELECT" },
        columns: {},
        functions: [],
      });
      // No function is executable through PUBLIC any more.
      assert.equal(
        (
          await appSu.query(
            "SELECT count(*)::int AS n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND (p.proacl IS NULL OR EXISTS(SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))",
          )
        ).rows[0].n,
        0,
      );
      for (const role of [ROLES.runtime, ROLES.backup]) {
        const database_ = (
          await appSu.query(
            "SELECT has_database_privilege($1, current_database(), 'CONNECT') AS connect, has_database_privilege($1, current_database(), 'TEMP') AS temp, has_database_privilege($1, current_database(), 'CREATE') AS create, has_schema_privilege($1, 'public', 'USAGE') AS usage, has_schema_privilege($1, 'public', 'CREATE') AS schema_create, (SELECT count(*) FROM pg_class WHERE relowner = $1::regrole)::int + (SELECT count(*) FROM pg_proc WHERE proowner = $1::regrole)::int AS owned, (SELECT count(*) FROM pg_class WHERE relkind = 'S' AND relnamespace = 'public'::regnamespace)::int AS sequences",
            [role],
          )
        ).rows[0];
        assert.deepEqual(
          database_,
          {
            connect: true,
            temp: false,
            create: false,
            usage: true,
            schema_create: false,
            owned: 0,
            sequences: 0,
          },
          role,
        );
      }
    },
  );

  // Composed managed services over the runtime credential, as deployed.
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-db-roles-engine-"));
  cleanups.push(() => rm(engineDir, { recursive: true, force: true }));
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );
  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const pgStore = createPostgresStore({
    connectionString: runtimeUrl,
    ssl: false,
  });
  cleanups.push(() => pgStore.close());
  const store = instrument(pgStore);
  const h = identityHarness({ store });
  const bobObject = randomUUID();
  // Graph for the second employee; the harness serves the first one, the
  // OIDC endpoints and the token exchange. Nothing leaves the process.
  const graph = (target) => {
    const parts = target.pathname.split("/");
    if (parts[3] !== bobObject) return null;
    const tail = parts.slice(4).join("/");
    if (!tail)
      return json({
        id: bobObject,
        userType: "Member",
        accountEnabled: true,
        displayName: "Bob Builder",
      });
    if (tail === "transitiveMemberOf")
      return json({
        value: [{ id: groupId, "@odata.type": "#microsoft.graph.group" }],
      });
    throw Error("Unexpected Graph path");
  };
  const transport = async (input, options) => {
    const target = new URL(input);
    if (target.origin === "https://graph.microsoft.com") {
      const answer = graph(target, options);
      if (answer) return answer;
    }
    return h.transport(input, options);
  };
  const factory = () =>
    oidc.discovery(
      new URL(h.config.issuer),
      h.config.clientId,
      {
        client_secret: h.config.clientSecret,
        id_token_signed_response_alg: "RS256",
      },
      oidc.ClientSecretPost(h.config.clientSecret),
      { [oidc.customFetch]: transport },
    );
  let port;
  const people = {};
  const get = (who, path) =>
    call(port, path, {
      headers: who ? { Cookie: `__Host-atlas_session=${who.session}` } : {},
    });
  const send = (who, method, path, { body, ifMatch, key } = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.session}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(ifMatch ? { "If-Match": ifMatch } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
      },
      body: text,
    });
  };
  const expect = (response, status) =>
    assert.equal(response.status, status, `${status}: ${response.body}`);

  await t.test(
    "composed managed services as atlas_runtime: readiness and representative commands",
    async () => {
      assert.equal(await pgStore.ready(), true);
      const composed = composeManagedServices({
        services: {
          store: null,
          identity: configInput,
          cursorKeys,
          apiKeyPepper,
          mcpEnabled: false,
        },
        seams: {
          store,
          oidcConfigurationFactory: factory,
          directoryFetch: transport,
          createContentServices: (c) =>
            createContentServices({ ...c, ...compatibility }),
          createReviewServices: (c) =>
            createReviewServices({ ...c, ...compatibility }),
        },
      });
      cleanups.push(() => composed.close());
      assert.deepEqual(
        {
          store: composed.status.store,
          identity: composed.status.identity,
          cursors: composed.status.cursors,
          apiKeys: composed.status.apiKeys,
        },
        {
          store: "configured",
          identity: "configured",
          cursors: "configured",
          apiKeys: "configured",
        },
      );
      const dir = await mkdtemp(join(tmpdir(), "atlas-db-roles-dist-"));
      cleanups.push(() => rm(dir, { recursive: true, force: true }));
      await mkdir(join(dir, "dist"));
      await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
      await writeFile(
        join(dir, "dist/.atlas-managed-build.json"),
        '{"version":1,"mode":"managed"}',
      );
      const server = await createManagedServer({
        config: {
          ...loadManagedConfig({}),
          distDir: join(dir, "dist"),
          port: 0,
        },
        dependencies: composed.dependencies,
        logger: () => {},
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      cleanups.push(() => shutdownManagedServer(server, { graceMs: 100 }));
      port = server.address().port;

      // Readiness: store (schema 10, seals, api_keys privileges), policy and identity.
      const ready = await call(port, "/health/ready");
      expect(ready, 200);
      assert.deepEqual(ready.json, {
        status: "ready",
        mode: "managed",
        mcp: "disabled",
      });

      async function signIn(oid) {
        h.controls.claims = { oid, sub: oid };
        const login = await call(port, "/api/auth/login?returnPath=%2F");
        expect(login, 302);
        const binding = cookieValue(login, "__Host-atlas_login");
        const attempt = h.callbackFor({
          authorizationUrl: login.headers.location,
          cookies: [{ value: binding }],
        });
        const target = new URL(attempt.callbackUrl);
        const callback = await call(port, target.pathname + target.search, {
          headers: { Cookie: `__Host-atlas_login=${binding}` },
        });
        expect(callback, 303);
        return {
          objectId: oid,
          session: cookieValue(callback, "__Host-atlas_session"),
          csrf: cookieValue(callback, "__Host-atlas_csrf"),
          id: (
            await appSu.query("SELECT id FROM subjects WHERE object_id = $1", [
              oid,
            ])
          ).rows[0].id,
        };
      }
      const alice = (people.alice = await signIn(objectId));
      const bob = (people.bob = await signIn(bobObject));

      // The administrator bootstrap CLI with the runtime credential (atlas-admin job).
      const identityFile = join(dir, "identity.json");
      const identityInput = { ...configInput };
      delete identityInput.clientSecret;
      await writeFile(identityFile, JSON.stringify(identityInput));
      const adminEnv = {
        ATLAS_ADMIN_DATABASE_URL: runtimeUrl,
        ATLAS_ADMIN_DATABASE_TLS: "disable",
        ATLAS_ADMIN_IDENTITY_CONFIG: identityFile,
        ATLAS_ADMIN_CLIENT_SECRET: configInput.clientSecret,
        ATLAS_ADMIN_SESSION_TOKEN: alice.session,
      };
      const deps = {
        createIdentity: ({ config: identityConfig, store: cliStore }) =>
          createEntraIdentity({
            config: identityConfig,
            store: cliStore,
            oidcConfigurationFactory: factory,
            directoryFetch: transport,
          }),
      };
      const argv = [
        "--actor",
        alice.id,
        "--object-id",
        objectId,
        "--grant",
        "--reason",
        "First administrator",
        "--ticket",
        "OPS-1",
      ];
      const preview = await runAdminCli({ argv, env: adminEnv, deps });
      assert.equal(preview.plan.effect, "grant");
      const applied = await runAdminCli({
        argv: [...argv, "--apply", "--expect-plan", preview.planDigest],
        env: adminEnv,
        deps,
      });
      assert.equal(applied.applied, true);
      const session = await get(alice, "/api/session");
      expect(session, 200);
      assert.equal(session.json.deploymentRole, "platform-administrator");

      // Folders: root bootstrap, children, and deletion of an empty folder.
      const me = { type: "user", tenantId, objectId };
      const folder = (name, parentId) => ({
        parentId,
        name,
        accessMode: "restricted",
        owners: [me],
        grants: [{ principal: me, role: "folder-owner" }],
      });
      const root = await send(alice, "POST", "/api/v1/folders", {
        body: folder("Architecture", null),
      });
      expect(root, 201);
      const archive = await send(alice, "POST", "/api/v1/folders", {
        body: folder("Archive", root.json.id),
      });
      expect(archive, 201);
      const empty = await send(alice, "POST", "/api/v1/folders", {
        body: folder("Empty", root.json.id),
      });
      expect(empty, 201);
      const emptyRead = await get(alice, `/api/v1/folders/${empty.json.id}`);
      expect(emptyRead, 200);
      expect(
        await send(alice, "DELETE", `/api/v1/folders/${empty.json.id}`, {
          ifMatch: emptyRead.headers.etag,
        }),
        204,
      );
      expect(await get(alice, `/api/v1/folders/${empty.json.id}`), 404);
      // Personal area provisioning.
      expect(await get(bob, "/api/v1/personal"), 200);

      // Documents: create and save a revision.
      const documentBody = (title) => ({
        folderId: root.json.id,
        title,
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      });
      const created = await send(alice, "POST", "/api/v1/documents", {
        body: documentBody("Published"),
      });
      expect(created, 201);
      const read = await get(alice, `/api/v1/documents/${created.json.id}`);
      expect(read, 200);
      const saved = await send(
        alice,
        "POST",
        `/api/v1/documents/${created.json.id}/revisions`,
        {
          body: {
            expectedRevisionId: read.json.headRevisionId,
            yaml: `${yaml}# second\n`,
            schemaVersion: "1",
            summary: "Second",
          },
          ifMatch: read.headers.etag,
        },
      );
      expect(saved, 201);

      // Proposal and owner self-approval: publication, seals and receipt.
      const proposal = await send(alice, "POST", "/api/v1/proposals", {
        body: {
          targetDocumentId: created.json.id,
          submittedDocumentId: created.json.id,
          submittedRevisionId: saved.json.id,
          expectedPublicationId: null,
          summary: "First publication",
        },
      });
      expect(proposal, 201);
      const proposalRead = await get(
        alice,
        `/api/v1/proposals/${proposal.json.id}`,
      );
      expect(proposalRead, 200);
      const approved = await send(
        alice,
        "POST",
        `/api/v1/proposals/${proposal.json.id}/approve`,
        {
          body: {
            expectedPublicationId: null,
            submittedRevisionId: saved.json.id,
            comment: "Approved",
          },
          ifMatch: proposalRead.headers.etag,
          key: randomUUID(),
        },
      );
      expect(approved, 201);
      expect(
        await get(alice, `/api/v1/documents/${created.json.id}/published`),
        200,
      );

      // Move preview and commit.
      const movable = await send(alice, "POST", "/api/v1/documents", {
        body: documentBody("Movable"),
      });
      expect(movable, 201);
      people.movable = movable.json.id;
      people.archive = archive.json.id;
      const movePreview = await send(
        alice,
        "POST",
        `/api/v1/documents/${movable.json.id}/move-preview`,
        { body: { destinationFolderId: archive.json.id } },
      );
      expect(movePreview, 200);
      const moved = await send(
        alice,
        "POST",
        `/api/v1/documents/${movable.json.id}/move`,
        {
          body: {
            previewId: movePreview.json.id,
            destinationFolderId: archive.json.id,
            expectedDestinationEtag: movePreview.json.destinationEtag,
            acknowledgeExposure: false,
          },
          ifMatch: movePreview.json.sourceEtag,
        },
      );
      expect(moved, 200);

      // Soft deletion and restore.
      const doomed = await send(alice, "POST", "/api/v1/documents", {
        body: documentBody("Doomed"),
      });
      expect(doomed, 201);
      const doomedRead = await get(
        alice,
        `/api/v1/documents/${doomed.json.id}`,
      );
      expect(
        await send(alice, "DELETE", `/api/v1/documents/${doomed.json.id}`, {
          ifMatch: doomedRead.headers.etag,
        }),
        204,
      );
      const tombstone = await get(
        alice,
        `/api/v1/deleted-documents/${doomed.json.id}`,
      );
      expect(tombstone, 200);
      expect(
        await send(
          alice,
          "POST",
          `/api/v1/documents/${doomed.json.id}/restore-deleted`,
          { body: {}, ifMatch: tombstone.headers.etag },
        ),
        200,
      );

      // Personal API keys.
      expect(
        await send(bob, "POST", "/api/v1/me/api-keys", {
          body: { name: "Laptop", validity: "30d" },
        }),
        201,
      );
      expect(
        await send(alice, "POST", "/api/v1/me/api-keys", {
          body: { name: "Agent", validity: "7d" },
        }),
        201,
      );

      // Suspension ends Bob's sessions and keys (triggers run as atlas_runtime).
      const bobState = await get(alice, `/api/v1/admin/users/${bob.id}`);
      expect(bobState, 200);
      assert.equal(bobState.json.activeApiKeys, 1);
      const suspended = await send(
        alice,
        "POST",
        `/api/v1/admin/users/${bob.id}/suspension`,
        { body: { reason: "Left the team" }, ifMatch: bobState.headers.etag },
      );
      expect(suspended, 200);
      assert.equal(suspended.json.status, "suspended");
      assert.equal(suspended.json.activeApiKeys, 0);
      assert.equal(suspended.json.activeSessions, 0);
      expect(await get(bob, "/api/session"), 401);
      const keys = (
        await appSu.query(
          "SELECT count(*) FILTER (WHERE revoked_at IS NULL)::int AS active, count(*)::int AS total FROM api_keys WHERE subject_id = $1",
          [bob.id],
        )
      ).rows[0];
      assert.deepEqual(keys, { active: 0, total: 1 });

      // Logout, and readiness still holds with the new content (seal coverage).
      expect(await send(alice, "POST", "/api/auth/logout"), 204);
      people.alice = await signIn(objectId);
      expect(await call(port, "/health/ready"), 200);
    },
  );

  // A row write calls the function of migration 183. Expected red without its
  // line in infra/azure/sql/20-runtime-grants.sql: permission denied, a 503.
  await t.test(
    "atlas_runtime adds, changes, deletes and restores the rows of a table",
    async () => {
      const { alice } = people;
      const made = await send(alice, "POST", "/api/v1/documents", {
        body: {
          folderId: people.archive,
          title: "Visits",
          kind: "table",
          yaml: `table: 1
title: Visits
one: visit
columns:
  - { key: no, label: No, type: text }
  - { key: who, label: Who, type: person }
views:
  - { id: all, name: All, kind: grid }
`,
          schemaVersion: "1",
          dependencySelections: [],
        },
      });
      expect(made, 201);
      const at = `/api/v1/tables/${made.json.id}`;
      const added = await send(alice, "POST", `${at}/rows`, {
        body: { rows: [{ cells: { no: "V-1", who: alice.id } }] },
      });
      expect(added, 201);
      const [{ id: rowId }] = added.json.rows;
      // Once more, now that the table has a store.
      expect(
        await send(alice, "POST", `${at}/rows`, {
          body: { rows: [{ cells: { no: "V-2" } }] },
        }),
        201,
      );
      const changed = await send(alice, "PATCH", `${at}/rows`, {
        body: {
          rows: [
            {
              rowId,
              version: added.json.rows[0].version,
              cells: { no: "V-3" },
            },
          ],
        },
      });
      expect(changed, 200);
      const restored = await send(alice, "POST", `${at}/restore`, {
        body: { scope: "cell", rowId, key: "no", seq: added.json.changeSeq },
      });
      expect(restored, 200);
      const now = (await get(alice, `${at}/rows`)).json.rows;
      assert.deepEqual(
        now.map((row) => row.cells),
        [{ no: "V-1", who: alice.id }, { no: "V-2" }],
      );
      expect(
        await send(alice, "DELETE", `${at}/rows`, {
          body: { rows: [{ rowId, version: now[0].version }] },
        }),
        200,
      );
      expect(
        await send(alice, "POST", `${at}/restore`, {
          body: { scope: "row", rowId, seq: added.json.changeSeq },
        }),
        200,
      );
      assert.equal((await get(alice, `${at}/rows`)).json.rows.length, 2);
    },
  );

  await t.test(
    "atlas_runtime is refused DDL, TRUNCATE and writes to permanent records",
    async () => {
      const rt = new pg.Client({ connectionString: runtimeUrl });
      await rt.connect();
      try {
        assert.equal(
          (await rt.query("SELECT current_user AS who")).rows[0].who,
          ROLES.runtime,
        );
        assert.ok(
          (await rt.query("SELECT count(*) FROM public.documents")).rows[0],
        );
        assert.ok(
          (await rt.query("SELECT count(*) FROM public.reference_edges"))
            .rows[0],
        );
        assert.ok(
          (
            await rt.query(
              "SELECT count(*) FROM public.catalog_reference_edges",
            )
          ).rows[0],
        );
        // DG-157: a Media rename or move sets only these columns; the row
        // locks the services take need UPDATE on any one of them.
        for (const sql of [
          "UPDATE public.document_folders SET name = name, parent_id = parent_id, version = version + 1 WHERE false",
          "UPDATE public.document_media_items SET name = name, folder_id = folder_id, version = version + 1 WHERE false",
          "SELECT id FROM public.document_folders WHERE false FOR UPDATE",
          "SELECT id FROM public.document_folders WHERE false FOR SHARE",
          "SELECT id FROM public.document_media_items WHERE false FOR UPDATE",
          // DG-181: a folder publication's decision sets only these columns.
          "UPDATE public.folder_publications SET status = status, decision_actor_id = decision_actor_id, decision_at = decision_at, decision_comment = decision_comment, version = version + 1 WHERE false",
          "SELECT id FROM public.folder_publications WHERE false FOR UPDATE",
          // DG-593 (schema 185): a delete of rows empties the cells of a
          // chart's copy they were shown in, with the runtime's own rights.
          "SELECT public.empty_copied_cells(gen_random_uuid(), gen_random_uuid(), ARRAY[gen_random_uuid()])",
          // DG-341: a batch advances the progress, records or clears a failure,
          // or stops the publication.
          "UPDATE public.folder_publications SET folders_done = folders_done, published_count = published_count, batch_count = batch_count, failure_code = failure_code, failure_position = failure_position, failure_at = failure_at, stopped_actor_id = stopped_actor_id, stopped_at = stopped_at WHERE false",
        ])
          await rt.query(sql);
        for (const sql of [
          "CREATE TABLE public.intruder(id int)",
          "CREATE TEMP TABLE intruder(id int)",
          "CREATE SCHEMA intruder",
          "CREATE FUNCTION public.intruder() RETURNS int LANGUAGE sql AS 'SELECT 1'",
          "CREATE INDEX intruder ON public.documents(title)",
          "ALTER TABLE public.documents ADD COLUMN intruder int",
          "ALTER TABLE public.audit DISABLE TRIGGER USER",
          "DROP TABLE public.audit",
          "TRUNCATE public.audit",
          "TRUNCATE public.api_keys",
          "TRUNCATE public.provisioning_tokens",
          "TRUNCATE public.subject_directory_blocks",
          "TRUNCATE public.revisions",
          "TRUNCATE public.document_manifest_seals",
          "UPDATE public.audit SET action = action",
          "DELETE FROM public.audit",
          "UPDATE public.revisions SET summary = summary",
          "DELETE FROM public.revisions",
          "UPDATE public.publications SET number = number",
          "DELETE FROM public.event_outbox",
          "INSERT INTO public.document_manifest_seals SELECT id FROM public.documents LIMIT 1",
          "UPDATE public.revision_manifest_seals SET revision_id = revision_id",
          "DELETE FROM public.publication_manifest_seals",
          "DELETE FROM public.proposal_manifest_seals",
          "INSERT INTO public.review_approval_receipts SELECT proposal_id, proposal_version, approver_id FROM public.review_approval_receipts LIMIT 1",
          "UPDATE public.review_approval_receipts SET proposal_version = proposal_version",
          "DELETE FROM public.review_approval_receipts",
          // The reference index (schema 27) is written only by its SECURITY DEFINER trigger.
          "INSERT INTO public.reference_edges SELECT * FROM public.reference_edges LIMIT 1",
          "UPDATE public.reference_edges SET kind = kind",
          "DELETE FROM public.reference_edges",
          "SELECT public.refresh_reference_edges()",
          "SELECT * FROM public.reference_edges_of('00000000-0000-0000-0000-000000000000')",
          "SELECT * FROM public.placement_edges_of('00000000-0000-0000-0000-000000000000')",
          "SELECT * FROM public.board_scope_edges_of('00000000-0000-0000-0000-000000000000')",
          // The catalog pin index (schema 58) likewise (DG-258).
          "INSERT INTO public.catalog_reference_edges SELECT * FROM public.catalog_reference_edges LIMIT 1",
          "UPDATE public.catalog_reference_edges SET reference = reference",
          "DELETE FROM public.catalog_reference_edges",
          "SELECT public.refresh_catalog_reference_edges()",
          "SELECT * FROM public.catalog_reference_edges_of('00000000-0000-0000-0000-000000000000')",
          "INSERT INTO public.schema_migrations(version, name, checksum) VALUES (99, 'x', repeat('0', 64))",
          "UPDATE public.schema_migrations SET name = name",
          "DELETE FROM public.schema_migrations",
          "DELETE FROM public.api_keys",
          "DELETE FROM public.provisioning_tokens",
          // DG-615: erasure receipts are written only by erase_table_rows.
          "INSERT INTO public.table_erasures SELECT * FROM public.table_erasures LIMIT 1",
          "UPDATE public.table_erasures SET at = at",
          "DELETE FROM public.table_erasures",
          "TRUNCATE public.table_erasures",
          // DG-615 (schema 166): the comment-picture unlock receipts are
          // written only by erase_row_comments; the runtime cannot read them.
          "SELECT * FROM public.table_erasure_runs",
          "INSERT INTO public.table_erasure_runs(id, tenant_id, store_id, pictures) VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 1)",
          "SELECT public.erase_row_comments(gen_random_uuid(), ARRAY[gen_random_uuid()])",
          // DG-400: a directory block is deleted, never rewritten.
          "UPDATE public.subject_directory_blocks SET blocked_at = blocked_at",
          "DELETE FROM public.administrator_grants",
          "DELETE FROM public.documents",
          "DELETE FROM public.sessions",
          "DELETE FROM public.subjects",
          "UPDATE public.move_previews SET tenant_id = tenant_id",
          "UPDATE public.login_attempts SET return_path = return_path",
          "UPDATE public.folder_grants SET object_id = object_id",
          // DG-157: a Media row never changes document, root, asset, kind,
          // creator or creation time, and neither table is truncatable.
          "UPDATE public.document_folders SET document_id = document_id",
          "UPDATE public.document_folders SET root = root",
          "UPDATE public.document_folders SET created_by = created_by",
          "UPDATE public.document_folders SET created_at = created_at",
          "UPDATE public.document_media_items SET document_id = document_id",
          "UPDATE public.document_media_items SET asset_id = asset_id",
          "UPDATE public.document_media_items SET kind = kind",
          "UPDATE public.document_media_items SET created_by = created_by",
          "TRUNCATE public.document_folders",
          "TRUNCATE public.document_media_items",
          // DG-181: a folder publication's snapshot never changes, and its
          // row never changes requester, source or destination.
          "UPDATE public.folder_publications SET requester_id = requester_id",
          "UPDATE public.folder_publications SET source_folder_id = source_folder_id",
          "UPDATE public.folder_publications SET public_folder_id = public_folder_id",
          "DELETE FROM public.folder_publications",
          "UPDATE public.folder_publication_items SET title = title",
          "DELETE FROM public.folder_publication_items",
          "UPDATE public.folder_publication_folders SET name = name",
          "DELETE FROM public.folder_publication_folders",
          "TRUNCATE public.folder_publications",
          // DG-141: export records and their parts are append-only.
          "UPDATE public.exports SET format = format",
          "DELETE FROM public.exports",
          "UPDATE public.export_parts SET depth = depth",
          "DELETE FROM public.export_parts",
          // Their seals are written only by the SECURITY DEFINER commit trigger.
          "INSERT INTO public.export_part_seals SELECT id FROM public.exports LIMIT 1",
          "UPDATE public.export_part_seals SET export_id = export_id",
          "DELETE FROM public.export_part_seals",
          "TRUNCATE public.export_part_seals",
          "SELECT public.commit_export_part_seal()",
          "SET ROLE atlas_migrator",
          "CREATE ROLE intruder",
          "ALTER ROLE atlas_runtime CREATEDB",
        ])
          await assert.rejects(rt.query(sql), (error) => {
            assert.equal(
              error.code,
              "42501",
              `${sql}: ${error.code} ${error.message}`,
            );
            return true;
          });
      } finally {
        await rt.end();
      }
    },
  );

  // DG-141: the grants are enough for the export-records statements, and the
  // part seal is written for the runtime by the commit trigger.
  await t.test(
    "atlas_runtime writes an export record and its parts; its commit seals them",
    async () => {
      const rt = new pg.Client({ connectionString: runtimeUrl });
      await rt.connect();
      try {
        const {
          rows: [doc],
        } = await rt.query(
          "SELECT id, head_revision_id, owner_id FROM public.documents WHERE deleted_at IS NULL LIMIT 1",
        );
        assert.ok(doc, "the composed commands left a document");
        const id = randomUUID();
        const seals = async () =>
          (
            await rt.query(
              "SELECT count(*)::int AS n FROM public.export_part_seals WHERE export_id = $1",
              [id],
            )
          ).rows[0].n;
        await rt.query("BEGIN");
        await rt.query(
          `INSERT INTO public.exports (id, document_id, revision_id, subject_id, format, audience, source_kind, parts_view, created_at)
           VALUES ($1, $2, $3, $4, 'pdf', 'internal', 'revision', 'live', now())`,
          [id, doc.id, doc.head_revision_id, doc.owner_id],
        );
        await rt.query(
          `INSERT INTO public.export_parts (export_id, ordinal, depth, name, status, document_id, revision_id)
           VALUES ($1, 0, 0, 'diagram', 'draft', $2, $3)`,
          [id, doc.id, doc.head_revision_id],
        );
        assert.equal(await seals(), 0);
        await rt.query("COMMIT");
        assert.equal(await seals(), 1);
        await assert.rejects(
          rt.query(
            `INSERT INTO public.export_parts (export_id, ordinal, depth, name, status)
             VALUES ($1, 1, 0, 'diagram', 'restricted')`,
            [id],
          ),
          (error) => {
            assert.equal(error.code, "23514", error.message);
            assert.match(error.message, /export parts sealed/);
            return true;
          },
        );
      } finally {
        await rt.query("ROLLBACK");
        await rt.end();
      }
    },
  );

  // DG-403: the job ledger's upsert needs only UPDATE (last_day).
  await t.test(
    "atlas_runtime records a job day twice, the later day stays",
    async () => {
      const ledger = createDatabaseJobLedger({ store: pgStore });
      await ledger.record("db-roles-check", "2026-11-29");
      await ledger.record("db-roles-check", "2026-11-28");
      await ledger.record("db-roles-check", "2026-11-30");
      assert.deepEqual(
        [...(await ledger.lastDays(["db-roles-check"]))],
        [["db-roles-check", "2026-11-30"]],
      );
      const rt = new pg.Client({ connectionString: runtimeUrl });
      await rt.connect();
      try {
        await assert.rejects(
          rt.query(
            "UPDATE public.scheduled_job_days SET job = 'renamed' WHERE job = 'db-roles-check'",
          ),
          { code: "42501" },
        );
        await assert.rejects(
          rt.query("DELETE FROM public.scheduled_job_days"),
          { code: "42501" },
        );
      } finally {
        await rt.end();
      }
      await appSu.query(
        "DELETE FROM public.scheduled_job_days WHERE job = 'db-roles-check'",
      );
    },
  );

  // DG-401 (schema 112): the setup token, its session and the stored
  // settings, with the runtime's grants; setup is closed once a person exists.
  await t.test(
    "atlas_runtime issues and spends a setup token once and upserts a setting, never deletes either",
    async () => {
      const logs = [];
      const service = createSetupService({
        store: pgStore,
        setup: { publicOrigin: "https://atlas.test", environment: {} },
        logger: (entry) => logs.push(entry),
      });
      // People exist here: setup is closed and no token is issued.
      assert.deepEqual(await service.issueToken(), { issued: false });
      assert.deepEqual(logs, []);
      const hash = (byte) => Buffer.alloc(32, byte);
      const at = new Date();
      const later = new Date(at.getTime() + 60_000);
      await pgStore.transaction(async (tx) => {
        await tx.setup.state({ lock: true });
        await tx.setup.issueToken(hash(1), at);
      });
      assert.equal(
        await pgStore.transaction((tx) =>
          tx.setup.useToken(hash(2), later, at),
        ),
        true,
      );
      // Spent: a second use changes nothing.
      assert.equal(
        await pgStore.transaction((tx) =>
          tx.setup.useToken(hash(3), later, at),
        ),
        false,
      );
      const row = await pgStore.read((tx) => tx.setup.state());
      assert.deepEqual(row.session_hash, hash(2));
      assert.ok(row.token_used_at instanceof Date);
      // A new start replaces the token and ends the use and the session.
      await pgStore.transaction((tx) => tx.setup.issueToken(hash(4), later));
      const reissued = await pgStore.read((tx) => tx.setup.state());
      assert.deepEqual(reissued.token_hash, hash(4));
      assert.equal(reissued.token_used_at, null);
      assert.equal(reissued.session_hash, null);
      for (const value of ["One", "Two"])
        await pgStore.transaction((tx) =>
          tx.setup.putSetting("organization.name", value, false, new Date()),
        );
      assert.deepEqual(
        [
          ...(await pgStore.read((tx) =>
            tx.setup.settings(["organization.name", "organization.short-name"]),
          )),
        ],
        [["organization.name", { value: "Two", sealed: false }]],
      );
      const rt = new pg.Client({ connectionString: runtimeUrl });
      await rt.connect();
      try {
        // Completion is the runtime's since schema 117: the guard decides
        // (the slice C1 test below).
        for (const sql of [
          "DELETE FROM public.setup_state",
          "DELETE FROM public.deployment_settings",
          "UPDATE public.deployment_settings SET key = 'organization.renamed'",
          "TRUNCATE public.deployment_settings",
        ])
          await assert.rejects(rt.query(sql), { code: "42501" }, sql);
      } finally {
        await rt.end();
      }
      // The guard: a completed row never changes again and is never deleted.
      await appSu.query("BEGIN");
      try {
        await appSu.query("UPDATE public.setup_state SET completed_at = now()");
        await assert.rejects(
          appSu.query("UPDATE public.setup_state SET token_used_at = NULL"),
          { code: "23514" },
        );
      } finally {
        await appSu.query("ROLLBACK");
      }
      await appSu.query("BEGIN");
      try {
        await assert.rejects(appSu.query("DELETE FROM public.setup_state"), {
          code: "23514",
        });
      } finally {
        await appSu.query("ROLLBACK");
      }
      await appSu.query(
        "DELETE FROM public.deployment_settings WHERE key = 'organization.name'",
      );
    },
  );

  // DG-399 D7a: the administrator's pending test sign-in is a reserved
  // deployment setting, spent once by a compare-and-swap through the
  // runtime's UPDATE(value, sealed, updated_at) grant: only the caller that
  // still sees the held value wins, and clearing writes "" (no DELETE).
  await t.test(
    "atlas_runtime spends a reserved deployment setting once, by its held value",
    async () => {
      const key = "sign-in-test.probe";
      const at = new Date();
      await pgStore.transaction((tx) =>
        tx.setup.putSetting(key, "sealed-attempt-a", true, at),
      );
      assert.equal(
        await pgStore.transaction((tx) =>
          tx.setup.replaceSetting(key, "sealed-attempt-b", "", false, at),
        ),
        false,
      );
      const swaps = await Promise.all(
        [0, 1].map(() =>
          pgStore.transaction((tx) =>
            tx.setup.replaceSetting(key, "sealed-attempt-a", "", false, at),
          ),
        ),
      );
      assert.deepEqual(swaps.sort(), [false, true]);
      assert.deepEqual(
        [...(await pgStore.read((tx) => tx.setup.settings([key])))],
        [[key, { value: "", sealed: false }]],
      );
      // A read transaction cannot spend it.
      await assert.rejects(
        pgStore.read((tx) => tx.setup.replaceSetting(key, "", "x", false, at)),
      );
      await appSu.query(
        "DELETE FROM public.deployment_settings WHERE key = $1",
        [key],
      );
    },
  );

  // DG-401 slice B (schema 115): one pending test sign-in, held by hashes
  // and a sealed attempt, is spent once by its matching state and binding
  // before it expires, never once setup is complete; the result and the
  // tested digests are recorded through the runtime's column grants.
  await t.test(
    "atlas_runtime holds and spends a test sign-in once, only while it matches, is unexpired and setup is open",
    async () => {
      const hash = (byte) => Buffer.alloc(32, byte);
      const at = new Date();
      const later = new Date(at.getTime() + 60_000);
      const hold = (state, binding, expiresAt = later) =>
        pgStore.transaction((tx) =>
          tx.setup.holdProbe({
            stateHash: hash(state),
            bindingHash: hash(binding),
            sealed: `sealed-${state}`,
            expiresAt,
          }),
        );
      const take = (state, binding, when = at) =>
        pgStore.transaction((tx) =>
          tx.setup.takeProbe({
            stateHash: hash(state),
            bindingHash: hash(binding),
            at: when,
          }),
        );
      // A fresh token without a session: nothing is held.
      await pgStore.transaction((tx) => tx.setup.issueToken(hash(10), at));
      assert.equal(await hold(11, 12), false);
      assert.equal(
        await pgStore.transaction((tx) =>
          tx.setup.useToken(hash(13), later, at),
        ),
        true,
      );
      assert.equal(await hold(11, 12), true);
      // A mismatched state or binding, or an expired probe, changes nothing.
      assert.equal(await take(11, 99), null);
      assert.equal(await take(99, 12), null);
      assert.equal(await take(11, 12, later), null);
      // The match is spent once.
      assert.equal(await take(11, 12), "sealed-11");
      assert.equal(await take(11, 12), null);
      // A new hold replaces the old and clears the last result.
      await pgStore.transaction((tx) =>
        tx.setup.recordSignInResult('{"kind":"success"}', hash(14), {
          issuer: "https://accounts.google.com",
          subject: "subject-14",
          tenantId: null,
          objectId: null,
          name: "Ada",
          email: "ada@example.test",
        }),
      );
      await pgStore.transaction((tx) => tx.setup.recordMailTested(hash(15)));
      let row = await pgStore.read((tx) => tx.setup.state());
      assert.equal(row.sign_in_result, '{"kind":"success"}');
      assert.deepEqual(row.sign_in_tested, hash(14));
      assert.deepEqual(row.mail_tested, hash(15));
      assert.equal(await hold(16, 17), true);
      assert.equal(await hold(18, 19), true);
      assert.equal(await take(16, 17), null);
      row = await pgStore.read((tx) => tx.setup.state());
      assert.equal(row.sign_in_result, null);
      assert.deepEqual(row.sign_in_tested, hash(14));
      // A new token ends the pending test; the tested digests stay.
      await pgStore.transaction((tx) => tx.setup.issueToken(hash(20), at));
      const { rows } = await appSu.query(
        "SELECT probe_state_hash, probe_binding_hash, probe_draft, probe_expires_at, sign_in_tested, mail_tested FROM public.setup_state",
      );
      assert.deepEqual(
        [
          rows[0].probe_state_hash,
          rows[0].probe_binding_hash,
          rows[0].probe_draft,
          rows[0].probe_expires_at,
        ],
        [null, null, null, null],
      );
      assert.deepEqual(rows[0].mail_tested, hash(15));
      // Once setup is complete, a held probe is never spent.
      await pgStore.transaction((tx) => tx.setup.useToken(hash(21), later, at));
      assert.equal(await hold(22, 23), true);
      await appSu.query("BEGIN");
      try {
        // Since schema 117 completion clears the probe, so this state cannot
        // arise; forced with the triggers off for this transaction only, the
        // repository's own conditions still refuse it.
        await appSu.query("SET LOCAL session_replication_role = replica");
        await appSu.query("UPDATE public.setup_state SET completed_at = now()");
        await appSu.query("SET LOCAL session_replication_role = origin");
        const repository = setupRepositories({
          query: (...args) => appSu.query(...args),
          canWrite() {
            return true;
          },
          write() {},
        }).setup;
        assert.equal(
          await repository.takeProbe({
            stateHash: hash(22),
            bindingHash: hash(23),
            at,
          }),
          null,
        );
        assert.equal(
          await repository.holdProbe({
            stateHash: hash(24),
            bindingHash: hash(25),
            sealed: "sealed-24",
            expiresAt: later,
          }),
          false,
        );
      } finally {
        await appSu.query("ROLLBACK");
      }
      assert.equal(await take(22, 23), "sealed-22");
      // The runtime writes the test columns, never the token's first row
      // with a completion; completing with a session and tests still set
      // is refused by the guard (schema 117).
      const rt = new pg.Client({ connectionString: runtimeUrl });
      await rt.connect();
      try {
        await assert.rejects(
          rt.query(
            "INSERT INTO public.setup_state(singleton, completed_at) VALUES (true, now()) ON CONFLICT DO NOTHING",
          ),
          { code: "42501" },
        );
        await assert.rejects(
          rt.query("UPDATE public.setup_state SET completed_at = now()"),
          { code: "23514" },
        );
      } finally {
        await rt.end();
      }
    },
  );

  // DG-401 slice C1 (schema 117): a passed test records who signed in, as
  // a whole identity that exists only with its test; completion clears it
  // with the session and both tests in the one update the guard accepts,
  // once, and only while an administrator exists. Every completion here is
  // rolled back, so the shared database's setup row stays open.
  await t.test(
    "atlas_runtime records the tested identity and completes setup once, everything cleared, only with an administrator",
    async () => {
      const hash = (byte) => Buffer.alloc(32, byte);
      const at = new Date();
      const later = new Date(at.getTime() + 60_000);
      const identity = {
        issuer: "https://login.microsoftonline.com/tenant/v2.0",
        subject: "subject-1",
        tenantId: "11111111-2222-4333-8444-555555555555",
        objectId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        name: "Ada",
        email: null,
      };
      await pgStore.transaction((tx) => tx.setup.issueToken(hash(30), at));
      await pgStore.transaction((tx) => tx.setup.useToken(hash(31), later, at));
      await pgStore.transaction((tx) =>
        tx.setup.recordSignInResult('{"kind":"success"}', hash(32), identity),
      );
      await pgStore.transaction((tx) => tx.setup.recordMailTested(hash(33)));
      const row = await pgStore.read((tx) => tx.setup.state());
      assert.deepEqual(
        [
          row.tested_issuer,
          row.tested_subject,
          row.tested_tenant_id,
          row.tested_object_id,
          row.tested_name,
          row.tested_email,
        ],
        [
          identity.issuer,
          identity.subject,
          identity.tenantId,
          identity.objectId,
          "Ada",
          null,
        ],
      );
      // An identity is whole and exists only with its passed test.
      for (const sql of [
        "UPDATE public.setup_state SET tested_subject = NULL",
        "UPDATE public.setup_state SET tested_object_id = NULL",
        "UPDATE public.setup_state SET sign_in_tested = NULL",
      ])
        await assert.rejects(appSu.query(sql), { code: "23514" }, sql);
      const rt = new pg.Client({ connectionString: runtimeUrl });
      await rt.connect();
      const repository = setupRepositories({
        query: (...args) => rt.query(...args),
        canWrite() {
          return true;
        },
        write() {},
      }).setup;
      try {
        // Completion leaving the session or any test behind is refused.
        for (const sql of [
          "UPDATE public.setup_state SET completed_at = now()",
          "UPDATE public.setup_state SET completed_at = now(), session_hash = NULL, session_expires_at = NULL",
          "UPDATE public.setup_state SET completed_at = now(), session_hash = NULL, session_expires_at = NULL, sign_in_tested = NULL, tested_issuer = NULL, tested_subject = NULL, tested_tenant_id = NULL, tested_object_id = NULL, tested_name = NULL",
        ])
          await assert.rejects(rt.query(sql), { code: "23514" }, sql);
        // The repository's completion clears everything, once.
        await rt.query("BEGIN");
        try {
          assert.equal(await repository.complete(new Date()), true);
          const { rows } = await rt.query(
            "SELECT completed_at, session_hash, probe_state_hash, sign_in_tested, mail_tested, tested_issuer, tested_tenant_id FROM public.setup_state",
          );
          const { completed_at: completed, ...rest } = rows[0];
          assert.ok(completed instanceof Date);
          assert.ok(Object.values(rest).every((value) => value === null));
          assert.equal(await repository.complete(new Date()), false);
          await assert.rejects(
            rt.query("UPDATE public.setup_state SET token_used_at = NULL"),
            { code: "23514" },
          );
        } finally {
          await rt.query("ROLLBACK");
        }
        // The identity engine's owner, through the runtime's own grants.
        await rt.query("BEGIN");
        try {
          const id = await repository.createGoogleOwner({
            subject: "google-subject-1",
            name: "Ada Owner",
            email: "owner@example.org",
            at: new Date(),
          });
          const { rows } = await rt.query(
            `SELECT u."atlasOwner", u."emailVerified", a."providerId", a."accountId"
             FROM auth."user" u JOIN auth.account a ON a."userId" = u.id WHERE u.id = $1`,
            [id],
          );
          assert.deepEqual(rows, [
            {
              atlasOwner: true,
              emailVerified: true,
              providerId: "google",
              accountId: "google-subject-1",
            },
          ]);
        } finally {
          await rt.query("ROLLBACK");
        }
      } finally {
        await rt.end();
      }
      // Without an administrator (every one suspended, no owner user) the
      // guard refuses even a fully cleared completion; with the identity
      // engine's owner it accepts it.
      await appSu.query("BEGIN");
      try {
        await appSu.query("ALTER TABLE public.subjects DISABLE TRIGGER USER");
        await appSu.query(
          `UPDATE public.subjects s SET suspended_at = now(), suspension_reason = 'setup guard test',
             suspended_by = (SELECT o.id FROM public.subjects o WHERE o.id <> s.id LIMIT 1)
           WHERE atlas_administrator AND suspended_at IS NULL`,
        );
        await appSu.query('DELETE FROM auth."user" WHERE "atlasOwner"');
        await appSu.query("SAVEPOINT cleared");
        await assert.rejects(
          setupRepositories({
            query: (...args) => appSu.query(...args),
            canWrite() {
              return true;
            },
            write() {},
          }).setup.complete(new Date()),
          (error) => {
            assert.equal(error.code, "23514");
            assert.match(error.message, /administrator/);
            return true;
          },
        );
        await appSu.query("ROLLBACK TO SAVEPOINT cleared");
        await setupRepositories({
          query: (...args) => appSu.query(...args),
          canWrite() {
            return true;
          },
          write() {},
        }).setup.createGoogleOwner({
          subject: "google-subject-2",
          name: "Ada Owner",
          email: "owner2@example.org",
          at: new Date(),
        });
        assert.equal(
          await setupRepositories({
            query: (...args) => appSu.query(...args),
            canWrite() {
              return true;
            },
            write() {},
          }).setup.complete(new Date()),
          true,
        );
      } finally {
        await appSu.query("ROLLBACK");
      }
      const open = await pgStore.read((tx) => tx.setup.state());
      assert.equal(open.completed_at, null);
      assert.equal(open.tested_issuer, identity.issuer);
    },
  );

  // DG-401 slice C1: the whole Microsoft Entra completion chain through the
  // runtime's pool and grants: the setup service finishes setup in one
  // policy-mutating transaction (the person, invited, granted through the
  // operator path, audited, then the guarded completion). People exist in
  // this database, so the "setup open" check is answered true for this one
  // transaction, which is then rolled back: the shared row stays open.
  await t.test(
    "atlas_runtime runs the Microsoft Entra completion chain: the tested person becomes administrator, audited, setup completes",
    async () => {
      const tenantId = randomUUID();
      const objectId = randomUUID();
      const environment = {
        ATLAS_IDENTITY_PROVIDER: "entra",
        ATLAS_ENTRA_TENANT_ID: tenantId,
        ATLAS_ENTRA_CLIENT_ID: randomUUID(),
        // The organization is named by the environment here.
        [ORGANIZATION_ENVIRONMENT.name]: "Example Org",
      };
      const secrets = { ATLAS_ENTRA_CLIENT_SECRET: "entra~db-roles.secret" };
      const sessionSecret = randomBytes(32).toString("base64url");
      const requestId = randomUUID();
      // The store wraps any error a callback throws; this flag tells the
      // deliberate rollback from a real failure.
      let rolledBack = false;
      let outcome;
      let seen;
      const store = {
        read: (fn) => pgStore.read(fn),
        transaction: (fn, options) =>
          pgStore
            .transaction(async (tx) => {
              const at = new Date();
              await tx.setup.issueToken(Buffer.alloc(32, 40), at);
              await tx.setup.useToken(
                createHash("sha256").update(sessionSecret).digest(),
                new Date(at.getTime() + 60_000),
                at,
              );
              // Who may sign in has no environment key: stored, as the
              // wizard saves it, and the tested digest is of exactly the
              // values the service will read in this transaction.
              await tx.setup.putSetting(
                "sign-in.admission",
                "invitation",
                false,
                at,
              );
              const stored = new Map();
              for (const [key, row] of await tx.setup.settings(
                CONNECTION_SETTING_KEYS,
              ))
                if (!row.sealed) stored.set(key, row.value);
              const { digest } = signInFrom(
                {},
                { environment, secrets, stored },
                { full: true },
              );
              await tx.setup.recordSignInResult('{"kind":"success"}', digest, {
                issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
                subject: "subject-entra-chain",
                tenantId,
                objectId,
                name: "Ada Admin",
                email: null,
              });
              // The repositories are frozen: a copy answers "setup open".
              outcome = await fn({
                ...tx,
                setup: { ...tx.setup, open: async () => true },
              });
              // Deferred checks run now, as they would at commit.
              await tx.checkDeferredConstraints();
              const subject = await tx.query(
                "SELECT id, display_name, identity_provider, atlas_administrator FROM subjects WHERE tenant_id = $1 AND object_id = $2",
                [tenantId, objectId],
              );
              const audit = await tx.query(
                "SELECT actor_id, resource_id, request_id, details FROM audit WHERE action = $1 AND request_id = $2",
                [SETUP_ADMINISTRATOR_AUDIT_ACTION, requestId],
              );
              seen = {
                subject: subject.rows,
                audit: audit.rows,
                state: await tx.setup.state(),
              };
              rolledBack = true;
              throw new Error("roll back the completion chain");
            }, options)
            .catch((error) => {
              if (rolledBack) return outcome;
              // The store wraps it; the cause is the failure to show.
              throw error.cause ?? error;
            }),
      };
      const service = createSetupService({
        store,
        setup: { publicOrigin: "https://atlas.test", environment, secrets },
      });
      assert.deepEqual(
        await service.completeSetup(sessionSecret, { requestId }),
        { restart: true },
      );
      assert.equal(seen.subject.length, 1);
      const [person] = seen.subject;
      assert.equal(person.display_name, "Ada Admin");
      assert.equal(person.identity_provider, "entra");
      assert.equal(person.atlas_administrator, true);
      assert.equal(seen.audit.length, 1);
      assert.equal(seen.audit[0].actor_id, person.id);
      assert.equal(seen.audit[0].resource_id, person.id);
      assert.equal(seen.audit[0].details.authority, "setup");
      assert.ok(seen.state.completed_at instanceof Date);
      for (const column of [
        "session_hash",
        "sign_in_tested",
        "tested_issuer",
        "tested_tenant_id",
        "tested_object_id",
      ])
        assert.equal(seen.state[column], null, column);
      // Rolled back: no person, no audit record, setup still open.
      const { rows } = await appSu.query(
        "SELECT count(*)::int AS n FROM public.subjects WHERE tenant_id = $1",
        [tenantId],
      );
      assert.equal(rows[0].n, 0);
      assert.equal(
        (await pgStore.read((tx) => tx.setup.state())).completed_at,
        null,
      );
    },
  );

  // DG-401, the email-and-password slice (owner decision 2026-12-01): under
  // Atlas's own sign-in with email and password on, the setup session names
  // the first administrator. Through the runtime's pool and grants: the
  // engine's owner user and its password account (hashed by the engine's
  // hasher, verified by the engine), the completion in the same
  // transaction, and the password nowhere else (setup row, audit, logs).
  // A failed owner write leaves setup open with its session. Rolled back.
  await t.test(
    "atlas_runtime names the email-and-password first administrator in the completion transaction; the password is stored only as the engine's hash",
    async () => {
      const environment = {
        ATLAS_IDENTITY_PROVIDER: "better-auth",
        [ORGANIZATION_ENVIRONMENT.name]: "Example Org",
      };
      const password = `typed-${randomBytes(12).toString("base64url")}`;
      const email = `owner-${randomUUID()}@example.org`;
      const sessionSecret = randomBytes(32).toString("base64url");
      const requestId = randomUUID();
      const logs = [];
      let rolledBack = false;
      let outcome;
      let seen;
      // `conflict`: an engine user with the address exists, so the owner
      // write fails and the store rolls the whole transaction back.
      const store = (conflict) => ({
        read: (fn) => pgStore.read(fn),
        transaction: (fn, options) =>
          pgStore
            .transaction(async (tx) => {
              const at = new Date();
              await tx.setup.issueToken(Buffer.alloc(32, 41), at);
              await tx.setup.useToken(
                createHash("sha256").update(sessionSecret).digest(),
                new Date(at.getTime() + 60_000),
                at,
              );
              await tx.setup.putSetting(
                "sign-in.admission",
                "invitation",
                false,
                at,
              );
              await tx.setup.putSetting(
                "personal.email-password",
                "true",
                false,
                at,
              );
              if (conflict) {
                await tx.query(
                  `INSERT INTO auth."user"(id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, 'Someone', $2, true, now(), now())`,
                  [randomUUID(), email],
                );
                await fn({
                  ...tx,
                  setup: { ...tx.setup, open: async () => true },
                });
                throw new Error("the owner write did not fail");
              } else {
                outcome = await fn({
                  ...tx,
                  setup: { ...tx.setup, open: async () => true },
                });
                await tx.checkDeferredConstraints();
                const owner = await tx.query(
                  `SELECT u.name, u."atlasOwner", u."emailVerified", a."providerId", a."accountId" = u.id::text AS "accountIsUser", a.password
                   FROM auth."user" u JOIN auth.account a ON a."userId" = u.id WHERE u.email = $1`,
                  [email],
                );
                const audit = await tx.query(
                  "SELECT details FROM audit WHERE request_id = $1",
                  [requestId],
                );
                seen = {
                  owner: owner.rows,
                  audit: audit.rows,
                  state: await tx.setup.state(),
                };
              }
              rolledBack = true;
              throw new Error("roll back the completion");
            }, options)
            .catch((error) => {
              if (rolledBack) return outcome;
              throw error.cause ?? error;
            }),
      });
      const service = (conflict) =>
        createSetupService({
          store: store(conflict),
          setup: { publicOrigin: "https://atlas.test", environment },
          logger: (entry) => logs.push(entry),
        });
      const administrator = { email, password, name: "Ada Owner" };

      // The owner write fails: nothing is written, setup stays open.
      await assert.rejects(
        service(true).completeSetup(sessionSecret, {
          requestId,
          administrator,
        }),
        (error) => {
          assert.equal(error.code, "23505", String(error));
          return true;
        },
      );
      assert.equal(rolledBack, false);
      assert.equal(
        (await pgStore.read((tx) => tx.setup.state())).completed_at,
        null,
      );
      assert.deepEqual(
        await service(false).completeSetup(sessionSecret, {
          requestId,
          administrator,
        }),
        { restart: true },
      );
      assert.equal(seen.owner.length, 1);
      const [owner] = seen.owner;
      assert.deepEqual(
        { ...owner, password: undefined },
        {
          name: "Ada Owner",
          atlasOwner: true,
          emailVerified: true,
          providerId: "credential",
          accountIsUser: true,
          password: undefined,
        },
      );
      // The engine's own hasher: the engine verifies it.
      assert.notEqual(owner.password, password);
      assert.equal(
        await verifyPassword({ hash: owner.password, password }),
        true,
      );
      assert.ok(seen.state.completed_at instanceof Date);
      // The password is nowhere else: not the setup row, the audit records
      // of this request, or the captured logs.
      for (const [label, value] of [
        ["setup_state", seen.state],
        ["audit", seen.audit],
        ["logs", logs],
      ])
        assert.ok(!JSON.stringify(value).includes(password), label);
      // Rolled back: no owner, setup still open.
      const { rows } = await appSu.query(
        'SELECT count(*)::int AS n FROM auth."user" WHERE email = $1',
        [email],
      );
      assert.equal(rows[0].n, 0);
      assert.equal(
        (await pgStore.read((tx) => tx.setup.state())).completed_at,
        null,
      );
    },
  );

  // DG-401 slice C1 (schema 117): nobody invites themselves (020), except
  // the open setup's tested Microsoft Entra identity, whose invitation lets
  // the first administrator sign in outside every eligibility group. Each
  // case is checked by the insert guard at once; all of it is rolled back.
  await t.test(
    "a self-invitation is refused unless it is the open setup's tested identity",
    async () => {
      const tenantId = randomUUID();
      const tested = randomUUID();
      const other = randomUUID();
      const people = {};
      const invite = (id) =>
        appSu.query(
          "INSERT INTO public.subject_invitations(id, subject_id, invited_by) VALUES ($1, $2, $2)",
          [randomUUID(), id],
        );
      const refused = async (
        label,
        id,
        message = /nobody invites themselves/,
      ) => {
        await appSu.query("SAVEPOINT self_invitation");
        await assert.rejects(
          invite(id),
          (error) => {
            assert.equal(error.code, "23514", label);
            assert.match(error.message, message, label);
            return true;
          },
          label,
        );
        await appSu.query("ROLLBACK TO SAVEPOINT self_invitation");
      };
      // The setup row's columns, set past guard_setup_state (which this
      // test is not about), the subjects' guards and checks still on.
      const setRow = async (sql, values) => {
        await appSu.query("SET LOCAL session_replication_role = replica");
        await appSu.query(sql, values);
        await appSu.query("SET LOCAL session_replication_role = origin");
      };
      await appSu.query("BEGIN");
      try {
        for (const [name, tenant, objectId] of [
          ["tested", tenantId, tested],
          ["other", tenantId, other],
          // The tested object ID under another tenant.
          ["elsewhere", randomUUID(), tested],
        ])
          people[name] = (
            await appSu.query(
              "INSERT INTO public.subjects(id, tenant_id, object_id, display_name) VALUES ($1, $2, $3, $4) RETURNING id",
              [randomUUID(), tenant, objectId, name],
            )
          ).rows[0].id;
        await setRow(
          `UPDATE public.setup_state SET completed_at = NULL, session_hash = $1, session_expires_at = now() + interval '1 hour',
             sign_in_tested = $1, tested_issuer = 'https://login.microsoftonline.com/t/v2.0', tested_subject = 'subject-self',
             tested_tenant_id = $2, tested_object_id = $3, tested_name = NULL, tested_email = NULL`,
          [Buffer.alloc(32, 50), tenantId, tested],
        );
        // Another person of the tenant, during that same setup.
        await refused("another person during setup", people.other);
        // The tested object ID in another tenant, during that same setup.
        await refused(
          "the tested object ID in another tenant",
          people.elsewhere,
        );
        // The tested person, once their session has expired.
        await appSu.query("SAVEPOINT expired");
        await setRow(
          "UPDATE public.setup_state SET session_expires_at = now() - interval '1 minute'",
        );
        await refused(
          "the tested person after the session expired",
          people.tested,
        );
        await appSu.query("ROLLBACK TO SAVEPOINT expired");
        // The tested person, suspended: 020's first rule still refuses.
        await appSu.query("SAVEPOINT suspended");
        await setRow(
          "UPDATE public.subjects SET suspended_at = now(), suspended_by = $2, suspension_reason = 'test' WHERE id = $1",
          [people.tested, people.other],
        );
        await refused(
          "the tested person, suspended",
          people.tested,
          /must start active for an active person/,
        );
        await appSu.query("ROLLBACK TO SAVEPOINT suspended");
        // The tested person, once setup is complete.
        await appSu.query("SAVEPOINT completed");
        await setRow(
          "UPDATE public.setup_state SET completed_at = now(), session_hash = NULL, session_expires_at = NULL, sign_in_tested = NULL, tested_issuer = NULL, tested_subject = NULL, tested_tenant_id = NULL, tested_object_id = NULL",
        );
        await refused("the tested person after completion", people.tested);
        await appSu.query("ROLLBACK TO SAVEPOINT completed");
        // The tested person, without a live session.
        await appSu.query("SAVEPOINT sessionless");
        await setRow(
          "UPDATE public.setup_state SET session_hash = NULL, session_expires_at = NULL",
        );
        await refused("the tested person without a session", people.tested);
        await appSu.query("ROLLBACK TO SAVEPOINT sessionless");
        // The tested person while setup is open: accepted by the guard.
        await invite(people.tested);
      } finally {
        await appSu.query("ROLLBACK");
      }
    },
  );

  await t.test(
    "without UPDATE on one move_previews column a preview fails; the grants phase restores it",
    async () => {
      const alice = people.alice;
      const count = async () =>
        (await appSu.query("SELECT count(*)::int AS n FROM move_previews"))
          .rows[0].n;
      await appSu.query(
        `REVOKE UPDATE (expires_at) ON public.move_previews FROM ${ROLES.runtime}`,
      );
      const before = await count();
      const refused = await send(
        alice,
        "POST",
        `/api/v1/documents/${people.movable}/move-preview`,
        { body: { destinationFolderId: people.archive } },
      );
      expect(refused, 503);
      assert.equal(await count(), before);
      await applyGrants(config({}, "grants"));
      expect(
        await send(
          alice,
          "POST",
          `/api/v1/documents/${people.movable}/move-preview`,
          {
            body: { destinationFolderId: people.archive },
          },
        ),
        200,
      );
    },
  );

  await t.test(
    "a grant file that lets atlas_backup change a row is refused and rolled back",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "atlas-grants-"));
      cleanups.push(() => rm(dir, { recursive: true, force: true }));
      for (const file of await loadSqlFiles())
        await writeFile(
          join(dir, file.name),
          file.name === "30-backup-role.sql"
            ? `${file.sql}\nGRANT UPDATE (title) ON public.documents TO ${ROLES.backup};\n`
            : file.sql,
        );
      const acl = async () =>
        (
          await appSu.query(
            "SELECT c.relacl::text AS acl, (SELECT jsonb_agg(attacl::text ORDER BY attname) FROM pg_attribute WHERE attrelid = c.oid AND attacl IS NOT NULL) AS columns FROM pg_class c WHERE c.oid = 'public.documents'::regclass",
          )
        ).rows[0];
      const before = await acl();
      await assert.rejects(
        applyGrants(config({}, "grants"), { directory: dir }),
        (error) =>
          error.code === "verification-failed" &&
          /atlas_backup/.test(error.message),
      );
      assert.deepEqual(await acl(), before);
    },
  );

  await t.test(
    "the audit reader reads audit and nothing else, and writes nothing",
    async () => {
      const password = secret();
      secrets.push(password);
      await su.query(
        `CREATE ROLE ${auditPerson} LOGIN NOSUPERUSER PASSWORD '${password}'`,
      );
      // The runbook step: the owner grants the role to a named person.
      await su.query(`GRANT ${AUDIT_READER} TO ${auditPerson}`);
      const person = new pg.Client({
        connectionString: at(auditPerson, password, database),
      });
      await person.connect();
      cleanups.push(() => person.end());
      const refused = async (sql, label) =>
        assert.rejects(person.query(sql), { code: "42501" }, label ?? sql);
      assert.ok(
        (await person.query("SELECT count(*)::int AS n FROM public.audit"))
          .rows[0].n >= 0,
      );
      // Every other table and view, in public and in auth, is refused.
      const others = (
        await appSu.query(
          "SELECT quote_ident(n.nspname) || '.' || quote_ident(c.relname) AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public','auth') AND c.relkind IN ('r','p','v','m','f') AND NOT (n.nspname = 'public' AND c.relname = 'audit') ORDER BY 1",
        )
      ).rows.map((row) => row.name);
      assert.ok(others.length > 50, "the schema's other tables");
      for (const name of others)
        await refused(`SELECT 1 FROM ${name} LIMIT 1`, name);
      // No write on audit, no DDL, no function.
      const actor = (
        await appSu.query("SELECT id FROM public.subjects LIMIT 1")
      ).rows[0].id;
      await refused(
        `INSERT INTO public.audit(id, actor_id, action) VALUES ('${randomUUID()}', '${actor}', 'reader.write')`,
      );
      await refused("UPDATE public.audit SET action = action");
      await refused("DELETE FROM public.audit");
      await refused("TRUNCATE public.audit");
      await refused("CREATE TABLE public.reader_table(id integer)");
      // Its own login is no way in: the role has none.
      await assert.rejects(
        new pg.Client({
          connectionString: at(AUDIT_READER, secret(), database),
        }).connect(),
        (error) => error.code === "28000" || error.code === "28P01",
      );
    },
  );

  await t.test(
    "a release's grants phase alone creates or corrects the audit reader; a wider grant is refused and rolled back",
    async () => {
      // A login someone added is removed again by the grants phase.
      await su.query(`ALTER ROLE ${AUDIT_READER} LOGIN`);
      const corrected = cli("grants");
      assert.equal(corrected.status, 0, JSON.stringify(corrected.err));
      assert.equal(corrected.out.auditReader, "corrected");
      assert.equal(
        (
          await su.query(
            "SELECT rolcanlogin FROM pg_roles WHERE rolname = $1",
            [AUDIT_READER],
          )
        ).rows[0].rolcanlogin,
        false,
      );
      // A grant file that lets the reader read another table is refused.
      const dir = await mkdtemp(join(tmpdir(), "atlas-grants-"));
      cleanups.push(() => rm(dir, { recursive: true, force: true }));
      for (const file of await loadSqlFiles())
        await writeFile(
          join(dir, file.name),
          file.name === "40-audit-reader.sql"
            ? `${file.sql}\nGRANT SELECT ON public.subjects TO ${AUDIT_READER};\n`
            : file.sql,
        );
      const acl = async () =>
        (
          await appSu.query(
            "SELECT relacl::text AS acl FROM pg_class WHERE oid = 'public.subjects'::regclass",
          )
        ).rows[0].acl;
      const before = await acl();
      await assert.rejects(
        applyGrants(config({}, "grants"), { directory: dir }),
        (error) =>
          error.code === "verification-failed" &&
          /atlas_audit_reader/.test(error.message),
      );
      assert.deepEqual(await acl(), before);
      // A deployment that predates the role: the release's grants phase
      // creates it (the release runs no roles phase).
      await su.query(`REVOKE ${AUDIT_READER} FROM ${auditPerson}`);
      await appSu.query(`DROP OWNED BY ${AUDIT_READER}`);
      await su.query(`DROP ROLE ${AUDIT_READER}`);
      const created = cli("grants");
      assert.equal(created.status, 0, JSON.stringify(created.err));
      assert.equal(created.out.auditReader, "created");
      assert.equal(created.out.auditReaderReadableTables, 1);
      const again = cli("grants");
      assert.equal(again.out.auditReader, "present");
    },
  );

  await t.test(
    "db-telemetry: the runtime role reads the sizes and writes one numbers-only line",
    async () => {
      const lines = [];
      await recordDatabaseTelemetry({
        store: pgStore,
        log: (line) => lines.push(line),
      });
      assert.equal(lines.length, 1);
      assert.deepEqual(Object.keys(lines[0]), [...DB_TELEMETRY_KEYS]);
      assert.equal(lines[0].event, "db-telemetry");
      for (const key of DB_TELEMETRY_KEYS.slice(1))
        assert.ok(
          Number.isSafeInteger(lines[0][key]) && lines[0][key] >= 0,
          key,
        );
      assert.ok(lines[0].databaseBytes > 0);
      assert.ok(lines[0].revisionBytes > 0);
      assert.ok(lines[0].auditBytes > 0);
    },
  );

  await t.test("re-running both phases changes nothing", async () => {
    const snapshot = async () =>
      (
        await appSu.query(
          `SELECT jsonb_build_object(
            'roles', (SELECT jsonb_agg(jsonb_build_array(rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls, rolconnlimit, rolpassword, rolvaliduntil) ORDER BY rolname) FROM pg_authid WHERE rolname = ANY($1)),
            'members', (SELECT jsonb_agg(jsonb_build_array(r.rolname, u.rolname, g.rolname, m.admin_option, m.inherit_option, m.set_option) ORDER BY r.rolname, u.rolname, g.rolname) FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member JOIN pg_roles g ON g.oid = m.grantor WHERE r.rolname = ANY($1) OR u.rolname = ANY($1)),
            'database', (SELECT jsonb_build_array(pg_get_userbyid(datdba), datacl::text) FROM pg_database WHERE datname = current_database()),
            'schema', (SELECT jsonb_build_array(nspowner::regrole::text, nspacl::text) FROM pg_namespace WHERE nspname = 'public'),
            'tables', (SELECT jsonb_agg(jsonb_build_array(relname, relowner::regrole::text, relacl::text) ORDER BY relname) FROM pg_class WHERE relnamespace = 'public'::regnamespace),
            'columns', (SELECT jsonb_agg(jsonb_build_array(attrelid::regclass::text, attname, attacl::text) ORDER BY attrelid::regclass::text, attname) FROM pg_attribute WHERE attacl IS NOT NULL AND attrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)),
            'functions', (SELECT jsonb_agg(jsonb_build_array(oid::regprocedure::text, proowner::regrole::text, proacl::text) ORDER BY oid::regprocedure::text) FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
          ) AS state`,
          [[...Object.values(ROLES), AUDIT_READER, adminRole]],
        )
      ).rows[0].state;
    const before = await snapshot();
    for (let run = 0; run < 2; run++) {
      const roles = cli("roles");
      assert.equal(roles.status, 0, JSON.stringify(roles.err));
      assert.equal(roles.out.changed, false);
      const grants = cli("grants");
      assert.equal(grants.status, 0, JSON.stringify(grants.err));
      assert.deepEqual(await snapshot(), before);
    }
    expect(await call(port, "/health/ready"), 200);
  });

  // DG-496: a rollback through the release workflow after an add-only
  // migration. A newer release migrated (as atlas_migrator, from a
  // directory holding this build's files plus one newer add-only file); this
  // build then runs its own migrate and grants jobs, as the workflow does
  // for the previous release, and stays ready. Past a newer no-rollback
  // migration both jobs refuse and readiness answers 503. Last on purpose:
  // the migration records are immutable, so the database stays newer.
  await t.test(
    "after a newer add-only migration this build migrates, grants and stays ready; past a no-rollback one it refuses",
    async () => {
      const S = SUPPORTED_SCHEMA_VERSION;
      const source = fileURLToPath(
        new URL("../../server/managed/migrations/", import.meta.url),
      );
      const newerRelease = async (extra) => {
        const dir = await mkdtemp(join(tmpdir(), "atlas-dg496-"));
        t.after(() => rm(dir, { recursive: true, force: true }));
        for (const file of MIGRATION_FILES)
          await writeFile(join(dir, file), await readFile(join(source, file)));
        for (const [file, sql] of Object.entries(extra))
          await writeFile(join(dir, file), sql);
        return dir;
      };
      const added = {
        [`${S + 1}-dg496-added.sql`]:
          "-- rollback: add-only\nCREATE TABLE public.dg496_added(id integer PRIMARY KEY);\nALTER TABLE public.subjects ADD COLUMN dg496_note text;\n",
      };
      assert.deepEqual(
        await migrateManaged({
          connectionString: migratorUrl,
          ssl: false,
          directory: await newerRelease(added),
        }),
        { version: S + 1, applied: 1 },
      );
      // This build's migrate job: nothing to apply, the newer schema named.
      assert.deepEqual(
        await migrateManaged({ connectionString: migratorUrl, ssl: false }),
        { version: S + 1, applied: 0, newer: 1 },
      );
      // This build's grants job accepts the schema it can serve.
      const grants = cli("grants");
      assert.equal(grants.status, 0, JSON.stringify(grants.err));
      assert.equal(grants.out.schemaVersion, S + 1);
      // The store probe itself: /health/ready caches its answer for
      // readinessCacheMs (10 s), so it would still repeat the earlier one.
      assert.equal(await pgStore.ready(), true);

      // One more newer migration, marked no-rollback: both jobs refuse.
      assert.deepEqual(
        await migrateManaged({
          connectionString: migratorUrl,
          ssl: false,
          directory: await newerRelease({
            ...added,
            [`${S + 2}-dg496-breaking.sql`]:
              "-- rollback: no-rollback\nCREATE TABLE public.dg496_breaking(id integer PRIMARY KEY);\n",
          }),
        }),
        { version: S + 2, applied: 1 },
      );
      await assert.rejects(
        migrateManaged({ connectionString: migratorUrl, ssl: false }),
        (error) => error?.code === "migration-schema-newer",
      );
      const refused = cli("grants");
      assert.equal(refused.status, 1);
      assert.equal(refused.err.code, "schema-version-mismatch");
      assert.equal(await pgStore.ready(), false);
    },
  );
});
