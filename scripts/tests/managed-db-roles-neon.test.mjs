import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {
  AUDIT_READER,
  DbRolesError,
  NEON_MARKER_ROLE,
  ROLES,
  applyRoles,
  loadDbRolesEnvironment,
  passwordLiteral,
  scramVerifier,
} from "../db-roles-managed.mjs";

/**
 * The roles phase against a fake server. With `neon: true` it behaves as
 * Neon's compute extension and control plane do (neondatabase/neon,
 * pgxn/neon/neon_ddl_handler.c): a role named neon_superuser exists, and a
 * CREATE ROLE or ALTER ROLE whose PASSWORD literal is a SCRAM or MD5 hash
 * fails with XX000, because the control plane accepts only plaintext. A role
 * created without a password (NOLOGIN) is accepted. Otherwise it stores what
 * it is given, as PostgreSQL does, and checks logins against it.
 */
function fakeServer({ neon }) {
  const roles = new Map(); // name -> { login, password: stored value | null }
  const databases = new Set();
  const statements = [];
  const adminName = "neondb_owner";
  const neonRefusal = () =>
    Object.assign(
      new Error(
        "[NEON_SMGR] Neon only supports being given plaintext passwords",
      ),
      { code: "XX000" },
    );
  const stored = (literal) => {
    const value = literal.slice(1, -1).replaceAll("''", "'");
    if (neon && /^(SCRAM-SHA-256\$|md5)/.test(value)) throw neonRefusal();
    return value;
  };
  const loginMatches = (storedValue, password) => {
    if (!storedValue) return false;
    const scram = /^SCRAM-SHA-256\$([0-9]+):([^$]+)\$/.exec(storedValue);
    if (!scram) return storedValue === password;
    try {
      return (
        scramVerifier(password, {
          iterations: Number(scram[1]),
          salt: Buffer.from(scram[2], "base64"),
        }) === storedValue
      );
    } catch {
      return false;
    }
  };
  const connect = (connectionString) => {
    const url = new URL(connectionString);
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const database = url.pathname.slice(1);
    return {
      escapeLiteral: pg.escapeLiteral,
      escapeIdentifier: pg.escapeIdentifier,
      async connect() {
        if (user !== adminName) {
          const role = roles.get(user);
          if (!role?.login || !loginMatches(role.password, password))
            throw Object.assign(new Error("auth"), { code: "28P01" });
        }
        if (database !== "neondb" && !databases.has(database))
          throw Object.assign(new Error("db"), { code: "3D000" });
      },
      async end() {},
      async query(text, params = []) {
        statements.push(text);
        if (text.startsWith("SELECT current_user"))
          return {
            rows: [
              {
                name: adminName,
                rolsuper: false,
                rolcreaterole: true,
                rolcreatedb: true,
              },
            ],
          };
        if (text.includes("AS neon"))
          return {
            rows: [{ neon: neon && params[0] === NEON_MARKER_ROLE }],
          };
        if (text.startsWith("SELECT rolcanlogin")) {
          const role = roles.get(params[0]);
          return {
            rows: role
              ? [
                  {
                    rolcanlogin: role.login,
                    rolsuper: false,
                    rolcreatedb: false,
                    rolcreaterole: false,
                    rolreplication: false,
                    rolbypassrls: false,
                  },
                ]
              : [],
          };
        }
        let match =
          /^CREATE ROLE ([a-z_]+) (NOLOGIN|LOGIN)\b(?:.* PASSWORD ('.*')|(?!.* PASSWORD ).*)$/.exec(
            text,
          );
        if (match) {
          roles.set(match[1], {
            login: match[2] === "LOGIN",
            password: match[3] ? stored(match[3]) : null,
          });
          return { rows: [] };
        }
        match = /^ALTER ROLE ([a-z_]+) PASSWORD ('.*')$/.exec(text);
        if (match) {
          roles.get(match[1]).password = stored(match[2]);
          return { rows: [] };
        }
        if (text.includes("FROM pg_auth_members"))
          return { rows: [{ ok: false }] };
        if (text.startsWith("GRANT ")) return { rows: [] };
        if (text.includes("FROM pg_database"))
          return {
            rows: databases.has(params[0]) ? [{ owner: ROLES.migrator }] : [],
          };
        match = /^CREATE DATABASE "([a-z_]+)"/.exec(text);
        if (match) {
          databases.add(match[1]);
          return { rows: [] };
        }
        if (text.includes("has_schema_privilege"))
          return { rows: [{ ok: true }] };
        throw new Error(`fake server: unexpected statement ${text}`);
      },
    };
  };
  return { connect, roles, statements };
}

const strong = (c) => `${c.repeat(24)}-${c.toUpperCase().repeat(8)}`;
const passwords = {
  ATLAS_DB_MIGRATOR_PASSWORD: strong("m"),
  ATLAS_DB_RUNTIME_PASSWORD: strong("r"),
  ATLAS_DB_BACKUP_PASSWORD: strong("b"),
};
const config = (overrides = {}) =>
  loadDbRolesEnvironment(
    {
      ATLAS_DB_ADMIN_URL:
        "postgresql://neondb_owner:Admin-password-1234567890@ep-example.neon.test/neondb",
      ...passwords,
      ...overrides,
    },
    "roles",
  );
const roleStatements = (server) =>
  server.statements.filter((s) => /^(CREATE|ALTER) ROLE /.test(s));

test("Neon: roles are created and re-passworded with escaped plaintext, never a verifier", async () => {
  const server = fakeServer({ neon: true });
  const report = await applyRoles(config(), { connect: server.connect });
  assert.equal(report.passwordFormat, "plaintext");
  assert.deepEqual(report.changes.rolesCreated, [
    ROLES.migrator,
    ROLES.runtime,
    ROLES.backup,
    AUDIT_READER,
  ]);
  for (const text of roleStatements(server))
    assert.doesNotMatch(text, /SCRAM-SHA-256\$/);
  // The audit reader stays password-less: Neon accepts a NOLOGIN role so.
  assert.equal(server.roles.get(AUDIT_READER).password, null);
  assert.equal(server.roles.get(AUDIT_READER).login, false);
  assert.match(
    roleStatements(server).find((s) => s.includes(ROLES.runtime)),
    new RegExp(` PASSWORD '${passwords.ATLAS_DB_RUNTIME_PASSWORD}'$`),
  );

  // Rotation: the configured password no longer logs in, so it is set again.
  const rotated = { ATLAS_DB_RUNTIME_PASSWORD: strong("n") };
  server.statements.length = 0;
  const second = await applyRoles(config(rotated), { connect: server.connect });
  assert.deepEqual(second.changes.passwordsSet, [ROLES.runtime]);
  assert.deepEqual(roleStatements(server), [
    `ALTER ROLE ${ROLES.runtime} PASSWORD '${rotated.ATLAS_DB_RUNTIME_PASSWORD}'`,
  ]);
  assert.equal(
    server.roles.get(ROLES.runtime).password,
    rotated.ATLAS_DB_RUNTIME_PASSWORD,
  );
});

test("other providers keep the SCRAM-SHA-256 verifier: the plaintext is never sent", async () => {
  const server = fakeServer({ neon: false });
  const report = await applyRoles(config(), { connect: server.connect });
  assert.equal(report.passwordFormat, "scram");
  const sent = roleStatements(server).join("\n");
  for (const value of Object.values(passwords))
    assert.ok(!sent.includes(value));
  for (const role of Object.values(ROLES))
    assert.match(server.roles.get(role).password, /^SCRAM-SHA-256\$4096:/);
  const rotated = { ATLAS_DB_BACKUP_PASSWORD: strong("c") };
  server.statements.length = 0;
  const second = await applyRoles(config(rotated), { connect: server.connect });
  assert.deepEqual(second.changes.passwordsSet, [ROLES.backup]);
  assert.match(
    roleStatements(server)[0],
    /^ALTER ROLE atlas_backup PASSWORD 'SCRAM-SHA-256\$/,
  );
  assert.ok(
    !roleStatements(server)[0].includes(rotated.ATLAS_DB_BACKUP_PASSWORD),
  );
});

test("ATLAS_DB_PASSWORD_FORMAT overrides the detection; a verifier on Neon fails as observed", async () => {
  const forcedScram = fakeServer({ neon: true });
  await assert.rejects(
    applyRoles(config({ ATLAS_DB_PASSWORD_FORMAT: "scram" }), {
      connect: forcedScram.connect,
    }),
    (error) =>
      error instanceof DbRolesError &&
      error.code === "statement-failed" &&
      error.details.step === "role-create" &&
      error.details.sqlstate === "XX000",
  );
  const forcedPlain = fakeServer({ neon: false });
  const report = await applyRoles(
    config({ ATLAS_DB_PASSWORD_FORMAT: "plaintext" }),
    { connect: forcedPlain.connect },
  );
  assert.equal(report.passwordFormat, "plaintext");
  assert.ok(!forcedPlain.statements.some((s) => s.includes("AS neon")));
  assert.equal(
    forcedPlain.roles.get(ROLES.migrator).password,
    passwords.ATLAS_DB_MIGRATOR_PASSWORD,
  );
});

test("password format: auto by default, a closed list, and the password pattern still guards the literal", () => {
  assert.equal(config().passwordFormat, "auto");
  for (const value of ["scram", "plaintext", "auto"])
    assert.equal(
      config({ ATLAS_DB_PASSWORD_FORMAT: value }).passwordFormat,
      value,
    );
  for (const value of ["md5", "PLAINTEXT", "plain"])
    assert.throws(
      () => config({ ATLAS_DB_PASSWORD_FORMAT: value }),
      (error) => error.code === "password-format-invalid",
    );
  const client = { escapeLiteral: pg.escapeLiteral };
  assert.throws(
    () => passwordLiteral(client, "x'; DROP ROLE y; --".repeat(2), "plaintext"),
    {
      code: "password-invalid",
    },
  );
  assert.throws(() => passwordLiteral(client, strong("a"), "md5"), {
    code: "password-format-invalid",
  });
  assert.equal(
    passwordLiteral(client, strong("a"), "plaintext"),
    `'${strong("a")}'`,
  );
});
